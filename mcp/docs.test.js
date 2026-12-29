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

test("a question is read as a place and a topic", () => {
  assert.deepEqual(readQuery("What is the latest on GPS interference in Finland?"), { country: "FI", rest: ["gps", "interference"] });
  assert.deepEqual(readQuery("United States power outages"), { country: "US", rest: ["power", "outages"] });
  assert.equal(readQuery("news from the UK").country, "GB");
  assert.equal(readQuery("Democratic Republic of the Congo").country, "CD");
  assert.equal(readQuery("South Sudan").country, "SS");
  assert.deepEqual(readQuery("submarine cable"), { country: null, rest: ["submarine", "cable"] });
});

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
