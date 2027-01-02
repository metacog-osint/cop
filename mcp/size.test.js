// What a client can take in: the instructions under Claude Code's cut, short tool descriptions, and default results of a
// size a model can use. The large case is built here by repeating the fixtures' items, since the live snapshot holds
// about four times as many as the fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { makeHandler, INSTRUCTIONS, INSTRUCTIONS_MAX } from "./server.js";
import { BRIEF_MAX, BRIEF, credits } from "./brief.js";
import { PROGRAM_RULES, WATCHES, ruleFor } from "./rules.js";
import { makeData } from "./data.js";
import * as T from "./tools.js";
import { NOW, diskAssets, fixtureData, readJson } from "./testkit.js";

const dir = fixtureData();
const base = makeData(diskAssets(dir));
const index = readJson(dir, "agent/index.json");
const text = (r) => r.content[0].text;

async function connect(data) {
  const h = makeHandler(data, () => NOW);
  const c = new Client({ name: "cop-size", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), { fetch: (u, i) => h.fetch(new Request(u, i)) }));
  return c;
}

test("the instructions fit in what Claude Code keeps, with every rule", () => {
  assert.equal(INSTRUCTIONS_MAX, 4096);
  assert.ok(INSTRUCTIONS.length <= INSTRUCTIONS_MAX, `${INSTRUCTIONS.length} characters`);
  for (let n = 1; n <= 8; n++) assert.match(INSTRUCTIONS, new RegExp(`^${n}\\. `, "m"));
  for (const must of [/COP never says who did something/, /not a warning/, /likelihood term/, /overdue/, /data_gaps/, /id and link/]) {
    assert.match(INSTRUCTIONS, must);
  }
});

test("every tool named in the instructions exists, and no description is cut", async () => {
  const c = await connect(base);
  const { tools } = await c.listTools();
  const names = new Set(tools.map((t) => t.name));
  for (const m of INSTRUCTIONS.matchAll(/\b[a-z]+_[a-z]+\b/g)) {
    const known = names.has(m[0]) || /^(data|us|how|as)_/.test(m[0]);
    assert.ok(known, `${m[0]} is a tool or a field`);
  }
  for (const t of tools) {
    assert.ok(t.description.length <= 2048, `${t.name}: ${t.description.length}`);
    assert.ok(t.inputSchema.properties.detail || ["forecast_record", "search", "fetch"].includes(t.name), `${t.name} takes detail`);
  }
  await c.close();
});

test("a default call answers within the budget, and detail full gives everything", async () => {
  const c = await connect(base);
  const id = JSON.parse(text(await c.callTool({ name: "search_items", arguments: { limit: 1 } }))).items[0].id;
  const calls = [["suite_status"], ["search_items"], ["search_items", { country: "US" }], ["get_item", { id }], ["top_picks"],
    ["outage_triage"], ["list_forecasts"], ["forecast_record"], ["upcoming_events"], ["three_signal"], ["direction"],
    ["lane_record"], ["claim_evidence", { claim: "Ships were attacked near Iran" }], ["check_forecasts"], ["show_map"], ["show_map", { country: "US" }], ["named_join", { id: "outage-triage" }], ["country_summary", { country: "US" }], ["country_summary", { country: "UA" }]];
  for (const [name, args = {}] of calls) {
    const brief = text(await c.callTool({ name, arguments: args }));
    assert.ok(brief.length <= BRIEF_MAX, `${name} ${JSON.stringify(args)}: ${brief.length} characters`);
    const full = text(await c.callTool({ name, arguments: { ...args, detail: "full" } }));
    if (BRIEF[name] && !["list_forecasts", "direction"].includes(name)) assert.ok(full.length > brief.length, `${name}: full says more`);
    const [b, f] = [JSON.parse(brief), JSON.parse(full)];
    assert.equal(b.as_of, f.as_of);
    assert.deepEqual(b.data_gaps, f.data_gaps, `${name}: both name the same gaps`);
  }
  await c.close();
});

test("a busy week of history still fits, and one program lists more", () => {
  const row = (p, i) => ({ program: p, subject_id: `${p}:${i}`, item_id: `${p}:item:${i}`, from: "2026-10-30", to: "2026-10-30", days: 1,
    kind: "observation", tier: "routine", value: null, value_text: null, title: "x".repeat(140), method_version: "1", note: null, link: null });
  const event = (p, i) => ({ at: "2026-10-30T00:00:00Z", program: p, item_id: `${p}:item:${i}`, change: "new", tier: "routine", title: "y".repeat(140) });
  const ids = Object.keys(index.programs);
  const many = (f, p, n) => Array.from({ length: n }, (_, i) => f(p, i));
  const out = (n) => ({ as_of: "x", place: "IR", files: [], no_rows_here: [], attribution: ids.map((p) => index.programs[p].attribution),
    programs: ids.map((p) => ({ program: p, days_read: 7, method_versions: ["1"], not_comparable: [], subjects: 40,
      readings_total: 40, events_total: 40, readings: many(row, p, n), events: many(event, p, n) })) });
  const brief = BRIEF.history(out(40), {});
  assert.ok(JSON.stringify(brief).length <= BRIEF_MAX, String(JSON.stringify(brief).length));
  assert.ok(brief.programs.every((p) => p.readings.length >= 1), "every program still lists a reading");
  const quiet = BRIEF.history({ ...out(40), programs: out(40).programs.slice(0, 3) }, {});
  assert.equal(quiet.programs[0].readings.length, 3);
  assert.equal(brief.programs[0].readings_total, 40);
  assert.equal(BRIEF.history(out(40), { program: "wake" }).programs[0].readings.length, 20);
  assert.equal(BRIEF.history(out(40), { limit: 7 }).programs[0].events.length, 7);
});

test("a long credit becomes a name and the address of the whole line, never a line cut short", () => {
  const long = `Wake, The Intelligence Company. ${"Source and licence. ".repeat(40)}`;
  const [a, b] = credits(["Vis, The Intelligence Company. Open-Meteo.", long]);
  assert.equal(a, "Vis, The Intelligence Company. Open-Meteo.");
  assert.match(b, /^Wake, The Intelligence Company, and its data publishers: full credit and licence lines at https:/);
});

test("a rule reaches the reader with the items it is about", async () => {
  const c = await connect(base);
  const wake = JSON.parse(text(await c.callTool({ name: "search_items", arguments: { program: ["wake"], limit: 50, include_expired: true } })));
  for (const r of wake.items) assert.ok(wake.how_to_read[ruleFor("wake", r.id).key], r.id);
  const vis = JSON.parse(text(await c.callTool({ name: "search_items", arguments: { program: ["vis"], limit: 1 } }))).items[0];
  const item = JSON.parse(text(await c.callTool({ name: "get_item", arguments: { id: vis.id } })));
  assert.match(item.how_to_read, /never present them as official forecasts or as fit for flight planning/);
  assert.equal(item.cite.id, vis.id);
  assert.ok(item.cite.link && item.cite.publishers.length > 0);
  await c.close();
  assert.match(ruleFor("noisefloor", "noisefloor-event-1").short, /No item says who caused it/);
  assert.equal(ruleFor("wake", "wake:ukmto:ukmto-1").key, "wake:ukmto");
  assert.equal(ruleFor("wake", "wake:port:x:2026-11-20").key, "wake:portwatch");
  assert.equal(ruleFor("undertow", "UT-WATCH-1").key, "undertow:watch");
  assert.equal(ruleFor("cordon", "cordon:tfr:1"), null);
  assert.equal(ruleFor("launch", "launch:call:no-launch:A6508/26-ZLHW").key, "launch:call");
  assert.match(ruleFor("launch", "launch:call:vehicle:A6508/26-ZLHW").full, /never the chance of a launch/);
  assert.equal(ruleFor("launch", "launch:upcoming:ll2:1"), null, "a scheduled launch is no forecast of Launch's");
  for (const r of PROGRAM_RULES) {
    assert.ok(r.short.length <= 260, `${r.key}: ${r.short.length}`);
    assert.ok(r.full.length <= 1300, `${r.key}: ${r.full.length}`);
    assert.doesNotMatch(r.full, /@/);
  }
  for (const id of Object.keys(index.programs)) assert.ok(WATCHES[id], `${id} says what it watches`);
});

test("a brief row leaves out what is empty and says so", () => {
  const out = T.searchItems(index, { limit: 5 }, NOW);
  const b = BRIEF.search_items(out, {});
  assert.match(b.note, /no kind means observation/);
  assert.ok(b.items.every((r) => r.id && r.title && r.link && !("pmesii_pt" in r)));
  assert.ok(BRIEF.search_items(out, { ncf: ["provide_pnt"] }).items.some((r) => "ncf" in r) || out.items.every((r) => !r.ncf.length));
});
