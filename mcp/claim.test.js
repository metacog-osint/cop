// claim_evidence: what is listed and why, what each layer could see, and that it never judges the claim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LISTED, PER_PROGRAM, SUBJECTS, claimEvidence, withPublishers } from "./claim.js";
import { readClaim, searchDocs } from "./docs.js";
import { knownCountry } from "./summary.js";
import { ToolError, countryName } from "./tools.js";
import { WATCHES } from "./rules.js";
import { makeData } from "./data.js";
import { NOW, diskAssets, fixtureData, readJson } from "./testkit.js";

const dir = fixtureData();
const index = readJson(dir, "agent/index.json");
const data = makeData(diskAssets(dir));

// A small index with the real columns, so each case holds only the rows it is about.
const row = (o) => index.fields.map((k) => ({ kind: "observation", tier: "routine", data_as_of: "2026-10-31T12:00:00Z", countries: [], near_countries: [], stale: false, shard: 0, ...o })[k] ?? null);
const small = (items, over = {}) => ({ ...index, codes: {}, rows: items.map(row), gps_coverage: { day: "2026-10-30", not_covered: ["TD"], thin: ["IR"] }, ...over });
const FI = { id: "noisefloor-event-1", program: "noisefloor", title: "Major interference event near Helsinki", countries: ["FI"], tier: "anomaly" };
const SHIP = { id: "wake:ukmto:1", program: "wake", title: "UKMTO report 1: Attack, Strait of Hormuz", near_countries: ["IR"] };
const ask = (items, claim, extra = {}, over) => claimEvidence(small(items, over), { claim, ...extra }, NOW);
const layer = (out, id) => out.layers.find((l) => l.program === id);

test("a claim is read as its places, its words and its subjects", () => {
  const out = ask([FI], "Russia jammed GPS over Finland yesterday");
  assert.deepEqual(out.read_as.places.map((p) => p.code), ["RU", "FI"]);
  assert.deepEqual(out.read_as.words, ["jammed", "gps"]);
  assert.deepEqual(out.read_as.subjects, ["satellite navigation interference"]);
  assert.deepEqual(ask([FI], "Russia jammed GPS over Finland", { country: "fi" }).read_as.places.map((p) => p.code), ["FI"]);
  assert.deepEqual(readClaim("Fire in Texas, USA").states, ["US-TX"]);
});

test("every country is read as its current code", () => {
  for (const [name, code] of [["Russia", "RU"], ["France", "FR"], ["United Kingdom", "GB"], ["Germany", "DE"], ["Yemen", "YE"], ["Timor-Leste", "TL"], ["Vietnam", "VN"]]) {
    assert.deepEqual(readClaim(`${name} earthquake`).countries, [code], name);
    assert.equal(searchDocs(index, name, [], NOW).results[0].id, `cop:country:${code}`, name);
  }
  for (const old of ["SU", "FX", "UK", "ZR", "DD", "TP"]) assert.equal(knownCountry(old), false, `${old} (${countryName(old)})`);
});

test("an item is listed for its subject and place even when it shares no word, and says so", () => {
  const out = ask([FI], "GPS was jammed near Finland");
  assert.deepEqual(out.evidence.map((e) => e.id), [FI.id]);
  assert.deepEqual(out.evidence[0].matched_on, { place: true, subject: ["satellite navigation interference"] });
  assert.equal(layer(out, "noisefloor").measures, WATCHES.noisefloor);
});

test("a report at sea near the country counts for it", () => {
  const out = ask([SHIP], "Iran attacked ships");
  assert.deepEqual(out.evidence[0].matched_on.words, ["attack"]);
  assert.equal(layer(out, "wake").matched, 1);
});

test("one shared word without a place is chance", () => {
  assert.equal(ask([SHIP], "a shark attack was filmed on the beach").matched, 0);
  assert.equal(ask([SHIP], "attack in the Strait of Hormuz").matched, 1);
});

test("a layer with nothing says whether it could see the place", () => {
  const blind = ask([FI], "GPS jamming in Chad");
  assert.match(blind.none, /no finding that the claim is false/);
  assert.equal(layer(blind, "noisefloor").data, "blind");
  assert.match(layer(blind, "noisefloor").note, /would go unseen/);
  assert.equal(layer(ask([FI], "GPS jamming in Iran"), "noisefloor").data, "partly blind");
  const stale = ask([], "GPS jamming in Finland", {}, { programs: { ...index.programs, noisefloor: { ...index.programs.noisefloor, state: "stale" } } });
  assert.equal(layer(stale, "noisefloor").data, "stale");
  assert.equal(layer(stale, "noisefloor").result, "nothing found");
  const { noisefloor, ...others } = index.programs; // eslint-disable-line no-unused-vars
  assert.equal(layer(ask([], "GPS jamming in Finland", {}, { programs: others }), "noisefloor").data, "absent");
});

test("forecasts, expired items and items outside the dates are counted and not listed", () => {
  const out = ask([FI, { ...FI, id: "vis:1", program: "vis", kind: "forecast", title: "GPS weather" }, { ...FI, id: "noisefloor-event-2", valid_until: "2026-10-01T00:00:00Z" },
    { ...FI, id: "noisefloor-event-3", data_as_of: "2026-10-01T00:00:00Z" }], "GPS jamming in Finland", { since: "2026-10-25" });
  assert.deepEqual(out.evidence.map((e) => e.id), [FI.id]);
  const { note, ...left } = out.left_out;
  assert.deepEqual(left, { forecasts: 1, expired: 1, outside_dates: 1 });
  assert.match(note, /a forecast is no evidence/);
});

test("a claim whose matches are all left out is not told that nothing matches", () => {
  const old = { ...FI, data_as_of: "2026-10-01T00:00:00Z" };
  const dated = ask([old, { ...old, id: "noisefloor-event-2" }], "GPS jamming in Finland", { since: "2026-10-25" });
  assert.equal(dated.matched, 0);
  assert.equal(dated.none, "Nothing is listed, but the claim matches 2 items outside the dates: see left_out. That is no finding that the claim is false.");
  assert.equal(layer(dated, "noisefloor").result, "matches left out");
  assert.match(layer(dated, "noisefloor").note, /matches that are not listed: 2 items outside the dates\./);
  const mixed = ask([old, { ...FI, id: "vis:1", program: "vis", kind: "forecast", title: "GPS weather" }, { ...FI, id: "noisefloor-event-3", valid_until: "2026-10-01T00:00:00Z" }],
    "GPS jamming in Finland", { since: "2026-10-25" });
  assert.match(mixed.none, /matches 1 item outside the dates, 1 forecast and 1 expired item: see left_out/);
  const spill = { ...old, id: "noisefloor-milair-1", title: "Aircraft count" };
  assert.match(layer(ask([spill], "GPS jamming in Finland", { since: "2026-10-25" }), "noisefloor").note, /for the place are all outside the dates/);
  const none = ask([], "GPS jamming in Finland", { since: "2026-10-25" });
  assert.match(none.none, /^No current item shares/);
  assert.equal(layer(none, "noisefloor").result, "nothing found");
  assert.match(layer(none, "noisefloor").note, /no current item for the place/);
});

test("an item that gives only its day covers the whole day", () => {
  const dayItem = { ...FI, data_as_of: "2026-10-30T00:00:00Z", data_as_of_precision: "day" };
  assert.equal(ask([dayItem], "GPS jamming in Finland", { since: "2026-10-30T18:00:00Z" }).matched, 1);
  assert.equal(ask([dayItem], "GPS jamming in Finland", { since: "2026-10-31" }).matched, 0);
  assert.equal(ask([dayItem], "GPS jamming in Finland", { until: "2026-10-29" }).matched, 0);
  assert.match(ask([dayItem], "GPS jamming in Finland", { until: "2026-10-20" }).past_note, /history/);
});

test("bad input is refused with what to do", () => {
  for (const [claim, extra] of [["it was over", {}], ["GPS jamming", { country: "UK" }], ["GPS jamming", { since: "last week" }], ["GPS jamming", { since: "2026-10-30", until: "2026-10-01" }]]) {
    assert.throws(() => ask([FI], claim, extra), ToolError, claim);
  }
});

test("no program crowds out the others, and the lists stop at their limits", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ ...SHIP, id: `wake:ukmto:${i}` }));
  const out = ask([...many, { ...FI, countries: ["IR"] }], "Iran jammed GPS and attacked ships in Hormuz");
  assert.equal(out.evidence.filter((e) => e.program === "wake").length, PER_PROGRAM.brief);
  assert.ok(out.evidence.some((e) => e.program === "noisefloor"));
  assert.equal(out.matched, 41);
  assert.ok(LISTED.brief < LISTED.full);
});

test("the result never judges the claim", async () => {
  const out = await withPublishers(index, claimEvidence(index, { claim: "The internet went down in Tunisia" }, NOW), (n) => data.shard(n));
  assert.ok(out.evidence.length && out.evidence.every((e) => Array.isArray(e.publishers)));
  assert.ok(out.evidence.some((e) => e.program === "blackout" && e.publishers.length));
  assert.match(out.note, /not support for it/);
  assert.doesNotMatch(JSON.stringify(Object.keys(out).concat(...out.evidence.map(Object.keys), ...out.layers.map(Object.keys))), /verdict|score|probab|likel|support|true|false/i);
});

test("every subject names programs that COP describes", () => {
  for (const s of SUBJECTS) for (const p of s.programs) assert.ok(WATCHES[p], `${s.name}: ${p}`);
});
