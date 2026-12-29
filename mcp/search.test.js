// Faults found by using the server (28 Dec 2026): a search that missed what the snapshot held, a country filter blind to
// the sea, old counts behind a fresh program, a direction word that disagreed with its layers, and forecasts past their
// date. Each test builds the small index that showed the fault.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "./tools.js";
import { dataGaps } from "./guide.js";
import { BRIEF } from "./brief.js";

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

test("a search that only expired items match gives the newest one, marked expired", () => {
  const ix = make(ukmto(275, "Attack, Strait of Hormuz"), port("Istanbul"),
    port("Istanbul", { id: "wake:port:istanbul:2026-11-13", title: "Istanbul: 13.1 port calls a day", data_as_of: "2026-11-13T00:00:00Z" }));
  const r = T.searchItems(ix, { text: "Istanbul port calls" }, NOW);
  assert.equal(r.matched, 0);
  assert.equal(r.expired_left_out, 2);
  assert.equal(r.newest_expired.title, "Istanbul: 12.7 port calls a day");
  assert.equal(r.newest_expired.data_as_of, "2026-11-20T00:00:00Z");
  assert.equal(r.newest_expired.expired, true);
  assert.match(r.newest_expired_note, /as the last reading, and say that there is no current one/);
  assert.doesNotMatch(r.newest_expired_note, /same date/);
  assert.ok(r.attribution.includes("Wake"), "its program is credited");
  const b = BRIEF.search_items(r, {});
  assert.equal(b.newest_expired.expired, true);
  assert.match(b.newest_expired.title, /12\.7/);
  assert.ok(b.how_to_read["wake:portwatch"], "and its rule comes with it");
  const two = T.searchItems(make(port("Istanbul"), port("Izmir")), { text: "port calls" }, NOW);
  assert.match(two.newest_expired_note, /1 more expired match has the same date/);
  assert.equal(T.searchItems(make(port("Istanbul"), port("Izmir", { valid_until: null })), { text: "port calls" }, NOW).newest_expired,
    undefined, "a current match needs no old one");
  assert.equal(T.searchItems(ix, { text: "zebra" }, NOW).newest_expired, undefined);
});

test("a volcano alert gives the date its level changed beside the date of its notice", () => {
  const volcano = { id: "elements:usgs-volcano:311120", program: "elements", title: "Great Sitkin: Watch (raised from Advisory)",
    data_as_of: "2026-12-25T19:49:56Z" };
  const ix = { ...make(volcano, ukmto(1, "Attack")), fields: [...FIELDS, "level_changed_at"] };
  ix.programs = { ...PROGRAMS, elements: { name: "Elements", state: "fresh", attribution: "Elements" } };
  ix.rows = ix.rows.map((r, i) => [...r, i ? null : "2021-07-23T22:25:55Z"]);
  const b = BRIEF.search_items(T.searchItems(ix, {}, NOW), {});
  const [v, u] = ["elements", "wake"].map((p) => b.items.find((x) => x.program === p));
  assert.equal(v.level_changed_at, "2021-07-23T22:25:55Z");
  assert.ok(!("level_changed_at" in u));
  assert.match(b.how_to_read["elements:volcano"], /date of USGS's latest notice/);
});

test("a notice says what changed, and one that did not says nothing", () => {
  const notice = (id, title) => ({ id: `cordon:${id}`, program: "cordon", title, countries: ["XX"] });
  const ix = { ...make(notice("netherlands:XX", "The Netherlands' advice for X: Red: do not travel"), notice("canada:XX", "Canada's advice for X")),
    fields: [...FIELDS, "change", "changed_at"] };
  ix.programs = { ...PROGRAMS, cordon: { name: "Cordon", state: "fresh", attribution: "Cordon" } };
  ix.rows = ix.rows.map((r, i) => [...r, ...(i ? [null, null] : ["raised from Orange: travel only if essential", "2026-12-28T13:10:57Z"])]);
  const b = BRIEF.search_items(T.searchItems(ix, { country: "XX" }, NOW), {});
  const [nl, ca] = ["netherlands", "canada"].map((p) => b.items.find((x) => x.id === `cordon:${p}:XX`));
  assert.deepEqual([nl.change, nl.changed_at], ["raised from Orange: travel only if essential", "2026-12-28T13:10:57Z"]);
  assert.ok(!("change" in ca) && !("changed_at" in ca));
  assert.match(b.how_to_read["cordon:notice"], /No change given means none on record in the last 30 days/);
});

test("a GPS search that finds no interference says why that proves little", () => {
  const milair = { id: "noisefloor-milair-red-sea-2026-12-27", program: "noisefloor", title: "Military aircraft seen: 13", countries: ["ET", "YE"] };
  const event = { id: "noisefloor-event-2026-12-27-1", program: "noisefloor", title: "Major GPS interference event", countries: ["RO"], point: [25, 46] };
  const ix = { ...make(milair, event, ukmto(1, "GPS jamming, Gulf")), gps_coverage: { day: "2026-12-27", not_covered: ["ET"], thin: ["UA"] } };
  const note = (args) => T.searchItems(ix, args, NOW).gps_note;
  assert.match(note({ country: "ET", program: ["noisefloor"] }), /no finding that GPS worked normally.*few aircraft are heard.*no aircraft data over Ethiopia on 2026-12-27/,
    "a count of military aircraft is no reading of interference");
  assert.match(note({ country: "UA", text: "GPS interference" }), /heard few aircraft over Ukraine/);
  assert.match(note({ country: "FR", program: ["noisefloor"] }), /can go unseen\.$/, "no claim about a place the summary does not list");
  assert.match(note({ text: "France GPS spoofing" }), /can go unseen/);
  assert.match(note({ near: { lat: 9, lon: 38, km: 500 }, program: ["noisefloor"], text: "interference" }), /can go unseen/);
  for (const args of [{ country: "RO", program: ["noisefloor"] }, { text: "GPS interference" }, { country: "ET" }, { country: "ET", program: ["wake"] },
    { country: "ET", program: ["noisefloor"], text: "military aircraft" }, { program: ["noisefloor"] }]) assert.equal(note(args), undefined, JSON.stringify(args));
  delete ix.gps_coverage;
  assert.match(note({ country: "ET", program: ["noisefloor"] }), /can go unseen\.$/, "an index without coverage still gives the reason");
  assert.match(BRIEF.search_items(T.searchItems(ix, { country: "ET", program: ["noisefloor"] }, NOW), {}).gps_note, /unseen/);
});

test("a search finds a kind of item by its ordinary name, which its titles leave out", () => {
  const blackout = { name: "Blackout", state: "fresh", attribution: "Blackout" };
  const sat = (n, name) => ({ id: `blackout:satcom:${n}`, program: "blackout", title: `${name} (AS${n}) worldwide: traffic at 50% of its weekday normal` });
  const ix = make(sat(1, "Alphasat"), sat(2, "Betasat"), { id: "blackout:ooni:RU", program: "blackout", title: "Russia: 33.6% OONI anomaly rate" });
  ix.programs = { ...PROGRAMS, blackout };
  assert.deepEqual(ids(T.searchItems(ix, { text: "satellite internet" }, NOW)), ["blackout:satcom:1", "blackout:satcom:2"]);
  assert.deepEqual(ids(T.searchItems(ix, { text: "satellite Betasat" }, NOW)), ["blackout:satcom:2"]);
  assert.deepEqual(ids(T.searchItems(ix, { text: "internet censorship Russia" }, NOW)), ["blackout:ooni:RU"]);
  const b = BRIEF.search_items(T.searchItems(ix, { text: "Alphasat" }, NOW), {});
  assert.match(b.how_to_read["blackout:satcom"], /not an outage.*says nothing of the others/);
  assert.ok(!JSON.stringify(b).includes("satellite internet operator"), "the name is searched and not shown");
});

test("direction gives a blind GPS layer as blind, and names notices as three_signal does", () => {
  const blind = { layer: "interference", name: "GPS interference events", state: "blind", recent: 0, text: "Not visible. No aircraft data." };
  const seen = { layer: "interference", name: "GPS interference events", state: "steady", text: "25.", coverage: "Few aircraft over Iran." };
  const place = (area, L) => ({ area, name: area, word: "Steady", up: [], down: [],
    layers: [L, { layer: "notices", name: "Security notices", state: "quiet", text: "None in the last 21 days." }] });
  const doc = { join: { id: "direction" }, generated_at: "2026-12-28T18:21:31Z", not_a_warning: "Not a warning.", problems: [place("gulf", seen)],
    areas: [place("sudan", blind)] };
  const one = (area) => BRIEF.direction(T.direction(make(), doc, { area }, NOW), { area });
  assert.deepEqual([one("sudan").areas[0].layers[0].state, one("sudan").areas[0].layers[0].text], ["blind", "Not visible. No aircraft data."]);
  assert.equal(one("gulf").problems[0].layers[0].coverage, "Few aircraft over Iran.");
  assert.equal(BRIEF.direction(T.direction(make(), doc, {}, NOW), {}).areas[0].layers.interference, "blind");
  assert.match(one("sudan").note, /blind means Noisefloor had no aircraft data there.*neither is a finding of no interference/);
  const signals = Object.fromEntries(["interference", "notice"].map((k) => [k, { present: false, counts: false, items: [] }]));
  const ts = { join: { id: "three-signal" }, not_a_warning: "Not a warning.", readings: {}, windows: {}, records: [{ area: "hormuz", signals }] };
  const full = T.threeSignal(make(), ts, {}, NOW);
  const name = one("gulf").problems[0].layers[1].name;
  assert.equal(full.records[0].signals.notice.name, name);
  assert.equal(BRIEF.three_signal(full, {}).records[0].signals.notice.name, name);
  assert.equal(ts.records[0].signals.notice.name, undefined, "the file as read is not changed");
  const [d, t] = [one("gulf").notices_note, BRIEF.three_signal(full, {}).notices_note];
  assert.equal(d.split(". ")[0], t.split(". ")[0], "both say what a notice is in the same words");
  assert.match(d, /last 7 days/);
  assert.match(t, /last 96 hours/);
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
