// Bring your own warning problem (site/interests.html, site/interests-match.js): the example file parses, a broken
// file says why, matching a fixture snapshot gives the expected groups, and the page sends nothing anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseInterests, matchInterests, busItems, safeLink } from "../site/interests-match.js";

const site = (f) => readFileSync(new URL(`../site/${f}`, import.meta.url), "utf-8");
const EXAMPLE = site("interests-example.json");
const PROGRAMS = ["watchfloor", "context", "noisefloor", "cordon", "blackout", "wake", "elements", "vigil"];

const pt = (lon, lat) => ({ type: "Point", coordinates: [lon, lat] });
const feat = (props, geometry = null) => ({ type: "Feature", geometry, properties: props });
const SNAP = {
  type: "FeatureCollection",
  generated_at: "2026-12-24T04:00:00Z",
  features: [
    feat({ id: "wf-tw", program: "watchfloor", tier: "routine", countries: ["TW"], title: "Taiwan Strait: news attention 0.9x normal", data_as_of: "2026-12-23T00:00:00Z" }),
    feat({ id: "cx-tw", program: "context", tier: "anomaly", countries: ["TW"], title: "Taiwan Strait: holding", data_as_of: "2026-12-24T00:00:00Z" }),
    feat({ id: "wf-ua", program: "watchfloor", tier: "anomaly", countries: ["UA"], title: "Ukraine: news attention 2x normal" }),
    feat({ id: "nf-air", program: "noisefloor", tier: "routine", countries: ["CN", "TW"], title: "Military aircraft seen over the Taiwan Strait and approaches" }),
    feat({ id: "nf-roti", program: "noisefloor", tier: "routine", countries: ["TW"], title: "Ground ROTI at Tainan, Taiwan" }),
    feat({ id: "nf-sea", program: "noisefloor", tier: "anomaly", countries: [], title: "GPS interference cell at sea", cop_stale: true }, pt(119.5, 24.0)),
    feat({ id: "nf-far", program: "noisefloor", tier: "anomaly", countries: [], title: "GPS interference cell at sea" }, pt(30, 45)),
    feat({ id: "co-tw", program: "cordon", tier: "routine", countries: ["TW"], title: "Taiwan: Level 1, Exercise Normal Precautions" }),
    feat({ id: "el-q-rout", program: "elements", tier: "routine", countries: ["TW"], title: "M4.1 earthquake, Hualien" }),
    feat({ id: "el-q-anom", program: "elements", tier: "anomaly", countries: ["TW"], title: "M6.2 earthquake, Hualien" }),
    feat({ id: "vg-tw", program: "vigil", tier: "anomaly", countries: ["TW"], title: "Ransomware claim" }),
    feat({ id: "bo-cn", program: "blackout", tier: "anomaly", countries: ["CN"], title: "Outage in China" }),
  ],
};

test("the example file parses with no errors or warnings against COP's programs", () => {
  const { doc, errors, warnings } = parseInterests(EXAMPLE, PROGRAMS);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(doc.interests.length, 6);
  assert.deepEqual(doc.areas["taiwan-strait"], ["TW"]);
});

test("the example names a Watchfloor zone and no customer or organisation", () => {
  const areas = JSON.parse(readFileSync(new URL("../config/areas.json", import.meta.url), "utf-8"));
  const zone = areas.areas.find((a) => a.area === "taiwan");
  const doc = JSON.parse(EXAMPLE);
  assert.deepEqual(doc.areas["taiwan-strait"], zone.countries);
  assert.match(doc.note, /Watchfloor's watch list/);
  assert.doesNotMatch(EXAMPLE, /customer|client|ministry|agency|command/i);
});

test("matching the fixture snapshot gives the expected groups", () => {
  const { doc } = parseInterests(EXAMPLE, PROGRAMS);
  const groups = matchInterests(SNAP, doc);
  const ids = Object.fromEntries(groups.map((g) => [g.id, g.rows.map((r) => r.item.id)]));
  assert.deepEqual(ids, {
    "TS-1": ["cx-tw", "wf-tw"], // Ukraine left out; the unusual item first
    "TS-2": ["nf-air", "nf-sea"], // title words keep ROTI out; the box catches the item at sea; the far one stays out
    "TS-3": ["co-tw"],
    "TS-4": [], // the outage is in China, outside the area and with no place in the box
    "TS-5": [],
    "TS-6": ["el-q-anom"], // the routine quake is left out by tier
  });
  const ts2 = groups.find((g) => g.id === "TS-2");
  assert.equal(ts2.stale, 1);
  assert.equal(ts2.rows.at(-1).stale, true, "a stale item sorts last and is marked");
  assert.deepEqual(ts2.rows[0].areas, ["taiwan-strait"]);
  assert.ok(!groups.some((g) => g.rows.some((r) => r.item.id === "vg-tw")), "a program no interest names never matches");
});

test("a broken file is not run and says why", () => {
  assert.match(parseInterests("{ not json", PROGRAMS).errors[0], /not valid JSON/);
  assert.match(parseInterests("[]", PROGRAMS).errors[0], /one JSON object/);
  assert.match(parseInterests("{}", PROGRAMS).errors.join(" "), /"interests" list/);
  const bad = {
    areas: { a: ["tw"] },
    boxes: { b: [10, 0, 5, 1] },
    interests: [
      { id: "X", programs: ["cordon"], areas: ["nowhere"] },
      { id: "X", programs: ["cordon"] },
      { programs: [] },
      { id: "Y", programs: ["cordon"], tiers: "anomaly", where: [{ path: "a", op: "near", value: 1 }] },
    ],
  };
  const { doc, errors } = parseInterests(JSON.stringify(bad), PROGRAMS);
  assert.equal(doc, null);
  const all = errors.join("\n");
  for (const want of [/Area "a"/, /Box "b"/, /area "nowhere"/, /appears twice/, /Interest 3 needs an "id"/, /needs "programs"/, /"tiers" must be a list/, /"where" needs "path", "op"/]) {
    assert.match(all, want);
  }
});

test("an unknown program is a warning, not an error", () => {
  const { doc, warnings } = parseInterests(JSON.stringify({ areas: { a: ["TW"] }, interests: [{ id: "Z", programs: ["nosuch"] }] }), PROGRAMS);
  assert.ok(doc);
  assert.match(warnings[0], /no program called "nosuch"/);
});

test("bus items carry the geometry beside the properties", () => {
  const items = busItems(SNAP);
  assert.equal(items.length, SNAP.features.length);
  assert.deepEqual(items.find((i) => i.id === "nf-sea")._geometry, pt(119.5, 24.0));
  assert.deepEqual(busItems(null), []);
});

test("only http and https links are drawn", () => {
  assert.equal(safeLink("https://cop.theintelligence.company/"), "https://cop.theintelligence.company/");
  assert.equal(safeLink("javascript:alert(1)"), null);
  assert.equal(safeLink("data:text/html,x"), null);
  assert.equal(safeLink(undefined), null);
});

test("the page reads only this site, keeps the file in the browser and is served with connect-src 'self' alone", () => {
  const js = site("interests.js") + site("interests-match.js");
  assert.doesNotMatch(js, /https?:\/\//, "no outside address in the page's scripts");
  assert.doesNotMatch(js, /localStorage|sessionStorage|sendBeacon|XMLHttpRequest|WebSocket/);
  assert.deepEqual([...js.matchAll(/get(?:JSON|Text)\("([^"]+)"\)/g)].map((m) => m[1]), ["data/today.geojson", "interests-example.json"]);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  const html = site("interests.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)/, "no inline script");
  assert.doesNotMatch(html, /style="/, "no inline style");
  const headers = site("_headers");
  for (const path of ["/interests", "/interests.html"]) {
    const block = headers.split(/\r?\n(?=\S)/).find((b) => b.split(/\r?\n/)[0] === path);
    assert.ok(block, `${path} has its own rule`);
    assert.match(block, /! Content-Security-Policy/);
    const csp = block.match(/Content-Security-Policy: (.+)/)[1];
    assert.match(csp, /connect-src 'self';/);
    assert.doesNotMatch(csp, /openfreemap|https:/);
  }
  assert.match(site("index.html"), /href="interests\.html"/);
});
