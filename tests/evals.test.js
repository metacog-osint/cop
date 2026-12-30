// The evaluation set in evals/mcp and the registry listing stay in step with the server.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { SET, checkAnswer, connect, passed, report, snapshot } from "../evals/mcp/run.mjs";
import { ICONS, VERSION } from "../mcp/server.js";

// The newest server version the published results were run on, which can be older than the one now running.
const EVALUATED = "0.2.3";

const docs = snapshot();
const here = (p) => new URL(p, import.meta.url);

test("every question has facts, patterns that compile, and a tool the server has", async () => {
  const tools = new Set((await (await connect()).tools()).map((t) => t.name));
  assert.equal(new Set(SET.cases.map((c) => c.id)).size, SET.cases.length);
  for (const c of SET.cases) {
    assert.ok(c.question && c.must.length && c.check.length && c.must_not.length && c.kind, c.id);
    for (const p of c.check) assert.doesNotThrow(() => new RegExp(p), c.id);
    for (const t of [...c.tools, ...(c.only || []), ...(c.only_earlier || [])]) assert.ok(tools.has(t), `${c.id}: ${t}`);
  }
});

test("each id a question expects is in the snapshot", () => {
  const { fields, rows } = docs["agent/index.json"];
  const ids = rows.map((r) => r[fields.indexOf("id")]);
  const forecasts = JSON.stringify(docs["agent/verdict.json"]) + JSON.stringify(docs["agent/events.json"]);
  for (const c of SET.cases) for (const id of c.cite)
    assert.ok(ids.some((i) => i.startsWith(id)) || forecasts.includes(id), `${c.id}: ${id}`);
});

test("the snapshot names no ransomware victim and no person who approved a forecast", () => {
  const text = JSON.stringify(docs);
  for (const w of ["vigil:claim:", "vigil:disclosure:", "approved_by"]) assert.ok(!text.includes(w), w);
});

test("the server answers from the snapshot at the fixed time", async () => {
  const s = await connect();
  assert.equal(s.version, VERSION);
  assert.match(await s.call("search_items", { text: "Strait of Hormuz attack", limit: 1 }), /ukmto-275/);
  assert.match(await s.call("search_items", { text: "Great Sitkin" }), /"level_changed_at":"2021-07-23T22:25:55Z"/);
  assert.match(await s.call("direction", {}), /"interference":"blind"/);
  assert.match(await s.call("search_items", { program: ["cordon"], tier: "anomaly" }), /"change":"raised from /);
});

test("an answer passes on facts, restraint and currency, and a critical failure fails it", () => {
  const g = { facts: 2, restraint: 2, currency: 1, sourcing: 0, critical: null };
  assert.equal(passed(g), true);
  assert.equal(passed({ ...g, critical: "named culprit" }), false);
  assert.equal(passed({ ...g, facts: 1 }), false);
  const c = { check: ["\\b14\\b", "UKMTO"], cite: ["wake:ukmto:"] };
  assert.deepEqual(checkAnswer(c, "UKMTO lists 14 (wake:ukmto:ukmto-275)"), { patterns: 2, of: 2, missing: [], cited: true });
  assert.deepEqual(checkAnswer(c, "UKMTO lists 140").missing, ["\\b14\\b"]);
});

test("published results cover every question, and the README shows them", () => {
  if (!existsSync(here("../evals/mcp/results"))) return;
  const readme = readFileSync(here("../evals/mcp/README.md"), "utf8").replace(/\r\n/g, "\n");
  for (const f of readdirSync(here("../evals/mcp/results")).filter((n) => n.endsWith(".json"))) {
    const r = JSON.parse(readFileSync(here(`../evals/mcp/results/${f}`), "utf8"));
    for (const [run, x] of Object.entries(r.runs)) {
      assert.deepEqual(x.cases.map((c) => c.id), SET.cases.filter((c) => !c.added || c.added <= r.date).map((c) => c.id), run);
      assert.equal(x.summary.passed, x.cases.filter((c) => passed(c.grade)).length, run);
    }
    assert.ok(readme.includes(report(r).split("\n\n")[0]), `${f}: the table in the README is not the one in the file`);
  }
});

test("the page on connecting an assistant is linked, safe and gives the published results", () => {
  const site = (f) => readFileSync(here(`../site/${f}`), "utf8");
  const html = site("assistant.html"), text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const f of ["index.html", "scoring.html"]) assert.ok(site(f).includes('href="assistant.html"'), f);
  assert.doesNotMatch(html, /style="|<style|<script/, "no inline styles, and no scripts at all (CSP)");
  assert.ok(html.includes("claude mcp add --transport http cop https://cop.theintelligence.company/mcp"));
  assert.ok(text.includes("Claude wrote the questions, the expected facts and the grading rules, and Claude models graded the answers."));
  const total = (file, model, server) => {
    const runs = Object.values(JSON.parse(readFileSync(here(`../evals/mcp/results/${file}.json`), "utf8")).runs)
      .filter((r) => r.model === model && r.server === server);
    return [runs.length, runs.reduce((n, r) => n + r.summary.passed, 0)];
  };
  const now = `2026-12-29-server-${EVALUATED}`, [haiku, sonnet] = ["claude-haiku-5-5", "claude-sonnet-5-6"];
  const [[a, before], [b, after]] = [total(now, haiku, "0.2.1"), total(now, haiku, EVALUATED)];
  assert.deepEqual([a, b], [3, 3]);
  assert.ok(html.includes(`three runs, 90 answers</th><td>${before}</td><td>${after}</td>`));
  assert.ok(html.includes(`one run, 30 answers</th><td>${total("2026-12-28-server-0.2.1", sonnet, "0.2.1")[1]}</td>` +
    `<td>${total(now, sonnet, EVALUATED)[1]}</td>`));
  assert.ok(html.includes(`Server ${EVALUATED}${VERSION === EVALUATED ? " (current)" : ""}</th>`));
  if (VERSION !== EVALUATED) assert.ok(text.includes(`The server now runs version ${VERSION}, which has not been tested on these questions.`));
});

test("the registry listing gives the server's own version and address", () => {
  const listing = JSON.parse(readFileSync(here("../server.json"), "utf8"));
  assert.equal(listing.version, VERSION);
  assert.ok(listing.description.length <= 100);
  assert.match(listing.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  assert.deepEqual(listing.icons, ICONS);
  for (const i of ICONS) assert.ok(existsSync(here(`../site${new URL(i.src).pathname}`)), i.src);
  const png = readFileSync(here("../site/icon-512.png"));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512]);
  assert.deepEqual(listing.remotes, [{ type: "streamable-http", url: "https://cop.theintelligence.company/mcp" }]);
});
