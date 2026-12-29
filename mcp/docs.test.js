// search and fetch: exactly the shape OpenAI's MCP guide gives, with COP's dates, marks and rules inside the documents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RESULTS_MAX, STATUS_ID, countryOf, itemDoc, readQuery, searchDocs } from "./docs.js";
import { makeHandler } from "./server.js";
import { makeData } from "./data.js";
import * as T from "./tools.js";
import { NOW, diskAssets, fixtureData, legacyCall, readJson } from "./testkit.js";

const dir = fixtureData();
const data = makeData(diskAssets(dir));
const index = readJson(dir, "agent/index.json");
const handler = makeHandler(data, () => NOW);
const call = async (name, args) => (await legacyCall((r) => handler.fetch(r), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).message.result;
const shardOf = (id) => readJson(dir, `agent/items/${String(T.findRow(index, id).shard).padStart(2, "0")}.json`);

test("search returns only results, each with an id, a title and an absolute address, and the text is the same object", async () => {
  for (const query of ["earthquake", "outage in Tunisia", "zebra parade", "Is there GPS interference near Finland?"]) {
    const r = await call("search", { query });
    assert.deepEqual(Object.keys(r.structuredContent), ["results"], query);
    assert.equal(r.content.length, 1);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
    assert.ok(r.structuredContent.results.length > 0 && r.structuredContent.results.length <= RESULTS_MAX);
    for (const x of r.structuredContent.results) {
      assert.deepEqual(Object.keys(x).sort(), ["id", "title", "url"]);
      assert.match(x.url, /^https:\/\//);
      assert.ok(x.title);
    }
  }
});

test("everything search returns can be fetched, in the guide's shape", async () => {
  const ids = new Set();
  for (const query of ["outage in Tunisia", "zebra", "attack"]) for (const x of (await call("search", { query })).structuredContent.results) ids.add(x.id);
  assert.ok(ids.has("cop:country:TN") && ids.has(STATUS_ID));
  for (const id of ids) {
    const r = await call("fetch", { id });
    assert.notEqual(r.isError, true, id);
    assert.deepEqual(Object.keys(r.structuredContent).sort(), ["id", "metadata", "text", "title", "url"], id);
    assert.equal(r.structuredContent.id, id);
    assert.ok(Object.values(r.structuredContent.metadata).every((v) => typeof v === "string"), id);
    assert.ok(r.structuredContent.text.length > 200 && r.structuredContent.text.length < 20000, `${id}: ${r.structuredContent.text.length}`);
  }
});

const read = (q) => { const { country, state, rest } = readQuery(q); return [state || country, rest.join(" ")]; };

test("a question is read as a place and a topic", () => {
  for (const [q, place, rest] of [
    ["What is the latest on GPS interference in Finland?", "FI", "gps interference"],
    ["United States power outages", "US", "power outages"],
    ["news from the UK", "GB", ""],
    ["Democratic Republic of the Congo", "CD", ""],
    ["South Sudan", "SS", ""],
    ["Papua New Guinea earthquake", "PG", "earthquake"],
    ["submarine cable", null, "submarine cable"],
    ["Who attacked ships near Yemen this week?", "YE", "attack ships"],
  ]) assert.deepEqual(read(q), [place, rest], q);
});

test("a longer place name is not the country whose name it holds", () => {
  for (const [q, place, rest] of [
    ["New Mexico wildfire", "US-NM", "wildfire"],
    ["New Jersey power outage", "US-NJ", "power outage"],
    ["West Virginia flood", "US-WV", "flood"],
    ["Texas, United States", "US-TX", ""],
    ["South China Sea incidents", null, "south china sea incidents"],
    ["East China Sea", null, "east china sea"],
    ["Gulf of Guinea piracy", null, "gulf guinea piracy"],
    ["Gulf of Mexico oil", null, "gulf mexico oil"],
    ["Sea of Japan", null, "sea japan"],
    ["Taiwan Strait", null, "taiwan strait"],
    ["Niger Delta", null, "niger delta"],
    ["Lake Michigan", null, "lake michigan"],
    ["Northern Ireland outage", null, "northern ireland outage"],
    ["Washington", null, "washington"],
    ["Philippines and the South China Sea", "PH", "south china sea"],
    ["Iran Strait of Hormuz", "IR", "strait hormuz"],
    ["Mexico wildfire", "MX", "wildfire"],
  ]) assert.deepEqual(read(q), [place, rest], q);
});

test("a bare Georgia is searched as both, and each title says which", () => {
  assert.equal(readQuery("Georgia power outage").either, true);
  assert.deepEqual([read("Georgia, USA"), read("Republic of Georgia")], [["US-GA", ""], ["GE", ""]]);
  const both = small([{ id: "a:x:1", title: "In Tbilisi", countries: ["GE"] }, { id: "a:x:2", title: "In Atlanta", countries: ["US"], subdivisions: ["US-GA"] },
    { id: "a:x:3", title: "In Reno", countries: ["US"], subdivisions: ["US-NV"] }]);
  const r = searchDocs(both, "Georgia", [], NOW).results;
  assert.deepEqual(r.map((x) => x.id), ["cop:country:GE", "a:x:1", "a:x:2"]);
  assert.match(r[0].title, /^Georgia, the country/);
  assert.match(r[1].title, /\[Georgia, the country; /);
  assert.match(r[2].title, /\[Georgia, the US state; /);
});

test("a state's search gives its own items and those that name it, and no other country's", () => {
  const index_ = small([{ id: "a:x:1", title: "Fire near Santa Fe", countries: ["US"], subdivisions: ["US-NM"] }, { id: "a:x:2", title: "New Mexico fire", countries: ["US"] },
    { id: "a:x:3", title: "New fire in Mexico", countries: ["MX"] }, { id: "a:x:4", title: "New fire in Ohio", countries: ["US"], subdivisions: ["US-OH"] }]);
  assert.deepEqual(searchDocs(index_, "New Mexico fire", [], NOW).results.map((x) => x.id), ["a:x:1", "a:x:2"]);
  assert.deepEqual(searchDocs(index_, "New Mexico flood", [], NOW).results.map((x) => x.id), [STATUS_ID]);
});

test("with no whole match, a named place still stays whole", () => {
  const index_ = small([{ id: "a:x:1", title: "Fires in Guinea", countries: ["GN"] }, { id: "a:x:2", title: "Closure in the Gulf of Oman" }, { id: "a:x:3", title: "Piracy near Peru", countries: ["PE"] },
    { id: "a:x:4", title: "Attack, Gulf of Guinea" }, { id: "a:x:5", title: "Outage in Ireland", countries: ["IE"] }]);
  const ids = (q) => searchDocs(index_, q, [], NOW).results.map((x) => x.id);
  assert.deepEqual(ids("Gulf of Guinea piracy"), ["a:x:4", STATUS_ID]);
  assert.deepEqual(ids("Northern Ireland outage"), [STATUS_ID]);
  assert.deepEqual(ids("Guinea fire"), ["cop:country:GN", "a:x:1"]);
});

// A small index of plain rows, with the columns search reads.
function small(rows) {
  const FIELDS = ["id", "program", "kind", "tier", "title", "data_as_of", "valid_until", "countries", "subdivisions", "link", "stale"];
  const base = { program: "a", kind: "observation", tier: "routine", data_as_of: "2026-10-31T00:00:00Z", countries: [], subdivisions: [], link: "https://x.test/", stale: false };
  return { bus_generated_at: "2026-10-31T00:00:00Z", fields: FIELDS, codes: {}, programs: { a: { name: "A", state: "fresh" } }, rows: rows.map((r) => FIELDS.map((k) => ({ ...base, ...r })[k] ?? null)) };
}

test("a search with no whole match, or with a program that was not read, ends by saying so", () => {
  const last = (r) => r.results[r.results.length - 1];
  const none = searchDocs(index, "zebra parade", [], NOW);
  assert.deepEqual(none.results.map((x) => x.id), [STATUS_ID]);
  assert.match(last(none).title, /no finding that nothing happened/);
  const quake = searchDocs(index, "earthquake", [], NOW);
  assert.notEqual(last(quake).id, STATUS_ID);
  const gap = searchDocs(index, "earthquake", [{ domain: "elements", state: "stale" }], NOW);
  assert.equal(last(gap).id, STATUS_ID);
  assert.match(last(gap).title, /no current data from Elements/);
  assert.ok(gap.results.length <= RESULTS_MAX);
});

test("a document keeps the item's rule, its sources, its date and its stale or expired mark", () => {
  const row = T.rowsOf(index).find((r) => r.program === "wake" && T.findRow(index, r.id));
  const shard = shardOf(row.id);
  const doc = itemDoc(index, shard, row.id, [], NOW);
  const full = T.getItem(index, shard, row.id, NOW);
  assert.ok(doc.text.includes(full.how_to_read));
  for (const s of full.item.properties.sources) assert.ok(doc.text.includes(s.publisher), s.publisher);
  assert.equal(doc.metadata.data_as_of, row.data_as_of);
  assert.match(doc.title, /data as of \d{4}-\d{2}/);
  const until = { ...shard, items: { ...shard.items, [row.id]: { ...shard.items[row.id], properties: { ...shard.items[row.id].properties, valid_until: "2026-10-30T00:00:00Z" } } } };
  const old = itemDoc(index, until, row.id, [], NOW);
  assert.match(old.text, /^EXPIRED: /m);
  assert.match(old.title, /expired: no longer current/);
  assert.equal(old.metadata.expired, "true");
  assert.match(itemDoc(index, shard, row.id, [{ domain: "wake", state: "stale", note: "Wake was not read." }], NOW).text, /No current data: Wake was not read/);
});

test("an id that is not there is refused", async () => {
  assert.equal((await call("fetch", { id: "nope:1" })).isError, true);
  assert.equal((await call("fetch", { id: "cop:country:XX" })).isError, true);
  assert.equal(countryOf("cop:country:ir"), "IR");
  assert.equal(countryOf("wake:ukmto:1"), null);
});
