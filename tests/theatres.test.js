// Theatres (site/theatres.js): a box and a country list narrow the lists; no theatre keeps everything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inTheatre } from "../site/theatres.js";

const CONFIG = JSON.parse(readFileSync(new URL("../config/programs.json", import.meta.url), "utf-8"));
const gulf = CONFIG.theatres.gulf;

test("no theatre keeps every item", () => {
  assert.equal(inTheatre(undefined, {}, null), true);
});
test("an item with a place counts when the place is in the box", () => {
  assert.equal(inTheatre(gulf, {}, [56.3, 26.5]), true);
  assert.equal(inTheatre(gulf, {}, [30, 50]), false);
});
test("a country-level or placeless item counts only by country", () => {
  assert.equal(inTheatre(gulf, { precision_class: "country", countries: ["IR"] }, [0, 0]), true);
  assert.equal(inTheatre(gulf, { precision_class: "country", countries: ["FR"] }, [56, 26]), false);
  assert.equal(inTheatre(gulf, { countries: ["FR"] }, null), false);
});
test("a longitude past 180 wraps back before the box test", () => {
  assert.equal(inTheatre(gulf, {}, [56.3 + 360, 26.5]), true);
});
test("every theatre has a label, a box in order, countries and a direction area", () => {
  const areas = JSON.parse(readFileSync(new URL("../config/areas.json", import.meta.url), "utf-8"));
  const known = new Set([...areas.problems, ...areas.areas].map((a) => a.area));
  for (const t of Object.values(CONFIG.theatres)) {
    assert.ok(t.label && t.countries.length && known.has(t.area));
    const [w, s, e, n] = t.bounds;
    assert.ok(w < e && s < n);
  }
});
