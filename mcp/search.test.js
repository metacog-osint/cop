// Faults found by using the server (28 Dec 2026): a search that missed what the snapshot held, a country filter blind to
// the sea, old counts behind a fresh program, a direction word that disagreed with its layers, and forecasts past their
// date. Each test builds the small index that showed the fault.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "./tools.js";
import { dataGaps } from "./guide.js";

const NOW = Date.parse("2026-12-28T20:30:00Z");
const FIELDS = ["id", "program", "kind", "tier", "title", "data_as_of", "valid_until", "countries", "near_countries", "point", "bbox",
  "link", "stale", "shard"];
const item = (o) => FIELDS.map((k) => ({ kind: "observation", tier: "routine", data_as_of: "2026-12-28T00:00:00Z", valid_until: null,
  countries: [], near_countries: [], point: null, bbox: null, link: null, stale: false, shard: 0, ...o })[k]);
const PROGRAMS = { wake: { name: "Wake", state: "fresh", site: "https://wake.example", attribution: "Wake" },
  noisefloor: { name: "Noisefloor", state: "fresh", site: "https://nf.example", attribution: "Noisefloor" } };
const make = (...rows) => ({ programs: PROGRAMS, fields: FIELDS, rows: rows.map(item), bus_generated_at: "2026-12-28T18:21:31Z" });
const ukmto = (n, title, extra = {}) => ({ id: `wake:ukmto:ukmto-${n}`, program: "wake", title: `UKMTO report ${n}: ${title}`,
  near_countries: ["AE", "IR", "OM"], ...extra });
const port = (name, extra = {}) => ({ id: `wake:port:${name}:2026-11-20`, program: "wake", title: `${name}: 12.7 port calls a day`,
  data_as_of: "2026-11-20T00:00:00Z", valid_until: "2026-12-02T23:59:59Z", countries: ["TR"], stale: true, ...extra });
const ids = (r) => r.items.map((x) => x.id);

test("text finds every word in any order, and a plural finds its singular", () => {
  const ix = make(ukmto(275, "Attack, Strait of Hormuz, 28 Dec 2026"), ukmto(263, "Advisory, Gulf of Oman, 22 Dec 2026"));
  for (const text of ["Strait of Hormuz attack", "attack Hormuz", "ATTACKS in the strait of hormuz", "hormuz, attack", "ukmto-275"]) {
    assert.deepEqual(ids(T.searchItems(ix, { text }, NOW)), ["wake:ukmto:ukmto-275"], text);
  }
  assert.equal(T.searchItems(ix, { text: "Gulf attack" }, NOW).matched, 0, "words of two different items are no match");
});

test("words are matched without accents, and a short word only at a word's start", () => {
  const ix = make({ id: "a:b:1", program: "wake", title: "Interference near Malmö" }, { id: "a:b:2", program: "wake", title: "Delaware port" });
  assert.deepEqual(ids(T.searchItems(ix, { text: "malmo" }, NOW)), ["a:b:1"]);
  assert.equal(T.searchItems(ix, { text: "war" }, NOW).matched, 0);
  assert.deepEqual(ids(T.searchItems(ix, { text: "del" }, NOW)), ["a:b:2"]);
  assert.deepEqual(T.searchWords("the"), ["the"], "a search of small words alone still searches");
  assert.throws(() => T.searchItems(ix, { text: "--" }, NOW), T.ToolError);
});

test("a search with no match says which words were found and lists the near misses", () => {
  const ix = make(ukmto(275, "Attack, Strait of Hormuz, 28 Dec 2026"), port("Istanbul"));
  const r = T.searchItems(ix, { text: "drone attack Hormuz" }, NOW);
  assert.equal(r.matched, 0);
  assert.deepEqual(r.words_found, { drone: 0, attack: 1, hormuz: 1 });
  assert.match(r.no_match_note, /no finding that nothing happened/);
  assert.equal(r.closest_carry, "2 of 3 words");
  assert.deepEqual(r.closest.map((x) => x.id), ["wake:ukmto:ukmto-275"]);
  const one = T.searchItems(ix, { text: "drone Hormuz" }, NOW);
  assert.equal(one.closest, undefined, "one word in common is chance");
  assert.equal(T.searchItems(ix, { text: "hormuz" }, NOW).words_found, undefined);
});

test("a country search finds reports at sea near it, and counts them apart", () => {
  const ix = make(ukmto(275, "Attack, Strait of Hormuz"), { id: "noisefloor-1", program: "noisefloor", title: "Event", countries: ["IR"] },
    { id: "noisefloor-2", program: "noisefloor", title: "Event with no place" }, port("Istanbul"));
  const r = T.searchItems(ix, { country: "ir" }, NOW);
  assert.deepEqual(ids(r).sort(), ["noisefloor-1", "wake:ukmto:ukmto-275"]);
  assert.equal(r.near_country, 1);
  assert.match(r.near_country_note, /says nothing about whose waters they are in or who was responsible/);
  assert.deepEqual(r.items.find((x) => x.program === "wake").near_countries, ["AE", "IR", "OM"]);
  assert.equal(r.no_country_left_out, 1, "an item with no country and no place is counted, not dropped in silence");
  assert.equal(T.searchItems(ix, { country: "FR", program: ["wake"] }, NOW).near_country, undefined);
  const older = { ...ix, fields: FIELDS.map((k) => (k === "near_countries" ? "unused" : k)) };
  assert.deepEqual(ids(T.searchItems(older, { country: "IR" }, NOW)), ["noisefloor-1"], "an index built before the column still works");
});

test("an item with no page of its own gives its program's site, and says so", () => {
  const [r] = T.searchItems(make(ukmto(1, "Attack")), {}, NOW).items;
  assert.equal(r.link, "https://wake.example");
  assert.match(r.link_is, /no page of its own/);
});

test("a part of a program that is weeks old is named, though the program is fresh", async () => {
  const ix = make(ukmto(275, "Attack, Strait of Hormuz"), port("Istanbul"), port("Izmir"));
  const [g, ...none] = T.partGaps(ix, NOW);
  assert.deepEqual([g.domain, g.state, g.data_as_of, g.items], ["wake:port", "stale", "2026-11-20T00:00:00Z", 2]);
  assert.match(g.note, /end on 2026-11-20 and ran past their valid_until on 2026-12-02/);
  assert.deepEqual(none, []);
  const programs = { programs: [{ id: "wake", name: "Wake", status: "live", cop: { state: "fresh", data_as_of: "2026-12-28T18:09:27Z" } }] };
  const [w] = T.suiteStatus(programs, NOW, ix).programs;
  assert.equal(w.in_cop.state, "partly stale");
  assert.equal(w.in_cop.newest_item_state, "fresh");
  assert.deepEqual(w.in_cop.not_current, [{ part: "wake:port", items: 2, data_as_of: "2026-11-20T00:00:00Z" }]);
  assert.equal(T.suiteStatus(programs, NOW).programs[0].in_cop.state, "fresh", "without the index nothing is claimed");
  const s = T.searchItems(ix, { text: "port calls" }, NOW);
  assert.equal(s.matched, 0);
  assert.deepEqual(s.data_gaps.map((x) => x.domain), ["wake:port"], "a search names the part behind what it left out");
  assert.deepEqual(T.searchItems(ix, { text: "attack" }, NOW).data_gaps, []);
  assert.deepEqual((await dataGaps({ index: async () => ix }, { programs: ["wake"], parts: true }, NOW)).map((x) => x.domain), ["wake:port"]);
  assert.deepEqual(await dataGaps({ index: async () => ix }, { programs: ["wake"] }, NOW), []);
});

test("one current item, or data only days old, keeps a part current; a stale program gives one gap, its own", () => {
  assert.deepEqual(T.partGaps(make(port("Istanbul"), port("Izmir", { stale: false, valid_until: null })), NOW), []);
  assert.deepEqual(T.partGaps(make(port("Istanbul", { data_as_of: "2026-12-24T00:00:00Z", valid_until: "2026-12-27T00:00:00Z" })), NOW), []);
  const ix = make(port("Istanbul"));
  assert.deepEqual(T.partGaps({ ...ix, programs: { wake: { ...PROGRAMS.wake, state: "stale" } } }, NOW), []);
});

test("direction explains a word that today's layers have not yet changed", () => {
  const place = { area: "gulf", name: "Gulf", word: "Steady", up: ["Attack reports (UKMTO)"], down: [], layers: [] };
  const doc = { join: { id: "direction" }, generated_at: "2026-12-28T18:21:31Z", not_a_warning: "Not a warning.", areas: [],
    problems: [{ ...place, reading: "Edging up" }, { ...place, area: "korea", up: [] }],
    record: { open: 1, next: { id: "v:1", check_after: "2026-11-30T00:00:00Z" } } };
  const out = T.direction(make(), doc, {}, NOW);
  assert.match(out.problems[0].word_note, /still Steady, and today's layers read Edging up.*two days in a row/);
  assert.equal(out.problems[1].word_note, undefined);
  assert.match(out.note, /changes only once two days in a row read a new one/);
  assert.equal(out.record.next.overdue, true, "a check day a month ago is not what comes next");
});

test("a forecast open past its resolve_by is overdue, never a live forecast", () => {
  const f = (id, status, resolve_by) => ({ id, status, resolve_by, probability: 0.5 });
  const verdict = { source: "s", attribution: "Verdict", forecasts: { fetched_at: "2026-12-28T18:00:00Z", data: { items: [
    f("late", "open", "2026-12-07T23:59:00Z"), f("live", "open", "2027-01-07T00:00:00Z"), f("done", "resolved", "2026-11-07T00:00:00Z")] } } };
  const out = T.listForecasts(verdict, {}, NOW);
  assert.deepEqual(out.forecasts.map((x) => [x.id, Boolean(x.overdue)]), [["late", true], ["live", false], ["done", false]]);
  assert.equal(out.overdue, 1);
  assert.equal(out.forecasts[0].days_overdue, 20);
  assert.match(out.overdue_note, /never give the probability as a view of what is still to come/);
  assert.equal(T.listForecasts(verdict, { status: "resolved" }, NOW).overdue_note, undefined);
});
