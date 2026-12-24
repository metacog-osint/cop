// The page's layout rules that can be checked without a browser: what the map keeps clear of the open key
// (site/map-fit.js), the class a place's coverage row shows (site/place-class.js), and the style rules that keep the
// panel's controls inside the panel and the header's freshness line whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keyClearance, widestSpan, picksThatFit, PLAIN_MARGIN, KEY_GAP, MIN_CLEAR_W } from "../site/map-fit.js";
import { placeClass, HELD_NONE } from "../site/place-class.js";

const site = (f) => readFileSync(new URL(`../site/${f}`, import.meta.url), "utf-8");
const PANEL = 436;

test("the fit keeps clear of the open map key", () => {
  // 1366 px wide, the key's left edge at 1112: everything from there to the edge, plus a gap
  assert.equal(keyClearance(1112, true, 1366, PANEL), 1366 - 1112 + KEY_GAP);
  assert.ok(1366 - PANEL - keyClearance(1112, true, 1366, PANEL) >= MIN_CLEAR_W);
});

test("a folded key, or one not laid out, takes only the plain margin", () => {
  assert.equal(keyClearance(1112, false, 1366, PANEL), PLAIN_MARGIN);
  assert.equal(keyClearance(0, true, 1366, PANEL), PLAIN_MARGIN);
  assert.equal(keyClearance(1400, true, 1366, PANEL), PLAIN_MARGIN);
});

test("a window too narrow for the panel and the key keeps the panel clear and still fits", () => {
  const width = 900, keyLeft = width - 254;
  assert.equal(keyClearance(keyLeft, true, width, PANEL), PLAIN_MARGIN);
  assert.ok(width - PANEL - PLAIN_MARGIN > 0, "the fit is given room, or the map does not move at all");
});

test("the page takes its padding from that rule", () => {
  const js = site("cop.js");
  assert.match(js, /import \{ keyClearance, widestSpan, picksThatFit \} from "\.\/map-fit\.js";/);
  assert.match(js, /right: keyClearance\(key\.getBoundingClientRect\(\)\.left, !!\(d && d\.open\), window\.innerWidth, PANEL_W \+ 24\)/);
  assert.doesNotMatch(js, /: \{ top: 40, right: 40, bottom: 40, left: PANEL_W \+ 24 \}/);
});

test("the opening view takes the picks the map can show, in pick order", () => {
  // Pakistan, the Gulf, Hawaii, Oman, Paraguay: 223 degrees from end to end
  const picks = [[68.5, 29.3], [52.7, 27.3], [-155.3, 19.4], [57.3, 22.1], [-60.1, -21.7]];
  // a phone: 315 clear pixels of a map 756 tall shows about 140 degrees, so Hawaii is left out and the rest fit
  const phone = widestSpan(375 - 60, 756);
  assert.ok(phone > 128.6 && phone < 150, String(phone));
  assert.deepEqual(picksThatFit(picks, phone), [picks[0], picks[1], picks[3], picks[4]]);
  // a desktop window between the panel and the open key holds all five
  const desk = widestSpan(1366 - 436 - 278, 678);
  assert.ok(desk > 223, String(desk));
  assert.deepEqual(picksThatFit(picks, desk), picks);
  // the first pick is kept whatever the room; no room known means no limit
  assert.deepEqual(picksThatFit(picks, 0), [picks[0]]);
  assert.equal(widestSpan(0, 700), 360);
  assert.equal(widestSpan(5000, 700), 360);
  assert.deepEqual(picksThatFit([], 100), []);
});

test("the page fits those picks", () => {
  const js = site("cop.js");
  assert.match(js, /picksThatFit\(pts, widestSpan\(box\.width - pad\.left - pad\.right, box\.height\)\)/);
  assert.match(js, /map\.fitBounds\(b, \{ padding: pad, maxZoom: 4, duration: 0 \}\)/);
});

test("a place whose programs were read and hold nothing now does not read Not monitored", () => {
  const row = (layers, extra = {}) => ({ independent: 0, set_aside: [], not_counted: [], layers, ...extra });
  const none = { class: "none", independent: 0, set_aside: 0, not_counted: 0 };
  assert.deepEqual(placeClass(row({ blackout: { ...none, state: "fresh" } })), { id: "none", label: HELD_NONE });
  assert.equal(placeClass(row({ blackout: { ...none, state: "late" } })).label, HELD_NONE);
  // not read on time, or no layer block at all: the kit's own label stands
  assert.equal(placeClass(row({ blackout: { ...none, state: "stale" } })).label, "Not monitored");
  assert.equal(placeClass(row({ blackout: { ...none, state: "missing" } })).label, "Not monitored");
  assert.equal(placeClass(row(undefined)).label, "Not monitored");
  // every other class is the kit's
  assert.equal(placeClass(row({ blackout: { state: "fresh" } }, { independent: 2 })).id, "few");
  assert.equal(placeClass(row({ vis: { state: "fresh" } }, { not_counted: [{ id: "model" }] })).id, "no_independent");
  assert.notEqual(HELD_NONE, "Not monitored");
});

test("the places page uses that class in the table and on a place's own page, and explains it", () => {
  const js = site("place.js");
  assert.equal((js.match(/placeClass\(r(ow)?\)\.label/g) || []).length, 2);
  assert.doesNotMatch(js, /text: coverageClass\(r(ow)?\)\.label/);
  assert.match(js, /\$\{HELD_NONE\}: the same count of none/);
  assert.match(js, /It is not a count of events/);
});

test("the panel's controls cannot grow wider than the panel", () => {
  const css = site("cop.css");
  assert.match(css, /\.controls \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\.tag-pick select \{ flex: 1 1 auto; min-width: 0;/);
});

test("the filters and the method paragraph fold, and findings come before the method (D8-UX-COP-3)", () => {
  const html = site("index.html");
  const fold = html.indexOf('<details class="filters" id="filters">');
  assert.ok(fold > 0, "the filters sit in a closed <details>");
  assert.doesNotMatch(html, /<details class="filters" id="filters" open/);
  for (const id of ["presets", "theatres", "show-routine", "tag-filter"]) {
    const at = html.indexOf(`id="${id}"`);
    assert.ok(at > fold && at < html.indexOf("</details>", fold), `${id} is inside the fold`);
  }
  const problems = html.indexOf('id="direction-problems"');
  const method = html.indexOf('<details class="method" id="direction-method">');
  assert.ok(problems > 0 && method > problems, "the movement list comes before the folded method paragraph");
  assert.ok(html.indexOf('id="direction-note"') > method, "the method paragraph is folded, not dropped");
  const js = site("cop.js");
  assert.match(js, /\$\("filters-on"\)\.textContent = filtersOn\(\);/);
  assert.match(js, /": all findings"/);
});

test("the Places tables show ten rows and a Show all button, and coverage draws its groups as a bar (D8-UX-COP-6)", () => {
  const js = site("place.js");
  assert.match(js, /function foldRows\(trs\) \{/);
  assert.match(js, /tr\.hidden = !all && i >= SHOWN;/);
  assert.equal((js.match(/= foldRows\(cov\.places\.map/g) || []).length, 2, "both coverage tables fold");
  assert.match(js, /const SHOWN = 10;/);
  assert.match(js, /h\("meter", \{ class: "pl-bar"/);
  assert.match(site("place.css"), /\.pl-bar \{/);
});

test("the tag filter sits under Advanced with what it is, and terms are glossed where they stand (D8-UX-COP-4)", () => {
  const html = site("index.html");
  const adv = html.indexOf('<details class="advanced" id="advanced">');
  assert.ok(adv > html.indexOf('<details class="filters" id="filters">'), "Advanced is inside the filters fold");
  const tag = html.indexOf('id="tag-filter"');
  assert.ok(tag > adv && tag < html.indexOf("</details>", adv), "the tag filter is inside Advanced");
  assert.match(html.slice(adv, html.indexOf("</details>", adv)), /the number is how many\s+items carry it today/);
  const js = site("cop.js");
  assert.match(js, /\$\{v\.count === 1 \? "item" : "items"\}/);
  assert.match(js, /filed under \$\{tagLabel\(state\.tag\)\}/);
  assert.equal((js.match(/h\("span", \{ class: "gloss", text: `\(\$\{LANE_GLOSS\}\) ` \}\)/g) || []).length, 2,
    "the lane record is glossed on the panel and on the card");
  const zRe = new RegExp(js.match(/\{ re: \/(.+?)\/, term: "z"/)[1]);
  for (const s of ["(z 3.4)", "(z +3.4 vs", "(z -0.3)", "(z −1.1)"]) assert.ok(zRe.test(s), s);
  assert.ok(!zRe.test("Zagreb 3"));
});

test("the header's freshness line wraps between its parts before it is cut", () => {
  const css = site("cop.css");
  const rule = css.match(/\n\.bar-times \{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /white-space: nowrap|text-overflow: ellipsis/);
  assert.match(rule, /-webkit-line-clamp: 2/);
  assert.match(css, /\n\.bar-times \.bt \{ white-space: nowrap; \}/);
});
