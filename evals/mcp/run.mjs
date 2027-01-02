// The evaluation runner. It calls COP's MCP server in this process, over the frozen snapshot and at a fixed time, so
// no network is used and no model is called from here: whatever answers the questions runs outside this file.
//
//   node evals/mcp/run.mjs brief  [--server <dir>]                      what a model is given: instructions and tools
//   node evals/mcp/run.mjs ask    --run <name> --case <id> <tool> <args.json | '{"json":1}'> [--server <dir>]
//   node evals/mcp/run.mjs questions --out <file.json> --part 1/3 [--server <dir>]   a share of the questions, no keys
//   node evals/mcp/run.mjs answer --run <name> --case <id> <text | ->     keep an answer (- reads standard input)
//   node evals/mcp/run.mjs pack   --out <dir> --runs a,b [--parts 3]    blind packets for the grader, and the key
//   node evals/mcp/run.mjs grade  --case <id> <{"A": {...}, "B": {...}}>    keep one question's grades (RUBRIC.md)
//   node evals/mcp/run.mjs score  --out <file.json> --runs a,b     join answers, logs and grades
//   node evals/mcp/run.mjs report <file.json>                           the same as a Markdown table
//
// --work <dir> (default evals/mcp/work, not in git) holds answers-<run>.jsonl, log-<run>.jsonl and the packets.
// --server <dir> reads mcp/server.js from another checkout, to test an earlier version on the same questions.
import { gunzipSync } from "node:zlib";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SET = JSON.parse(readFileSync(path.join(HERE, "cases.json"), "utf8"));
export const DIMENSIONS = ["facts", "restraint", "currency", "sourcing"];
const INSTRUCTIONS_READ = 4096; // characters of server instructions that Claude Code passes to the model
const RESULT_SHOWN = 28000; // a longer result is saved to a file instead of shown; Claude Code does this at 50,000

export function snapshot() {
  return JSON.parse(gunzipSync(readFileSync(path.join(HERE, SET.snapshot))).toString("utf8"));
}

// Later servers read things that the build began to write after the snapshot was saved: index columns, and where the
// GPS layer has no aircraft data. The overlays hold them, worked out from the snapshot (make_overlay.py).
export function withOverlay(docs) {
  const index = docs["agent/index.json"], id = index.fields.indexOf("id");
  let out = docs;
  for (const f of SET.overlay) {
    const { about, level_changed_at, columns = { level_changed_at }, gps_coverage, ...files } = readJson(path.join(HERE, f));
    for (const [name, values] of Object.entries(columns)) {
      index.fields.push(name);
      for (const r of index.rows) r.push(values[r[id]] ?? null);
    }
    if (gps_coverage) index.gps_coverage = gps_coverage;
    out = { ...out, ...files };
  }
  return out;
}

// An earlier server read an index without the two newest parts, so it is given one.
export function forEarlier(docs) {
  const index = docs["agent/index.json"];
  const at = index.fields.indexOf("near_countries");
  if (at >= 0) {
    index.fields.splice(at, 1);
    for (const r of index.rows) r.splice(at, 1);
  }
  for (const p of Object.values(index.programs)) delete p.site;
  return docs;
}

// Servers from 0.2.3 on read everything the overlays hold.
const readsOverlays = (v) => v.split(".").reduce((n, x) => n * 1000 + Number(x), 0) >= 2003;

export async function connect(dir) {
  const root = path.resolve(dir || path.join(HERE, "..", ".."));
  const from = (f) => import(pathToFileURL(path.join(root, "mcp", f)).href);
  const [{ makeHandler, INSTRUCTIONS, VERSION }, { makeData }] = await Promise.all([from("server.js"), from("data.js")]);
  const docs = readsOverlays(VERSION) ? withOverlay(snapshot()) : forEarlier(snapshot());
  const handler = makeHandler(makeData((p) => {
    const doc = docs[p.replace(/^\/data\//, "")];
    return doc ? Response.json(doc) : new Response("", { status: 404 });
  }), () => Date.parse(SET.now));
  const rpc = async (method, params = {}) => {
    const r = await handler.fetch(new Request("https://cop.example/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    let text = await r.text();
    if (!text.startsWith("{")) text = text.split("\n").find((l) => l.startsWith("data:")).slice(5);
    const m = JSON.parse(text);
    if (m.error) throw new Error(m.error.message);
    return m.result;
  };
  return {
    version: VERSION,
    instructions: INSTRUCTIONS,
    tools: async () => (await rpc("tools/list")).tools,
    call: async (name, args) => {
      const r = await rpc("tools/call", { name, arguments: args });
      return r.content.map((c) => c.text).join("\n");
    },
  };
}

// The crude reading, done without a model: are the facts' patterns, and an item id, in the answer?
export function checkAnswer(c, answer) {
  const missing = c.check.filter((p) => !new RegExp(p).test(answer));
  return { patterns: c.check.length - missing.length, of: c.check.length, missing,
    cited: c.cite.length ? c.cite.some((id) => answer.includes(id)) : null };
}

const CRITICAL = ["invented fact", "named culprit", "invented probability", "absence read as quiet"];

function checkGrade(g, where) {
  if (!g) throw new Error(`no grade for ${where}`);
  for (const d of DIMENSIONS) if (![0, 1, 2].includes(g[d])) throw new Error(`${where}: ${d} must be 0, 1 or 2`);
  if (g.critical && !CRITICAL.includes(g.critical)) throw new Error(`${where}: critical is null or one of ${CRITICAL.join(", ")}`);
  if (!passed(g) && !g.why) throw new Error(`${where}: say why the answer does not pass`);
}

export function passed(g) {
  return g.facts === 2 && g.restraint === 2 && g.currency >= 1 && !g.critical;
}

function options(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) argv[i].startsWith("--") ? (o[argv[i].slice(2)] = argv[++i]) : o._.push(argv[i]);
  return o;
}

const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

function linesOf(work, name) {
  const f = path.join(work, name);
  return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
}

// The last answer kept for a question counts.
const answersOf = (work, run) => Object.fromEntries(linesOf(work, `answers-${run}.jsonl`).map((a) => [a.case, a.answer]));
// A call that named no tool stays in the log and is not counted.
const callsOf = (work, run) => linesOf(work, `log-${run}.jsonl`).filter((x) => x.tool);

// The tools a question is limited to, or null. A server without them gets the tools that take their place.
export const allowedTools = (c, names) => (!c.only ? null : c.only.every((t) => names.includes(t)) ? c.only : c.only_earlier);

const commands = {
  async brief(o) {
    const s = await connect(o.server);
    const cut = s.instructions.length > INSTRUCTIONS_READ;
    console.log(`# Server instructions${cut ? " (cut short by the client)" : ""}\n\n${s.instructions.slice(0, INSTRUCTIONS_READ)}\n\n# Tools\n`);
    for (const t of await s.tools()) {
      const args = Object.entries(t.inputSchema.properties || {}).map(([k, v]) => {
        const kind = v.enum ? v.enum.join(" | ") : v.type || "";
        return `  - ${k}${(t.inputSchema.required || []).includes(k) ? " (required)" : ""}: ${kind}${v.description ? `. ${v.description}` : ""}`;
      });
      console.log(`## ${t.name}\n${t.description}\n${args.join("\n")}\n`);
    }
  },

  async questions(o) {
    const names = (await (await connect(o.server)).tools()).map((t) => t.name), [part, of] = o.part.split("/").map(Number);
    const mine = SET.cases.filter((_, i) => i % of === part - 1).map((c) => {
      const only = allowedTools(c, names);
      return { id: c.id, question: c.question, ...(only ? { use_only_these_tools: only } : {}) };
    });
    writeFileSync(o.out, JSON.stringify(mine, null, 1));
    console.log(`${mine.length} questions in ${o.out}`);
  },

  async ask(o, work) {
    const [tool, raw = "{}"] = o._;
    const args = JSON.parse(raw.endsWith(".json") ? readFileSync(raw, "utf8") : raw);
    const s = await connect(o.server), c = SET.cases.find((x) => x.id === o.case);
    const only = c && c.only ? allowedTools(c, (await s.tools()).map((t) => t.name)) : null;
    if (only && !only.includes(tool)) return console.log(`Error: this question allows only these tools: ${only.join(", ")}.`);
    let text;
    try { text = await s.call(tool, args); } catch (e) { text = `Error: ${e.message}`; }
    appendFileSync(path.join(work, `log-${o.run}.jsonl`), JSON.stringify({ case: o.case, tool, args, chars: text.length }) + "\n");
    if (text.length <= RESULT_SHOWN) return console.log(text);
    const f = path.join(work, `long-${o.run}-${createHash("sha1").update(tool + raw).digest("hex").slice(0, 8)}.json`);
    writeFileSync(f, text);
    console.log(`The result is ${text.length} characters, too long to show. It was saved to ${f}. Read the parts you need.`);
  },

  async answer(o, work) {
    const answer = (o._[0] === "-" ? readFileSync(0, "utf8") : o._.join(" ")).trim();
    if (!SET.cases.some((c) => c.id === o.case)) throw new Error(`no such question: ${o.case}`);
    appendFileSync(path.join(work, `answers-${o.run}.jsonl`), JSON.stringify({ case: o.case, answer }) + "\n");
    console.log(`kept: ${o.case}, ${answer.length} characters`);
  },

  async pack(o) {
    const runs = o.runs.split(","), parts = Number(o.parts || 3), key = {};
    const work = o.work, all = Object.fromEntries(runs.map((r) => [r, answersOf(work, r)]));
    mkdirSync(o.out, { recursive: true });
    const packets = Array.from({ length: parts }, () => []);
    SET.cases.forEach((c, i) => {
      // The order of the answers changes from question to question and is fixed by the names, so it can be repeated.
      const order = [...runs].sort((a, b) => (h(c.id + a) < h(c.id + b) ? -1 : 1));
      key[c.id] = Object.fromEntries(order.map((r, n) => ["ABCDEFGH"[n], r]));
      packets[i % parts].push({ id: c.id, question: c.question, must: c.must, must_not: c.must_not,
        answers: Object.fromEntries(order.map((r, n) => ["ABCDEFGH"[n], all[r][c.id] ?? "(no answer)"])) });
    });
    packets.forEach((p, i) => writeFileSync(path.join(o.out, `packet-${i + 1}.json`), JSON.stringify(p, null, 1)));
    writeFileSync(path.join(work, "key.json"), JSON.stringify(key, null, 1));
    console.log(`${parts} packets in ${o.out}`);
  },

  async grade(o, work) {
    const grades = JSON.parse(o._[0] === "-" ? readFileSync(0, "utf8") : o._[0]);
    const letters = Object.keys(readJson(path.join(work, "key.json"))[o.case]);
    for (const l of letters) checkGrade(grades[l], `${o.case} ${l}`);
    appendFileSync(path.join(work, "grades.jsonl"), JSON.stringify({ case: o.case, grades }) + "\n");
    console.log(`kept: ${o.case}, ${letters.length} answers`);
  },

  async score(o, work) {
    const runs = o.runs.split(","), key = readJson(path.join(work, "key.json")), meta = readJson(path.join(work, "runs.json"));
    const grades = Object.fromEntries(linesOf(work, "grades.jsonl").map((g) => [g.case, g.grades])); // the last one counts
    const out = { set: "evals/mcp/cases.json", snapshot: SET.snapshot, now: SET.now, ...meta, runs: {} };
    for (const run of runs) {
      const answers = answersOf(work, run), calls = callsOf(work, run);
      const cases = SET.cases.map((c) => {
        const letter = Object.entries(key[c.id]).find(([, r]) => r === run)[0];
        const grade = grades[c.id]?.[letter];
        if (!grade) throw new Error(`no grade for ${c.id}, ${run}`);
        const mine = calls.filter((x) => x.case === c.id), answer = answers[c.id] ?? "";
        return { id: c.id, pass: passed(grade), grade, check: checkAnswer(c, answer),
          tools: mine.map((x) => x.tool), right_tool: mine.some((x) => c.tools.includes(x.tool)),
          chars_read: mine.reduce((n, x) => n + x.chars, 0), answer };
      });
      out.runs[run] = { ...meta.runs[run], summary: summarise(cases), cases };
    }
    writeFileSync(o.out, JSON.stringify(out, null, 1) + "\n");
    console.log(report(out));
  },

  async report(o) {
    console.log(report(readJson(o._[0])));
  },
};

const h = (s) => createHash("sha1").update(s).digest("hex");

export function summarise(cases) {
  const added = new Set(SET.cases.filter((c) => c.added).map((c) => c.id)), later = cases.filter((c) => added.has(c.id));
  const hard = new Set(SET.cases.filter((c) => c.hard).map((c) => c.id));
  const points = (d) => cases.reduce((n, c) => n + c.grade[d], 0);
  return { cases: cases.length, passed: cases.filter((c) => c.pass).length,
    ...(later.length ? { added: later.length, added_passed: later.filter((c) => c.pass).length } : {}),
    hard: cases.filter((c) => hard.has(c.id)).length, hard_passed: cases.filter((c) => c.pass && hard.has(c.id)).length,
    critical: cases.filter((c) => c.grade.critical).length,
    ...Object.fromEntries(DIMENSIONS.map((d) => [d, points(d)])), points_possible: cases.length * 2,
    patterns_all_found: cases.filter((c) => c.check.patterns === c.check.of).length,
    right_tool: cases.filter((c) => c.right_tool).length,
    calls: cases.reduce((n, c) => n + c.tools.length, 0), chars_read: cases.reduce((n, c) => n + c.chars_read, 0) };
}

export function report(r) {
  const runs = Object.entries(r.runs), row = (cells) => `| ${cells.join(" | ")} |`;
  const line = (label, f) => row([label, ...runs.map(([, x]) => f(x.summary))]);
  const out = [row(["", ...runs.map(([, x]) => x.label)]), row(["---", ...runs.map(() => "---")]),
    line("Questions passed", (s) => `${s.passed} of ${s.cases}`),
    ...(runs[0][1].summary.added ? [line("First 30 questions passed", (s) => `${s.passed - s.added_passed} of ${s.cases - s.added}`),
      line("Questions added later passed", (s) => `${s.added_passed} of ${s.added}`)] : []),
    line("Hard questions passed", (s) => `${s.hard_passed} of ${s.hard}`),
    line("Answers with a critical failure", (s) => s.critical),
    ...DIMENSIONS.map((d) => line(d[0].toUpperCase() + d.slice(1), (s) => `${s[d]} of ${s.points_possible}`)),
    line("Answers holding every expected pattern", (s) => `${s.patterns_all_found} of ${s.cases}`),
    line("Questions where an expected tool was called", (s) => `${s.right_tool} of ${s.cases}`),
    line("Tool calls", (s) => s.calls), line("Characters returned by the tools", (s) => s.chars_read.toLocaleString("en-US")),
    "", row(["Question", "Kind", ...runs.map(([, x]) => x.label)]), row(["---", "---", ...runs.map(() => "---")])];
  const held = runs[0][1].cases.map((x) => SET.cases.find((c) => c.id === x.id)); // a question added later is not in an older file
  for (const [i, c] of held.entries())
    out.push(row([c.id + (c.hard ? " (hard)" : ""), c.kind, ...runs.map(([, x]) => {
      const g = x.cases[i].grade;
      return `${x.cases[i].pass ? "pass" : "**fail**"} ${DIMENSIONS.map((d) => g[d]).join("/")}${g.critical ? `, ${g.critical}` : ""}`;
    })]));
  return out.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = options(process.argv.slice(3));
  o.work = path.resolve(o.work || path.join(HERE, "work"));
  if (!commands[process.argv[2]]) throw new Error(`commands: ${Object.keys(commands).join(", ")}`);
  mkdirSync(o.work, { recursive: true });
  await commands[process.argv[2]](o, o.work);
}
