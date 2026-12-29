// country_summary: counts that add up, changed items first, gaps named, and nothing in COP's voice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHANGED_DAYS, PER_PROGRAM_MAX, PLACE_COUNTRIES, countrySummary, knownCountry } from "./summary.js";
import { BRIEF, BRIEF_MAX } from "./brief.js";
import * as T from "./tools.js";
import { NOW, fixtureData, readJson } from "./testkit.js";

const dir = fixtureData();
const index = readJson(dir, "agent/index.json");
const docs = { direction: readJson(dir, "direction.json"), triage: readJson(dir, "triage.json") };
const iso = (hours) => new Date(NOW - hours * 3600e3).toISOString();

// A small index of plain rows, with the columns the tool reads.
const FIELDS = ["id", "program", "kind", "tier", "title", "data_as_of", "level_changed_at", "change", "changed_at", "valid_until",
  "countries", "near_countries", "link", "stale", "prominence", "shard"];
function small(rows, programs = {}, extra = {}) {
  const base = { kind: "observation", tier: "routine", data_as_of: iso(5), countries: ["CU"], near_countries: [], link: "https://x.test/", stale: false, shard: 0 };
  return { bus_generated_at: iso(1), bus_url: "u", fields: FIELDS, codes: {}, rows: rows.map((r) => FIELDS.map((k) => ({ ...base, title: r.id, ...r })[k] ?? null)),
    programs: Object.fromEntries(["cordon", "blackout", "wake"].map((p) => [p, { name: p, state: "fresh", data_as_of: iso(5), attribution: `${p} credit`, ...programs[p] }])), ...extra };
}
const none = { direction: null, triage: null };

test("the places' countries match config/areas.json", () => {
  const cfg = JSON.parse(readFileSync(new URL("../config/areas.json", import.meta.url), "utf8"));
  const want = Object.fromEntries([...cfg.problems, ...cfg.areas].filter((a) => (a.countries || []).length).map((a) => [a.area, a.countries]));
  assert.deepEqual(PLACE_COUNTRIES, want);
});

test("the counts are the ones search_items gives for the same country", () => {
  for (const country of ["US", "UA", "IR", "TN"]) {
    const s = countrySummary(index, docs, { country }, NOW);
    const found = T.searchItems(index, { country }, NOW);
    assert.equal(s.programs.reduce((n, p) => n + p.items, 0), found.matched, country);
    for (const p of s.programs) {
      assert.equal(p.items, T.searchItems(index, { country, program: [p.program] }, NOW).matched, `${country} ${p.program}`);
      assert.equal(p.items, p.warnings + p.anomalies + p.routine);
    }
    const all = [...s.programs.map((p) => p.program), ...s.no_item.map((p) => p.program)];
    for (const id of Object.keys(index.programs)) assert.ok(all.includes(id) || s.no_current_data.some((g) => g.what === id), `${country}: ${id} is accounted for`);
    assert.ok(JSON.stringify(BRIEF.country_summary(s, {})).length <= BRIEF_MAX);
  }
});

test("what changed comes first, a text update is no change, and one program cannot hide the rest", () => {
  const many = Array.from({ length: PER_PROGRAM_MAX + 3 }, (_, i) => ({ id: `blackout:outage:${i}`, program: "blackout", tier: "anomaly", data_as_of: iso(1) }));
  const s = countrySummary(small([...many,
    { id: "cordon:advisory:CU", program: "cordon", change: "raised from Level 2", changed_at: iso(30) },
    { id: "cordon:fcdo:CU", program: "cordon", change: "text updated, no change of level on record", changed_at: iso(3) },
    { id: "cordon:canada:CU", program: "cordon", change: "raised from Level 1", changed_at: iso(24 * (CHANGED_DAYS + 1)) },
    { id: "wake:x:1", program: "wake", tier: "warning", data_as_of: iso(200) }]), none, { country: "cu" }, NOW);
  assert.equal(s.notable[0].id, "cordon:advisory:CU");
  assert.equal(s.notable[0].changed_recently, true);
  assert.equal(s.notable[1].id, "wake:x:1", "a warning comes before the anomalies");
  assert.equal(s.notable.filter((r) => r.program === "blackout").length, PER_PROGRAM_MAX);
  assert.ok(!s.notable.some((r) => ["cordon:fcdo:CU", "cordon:canada:CU"].includes(r.id)));
  assert.equal(s.notable_total, many.length + 2);
});

test("stale, expired, blind and empty are four different answers", () => {
  const s = countrySummary(small([
    { id: "wake:port:cu-1", program: "wake", valid_until: iso(24 * 20), data_as_of: iso(24 * 30), countries: [], near_countries: ["CU"] },
    { id: "blackout:outage:cu", program: "blackout", stale: true }], { blackout: { state: "stale" } },
  { gps_coverage: { day: "2026-10-30", not_covered: ["CU"], thin: [] } }), none, { country: "CU" }, NOW);
  assert.deepEqual(s.no_item, [{ program: "cordon" }, { program: "wake", expired: 1 }]);
  assert.deepEqual(s.no_current_data.map((g) => [g.what, g.why]), [["blackout", "stale"], ["GPS interference", "blind"], ["wake:port", "out of date"]]);
  assert.equal(s.programs[0].last_good_copies, 1);
  assert.deepEqual(s.data_gaps.map((g) => g.domain), ["wake:port"]);
  assert.match(s.note, /never report it as quiet/);
  assert.match(s.outage_triage.none, /says nothing about outages/);
  assert.match(s.direction.note, /was not built/);
});

test("a country on the direction board carries its places' layers, and another says that it has none", () => {
  const ir = countrySummary(index, docs, { country: "IR" }, NOW);
  assert.deepEqual(ir.direction.places.map((p) => p.area), ["gulf"]);
  assert.match(ir.direction.note, /not for this country alone/);
  const tn = countrySummary(index, docs, { country: "TN" }, NOW);
  assert.deepEqual(tn.direction.places, []);
  assert.match(tn.direction.note, /no place that takes in Tunisia/);
  assert.equal(tn.outage_triage.count, 1);
  assert.ok(BRIEF.country_summary(tn, {}).outage_triage.records[0].reading);
});

test("no score, no cause and no probability of its own", () => {
  const s = BRIEF.country_summary(countrySummary(index, docs, { country: "UA" }, NOW), {});
  for (const k of ["score", "risk", "rank", "probability", "assessment", "cause"]) assert.ok(!(k in s), k);
  assert.match(s.note, /no score, no ranking of countries and no cause/);
});

test("a code that is no country is refused", () => {
  assert.throws(() => countrySummary(index, docs, { country: "XX" }, NOW), T.ToolError);
  assert.ok(knownCountry("XK") && knownCountry("TW") && !knownCountry("EU") && !knownCountry("QQ"));
});
