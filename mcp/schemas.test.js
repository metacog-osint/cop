// Every tool publishes an outputSchema, its real results satisfy it in brief and in full, and the list stays short.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { OUTPUT } from "./schemas.js";
import { makeHandler } from "./server.js";
import { makeData } from "./data.js";
import { NOW, diskAssets, fixtureData } from "./testkit.js";

const SCHEMAS_MAX = 11500; // characters that all outputSchemas together may add to tools/list
const dir = fixtureData();
const history = { built_at: "2026-10-31T00:10:00Z", first_day: "2026-10-20", last_day: "2026-10-30", read_days: { wake: ["2026-10-30"] }, programs: { wake: {} }, files: [] };
const week = { runs: { cols: ["program", "subject_id", "item_id", "from", "to", "tier", "title"], rows: [["wake", "s", "wake:x:1", "2026-10-29", "2026-10-30", "routine", "A title"]] },
  events: { cols: ["at", "program", "item_id", "change"], rows: [["2026-10-30T00:00:00Z", "wake", "wake:x:1", "new"]] } };
const data = { ...makeData(diskAssets(dir)), history: async () => history, historyPlace: async () => week };
const handler = makeHandler(data, () => NOW);
async function client() {
  const c = new Client({ name: "cop-schemas", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), { fetch: (u, i) => handler.fetch(new Request(u, i)) }));
  return c;
}

// The published JSON Schema, checked here by hand for the few keywords it uses, so that the test does not rest on the
// library that wrote it. Returns what is wrong.
function wrong(schema, v, at = "result") {
  const s = schema.anyOf ? null : schema;
  if (!s) return schema.anyOf.some((x) => !wrong(x, v, at).length) ? [] : [`${at}: fits none`];
  const known = ["$schema", "type", "properties", "required", "additionalProperties", "items", "description", "minimum", "maximum", "propertyNames"];
  const odd = Object.keys(s).filter((k) => !known.includes(k));
  if (odd.length) return [`${at}: this test does not know ${odd}`];
  const type = v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (s.type && ![].concat(s.type).some((t) => t === type || (t === "number" && type === "integer"))) return [`${at}: ${type}, not ${s.type}`];
  if (type === "array") return s.items ? v.flatMap((x, i) => wrong(s.items, x, `${at}[${i}]`)) : [];
  if (type !== "object") return [];
  return [...(s.required || []).filter((k) => !(k in v)).map((k) => `${at}.${k}: missing`),
    ...Object.entries(v).flatMap(([k, x]) => (s.properties && s.properties[k] ? wrong(s.properties[k], x, `${at}.${k}`)
      : s.additionalProperties === false ? [`${at}.${k}: not allowed`] : s.additionalProperties && typeof s.additionalProperties === "object" ? wrong(s.additionalProperties, x, `${at}.${k}`) : []))];
}

test("every tool's results satisfy its published schema, brief and full", async () => {
  const c = await client();
  const { tools } = await c.listTools();
  const id = (await c.callTool({ name: "search_items", arguments: { limit: 1 } })).structuredContent.items[0].id;
  const outage = "blackout:outage:tn:2026-10-30T20";
  const CALLS = {
    suite_status: [{}, { program: "wake" }], search_items: [{}, { text: "zebra" }, { country: "US", limit: 50 }, { group_by: "ncf" }],
    get_item: [{ id }, { id: outage }], top_picks: [{}], outage_triage: [{}, { country: "TN" }, { country: "FI" }], list_forecasts: [{}, { status: "open" }],
    forecast_record: [{}], upcoming_events: [{ days: 60 }, { origin: "orbit" }], three_signal: [{}], direction: [{}, { area: "gulf" }],
    lane_record: [{}, { lane: "blackout-outage-triage" }], history: [{ place: "IR" }, { place: "IR", program: "wake" }],
    named_join: [{ id: "three-signal" }, { id: "outage-triage" }], country_summary: [{ country: "TN" }, { country: "US" }, { country: "TV" }],
    claim_evidence: [{ claim: "The internet went down in Tunisia" }, { claim: "zebra parade downtown" }], check_forecasts: [{}],
    show_map: [{}, { text: "zebra" }, { country: "US", limit: 100 }, { near: { lat: 26.5, lon: 56.3, km: 500 } }],
    search: [{ query: "outage in Tunisia" }, { query: "zebra" }], fetch: [{ id }, { id: "cop:status" }, { id: "cop:country:TN" }],
  };
  assert.deepEqual(Object.keys(CALLS).sort(), tools.map((t) => t.name).sort());
  assert.deepEqual(Object.keys(OUTPUT).sort(), tools.map((t) => t.name).sort());
  for (const t of tools) {
    assert.equal(t.outputSchema.type, "object", t.name);
    assert.ok(t.outputSchema.required.length >= 1, t.name);
    for (const args of CALLS[t.name]) for (const detail of ["search", "fetch"].includes(t.name) ? [null] : [null, "full"]) {
      const r = await c.callTool({ name: t.name, arguments: { ...args, ...(detail ? { detail } : {}) } }); // the client checks it too
      const label = `${t.name} ${JSON.stringify(args)} ${detail || "brief"}`;
      assert.notEqual(r.isError, true, `${label}: ${r.content[0].text.slice(0, 200)}`);
      assert.deepEqual(wrong(t.outputSchema, r.structuredContent), [], label);
      assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent, `${label}: nothing is dropped from the structured result`);
    }
  }
  await c.close();
});

test("a result without its promised keys fails the schema", async () => {
  const c = await client();
  const { tools } = await c.listTools();
  for (const t of tools) for (const k of t.outputSchema.required) assert.ok(!OUTPUT[t.name].safeParse({}).success && wrong(t.outputSchema, {}).some((x) => x.includes(`.${k}: missing`)), `${t.name}.${k}`);
  await c.close();
});

test("the schemas stay short", async () => {
  const c = await client();
  const { tools } = await c.listTools();
  const size = tools.reduce((n, t) => n + JSON.stringify(t.outputSchema).length, 0);
  assert.ok(size <= SCHEMAS_MAX, `${size} characters`);
  await c.close();
});
