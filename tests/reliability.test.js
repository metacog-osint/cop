// The plain reliability label (site/reliability.js): node --test tests/reliability.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { reliability } from "../site/reliability.js";
import { eventState } from "../site/vendor/tic-doctrine.js";

const label = (p, name = "Prog") => reliability(p, eventState(p), name);
const src = (source_type, publisher = "Pub") => ({ publisher, licence: "x", source_type });

test("a claim is an unverified claim, with the contract's word on hover", () => {
  const r = label({ kind: "observation", status_class: "claimed", sources: [src("dataset", "RansomLook")] });
  assert.equal(r.text, "Unverified claim");
  assert.match(r.title, /^Claimed/);
});

test("a claim stays a claim even on a verified ladder step", () => {
  const r = label({ status_class: "claimed", corroboration: { state: "verified", basis: "origins" } });
  assert.equal(r.short, "Unverified claim");
});

test("a measurement by the program's own method says who measured it", () => {
  assert.equal(label({ kind: "observation", status_class: "assessed" }, "Noisefloor").text, "Measured by Noisefloor");
});

test("a reported item names its kind of source and never says confirmed", () => {
  assert.equal(label({ status_class: "reported", sources: [src("official notice", "NGA")] }).text, "Official record: NGA");
  assert.equal(label({ status_class: "reported", sources: [src("official measurement", "USGS")] }).text, "Measured by USGS");
  assert.equal(label({ status_class: "reported", sources: [src("platform transparency report", "Meta")] }).text, "Reported by Meta");
  assert.equal(label({ status_class: "reported", sources: [src("dataset", "The GDELT Project")] }).text, "From data by The GDELT Project");
  // A bare "official" does not say whose record it is.
  assert.equal(label({ status_class: "reported", sources: [src("official", "FAA")] }).text, "Reported by FAA");
  // Market data is not an official record.
  assert.equal(label({ status_class: "reported", sources: [src("official or market data", "IMF")] }).text, "Reported by IMF");
  // A model behind it is not a report.
  assert.equal(label({ status_class: "reported", sources: [src("derived"), src("model")] }).text, "Model output");
  const r = label({ status_class: "reported", sources: [src("official filing", "SEC")] });
  assert.match(r.title, /source type: official filing/);
});

test("the event ladder decides an event report's label", () => {
  assert.equal(label({ status_class: "reported", corroboration: { state: "lead" } }).short, "Unverified report");
  assert.equal(label({ status_class: "reported", corroboration: { state: "confirmed" } }).short, "Checked, one source");
  assert.equal(label({ status_class: "reported", corroboration: { state: "verified", basis: "origins" } }).text,
    "Verified by independent origins");
  assert.equal(label({ status_class: "reported", corroboration: { state: "lead", party_claim: true } }).short,
    "Unverified claim");
});

test("forecasts and judgments are labelled as such; an item with nothing to go on gets no label", () => {
  assert.equal(label({ kind: "forecast", status_class: "assessed" }).short, "Forecast");
  assert.equal(label({ kind: "assessment", status_class: "assessed" }).short, "Judgment");
  assert.equal(label({ kind: "observation" }), null);
});

test("no fixture item is called verified or checked without a ladder step that says so", () => {
  const dir = new URL("./fixtures/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".geojson"))) {
    for (const f of JSON.parse(readFileSync(new URL(name, dir), "utf-8")).features || []) {
      const p = f.properties, r = label(p);
      if (r && /Verified|Checked/.test(r.short)) assert.ok(p.corroboration, `${name}: ${p.id}`);
    }
  }
});
