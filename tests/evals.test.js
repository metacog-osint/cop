// The evaluation set in evals/mcp and the registry listing stay in step with the server.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { SET, checkAnswer, connect, passed, report, snapshot } from "../evals/mcp/run.mjs";
import { ICONS, VERSION } from "../mcp/server.js";

const docs = snapshot();
const here = (p) => new URL(p, import.meta.url);

test("every question has facts, patterns that compile, and a tool the server has", async () => {
  const tools = new Set((await (await connect()).tools()).map((t) => t.name));
  assert.equal(new Set(SET.cases.map((c) => c.id)).size, SET.cases.length);
  for (const c of SET.cases) {
    assert.ok(c.question && c.must.length && c.check.length && c.must_not.length && c.kind, c.id);
    for (const p of c.check) assert.doesNotThrow(() => new RegExp(p), c.id);
    for (const t of c.tools) assert.ok(tools.has(t), `${c.id}: ${t}`);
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
      assert.deepEqual(x.cases.map((c) => c.id), SET.cases.map((c) => c.id), run);
      assert.equal(x.summary.passed, x.cases.filter((c) => passed(c.grade)).length, run);
    }
    assert.ok(readme.includes(report(r).split("\n\n")[0]), `${f}: the table in the README is not the one in the file`);
  }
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
