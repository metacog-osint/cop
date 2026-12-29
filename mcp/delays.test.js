// Each source's usual delay in suite_status and get_item, from a small delays.json in tools/delays.py's form.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "./tools.js";
import { itemDoc } from "./docs.js";
import { makeHandler } from "./server.js";
import { makeData } from "./data.js";
import { NOW, diskAssets, fixtureData, legacyCall, readJson } from "./testkit.js";

const dir = fixtureData();
const index = readJson(dir, "agent/index.json");
const row = T.rowsOf(index).find((r) => r.id.startsWith("wake:ukmto:")) || T.rowsOf(index).find((r) => r.program === "wake");
const shard = readJson(dir, `agent/items/${String(T.findRow(index, row.id).shard).padStart(2, "0")}.json`);
const src = shard.items[row.id].properties.sources[0];
const DELAYS = { format: "cop-delays/1", min_rows: 20, note: "Hours.", window: { from: "2026-10-01", to: "2026-10-30", days: 30 }, sources: [
  { program: "wake", kind: T.kindOf(row.id), source: src.id, publisher: src.publisher, from_day: "2026-10-01", rows: 56,
    event: { n: 56, median_hours: 5.1, slow_hours: 43.4 }, dated: { n: 56, median_hours: 3.7, slow_hours: 7.3, day_precision: true } },
  { program: "wake", kind: "wake:late", source: "x", publisher: "X", from_day: "2026-10-20", rows: 40, event: { n: 0, found_late: 40 } },
  { program: "wake", kind: "wake:few", source: "y", publisher: "Y", from_day: "2026-10-01", rows: 3, event: { n: 3, too_few: true } },
  { program: "launch", kind: "launch:tfr", source: "z", publisher: "Z", from_day: "2026-10-01", rows: 27, event: { n: 0, ahead: 27 }, build_time_only: true }] };
const base = makeData(diskAssets(dir));
const call = async (data, name, args) => {
  const h = makeHandler(data, () => NOW);
  return (await legacyCall((r) => h.fetch(r), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).message.result.structuredContent;
};

test("a kind of item is read from its id as tools/delays.py reads it", () => {
  const py = readFileSync(new URL("../tests/test_delays.py", import.meta.url), "utf8").match(/^KINDS = \{([\s\S]*?)\}/m)[1];
  const pairs = [...py.matchAll(/"([^"]+)": "([^"]+)"/g)];
  assert.equal(pairs.length, 8);
  for (const [, id, kind] of pairs) assert.equal(T.kindOf(id), kind);
});

test("suite_status gives one program's delays, and says why a source has none", async () => {
  const data = { ...base, delays: async () => DELAYS };
  const s = (await call(data, "suite_status", { program: "wake" })).usual_delay;
  assert.deepEqual(s.sources.map((x) => x.kind), [T.kindOf(row.id)]);
  assert.equal(s.sources[0].event.slow_hours, 43.4);
  assert.match(s.no_figure[0], /40 of 40 items were there before COP began to read the source on 2026-10-20/);
  assert.match(s.no_figure[1], /3 items, under the 20 it takes/);
  assert.match((await call(data, "suite_status", { program: "launch" })).usual_delay.no_figure[0], /dated ahead/);
  assert.ok(!("usual_delay" in await call(data, "suite_status", {})));
});

test("without the file the status stands and names the gap", async () => {
  const s = await call(base, "suite_status", { program: "wake" });
  assert.equal(s.usual_delay, null);
  assert.ok(s.data_gaps.some((g) => g.domain === "delays" && g.state === "absent"));
  assert.ok(!(await call(base, "suite_status", {})).data_gaps.some((g) => g.domain === "delays"));
});

test("an item and its document say how late its kind usually is, as the past", async () => {
  const got = await call({ ...base, delays: async () => DELAYS }, "get_item", { id: row.id });
  assert.match(got.usual_delay, /usually reach COP 5\.1 hours after what they describe began \(nine in ten within 43\.4\), and 3\.7 hours after the date on them/);
  assert.match(got.usual_delay, /up to 24 hours too long/);
  assert.match(got.usual_delay, /describes the past, not this item/);
  assert.match(itemDoc(index, shard, row.id, [], NOW, DELAYS).text, /^Usual delay: /m);
  assert.equal((await call(base, "get_item", { id: row.id })).usual_delay, null);
});
