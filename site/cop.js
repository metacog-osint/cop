// COP v0: the common operational picture. Reads the snapshot that tools/snapshot.py builds (data/*.json), draws each
// program's findings on a muted base map, lists today's picks and shows every feed's health.
// Rules kept here: measurements are never called warnings, and forecasts are always labelled forecasts; claims draw hollow; grey means no current data; feed text
// is always inserted as text; no inline styles (CSP), colours come from config through MapLibre paint or the CSSOM.
// Since 15 Nov 2026: warnings are listed first, as their program's own judgment, and are never picks; an item past
// its own valid_until no longer stands out; one click handler opens the top mark under the cursor and lists the
// rest; and the sentences that count or describe findings are written from the snapshot, not fixed in the page.
import * as ml from "./vendor/maplibre-gl/maplibre-gl.mjs";
import { judgmentChips, asOfDateLabel, eventState } from "./vendor/tic-doctrine.js";
import { embedSnippet } from "./vendor/tic-doctrine.js";
import { withCountryNames, countryName, fragilityHref } from "./country-names.js";
import * as shareCard from "./share-card.js";
import { orderPicks, risingNote } from "./pick-order.js";
import { keyClearance, widestSpan, picksThatFit } from "./map-fit.js";
import { inTheatre } from "./theatres.js";
import { sparkline } from "./sparkline.js";
import { tagLines, tagString, hasTag, tagChoices, sameTopic, TAG_NOTE, SAME_TOPIC_NOTE, TAG_LABEL } from "./tags.js";
import { reliability } from "./reliability.js";

const T = window.TicTime;
const $ = (id) => document.getElementById(id);
const dark = matchMedia("(prefers-color-scheme: dark)");
const phone = matchMedia("(max-width: 820px)");

const STATUS = {
  assessed: "Assessed: by the program's own method",
  reported: "Reported: by an independent outlet or agency",
  claimed: "Claimed: one party or one source (drawn hollow)",
};
const PRECISION = {
  point: "Exact place, to about 1 km", approximate: "Approximate place, within about 10 to 50 km",
  area: "An area or grid cell", admin1: "Province or state only", country: "Country-level, not an exact spot",
  none: "No place",
};
const STATE_WORD = { fresh: "Fresh", late: "Late", stale: "No current data" };

// ---------------------------------------------------------------- small DOM helpers (text only, never HTML)
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
const timeEl = (iso, kind = "datetime") => (iso ? h("time", { datetime: iso, "data-tic": kind }, iso) : h("span", { text: "unknown" }));
// An item's data time. A source that gives no time (data_as_of_precision "day" or "month", kit 0.5.6) is shown as
// its date or month, read in UTC and without data-tic, so the viewer's zone never moves it to the evening before.
const asOfEl = (p, kind = "datetime") => {
  const label = asOfDateLabel(p);
  return label ? h("time", { datetime: p.data_as_of, title: "The source gives no time of day" }, label) : timeEl(p.data_as_of, kind);
};
const renderTimes = (root) => { if (T) T.renderAll(root || document); };

// ---------------------------------------------------------------- data
async function getJSON(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
// The kit's words for the framework tags (site/vendor/vocab/). Without them the card shows each tag's own key.
const vocabP = Promise.all(["vendor/vocab/frameworks.json", "vendor/vocab/infrastructure.json"].map(getJSON))
  .then(([frameworks, infrastructure]) => ({ frameworks, infrastructure })).catch(() => null);
let today, picksDoc, health, countries;
try {
  [today, picksDoc, health, countries] = await Promise.all(
    ["data/today.geojson", "data/picks.json", "data/health.json", "data/countries-today.geojson"].map(getJSON));
} catch (err) {
  $("bar-times").textContent = "Today's picture could not be loaded. Try again in a few minutes.";
  throw err;
}
// Outage triage is COP's own join, built after the snapshot. The picture stands without it, so a miss is not an error.
let triage = null;
try { triage = await getJSON("data/triage.json"); } catch { triage = null; }
// The three-signal join (published since 15 Nov 2026), built after triage. The picture stands without it too.
let threeSignal = null;
try { threeSignal = await getJSON("data/three-signal.json"); } catch { threeSignal = null; }
// The Hormuz weekly stream (join 0.3). Without the file the page leaves the section out.
let hormuzStream = null;
try { hormuzStream = await getJSON("data/hormuz-stream.json"); } catch { hormuzStream = null; }
// Direction of concern (21 Nov 2026), read from COP's memory. The picture stands without it too.
let direction = null;
try { direction = await getJSON("data/direction.json"); } catch { direction = null; }
// Lane records: each lane's counts, from the locked lane log. The picture stands without them too.
let lanes = null;
try { lanes = await getJSON("data/lanes.json"); } catch { lanes = null; }
// Space weather (tools/swx.py): the status the build writes from Noisefloor's one file for the suite. A build from
// before that file has none, and the page then shows no space weather line at all.
let swx = null;
try { swx = await getJSON("data/swx.json"); } catch { swx = null; }
// The lane an item belongs to (mirrors tools/lane_log.py lane_for): prefix lanes before a program's catch-all.
function laneFor(program, id) {
  for (const lane of (lanes && lanes.lanes) || []) {
    const m = lane.match;
    if (!m || m.program !== program) continue;
    if (m.id_prefixes && !m.id_prefixes.some((x) => String(id).startsWith(x))) continue;
    return lane;
  }
  return null;
}
// "Lane record" is COP's name for one kind of item's own counts (scoring.html#lanes); the gloss stands beside it, not only on hover.
const LANE_GLOSS = "the count so far for this kind of item: how many were flagged and, once scored, how many a second source confirmed";
const laneById = (id) => ((lanes && lanes.lanes) || []).find((x) => x.id === id) || null;
// One record line, counts only. A lane record describes how a measurement has behaved; it is never a warning.
function laneNote(lane, withReplay = true) {
  if (!lane) return null;
  return h("p", { class: "note lane-line" }, h("strong", { text: "Lane record. ", title: LANE_GLOSS }), h("span", { class: "gloss", text: `(${LANE_GLOSS}) ` }), lane.text,
    lane.scored_elsewhere ? [" ", h("a", { href: lane.scored_elsewhere.record }, lane.scored_elsewhere.label), "."] : null,
    withReplay && lane.replay ? ` ${lane.replay.text} Credit: ${lane.replay.attribution}.` : null,
    ` ${lanes.not_a_warning} `, h("a", { href: "scoring.html#lanes" }, "How lanes are counted"));
}
const CFG = health.config;
const PROGS = {};
for (const p of CFG.programs) PROGS[p.id] = { ...p };
for (const hp of health.programs) Object.assign(PROGS[hp.id], { state: hp.state, health: hp });
// A bare country code in a program's title or summary ("Elpro GmbH (DE)") reads as the country's name, for the
// item's own countries only (country-names.js). Shown text only: ids, links and the data files are unchanged.
for (const f of today.features) {
  const p = f.properties;
  p.title = withCountryNames(p.title, p.countries);
  p.summary = withCountryNames(p.summary, p.countries);
}
const BY_ID = new Map(today.features.map((f) => [f.properties.id, f]));
// A join's row (triage, for example) names its countries, or is an item of the picture that does.
const rowTitle = (row) => withCountryNames(row.title, row.countries || (BY_ID.get(row.id) || { properties: {} }).properties.countries);
// A pick in a place read as Rising is listed first and says so (pick-order.js); numbers follow the order shown.
const PICKS = orderPicks(picksDoc.picks, direction);
const PICK_OF = new Map(PICKS.map((p) => [p.id, p]));
// Watchfloor and Context both read GDELT, so COP counts them as one voice per zone (15 Nov 2026): a pick of that voice
// carries every reading of it in `readings` (its own first), each still its own program's item. READING_OF maps the
// other readings to their pick, so the panel lists them on the pick's row, not again under Also watching.
const READING_OF = new Map(PICKS.flatMap((p) => (p.readings || []).filter((r) => r.id !== p.id).map((r) => [r.id, p])));
const TIER_WORD = { anomaly: "unusual", routine: "ordinary", warning: "warning" };
// Hover text for the "How often anyway" lines: the analyst term and what it means.
const BASE_RATE = "Base rate: how often this reading turns up anyway, whatever the cause";
const otherReadings = (pick) => (pick && pick.readings ? pick.readings.filter((r) => r.id !== pick.id && BY_ID.has(r.id)) : []);
const readingText = (r) => `${PROGS[r.program] ? PROGS[r.program].name : r.program}, ${TIER_WORD[r.tier] || r.tier}`
  + (r.stale ? ", no current data" : "");
// An item past its own valid_until has expired. Read once, as the page loads: the snapshot is up to two hours old by
// then, and an item can run out between builds (a forecast for a day that has ended, a warning that was cancelled).
const LOADED = Date.now();
for (const f of today.features) {
  const until = typeof f.properties.valid_until === "string" ? Date.parse(f.properties.valid_until) : NaN;
  f.properties.cop_expired = until < LOADED;  // no valid_until, or one that cannot be read, is not expired
  f.properties.cop_tags = tagString(f.properties);  // ",pmesii_pt:political,ncf:provide_pnt,": the map keeps flat values
}
const VOCAB = await vocabP;
const TAG_CHOICES = tagChoices(today.features, VOCAB);
const TAG_KEYS = new Set(TAG_CHOICES.flatMap((g) => g.values.map((v) => v.key)));

const THEATRES = CFG.theatres || {};
const state = { preset: "all", theatre: "", tag: null, routine: false, selected: null, showAllAlso: false, showAllOff: false, showAllWarn: false,
  here: null, hereAll: false };
readHash();

// ---------------------------------------------------------------- colours
function colours(pid, stale) {
  const c = stale ? CFG.stale_color : PROGS[pid].color;
  return { fill: c.fill, line: dark.matches ? c.outline_dark : c.outline_light };
}
function colourExpr(kind) {
  const m = ["match", ["get", "cop_program"]];
  for (const p of CFG.programs) m.push(p.id, colours(p.id, false)[kind]);
  m.push("#888888");
  return ["case", ["==", ["get", "cop_stale"], true], colours(null, true)[kind], m];
}
function dotFor(pid, props = {}) {
  const d = h("span", { class: "dot" + (props.status_class === "claimed" ? " hollow" : "") + (props.cop_stale ? " stale" : ""), "aria-hidden": "true" });
  const c = colours(pid, false);
  d.style.background = c.fill;
  d.style.borderColor = c.fill;
  return d;
}

// ---------------------------------------------------------------- filters
const presetProgram = (pid) => state.preset === "all" || PROGS[pid].preset === state.preset;
// One framework tag chosen under "Filed under" narrows the view further: only items that carry it.
const tagOk = (p) => hasTag(p, state.tag);
// A theatre (Gulf, Ukraine) narrows the lists to its box and countries, and flies the map there.
const theatreOk = (f) => inTheatre(THEATRES[state.theatre], f.properties, f.geometry ? placeOf(f) : null);
function flyToTheatre() {
  const t = THEATRES[state.theatre];
  if (!t || map.noMap) return;
  const [w, s, e, n] = t.bounds;
  map.fitBounds([[w, s], [e, n]], { padding: padding(), duration: 600 });
}
function setTheatre(k) {
  state.theatre = k; state.showAllAlso = state.showAllOff = state.showAllWarn = false;
  renderPanel(); renderDirection(); drawPins(); updateTitle();
  if (k) flyToTheatre();
  writeHash();
}
const visibleProgram = presetProgram;
// Standing notices are routine by nature: show them whenever their own preset is chosen.
const routineShown = (pid) => state.routine || (state.preset !== "all" && PROGS[pid].routine_in_preset && visibleProgram(pid));
// Shown in every view: measured anomalies, and warnings (Vis's Amber or Red forecasts, Blackout's judged shutdowns
// and cable-corridor outages), until they expire. An expired item shows only where routine items show, drawn as one.
const STANDS_OUT = ["anomaly", "warning"];
const standsOut = (p) => STANDS_OUT.includes(p.tier) && !p.cop_expired;
const NOT_EXPIRED = ["!=", ["get", "cop_expired"], true];  // the same test for the map, which filters its own copy
const OUT = ["all", ["in", ["get", "tier"], ["literal", STANDS_OUT]], NOT_EXPIRED];
// A program's items tagged for another preset (config also_in, cop_also ",spectrum,") show there too, routine or not.
const alsoHere = (p) => state.preset !== "all" && typeof p.cop_also === "string" && p.cop_also.includes(`,${state.preset},`);
const visibleItem = (p) => ((visibleProgram(p.cop_program) && (standsOut(p) || routineShown(p.cop_program)))
  || alsoHere(p)) && tagOk(p);
function baseFilter() {
  const ids = CFG.programs.filter((p) => visibleProgram(p.id)).map((p) => p.id);
  const f = ["all", ["in", ["get", "cop_program"], ["literal", ids]]];
  if (!state.routine) {
    const keep = CFG.programs.filter((p) => routineShown(p.id)).map((p) => p.id);
    f.push(["any", OUT, ["in", ["get", "cop_program"], ["literal", keep]]]);
  }
  const view = state.preset === "all" ? f : ["any", f, ["in", `,${state.preset},`, ["coalesce", ["get", "cop_also"], ""]]];
  return state.tag ? ["all", view, ["in", `,${state.tag},`, ["coalesce", ["get", "cop_tags"], ""]]] : view;
}
const POLY = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const POINT = ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]];
// Lines: tracklines in NGA warnings (cable routes, ice limits, cleared tracks), drawn solid whatever area_style says.
const LINE = ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString"]]];
const haloIds = CFG.programs.filter((p) => p.country_mark === "halo").map((p) => p.id);   // ring the label point
const fillIds = CFG.programs.filter((p) => (p.country_mark || "fill") === "fill").map((p) => p.id);  // shade the country
const dashIds = CFG.programs.filter((p) => p.area_style === "dashed").map((p) => p.id);   // legal or admin areas
const IS_HALO = ["all", ["in", ["get", "cop_program"], ["literal", haloIds]], ["==", ["get", "precision_class"], "country"]];
const IS_DASHED = ["in", ["get", "cop_program"], ["literal", dashIds]];

function countryFills() {
  const shapes = new Map(countries.features.map((f) => [f.properties.cc, f.geometry]));
  const out = new Map();
  for (const f of today.features) {
    const p = f.properties;
    if (p.precision_class !== "country" || !fillIds.includes(p.cop_program) || !visibleItem(p)) continue;
    for (const cc of p.countries || []) {
      const key = `${cc}|${p.cop_program}`;
      const prev = out.get(key);
      if (!shapes.has(cc) || (prev && standsOut(prev.properties))) continue;  // a standing-out item keeps the country
      out.set(key, { type: "Feature", geometry: shapes.get(cc), properties: {
        id: p.id, cop_program: p.cop_program, cop_stale: p.cop_stale, tier: p.tier, status_class: p.status_class,
        cop_expired: p.cop_expired, cc } });
    }
  }
  return { type: "FeatureCollection", features: [...out.values()] };
}

// ---------------------------------------------------------------- map
// Base map: Natural Earth land from this site at world zoom (OpenFreeMap's world tiles run to about 1.5 MB each,
// which left the map blank for seconds), OpenFreeMap's vector map once zoomed in past DETAIL_ZOOM. If OpenFreeMap
// can't be reached, the Natural Earth land carries every zoom and a note says so.
const PANEL_W = 412;
const DETAIL_ZOOM = 3.5;
// The land only shows below DETAIL_ZOOM, so the worker never needs to tile it past zoom 5.
const worldSource = () => ({ type: "geojson", data: new URL("data/world.geojson", location.href).href, maxzoom: 5, tolerance: 1 });
const worldLayers = (b, maxzoom) => [
  { id: "cop-land", type: "fill", source: "cop_world", ...(maxzoom ? { maxzoom } : {}), paint: { "fill-color": b.land } },
  { id: "cop-borders", type: "line", source: "cop_world", ...(maxzoom ? { maxzoom } : {}),
    paint: { "line-color": dark.matches ? "#3A3F46" : "#B9BEC2", "line-width": 0.6 } },
];
function fallbackStyle() {
  const b = dark.matches ? CFG.basemaps.dark : CFG.basemaps.light;
  return { version: 8, sources: { cop_world: worldSource() },
    layers: [{ id: "bg", type: "background", paint: { "background-color": b.water } }, ...worldLayers(b)] };
}
async function buildStyle() {
  const b = dark.matches ? CFG.basemaps.dark : CFG.basemaps.light;
  let s;
  try { s = await getJSON(b.style); } catch { return { style: fallbackStyle(), fellBack: true }; }
  s.layers = s.layers.filter((l) => l.source !== "ne2_shaded");  // no shaded relief: the base stays muted
  delete s.sources.ne2_shaded;
  for (const l of s.layers) {
    if (l.type === "background") {
      l.paint = { ...l.paint, "background-color": ["step", ["zoom"], b.water, DETAIL_ZOOM, (l.paint && l.paint["background-color"]) || b.land] };
    } else if (l.source) {
      l.minzoom = Math.max(l.minzoom || 0, DETAIL_ZOOM);
    }
  }
  s.sources.cop_world = worldSource();
  s.layers.splice(s.layers.findIndex((l) => l.type === "background") + 1, 0, ...worldLayers(b, DETAIL_ZOOM));
  return { style: s, fellBack: false };
}
let fellBack = false;
async function applyStyle(target) {
  const { style, fellBack: fb } = await buildStyle();
  fellBack = fb;
  document.querySelectorAll(".fallback-note").forEach((e) => e.remove());
  if (fb) document.querySelector(".app").append(h("p", { class: "fallback-note", text: "Detailed base map unavailable: showing outline land." }));
  if (target) target.setStyle(style);
  return style;
}
// Without WebGL MapLibre throws here, and a throw at the top level stopped the whole script, so the panel stayed on
// "Loading today's picture…". On failure the page gets a stand-in map that draws nothing, and the panel, list and
// cards carry on, with a note where the map would be.
function noMap(err) {
  console.warn("COP map could not start:", err);
  document.querySelector(".app").append(h("p", { class: "map-off", role: "status",
    text: "The map could not start in this browser (it needs WebGL). The panel and the list still work." }));
  const self = { noMap: true, touchZoomRotate: { disableRotation() {} } };
  for (const k of ["addControl", "addSource", "addLayer", "setFilter", "setStyle", "on", "once", "jumpTo", "easeTo", "fitBounds"]) self[k] = () => self;
  return Object.assign(self, { getSource: () => undefined, getLayer: () => undefined, loaded: () => false,
    queryRenderedFeatures: () => [], getCanvas: () => ({ style: {} }), getZoom: () => 1.4, getCenter: () => ({ lat: 25, lng: 20 }) });
}
const map = await (async () => {
  try {
    return new ml.Map({
      container: "map", style: await applyStyle(null), center: [20, 25], zoom: 1.4, dragRotate: false, pitchWithRotate: false,
      attributionControl: { compact: true, customAttribution: `Findings: ${CFG.programs.map((p) => p.name).join(", ")} (credits under Sources) · Land: Natural Earth` },
    });
  } catch (err) { return noMap(err); }
})();
map.touchZoomRotate.disableRotation();
// Time to the first fully drawn map, for checking load speed (readable in the console as copReadyMs).
map.once("idle", () => { window.copReadyMs = Math.round(performance.now()); });
map.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-right");
map.on("style.load", () => addLayers());
dark.addEventListener("change", () => { applyStyle(map); renderLegend(); renderPanel(); });

// The map gets only what it draws from; cards read the full item from BY_ID. Keeps the worker's work small.
// A GeometryCollection (an NGA warning with both an area and a trackline) becomes one feature per part, each with
// the item's id, so every part is filtered, drawn and clicked as its own geometry type.
const MAP_KEYS = ["id", "cop_program", "cop_stale", "tier", "status_class", "precision_class", "cop_also", "cop_expired", "cop_tags"];
const parts = (g) => (g && g.type === "GeometryCollection" ? (g.geometries || []).flatMap(parts) : g ? [g] : []);
const MAP_ITEMS = { type: "FeatureCollection", features: today.features.flatMap((f) => parts(f.geometry).map((g) => ({
  type: "Feature", geometry: g, properties: Object.fromEntries(MAP_KEYS.map((k) => [k, f.properties[k]])) }))) };
function addLayers() {
  map.addSource("items", { type: "geojson", data: MAP_ITEMS, maxzoom: 10 });
  map.addSource("countryfills", { type: "geojson", data: countryFills(), maxzoom: 6 });
  const claimed = ["==", ["get", "status_class"], "claimed"];
  // Every item that stands out (an anomaly or a warning, until it expires) draws at the larger size; warnings drew at
  // routine size until 15 Nov 2026. An expired one draws as routine.
  const strong = OUT;
  map.addLayer({ id: "cf-fill", type: "fill", source: "countryfills",
    paint: { "fill-color": colourExpr("fill"), "fill-opacity": ["case", strong, 0.2, 0.09] } });
  map.addLayer({ id: "cf-line", type: "line", source: "countryfills",
    paint: { "line-color": colourExpr("line"), "line-width": 1.3, "line-dasharray": [3, 2] } });
  map.addLayer({ id: "cells-fill", type: "fill", source: "items", filter: ["all", baseFilter(), POLY],
    paint: { "fill-color": colourExpr("fill"), "fill-opacity": ["case", claimed, 0.08, IS_DASHED, 0.12, strong, 0.55, 0.22] } });
  map.addLayer({ id: "cells-line", type: "line", source: "items", filter: ["all", baseFilter(), POLY, ["!", IS_DASHED]],
    paint: { "line-color": ["case", claimed, colourExpr("fill"), colourExpr("line")], "line-width": ["case", claimed, 2, 1.3] } });
  map.addLayer({ id: "areas-line", type: "line", source: "items", filter: ["all", baseFilter(), POLY, IS_DASHED],
    paint: { "line-color": colourExpr("line"), "line-width": 1.5, "line-dasharray": [4, 2] } });
  // Lines: a casing in the outline colour (contrast with the base map) under the program's fill colour; a claim
  // keeps only the fill colour, as cells-line does. lines-hit is invisible and wide, so a thin line is easy to click.
  map.addLayer({ id: "lines-casing", type: "line", source: "items", filter: ["all", baseFilter(), LINE],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["case", claimed, colourExpr("fill"), colourExpr("line")], "line-width": ["case", strong, 5, 3.6] } });
  map.addLayer({ id: "lines", type: "line", source: "items", filter: ["all", baseFilter(), LINE],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": colourExpr("fill"), "line-width": ["case", strong, 2.8, 1.8] } });
  map.addLayer({ id: "lines-hit", type: "line", source: "items", filter: ["all", baseFilter(), LINE],
    paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 14 } });
  map.addLayer({ id: "halos", type: "circle", source: "items", filter: ["all", baseFilter(), POINT, IS_HALO],
    paint: { "circle-radius": ["case", strong, 12, 9], "circle-opacity": 0, "circle-stroke-color": colourExpr("fill"),
      "circle-stroke-width": ["case", strong, 3, 2], "circle-stroke-opacity": 0.95 } });
  map.addLayer({ id: "points", type: "circle", source: "items", filter: ["all", baseFilter(), POINT, ["!", IS_HALO]],
    paint: { "circle-radius": ["case", strong, 6.5, 4.5], "circle-color": colourExpr("fill"),
      "circle-opacity": ["case", claimed, 0, 1], "circle-stroke-color": ["case", claimed, colourExpr("fill"), colourExpr("line")],
      "circle-stroke-width": ["case", claimed, 2.2, 1.4] } });
  drawPins();
}
// One click handler for every layer that carries items (15 Nov 2026). Each layer used to have its own, every one of
// them fired on a click, and the country fill's ran last: a click on a mark inside a shaded country opened the
// country's card. Now the top mark under the cursor opens, and its card lists whatever else is drawn at that spot.
const HIT_LAYERS = ["cf-fill", "cells-fill", "lines-hit", "halos", "points"];  // as drawn, bottom first
function idsAt(point) {
  if (!HIT_LAYERS.every((id) => map.getLayer(id))) return [];  // between two styles, on a theme change
  const ids = [];
  for (const f of map.queryRenderedFeatures(point, { layers: HIT_LAYERS })) {  // MapLibre returns the top mark first
    const id = f.properties.id;
    if (BY_ID.has(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}
map.on("click", (e) => { const ids = idsAt(e.point); if (ids.length) select(ids[0], { fly: false, here: ids }); });
map.on("mousemove", (e) => { map.getCanvas().style.cursor = idsAt(e.point).length ? "pointer" : ""; });
function refreshLayers() {
  if (!map.getSource("items")) return;
  map.getSource("countryfills").setData(countryFills());
  map.setFilter("cells-fill", ["all", baseFilter(), POLY]);
  map.setFilter("cells-line", ["all", baseFilter(), POLY, ["!", IS_DASHED]]);
  map.setFilter("areas-line", ["all", baseFilter(), POLY, IS_DASHED]);
  for (const id of ["lines-casing", "lines", "lines-hit"]) map.setFilter(id, ["all", baseFilter(), LINE]);
  map.setFilter("halos", ["all", baseFilter(), POINT, IS_HALO]);
  map.setFilter("points", ["all", baseFilter(), POINT, ["!", IS_HALO]]);
  drawPins();
}

// numbered pins for today's picks (HTML markers, so they need no map fonts)
let pins = [];
// A point is its own place; anything else sits at the middle of the box around its positions (a polygon's outer
// ring, the first polygon of a multipolygon, every position of a line or multipoint, the first part of a
// collection). tools/card.py place_of keeps the same rule. Shapes across 180 degrees carry longitudes past +-180
// (Cordon keeps them continuous), so the middle can be past 180 too; MapLibre draws it on the next world copy.
function positionsOf(g) {
  if (!g) return [];
  switch (g.type) {
    case "Point": return [g.coordinates];
    case "MultiPoint": case "LineString": return g.coordinates;
    case "Polygon": return g.coordinates[0] || [];
    case "MultiPolygon": return (g.coordinates[0] || [])[0] || [];
    case "MultiLineString": return g.coordinates.flat();
    case "GeometryCollection": return positionsOf((g.geometries || [])[0]);
    default: return [];
  }
}
function placeOf(f) {
  const g = f && f.geometry;
  if (g && g.type === "Point") return g.coordinates;
  const pts = positionsOf(g);
  if (!pts.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
function drawPins() {
  pins.forEach((m) => m.remove());
  pins = [];
  if (map.noMap) return;  // pins are map markers; with no map the panel lists the picks
  for (const p of PICKS) {
    const f = BY_ID.get(p.id);
    const at = placeOf(f);
    if (!at || !visibleProgram(p.program) || !standsOut(f.properties) || !tagOk(f.properties) || !theatreOk(f)) continue;  // a pick that has expired loses its pin
    const el = h("button", { type: "button", class: "pin", "data-id": p.id, "aria-label": `Pick ${p.n}: ${f.properties.title}`,
      onclick: (e) => { e.stopPropagation(); select(p.id); } }, String(p.n));
    if (state.selected === p.id) el.setAttribute("aria-current", "true");
    pins.push(new ml.Marker({ element: el }).setLngLat(at).addTo(map));
  }
}
// Room the map keeps clear when it fits or centres: the panel on the left and, while it is open, the map key on the
// right (map-fit.js).
function padding() {
  if (phone.matches) return { top: 40, right: 30, left: 30, bottom: Math.round(window.innerHeight * 0.5) };
  const key = $("legend"), d = key.querySelector("details");
  return { top: 40, right: keyClearance(key.getBoundingClientRect().left, !!(d && d.open), window.innerWidth, PANEL_W + 24), bottom: 40, left: PANEL_W + 24 };
}
function fitPicks() {
  const pts = PICKS.filter((p) => visibleProgram(p.program) && BY_ID.has(p.id) && standsOut(BY_ID.get(p.id).properties)
    && tagOk(BY_ID.get(p.id).properties))
    .map((p) => placeOf(BY_ID.get(p.id))).filter(Boolean);
  if (!pts.length) return;
  // Only the picks the map can show at once, in pick order (map-fit.js): the rest are a tap away in the panel.
  const pad = padding(), box = $("map").getBoundingClientRect();
  const shown = picksThatFit(pts, widestSpan(box.width - pad.left - pad.right, box.height));
  const b = new ml.LngLatBounds(shown[0], shown[0]);
  shown.forEach((pt) => b.extend(pt));
  map.fitBounds(b, { padding: pad, maxZoom: 4, duration: 0 });
}

// ---------------------------------------------------------------- selection and the detail card
// `here`: every item under a map click, top first. The card lists the others, and keeps the list while the reader
// steps through them; a selection made anywhere else (a row, a pin, a link) drops it.
function select(id, { fly = true, here = null } = {}) {
  const f = BY_ID.get(id);
  if (!f) return;
  state.selected = id;
  if (here) { state.here = here.length > 1 ? here : null; state.hereAll = false; }
  else if (!(state.here || []).includes(id)) state.here = null;
  renderCard(f);
  document.querySelectorAll("[data-id]").forEach((e) => e.toggleAttribute("aria-current", e.getAttribute("data-id") === id));
  document.querySelectorAll("[data-id][aria-current]").forEach((e) => e.setAttribute("aria-current", "true"));
  const at = placeOf(f);
  if (fly && at && map.loaded()) map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 3.2), padding: padding(), duration: 600 });
  if (phone.matches && $("panel").classList.contains("sheet-peek")) setSheet("sheet-half");
  $("card").scrollIntoView({ block: "nearest" });
  writeHash();
}
function closeCard() {
  state.selected = null;
  state.here = null;
  $("card").hidden = true;
  document.querySelectorAll("[data-id][aria-current]").forEach((e) => e.removeAttribute("aria-current"));
  writeHash();
}
// Terms explained where they appear (23 Nov 2026): programs write their own item text, so the card
// looks for the terms it uses and explains each in a <details>, which a phone can open (no hover). The numbers stay.
const GLOSSARY = "https://theintelligence.company/glossary/#";
const TERMS = [
  { re: /\bz\s?[-−+]?\d/, term: "z", id: "z-score", text: "A z-score says how far a value sits from its own usual level, in units of that measure's usual day-to-day spread. 0 is usual; above +2 or below −2 is unusual." },
  { re: /\b[A-Z]{2}-IND-\d+\b/, term: "Indicator code (for example BO-IND-4)", text: "The program's own label for one kind of measurement. The sentence beside it says what is counted." },
  { re: /\bGLIDE\b/, term: "GLIDE number", text: "An international disaster identifier: hazard type, year, serial number and country code." },
  { re: /\b(NAVAREA|HYDROLANT|HYDROPAC)\b/, term: "NAVAREA, HYDROLANT, HYDROPAC", id: "navigational-warning", text: "Navigational warnings to mariners. NAVAREA numbers the world's sea areas; the number after it is that warning's serial and year." },
  { re: /\bIMO number\b/, term: "IMO number", id: "imo-number", text: "A ship's permanent identifier, which stays with the hull when its name or flag changes." },
  { re: /\bMMSI\b/, term: "MMSI", id: "mmsi", text: "The nine-digit number a ship's radio and AIS transponder broadcast. It can change when a ship changes flag." },
  { re: /\bTFR\b/, term: "TFR", id: "tfr", text: "Temporary flight restriction: airspace the FAA closes or limits for a set time." },
  { re: /\bNOTAMs?\b/, term: "NOTAM", id: "notam", text: "Notice to air missions: an official notice to pilots about a hazard or a change in airspace." },
  { re: /\bCZIB\b/, term: "CZIB", id: "easa-czib", text: "Conflict Zone Information Bulletin: EASA's notice to airlines about airspace near a conflict." },
  { re: /\bAIS\b/, term: "AIS", id: "ais", text: "Automatic Identification System: the position signal most ships broadcast." },
  { re: /\bADS-B\b/, term: "ADS-B", id: "ads-b", text: "The position signal most aircraft broadcast, received by volunteer and public receivers." },
  { re: /\bNIC\b/, term: "NIC", id: "nic", text: "Navigation integrity category: how sure an aircraft's own GPS is of its position. A drop across many aircraft can point to interference." },
  { re: /\b(GNSS|GPS)\b/, term: "GPS and GNSS", id: "gnss", text: "Satellite navigation. GPS is the US system; GNSS covers all of them (GPS, Galileo, GLONASS, BeiDou)." },
  { re: /\bKp\s?[0-9]/, term: "Kp", id: "kp-index", text: "A 0 to 9 scale of disturbance to the Earth's magnetic field from space weather. 5 and above is a geomagnetic storm." },
  { re: /\bTEC\b/, term: "TEC", id: "tec", text: "Total electron content: how many charged particles lie in the upper atmosphere along a signal's path. More of them delays satellite signals." },
  { re: /\bUKMTO\b/, term: "UKMTO", id: "ukmto", text: "UK Maritime Trade Operations, run by the Royal Navy: it logs and publishes reports of incidents involving ships." },
  { re: /\bCVE-\d{4}-\d+/, term: "CVE", id: "cve", text: "The public catalogue number of one known software flaw." },
  { re: /\bKEV\b/, term: "KEV", id: "kev", text: "CISA's list of known exploited vulnerabilities: flaws attackers are known to use." },
  { re: /\bEPSS\b/, term: "EPSS", id: "epss", text: "A score of how likely a flaw is to be exploited in the next 30 days." },
  { re: /\bCVSS\b/, term: "CVSS", id: "cvss", text: "A 0 to 10 score of how severe a software flaw is, not how likely it is to be used." },
  { re: /\bOFAC\b/, term: "OFAC", id: "ofac", text: "The US Treasury office that keeps the US sanctions lists." },
  { re: /\bGDELT\b/, term: "GDELT", id: "gdelt", text: "A public database that counts news articles about events worldwide." },
  { re: /\bOONI\b/, term: "OONI", id: "ooni", text: "Open Observatory of Network Interference: volunteers' tests of whether websites and apps are blocked." },
  { re: /\bIODA\b/, term: "IODA", id: "ioda", text: "Internet Outage Detection and Analysis (Georgia Tech): measures when a country's or a network's internet drops." },
  { re: /\bBGP\b/, term: "BGP", id: "bgp", text: "The routing system networks use to announce their addresses; a drop in announced routes can mean a network is cut off." },
];
function termsFor(p) {
  const text = [p.title, p.summary, p.indicator_id, p.cop_strength_text, p.measure].filter((v) => typeof v === "string").join(" ");
  return TERMS.filter((t) => t.re.test(text));
}
function termsBlock(p) {
  const found = termsFor(p);
  if (p.likelihood_term) found.push({ term: p.likelihood_term, text: "A likelihood term from intelligence community standard ICD 203, each tied to a probability range. Confidence is stated separately." });
  if (!found.length) return null;
  return h("details", { class: "terms" }, h("summary", { text: "Terms in this item" }),
    h("dl", {}, ...found.flatMap((t) => [h("dt", { text: t.term === "z" ? "z (z-score)" : t.term }),
      h("dd", {}, t.text, t.id ? [" ", h("a", { href: GLOSSARY + t.id, rel: "noopener" }, "Glossary")] : null)])));
}
// An event report's place on the kit's event ladder (docs/event-ladder.md): lead, confirmed or verified, each shown
// with what it means, how it was verified, and the party-claim or state-media label when the item rests only on one.
// An item without a corroboration member (a measurement, a judgment) is outside the ladder and shows nothing here.
// How far an item is checked, in plain words (reliability.js); the contract's own word stays on hover.
const relOf = (p) => reliability(p, eventState(p), PROGS[p.cop_program] ? PROGS[p.cop_program].name : p.cop_program);
const relWord = (p) => { const r = relOf(p); return r ? [" · ", h("span", { title: r.title, text: r.short })] : null; };
function ladderBlock(p) {
  const es = eventState(p);
  if (!es) return null;
  const c = p.corroboration;
  // The issuer by its publisher's name where the item's own sources list it, else by the id the feed gives.
  const issuer = typeof c.official === "string"
    ? ((p.sources || []).find((s) => s && s.id === c.official) || {}).publisher || c.official : null;
  const how = es.basis === "origins" && Number.isInteger(c.origins) ? ` (${c.origins} counted)`
    : es.basis === "official" && issuer ? `: ${issuer}` : "";
  return h("div", { class: "ladder" },
    h("p", { class: "ladder-h" }, "Event report: ", h("strong", { text: es.label }), ` · step ${es.step} of 3: lead, confirmed, verified`),
    h("p", { text: es.meaning }),
    es.basis_label ? h("p", { text: `Verified by ${es.basis_label}${how}.` }) : null,
    es.claim ? h("p", {}, h("strong", { text: `${es.claim_label}. ` }), es.claim_meaning) : null,
    h("p", {}, h("a", { href: es.url, rel: "noopener" }, "How this is set")));
}
function renderCard(f) {
  const p = f.properties, prog = PROGS[p.cop_program], pick = PICK_OF.get(p.id);
  const card = $("card");
  card.replaceChildren();
  card.hidden = false;
  card.append(
    h("button", { type: "button", class: "card-close", "aria-label": "Close", onclick: closeCard }, "×"),
    h("div", { class: "card-prog" }, dotFor(p.cop_program, p), `${prog.name} · ${prog.family}`),
    h("h3", { text: p.title }),
    ...(p.summary ? [h("p", { text: p.summary })] : []),  // append(null) would print "null"
  );
  const badges = h("div", { class: "badges" });
  if (p.kind === "forecast") {
    badges.append(h("span", { class: "badge measure", text: "Forecast: a probability, not a measurement" }));
  } else if (p.kind === "assessment") {
    badges.append(h("span", { class: "badge measure", text: "Judgment: a probability, not a measurement" }));
  } else if (p.tier === "anomaly") {
    // The badge follows the item's own status_class (15 Nov 2026). Only an item its program reached by its own method
    // (assessed) is called measured. That badge used to sit on every anomaly, official warnings and notices included
    // (an NGA navigational warning, an FAA restriction, a travel advisory), which are neither measured nor "not a
    // warning". The feeds carry no field that says "official notice", so the wording for the rest is the contract's
    // own for an observation: measured or reported, with no judgment about what it means.
    badges.append(h("span", { class: "badge measure",
      text: p.status_class === "assessed" ? "Measured, not a warning" : "Measured or reported, not a judgment" }));
  } else if (p.tier === "routine") {
    // Only an item measured against a baseline can be inside its usual range (18 Nov 2026): a notice, an appeal or a
    // UKMTO report is routine because its program marks nothing as unusual, not because it was compared with a normal.
    badges.append(h("span", { class: "badge", title: "Routine", text: p.baseline_ref ? "Ordinary: inside its usual range"
      : "Ordinary: a record, not compared with a usual level" }));
  }
  if (p.tier === "warning") badges.append(h("span", { class: "badge", text: `Warning: ${prog.name}'s judgment` }));
  if (p.cop_expired) badges.append(h("span", { class: "badge stale", text: "Expired: past its valid-until time" }));
  // The plain label leads for a measurement or a report; a forecast or a judgment already says so in its first badge.
  const rel = p.kind === "forecast" || p.kind === "assessment" ? null : relOf(p);
  if (rel) {
    const words = [...new Set([rel.title, STATUS[p.status_class]].filter(Boolean))].join("; ");
    badges.prepend(h("span", { class: "badge rel", title: words, text: rel.text }));
  } else if (p.status_class) badges.append(h("span", { class: "badge", text: STATUS[p.status_class] || p.status_class }));
  if (p.cop_stale) badges.append(h("span", { class: "badge stale", text: p.cop_source_stale
    ? `No current data from this ${prog.name} source: its last run could not read it well` : `No current data from ${prog.name}` }));
  for (const c of judgmentChips(p)) badges.append(h("span", { class: "badge", text: c.text }));
  const es = eventState(p);
  if (es && es.claim && !rel) badges.append(h("span", { class: "badge claim", text: es.claim_label }));
  card.append(badges);
  const frag = (p.countries || []).slice(0, 3).filter((cc) => fragilityHref(cc));
  if (frag.length) {
    card.append(h("p", { class: "card-frag" }, "Structural fragility (V-Dem, yearly): ",
      ...frag.flatMap((cc, i) => [i ? ", " : null, h("a", { href: fragilityHref(cc), text: countryName(cc) })])));
  }
  const facts = h("dl", { class: "facts" });
  const fact = (k, v) => facts.append(h("dt", { text: k }), h("dd", {}, v));
  if (pick) fact("Why it's here", `Pick ${pick.n}: ${pick.reason}.`);
  else if (p.cop_strength_text) fact("Size", p.cop_strength_text[0].toUpperCase() + p.cop_strength_text.slice(1));
  // Comparable rarity (tools/rarity.py): this layer's own figure, never added to another layer's.
  if (p.cop_rarity && p.cop_rarity.text) fact("Rarity", p.cop_rarity.text);
  const lane = laneFor(p.cop_program, p.id);
  // A lane scored in another program's record (Verdict's of Vis's forecasts) links it; COP restates none of its figures.
  if (lane) fact("Lane record", [h("span", { class: "gloss", text: `(${LANE_GLOSS}) ` }), lane.replay ? `${lane.text} ${lane.replay.text} Credit: ${lane.replay.attribution}.` : lane.text,
    ...(lane.scored_elsewhere ? [" ", h("a", { href: lane.scored_elsewhere.record }, lane.scored_elsewhere.label), "."] : [])]);
  const voicePick = pick || READING_OF.get(p.id);
  const sameVoice = voicePick ? [voicePick.id, ...otherReadings(voicePick).map((r) => r.id)].filter((id) => id !== p.id) : [];
  if (sameVoice.length) {
    const progs = new Set([p.cop_program, ...sameVoice.map((id) => BY_ID.get(id).properties.cop_program)]);
    fact("Same news data (GDELT)", h("span", {}, ...sameVoice.map((id) => {
      const r = id === voicePick.id ? { id, program: voicePick.program, tier: BY_ID.get(id).properties.tier }
        : voicePick.readings.find((x) => x.id === id);
      return h("button", { type: "button", class: "chip", "data-id": id, onclick: () => select(id) },
        `${readingText(r)}${id === voicePick.id ? ` (pick ${voicePick.n})` : ""}`);
    }), progs.size > 1 ? " Both programs read GDELT: one voice, not two independent sources." : null));
  }
  // Noisefloor's ships-at-sea item and Wake's AIS gaps and slow spells from the same day and sea area (snapshot.py).
  const near = (p.cop_beside || []).filter((id) => BY_ID.has(id));
  if (near.length) {
    fact("Same day, same area", h("span", {}, ...near.slice(0, 8).map((id) =>
      h("button", { type: "button", class: "chip", "data-id": id, onclick: () => select(id) }, BY_ID.get(id).properties.title)),
      near.length > 8 ? ` and ${near.length - 8} more. ` : " ",
      "Listed for context. It does not say that one caused the other."));
  }
  fact("Data as of", asOfEl(p));
  if (p.published_at) fact("Published", timeEl(p.published_at));
  if (typeof p.valid_until === "string") fact(p.cop_expired ? "Expired" : "Valid until", timeEl(p.valid_until));
  fact("Place", PRECISION[p.precision_class] || "Not stated");
  const pubs = [...new Set((p.sources || []).map((s) => s.publisher).filter(Boolean))];
  if (pubs.length) fact("Sources", pubs.slice(0, 3).join("; ") + (pubs.length > 3 ? ` and ${pubs.length - 3} more` : ""));
  // An item with no link of its own (Wake's UKMTO reports, 18 Nov 2026): its first source's own page, when it has one.
  const srcUrl = (p.sources || []).map((s) => s && s.url).find((u) => typeof u === "string" && /^https:\/\//.test(u));
  if (!p.link && srcUrl) fact("Source page", h("a", { href: srcUrl, rel: "noopener" }, new URL(srcUrl).hostname));
  // Undertow's reported activity (16 Nov 2026): a reporter wrote about an operation it tracks. Not a takedown, no
  // origin, and "quiet" is a reporter falling silent, never an operation ending.
  const a = p.activity;
  if (a && typeof a === "object") {
    badges.append(h("span", { class: "badge", text: "Reported activity: a researcher's report, not a takedown" }));
    if (a.reporter_name) fact("Reported by", a.grade ? [`${a.reporter_name} (`, h("a", { href: `${GLOSSARY}source-grade`, rel: "noopener",
      title: "Source grade: the letter rates the source's reliability (A best), the number how credible the report is (1 best)" },
      `grade ${a.grade}`), ")"] : a.reporter_name);
    if (typeof a.first_report === "string") fact("First report", timeEl(a.first_report));
    if (typeof a.last_report === "string") fact("Last report", timeEl(a.last_report));
    if (Number.isFinite(a.reports)) fact("Reports", String(a.reports));
    if (a.state === "active" || a.state === "quiet") {
      const days = Number.isFinite(a.quiet_after_days) ? a.quiet_after_days : 180;
      fact("State", a.state === "active"
        ? `Active: reported within the last ${days} days`
        : `Quiet: no report from this reporter in ${days} days (not a sign the operation ended)`);
    }
  }
  card.append(facts);
  const sw = swxItemBlock(p);
  if (sw) card.append(sw);
  const tg = tagsBlock(p);
  if (tg) card.append(tg);
  const st = sameTopicBlock(p);
  if (st) card.append(st);
  const lb = ladderBlock(p);
  if (lb) card.append(lb);
  const tb = termsBlock(p);
  if (tb) card.append(tb);
  card.append(h("p", { class: "caveat" }, "Measured or reported by the program named above, not judged by COP. ",
    h("a", { href: "scoring.html" }, "How COP reads it")));
  // What else is drawn under the click that opened this card, top first: the card of each is one press away.
  const here = (state.here || []).filter((id) => id !== p.id && BY_ID.has(id));
  if (here.length) {
    const shown = state.hereAll ? here : here.slice(0, 6);
    card.append(h("div", { class: "here" },
      h("p", { class: "here-h", text: `Also at this spot: ${here.length} more finding${here.length === 1 ? "" : "s"}` }),
      h("ul", { class: "list" }, ...shown.map((id) => rowFor(BY_ID.get(id), "row", false)),
        ...(here.length > shown.length ? [h("li", {}, h("button", { type: "button", class: "chip",
          onclick: () => { state.hereAll = true; renderCard(f); } }, `Show ${here.length - shown.length} more`))] : []))));
  }
  // Only an https link from a feed becomes the card's link, as the source page above requires.
  const https = (u) => typeof u === "string" && /^https:\/\//.test(u);
  const href = [p.link, p.visual && p.visual.url].find(https) || prog.site;
  card.append(shareBlock(p, prog, [...badges.children].map((e) => e.textContent), pubs));
  card.append(embedBlock(`embed/?item=${encodeURIComponent(p.id)}`, `COP: ${String(p.title || p.id).slice(0, 120)}`, 300, "Embed this item:"));
  card.append(h("a", { class: "card-open", href, rel: "noopener" }, `Open in ${prog.name} →`));
  renderTimes(card);
}

// "Filed under": the item's framework tags in plain words, each framework named and explained where it stands.
function tagsBlock(p) {
  const lines = tagLines(p, VOCAB);
  if (!lines.length) return null;
  const dl = h("dl", { class: "facts" });
  for (const l of lines) {
    dl.append(h("dt", { text: l.name, title: l.explain }),
      h("dd", { text: l.values.map((v) => (v.note ? `${v.name} (${v.note.charAt(0).toLowerCase()}${v.note.slice(1)})` : v.name)).join(", ") }));
  }
  return h("div", { class: "here tags" },
    h("p", { class: "here-h", text: "Filed under" }), dl,
    h("details", { class: "tag-how" }, h("summary", { text: "What these are" }),
      h("p", { class: "note", text: TAG_NOTE }),
      ...lines.map((l) => h("p", { class: "note" }, h("strong", { text: `${l.name}: ` }), l.explain))));
}
// Other programs' items filed under one of this item's topics: a shared filing, never a link, cause or prediction.
function sameTopicBlock(p) {
  const st = sameTopic(today.features, p);
  if (!st.matched) return null;
  const names = st.ncf.map((v) => tagLines({ ncf: [v] }, VOCAB)[0].values[0].name);
  return h("div", { class: "here same-topic" },
    h("p", { class: "here-h", text: `Same topic in another layer: ${count(st.matched, "item")}` }),
    h("p", { class: "note", text: `${TAG_LABEL.ncf.name}: ${names.join(", ")}. ${SAME_TOPIC_NOTE}` }),
    h("ul", { class: "list" }, ...st.items.map((x) => rowFor(x.f, "row", true)),
      ...(st.more ? [h("li", { class: "more", text: `${count(st.more, "more item")} on this topic in other layers.` })] : [])));
}

// Embed code (embed/): an iframe of COP's card that a reader pastes into their own page. Copied to the clipboard; where
// the browser refuses that, the code is shown to copy by hand.
const EMBED_BASE = "https://cop.theintelligence.company/";
function embedBlock(path, title, height, label) {
  const code = embedSnippet(EMBED_BASE + path, { title, height });
  const box = h("div", { class: "share" }, h("span", { class: "share-h", text: label }));
  const btn = h("button", { type: "button", class: "chip", onclick: async () => {
    try { await navigator.clipboard.writeText(code); btn.textContent = "Copied"; }
    catch (e) { box.append(h("textarea", { class: "embed-code", readonly: "", rows: "3", "aria-label": "Embed code" }, code)); btn.disabled = true; }
  } }, "Copy embed code");
  box.append(btn);
  return box;
}
// A PNG of this item in two sizes (site/share-card.js): its status words as the card shows them, its data time with
// the zone named, the publishers, each source's credit and licence, and the link that opens this item here.
function shareInfo(p, prog, status, pubs) {
  const label = asOfDateLabel(p);
  const asOf = !p.data_as_of ? "" : label ? `${label} (UTC date; the source gives no time of day)`
    : T ? T.format(p.data_as_of, { year: true }) : p.data_as_of;
  const credits = [...new Map((p.sources || []).filter((x) => x && x.publisher)
    .map((x) => [x.publisher, x.licence ? `${x.publisher} (${x.licence})` : x.publisher])).values()];
  return {
    brand: "COP · The Intelligence Company", program: prog.name, family: prog.family, color: colours(p.cop_program, false).fill,
    title: p.title, status: status.slice(0, 3), asOf,
    sources: pubs.slice(0, 3).join("; ") + (pubs.length > 3 ? ` and ${pubs.length - 3} more` : ""),
    credit: `${prog.name}, The Intelligence Company.${credits.length ? ` Credit: ${credits.join("; ")}.` : ""} Full credits at the link.`,
    url: `${location.origin}${location.pathname}#i=${encodeURIComponent(p.id)}`,
  };
}
function shareBlock(p, prog, status, pubs) {
  const name = `cop-${String(p.id).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80)}`;
  return h("div", { class: "share" }, h("span", { class: "share-h", text: "Share card (PNG):" }),
    ...Object.entries(shareCard.SIZES).map(([k, z]) => h("button", { type: "button", class: "chip",
      onclick: () => shareCard.save(shareInfo(p, prog, status, pubs), k, name) }, z.label)));
}

// ---------------------------------------------------------------- panel
function rowFor(f, cls = "row", fly = true) {
  const p = f.properties, prog = PROGS[p.cop_program];
  const pick = PICK_OF.get(p.id);
  return h("li", {}, h("button", { type: "button", class: cls, "data-id": p.id, onclick: () => select(p.id, { fly }) },
    pick && cls === "pick" ? h("span", { class: "num", "aria-hidden": "true" }, String(pick.n)) : dotFor(p.cop_program, p),
    h("span", {},
      h("span", { class: cls === "pick" ? "pick-title" : "row-title", text: p.title }),
      h("span", { class: cls === "pick" ? "pick-meta" : "row-meta" },
        cls === "pick" ? dotFor(p.cop_program, p) : null, prog.name, " · ", asOfEl(p, "date"),
        relWord(p), p.cop_expired ? " · expired" : null,
        p.cop_stale ? " · no current data" : null),
      pick && cls === "pick" && otherReadings(pick).length
        ? h("span", { class: "pick-meta", text: `Same news data (GDELT): ${otherReadings(pick).map(readingText).join("; ")}` })
        : null,
      pick && cls === "pick" && risingNote(pick) ? h("span", { class: "pick-meta", text: risingNote(pick) }) : null)));
}
// A warning's row says whose judgment it is and how long it stands. Warnings are tier "warning": a forecast or an
// assessment by contract (the kit's linter refuses an observation at that tier), never a measurement, never a pick.
function warningRow(f) {
  const p = f.properties, prog = PROGS[p.cop_program];
  const what = p.kind === "forecast" ? "a forecast" : p.kind === "assessment" ? "an assessment" : "a judgment";
  return h("li", {}, h("button", { type: "button", class: "row", "data-id": p.id, onclick: () => select(p.id) },
    dotFor(p.cop_program, p),
    h("span", {},
      h("span", { class: "row-title", text: p.title }),
      h("span", { class: "row-meta" }, `${prog.name}'s own judgment: ${what}`,
        typeof p.valid_until === "string" ? h("span", {}, "· valid until ", timeEl(p.valid_until)) : null,
        p.cop_stale ? "· no current data" : null))));
}
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const programOrder = (a, b) => CFG.programs.findIndex((x) => x.id === a.properties.cop_program)
  - CFG.programs.findIndex((x) => x.id === b.properties.cop_program);
// The filters fold under one line so the first screen shows findings; that line names what is narrowing the view.
// A chosen tag in the filters line by its words, not its key.
const tagLabel = (key) => (TAG_CHOICES.flatMap((g) => g.values).find((v) => v.key === key) || {}).name || key;
function filtersOn() {
  const on = [state.preset !== "all" && CFG.presets[state.preset], state.theatre && THEATRES[state.theatre]?.label,
    state.routine && "routine shown", state.tag && `filed under ${tagLabel(state.tag)}`].filter(Boolean);
  return on.length ? `: ${on.join(", ")}` : ": all findings";
}
function renderPanel() {
  const presets = $("presets");
  presets.replaceChildren(...Object.entries(CFG.presets).map(([k, label]) =>
    h("button", { type: "button", class: "chip", "aria-pressed": String(state.preset === k),
      onclick: () => { state.preset = k; state.showAllAlso = state.showAllOff = state.showAllWarn = false; refreshLayers(); renderPanel(); writeHash(); } }, label)));
  $("show-routine").checked = state.routine;
  $("theatres").replaceChildren(h("button", { type: "button", class: "chip", "aria-pressed": String(!state.theatre),
    onclick: () => setTheatre("") }, "All theatres"),
    ...Object.entries(THEATRES).map(([k, t]) => h("button", { type: "button", class: "chip", "aria-pressed": String(state.theatre === k),
      onclick: () => setTheatre(k) }, t.label)));
  $("tag-filter").value = state.tag || "";
  if (state.tag) $("advanced").open = true;
  $("filters-on").textContent = filtersOn();

  const inView = today.features.filter((f) => visibleProgram(f.properties.cop_program) && tagOk(f.properties) && theatreOk(f));
  const out = inView.filter((f) => standsOut(f.properties));

  // Warnings first, with or without a place: the only judgments in the picture. They used to be marks with no row.
  const warnings = out.filter((f) => f.properties.tier === "warning").sort(programOrder);
  const warnShown = state.showAllWarn ? warnings : warnings.slice(0, 10);
  $("warnings-sec").hidden = !warnings.length;
  $("warnings").replaceChildren(...warnShown.map(warningRow),
    ...(warnings.length > warnShown.length ? [h("li", {}, h("button", { type: "button", class: "chip", onclick: () => { state.showAllWarn = true; renderPanel(); } },
      `Show ${warnings.length - warnShown.length} more`))] : []));

  const pickShown = (pk) => pk && visibleProgram(pk.program) && BY_ID.has(pk.id) && standsOut(BY_ID.get(pk.id).properties)
    && tagOk(BY_ID.get(pk.id).properties);
  const placed = out.filter((f) => f.geometry && f.properties.tier === "anomaly" && !PICK_OF.has(f.properties.id)
    && !pickShown(READING_OF.get(f.properties.id)));
  placed.sort((a, b) => programOrder(a, b) || (b.properties.cop_strength ?? -1e9) - (a.properties.cop_strength ?? -1e9));
  const off = inView.filter((f) => !f.geometry);
  const offAnom = off.filter((f) => f.properties.tier === "anomaly" && standsOut(f.properties));

  // Picks are chosen when the picture is built; one that has since passed its valid-until time is named, not listed.
  const picksInView = PICKS.filter((p) => visibleProgram(p.program) && BY_ID.has(p.id) && tagOk(BY_ID.get(p.id).properties) && theatreOk(BY_ID.get(p.id)));
  const picks = picksInView.filter((p) => standsOut(BY_ID.get(p.id).properties)).map((p) => BY_ID.get(p.id));
  const lapsed = picksInView.filter((p) => !standsOut(BY_ID.get(p.id).properties)).map((p) => p.n);
  const standing = CFG.programs.filter((p) => routineShown(p.id) && p.routine_in_preset)
    .map((p) => `${p.name}'s ${p.routine_label || "standing notices"}`)
    .concat(CFG.programs.flatMap((p) => (p.also_in || []).filter((r) => r.preset === state.preset)
      .map((r) => `${p.name}'s ${r.label}`)));
  // The line under "Today" when this view has no pick, written from what the view holds (15 Nov 2026). It used to
  // say there were no findings with a place while the map drew them, and that nothing stood out beside a warning.
  let none;
  if (placed.length) {
    none = `No pick in this view today. ${count(placed.length, "finding")} with a place ${placed.length === 1 ? "stands" : "stand"} out here, `
      + "listed under Also watching.";
  } else if (offAnom.length) {
    none = `No finding with a place stands out in this view today. ${count(offAnom.length, "finding")} without a place `
      + `${offAnom.length === 1 ? "does" : "do"}, listed under Off the map.`;
  } else {
    none = "Nothing measured or reported stands out in this view today."
      + (warnings.length ? ` ${count(warnings.length, "warning")} ${warnings.length === 1 ? "is" : "are"} listed above.` : "");
  }
  if (standing.length) none += ` The map shows ${standing.join(" and ")}.`;
  const ns = picks.map((f) => f.properties.cop_pick);
  $("pick-titles-sec").hidden = !ns.length;
  $("pin-note").replaceChildren(ns.length === 1 ? `Number ${ns[0]} on the map is ` : `Numbers ${ns[0]} to ${ns[ns.length - 1]} on the map are `,
    h("a", { href: "#picks-h", onclick: (e) => { e.preventDefault(); $("picks-h").scrollIntoView({ block: "start" }); } },
      ns.length === 1 ? "today's pick" : "today's picks"), ":");
  // The titles alone, above the direction of concern; the full rows with their dates and sources stay under Today's picks.
  $("pick-titles").replaceChildren(...picks.map((f) => h("li", {}, h("button", { type: "button", class: "pick-line", "data-id": f.properties.id,
    onclick: () => select(f.properties.id, { fly: true }) },
    h("span", { class: "num", "aria-hidden": "true" }, String(f.properties.cop_pick)), h("span", { text: f.properties.title })))));
  $("picks").replaceChildren(...picks.map((f) => rowFor(f, "pick")),
    ...(lapsed.length ? [h("li", { class: "empty", text: `Pick${lapsed.length === 1 ? "" : "s"} ${lapsed.join(" and ")} `
      + `${lapsed.length === 1 ? "has" : "have"} passed ${lapsed.length === 1 ? "its" : "their"} valid-until time since this picture was built and `
      + `${lapsed.length === 1 ? "is" : "are"} no longer listed.` })] : []),
    ...(picks.length ? [] : [h("li", { class: "empty", text: none })]));

  const alsoShown = state.showAllAlso ? placed : placed.slice(0, 10);
  const expired = inView.filter((f) => STANDS_OUT.includes(f.properties.tier) && f.properties.cop_expired).length;
  $("also").replaceChildren(...(placed.length ? alsoShown.map((f) => rowFor(f)) : [h("li", { class: "empty", text: "Nothing else stands out in this view." })]),
    ...(placed.length > alsoShown.length ? [h("li", {}, h("button", { type: "button", class: "chip", onclick: () => { state.showAllAlso = true; renderPanel(); } },
      `Show ${placed.length - alsoShown.length} more`))] : []),
    ...(expired ? [h("li", { class: "more" }, `${count(expired, "finding")} in this view ${expired === 1 ? "has" : "have"} passed `
      + `${expired === 1 ? "its" : "their"} valid-until time and no longer ${expired === 1 ? "stands" : "stand"} out. `
      + `${expired === 1 ? "It shows" : "They show"} with ordinary findings.`)] : []));

  const offShown = state.showAllOff ? offAnom : offAnom.slice(0, 8);
  const routineCounts = CFG.programs.map((p) => [p, off.filter((f) => f.properties.cop_program === p.id && !standsOut(f.properties)).length]).filter(([, n]) => n);
  $("offmap").replaceChildren(...offShown.map((f) => rowFor(f)),
    ...(offAnom.length > offShown.length ? [h("li", {}, h("button", { type: "button", class: "chip", onclick: () => { state.showAllOff = true; renderPanel(); } },
      `Show ${offAnom.length - offShown.length} more`))] : []),
    ...routineCounts.map(([p, n]) => h("li", { class: "more" }, `${p.name}: ${count(n, "ordinary finding")} with no place. `,
      h("a", { href: p.site, rel: "noopener" }, `Open ${p.name}`))),
    ...(!offAnom.length && !routineCounts.length ? [h("li", { class: "empty", text: "None for this view." })] : []));

  renderDirection();
  renderTriage();
  renderThreeSignal();
  renderHormuzStream();
  renderSwx();
  renderHealth();
  renderBar();
  renderCredits();
  renderHow();
  if (state.selected && BY_ID.has(state.selected)) {
    document.querySelectorAll("[data-id]").forEach((e) => e.toggleAttribute("aria-current", e.getAttribute("data-id") === state.selected));
    document.querySelectorAll("[data-id][aria-current]").forEach((e) => e.setAttribute("aria-current", "true"));
  }
  renderTimes(document);
}
// Outage triage: for each Blackout outage, what Elements, Cordon and Watchfloor show under it. A reading sorts
// reports; the section says so, and shows "nothing found" and "no current data" as the different answers they are.
const TRIAGE_LISTS = { elements: "significant", cordon: "recent", watchfloor: "unusual_items" };
// A hazard that ended before the snapshot (from Elements' ended list) says when it ended; it is not on the map.
function triageItem(row) {
  const ended = row.ended_at ? h("span", { class: "row-meta" }, " (ended ", timeEl(row.ended_at), ")") : null;
  return BY_ID.has(row.id)
    ? h("button", { type: "button", class: "tri-item", "data-id": row.id, onclick: () => select(row.id) }, rowTitle(row), ended)
    : h("span", { class: "tri-item" }, rowTitle(row), ended);
}
// Where concern is moving: never colour alone, so each word carries its own mark.
const DIR_MARK = { rising: "▲", edging_up: "△", mixed: "◆", easing: "▼", edging_down: "▽", steady: "–", building: "…" };
const DIR_ORDER = ["rising", "edging_up", "mixed", "easing", "edging_down", "steady", "building"];
const DIR_LAYER = { up: "▲ Up", down: "▼ Down", steady: "– Steady", quiet: "– None", thin: "… Building",
  blind: "Not covered", partly_blind: "Partly covered" };
const dirDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
// Each watched area's name opens its place page (place.html): every layer there now, and over 30 and 90 days.
const placeLink = (x, cls) => h("a", { class: cls, href: `place.html?area=${encodeURIComponent(x.area)}`, text: x.name });
const dirBadge = (x) => h("span", { class: `dir-word dir-${x.direction}`, text: `${DIR_MARK[x.direction]} ${x.word}` });
function dirSince(x) {
  const held = x.reading ? ` Today reads ${x.reading.toLowerCase()}; the word changes when a second day agrees.` : "";
  if (!x.since || !x.was) return held;
  return ` Since ${dirDay(x.since)}, was ${x.was.toLowerCase()}.${held}`;
}
function dirMoved(x) {
  if (x.direction === "building") return "Not enough history yet to read a direction.";
  const bits = [];
  if (x.up.length) bits.push(`Up: ${x.up.join(", ")}.`);
  if (x.down.length) bits.push(`Down: ${x.down.join(", ")}.`);
  return bits.join(" ") || "No layer has moved against its own last two weeks.";
}
function directionLayer(l) {
  const items = l.items || [];
  const said = l.condition ? (l.label || "Condition") : DIR_LAYER[l.state];
  return h("div", { class: "tri-layer" + (["thin", "blind"].includes(l.state) ? " dead" : "") },
    h("dt", {}, dotFor(l.program, {}), h("span", { class: "dir-name", text: l.name }), h("span", { class: `dir-state dir-s-${l.condition ? "cond" : l.state}`, text: said })),
    h("dd", {}, sparkline(l.daily, l.test && l.test.kind === "level" ? "articles a day" : "count a day"), [l.text, l.coverage].filter(Boolean).join(" "), items.length ? h("details", { class: "dir-items" }, h("summary", {}, `Latest ${items.length === 1 ? "item" : `${items.length} items`}`),
      ...items.map((x) => h("div", { class: "dir-item" }, triageItem(x), h("span", { class: "row-meta", text: `${dirDay(x.day)}. ${x.memory}` })))) : null));
}
function renderDirection() {
  const sec = $("direction-sec");
  sec.hidden = !direction || state.preset !== "all";
  if (sec.hidden) return;
  const tArea = (THEATRES[state.theatre] || {}).area;
  $("direction-note").textContent = [direction.what, direction.chance?.text, direction.not_a_warning].filter(Boolean).join(" ");
  $("direction-problems").replaceChildren(...direction.problems.filter((x) => !tArea || x.area === tArea).map((x) => h("li", { class: "tri dir-card" },
    h("div", { class: "dir-head" }, placeLink(x, "tri-outage dir-place"), dirBadge(x)),
    h("p", { class: "tri-text", text: dirMoved(x) + dirSince(x) }),
    h("dl", { class: "tri-layers" }, ...x.layers.map(directionLayer)))));
  const areas = direction.areas.filter((x) => !tArea || x.area === tArea).sort((a, b) => DIR_ORDER.indexOf(a.direction) - DIR_ORDER.indexOf(b.direction));
  const moving = areas.filter((x) => !["steady", "building"].includes(x.direction));
  const shown = state.showAllAreas ? areas : moving;
  const rest = areas.length - moving.length;
  $("direction-areas").replaceChildren(...shown.map((x) => h("li", { class: "dir-row" },
    placeLink(x, "dir-area dir-place"), dirBadge(x),
    h("span", { class: "row-meta dir-why", text: dirMoved(x) + dirSince(x) }))),
    ...(rest && !state.showAllAreas ? [h("li", {}, h("button", { type: "button", class: "chip", onclick: () => { state.showAllAreas = true; renderDirection(); } },
      `Show ${rest} steady or building`))] : []));
  const r = direction.record;
  $("direction-record").textContent = r ? recordLine(r) : "";
  const dl = laneById("cop-direction");
  $("direction-lane").replaceChildren(...(dl ? [laneNote(dl)] : []));
}
function recordLine(r) {
  const parts = [`Forecast record: ${r.registered} registered, ${r.resolved} resolved, ${r.on_called_side} of ${r.called} on the side called`
    + (r.independent ? ` (${r.independent} independent questions; no skill score until there are 30).` : ".")];
  if (r.last) parts.push(`Last scored: ${r.last.title}. Said ${Math.round(r.last.probability * 100)}%, and it ${r.last.outcome === 1 ? "happened" : "did not happen"}.`);
  if (r.next) {
    const day = r.next.check_after.slice(0, 10), overdue = day < new Date().toISOString().slice(0, 10);
    parts.push(overdue ? `Overdue: ${r.next.title}. Its check date was ${dirDay(day)}, and no outcome is recorded yet.`
      : `Next to score: ${r.next.title}, from ${dirDay(day)}.`);
  }
  return parts.join(" ");
}
function triageRecord(r) {
  const down = r.reading === "incomplete";
  const layers = Object.entries(r.layers).map(([key, L]) => {
    const dead = L.state === "stale" || L.state === "missing";
    const cited = dead ? [] : (L[TRIAGE_LISTS[key]] || []).slice(0, 4);
    return h("div", { class: "tri-layer" + (dead ? " dead" : "") },
      h("dt", {}, dotFor(key, { cop_stale: dead }), L.name),
      h("dd", {}, L.showed, cited.length ? h("span", { class: "tri-items" }, ...cited.map(triageItem)) : null));
  });
  return h("li", { class: "tri" },
    BY_ID.has(r.outage.id)
      ? h("button", { type: "button", class: "tri-outage", "data-id": r.outage.id, onclick: () => select(r.outage.id) }, rowTitle(r.outage))
      : h("span", { class: "tri-outage", text: rowTitle(r.outage) }),
    h("div", { class: "row-meta" }, r.outage_kind === "power" ? "Power count (ODIN) at " : "Began ",
      timeEl(r.outage.started_at || r.outage.data_as_of), r.outage.source ? ` · ${r.outage.source}` : null),
    h("div", { class: "badges" },
      h("span", { class: "badge" + (down ? " stale" : " measure"), text: `Reading: ${r.reading}` }),
      h("span", { class: "badge", text: "Not a warning or a forecast" })),
    h("p", { class: "tri-text", text: r.reading_text }),
    h("dl", { class: "tri-layers" }, ...layers),
    r.base_rate ? h("p", { class: "tri-rate" }, h("strong", { text: "How often anyway. ", title: BASE_RATE }), r.base_rate.text) : null,
    ...triageReplay(r.replay_rate),
    r.eaglei ? h("p", { class: "tri-rate" }, h("strong", { text: "How often this state goes over the line. " }),
      `${r.eaglei.text} ${r.eaglei.caveat}`) : null,
    r.ooni_now ? h("p", { class: "tri-rate" }, h("strong", {}, "Censorship tests (", h("a", { href: `${GLOSSARY}ooni`, rel: "noopener", title: "Open Observatory of Network Interference" }, "OONI"), ") now. "), r.ooni_now.title) : null,
    ...(r.caveats || []).map((c) => h("p", { class: "tri-caveat", text: c })),
    triageQuestion(r.question_draft),
    triageQuestion(r.cause_question_draft, "Second question, on cause (a draft, not registered)"));
}
// The STOP replay's line for one record, with its own pool's caveats: one inline (outside Cordon's countries, that
// Cordon was not replayed there), several (the three-layer run's own, in Cordon's countries) folded under the line.
function triageReplay(x) {
  if (!x) return [];
  const cs = x.caveats || [];
  const one = cs.length === 1;
  return [h("p", { class: "tri-rate" }, h("strong", { text: "Documented shutdowns, 2025. " }), x.text,
    one ? ` ${cs[0]}` : null, ` Credit: ${x.attribution}.`),
    cs.length > 1 ? h("details", { class: "tri-q" }, h("summary", { text: "Caveats on this figure" }),
      ...cs.map((c) => h("p", { class: "tri-caveat", text: c }))) : null];
}
// The drafted Verdict question: how this reading could be scored later. A draft, never shown as a forecast.
function triageQuestion(q, label) {
  if (!q) return null;
  return h("details", { class: "tri-q" },
    h("summary", { text: label || "Question to score it by (a draft, not registered)" }),
    h("p", { text: q.note }),
    h("p", {}, h("strong", { text: "Question. " }), q.question),
    h("p", {}, h("strong", { text: "Settled by. " }), q.rule_draft),
    h("p", {}, h("strong", { text: "Window ends. " }), timeEl(q.window_ends)),
    q.verdict_id ? h("p", { class: "row-meta", text: `Verdict id if registered: ${q.verdict_id}` }) : null,
    q.reference ? h("p", {}, h("strong", { text: "Reference. " }), q.reference) : null,
    ...(q.notes || []).map((n) => h("p", { class: "tri-caveat", text: n })),
    q.caution ? h("p", { class: "tri-caveat", text: q.caution }) : null);
}
function renderTriage() {
  const sec = $("triage-sec");
  sec.hidden = !visibleProgram("blackout");
  if (sec.hidden) return;
  const list = $("triage");
  const foot = $("triage-foot");
  foot.replaceChildren();
  if (!triage) {
    $("triage-note").textContent = "The outage check (outage triage) is not available for this picture.";
    list.replaceChildren();
    return;
  }
  $("triage-note").textContent = `${triage.what} ${triage.not_a_warning}`;
  const state = (triage.layer_states || {}).blackout;
  const none = state === "stale" || state === "missing"
    ? "No current data from Blackout, so there is nothing to triage. That is not the same as no outages."
    : "No outages in Blackout's current data.";
  list.replaceChildren(...(triage.records.length ? triage.records.map(triageRecord) : [h("li", { class: "empty", text: none })]));
  const tl = laneById("blackout-outage-triage");
  if (tl) foot.append(laneNote(tl, false));
  const b = triage.base_rates;
  if (b) {
    const pct = (x) => `${(x * 100).toFixed(1)}%`;
    const sw = b.signal_countries_would_read;
    foot.append(h("p", { class: "note" },
      sw && b.countries_with_signal
        ? `Base rates over ${b.counted_days} counted days in COP's archive: ${b.countries_with_signal} of ${b.countries} countries showed a signal on at least one. ` +
          `On those countries' days an outage would have read natural on ${pct(sw.natural)}, tension context on ${pct(sw["tension context"])} and open on ${pct(sw.open)}, whatever its cause. ` +
          `Across all ${b.countries} countries' ${b.country_days.toLocaleString("en-US")} country-days: natural ${pct(b.would_read.natural)}, ` +
          `tension context ${pct(b.would_read["tension context"])}, open ${pct(b.would_read.open)}. `
        : `Base rates: over ${b.country_days.toLocaleString("en-US")} country-days in COP's archive, an outage would have read natural on ${pct(b.would_read.natural)}, ` +
          `tension context on ${pct(b.would_read["tension context"])} and open on ${pct(b.would_read.open)}, whatever its cause. `,
      ...(b.cautions || []).map((c) => `${c} `),
      triage.windows && triage.windows.provisional ? "The time windows are provisional." : null));
    const s = b.states;
    if (s && s.state_days) foot.append(h("p", { class: "note" },
      (s.states_with_signal != null && s.days
        ? `US state power outages, over ${s.days} days: ${s.states_with_signal} of ${s.states} states (DC and Puerto Rico included) had a hazard that takes power lines down on at least one. ` +
          `Across all ${s.state_days.toLocaleString("en-US")} state-days, one would have read natural on ${pct(s.would_read.natural)} `
        : `US state power outages: over ${s.state_days.toLocaleString("en-US")} state-days, one would have read natural on ${pct(s.would_read.natural)} `) +
      `and open on ${pct(s.would_read.open)}, whatever its cause. `, ...(s.cautions || []).map((c) => `${c} `)));
  } else if (triage.records.length) {
    foot.append(h("p", { class: "note", text: "No base rates were available for this picture, so the readings stand without them." }));
  }
  const rp = triage.replay;
  if (rp) {
    const pct = (x) => `${(x * 100).toFixed(1)}%`;
    const pair = (pool) => rp.readings.map((k) => `${k} ${pct(pool.shutdown_shares[k])} of shutdowns against ${pct(pool.ordinary_day_shares[k])} of ordinary days`).join("; ");
    const t = rp.three_layer, w = rp.two_layer;
    foot.append(h("p", { class: "note" },
      `Documented shutdowns, replayed (${rp.source}; counts and rates only; credit ${rp.attribution}). How often a documented shutdown would have read each way, and how often the same countries' ordinary days would have, each shutdown set against its own country's ordinary days. ` +
      `Cordon's ${t.places.length} countries, all three layers (${t.matched_shutdowns} shutdowns): ${pair(t)}. ` +
      `Every country STOP covers, Elements and Watchfloor only (${w.matched_shutdowns} shutdowns, ${rp.countries_with_shutdowns} countries): ${pair(w)}. ` +
      "It does not say that triage detects shutdowns, and no reading is a finding of cause."),
      // Per run (18 Nov 2026): what both runs say, then what each run adds, so the two-layer run's "not replayed yet"
      // sits under its own run and never beside the three-layer run's Cordon caveats.
      h("details", { class: "tri-q" }, h("summary", { text: "Replay caveats" }),
        ...(rp.caveats || []).map((c) => h("p", { class: "tri-caveat", text: c })),
        ...[[t, `All three layers, Cordon's ${t.places.length} countries`], [w, "Elements and Watchfloor only, every country"]]
          .filter(([pool]) => (pool.caveats || []).length)
          .flatMap(([pool, label]) => [h("p", {}, h("strong", { text: `${label}. ` })),
            ...pool.caveats.map((c) => h("p", { class: "tri-caveat", text: c }))])));
  }
  const unplaced = triage.unplaced || [];
  if (unplaced.length) foot.append(h("p", { class: "note" },
    `Not read: ${count(unplaced.length, "Cloudflare Radar entry", "Cloudflare Radar entries")} ${unplaced.length === 1 ? "names" : "name"} no place, so no country layer can sit under ${unplaced.length === 1 ? "it" : "them"}: `,
    ...unplaced.map((u, i) => h("span", {}, i ? "; " : "", triageItem(u)))));
  const notRead = triage.not_read || [];
  if (notRead.length) foot.append(h("p", { class: "note" },
    `Not read: ${count(notRead.length, "NetBlocks report", "NetBlocks reports")} that Blackout carries, of a kind triage does not read, so no triage line sits under ${notRead.length === 1 ? "it" : "them"}: `,
    ...notRead.map((u, i) => h("span", {}, i ? "; " : "", triageItem(u)))));
}
// The three-signal join (four signals since join 0.3): which signals fall in one area within the window, each layer's
// items in its own words, Vis's weather beside them and how often each fires anyway. It shows what lines up, never
// what it means.
const TS_SIGNALS = { interference: ["noisefloor", "Interference (Noisefloor)"],
  notice: ["cordon", "New notice (Cordon)"], connectivity: ["blackout", "Connectivity (Blackout)"],
  press: ["watchfloor", "Press reporting of violence (Watchfloor)"] };
const TS_PROGRAMS = ["noisefloor", "cordon", "blackout", "vis", "watchfloor"];
function threeSignalRecord(r) {
  const nodata = r.no_current_data || [];
  const signals = Object.entries(TS_SIGNALS).map(([key, [pid, name]]) => {
    const dead = nodata.includes(pid) || (key === "notice" && nodata.includes("cordon:navwarn"));
    const sig = r.signals[key] || { present: false, items: [] };
    const items = sig.items;
    const usual = sig.present && sig.counts === false;
    const said = sig.present ? `Present: ${count(items.length, "item")}${usual ? ", at its usual rate here, so not counted" : ""}.`
      : dead ? "No current data." : "Not present.";
    return h("div", { class: "tri-layer" + (dead ? " dead" : "") },
      h("dt", {}, dotFor(pid, { cop_stale: dead }), name),
      h("dd", {}, said, items.length ? h("span", { class: "tri-items" }, ...items.slice(0, 4).map(triageItem)) : null));
  });
  const span = r.tightest_span;
  const c = r.context;
  return h("li", { class: "tri" },
    h("span", { class: "tri-outage", text: r.area_name }),
    h("div", { class: "row-meta" }, "Read at ", timeEl(r.read_at)),
    h("div", { class: "badges" },
      h("span", { class: "badge" + (r.reading === "incomplete" ? " stale" : " measure"), text: `Reading: ${r.reading}` }),
      h("span", { class: "badge", text: "Not a warning or a forecast" })),
    h("p", { class: "tri-text", text: r.reading_text }),
    h("dl", { class: "tri-layers" }, ...signals),
    span ? h("p", { class: "tri-rate" }, h("strong", { text: "Closest together. ", title: "Tightest span" }),
      `All four within ${span.hours} hours, `, timeEl(span.from), " to ", timeEl(span.to), ".") : null,
    h("p", { class: "tri-rate" }, h("strong", { text: "Weather (Vis, context only). " }), r.weather.text),
    ukmtoContext(c.ukmto),
    h("p", { class: "tri-rate" }, h("strong", { text: "Also in the area. " }),
      `${count(c.notices_other.length, "other new warning")}, ${count(c.notices_standing.length, "standing notice")}, ` +
      `${count((c.notices_renewal || []).length, "scheduled bulletin renewal")}, ` +
      `${count(c.single_source_dips.length, "single-source dip")}, ${count(c.embassy_alerts.length, "other embassy alert")}, ` +
      `${count((c.press_other || []).length, "other press item")}.`),
    tsPercentiles(r),
    r.frequency ? h("p", { class: "tri-rate" }, h("strong", { text: "How often all four would count. " }),
      `${r.frequency.text} ${r.frequency.caution}`) : null,
    r.base_rate ? h("p", { class: "tri-rate" }, h("strong", { text: "How often anyway. ", title: BASE_RATE }), `${r.base_rate.text} ${r.base_rate.caution}`)
      : h("p", { class: "tri-caveat", text: "No archive was read for this picture, so there is no base rate." }),
    ...(r.caveats || []).map((t) => h("p", { class: "tri-caveat", text: t })),
    triageQuestion(r.question_draft));
}
// Join 0.5: each signal's count today against the trailing window's days, one value per signal, never summed.
function tsPercentiles(r) {
  const vals = Object.entries(TS_SIGNALS).map(([key, [, name]]) => [name.split(" (")[0], (r.signals[key] || {}).percentile_today]);
  if (vals.every(([, v]) => v == null)) return null;
  const days = (r.base_rates || {}).days;
  return h("p", { class: "tri-rate" }, h("strong", { text: "Today against its own days. " }),
    vals.map(([n, v]) => `${n} ${v == null ? "no days" : Math.round(v * 100) + "%"}`).join("; ") +
    `. The share of the last ${days} archived days with every layer current that had fewer items than today, per signal; the four are never added.`);
}
// UKMTO's reports in the circle (join 0.4, option D): context beside the reading, credited to UKMTO via Wake.
// Its attacks add to the notice only on a surge against their own rate; the record says which, in its caveats.
function ukmtoContext(uk) {
  if (!uk) return null;
  const n = uk.reports.length;
  const rate = uk.rate || {};
  const said = !n ? "No UKMTO report published in the circle in the look-back."
    : `${count(n, "report")} published in the circle in the look-back, ${uk.attacks_in_lookback} of type Attack` +
      (uk.counts ? ", above their own rate here, so counted toward the notice."
        : rate.enough ? `, within their own rate here (90th percentile ${rate.p90_count}), so not counted.`
        : ", listed only: COP's UKMTO history is not yet long enough for a rate.");
  const rows = uk.reports.slice(0, 6).map((x) => h("span", { class: "tri-item" },
    triageItem(x), h("span", { class: "row-meta" }, " (published ", timeEl(x.published_at), ")")));
  return h("p", { class: "tri-rate" }, h("strong", {}, h("a", { href: `${GLOSSARY}ukmto`, rel: "noopener", title: "UK Maritime Trade Operations, Royal Navy" }, "UKMTO"),
    " reports (context). "), said,
    rows.length ? h("span", { class: "tri-items" }, ...rows) : null, ` ${uk.note} Source: ${uk.credit}.`);
}
function renderThreeSignal() {
  const sec = $("three-signal-sec");
  sec.hidden = !TS_PROGRAMS.some(visibleProgram);
  if (sec.hidden) return;
  const list = $("three-signal");
  if (!threeSignal) {
    $("three-signal-note").textContent = "The four-signal check (three-signal join) is not available for this picture.";
    list.replaceChildren();
    return;
  }
  $("three-signal-note").textContent = `${threeSignal.what} ${threeSignal.not_a_warning}`;
  list.replaceChildren(...threeSignal.records.map(threeSignalRecord));
  const sl = laneById("cop-three-signal");
  $("three-signal-lane").replaceChildren(...(sl ? [laneNote(sl)] : []));
}
// The Hormuz weekly stream (join 0.3): transits and UKMTO's Attack reports side by side, never divided, each against
// its own history. Dates are whole UTC weeks, so they are shown as dates and not moved to the viewer's zone.
function streamBase(n, base) {
  if (!base || !base.enough) return "history too short";
  return `median ${base.median}, 90th pct ${base.p90}${n > base.p90 ? ", above" : ""}`;
}
function streamSeverity(s) {
  const coded = ["L0", "L1", "L2", "L3", "L4"].filter((k) => s[k]).map((k) => `${k}: ${s[k]}`);
  if (s.no_severity) coded.push(`no severity: ${s.no_severity}`);
  if (s.not_coded) coded.push(`not coded yet: ${s.not_coded}`);
  return coded.join(", ") || "none";
}
// Wake compares a week with the same weeks a year earlier or, where traffic has stayed at a new level, with the year before
// it moved, so the dates of the comparison are always named.
function streamEarlier(t) {
  const from = t.median_year_ago_from, to = t.median_year_ago_to;
  return `median ${t.median_year_ago} ${from && to ? `for ${from} to ${to}` : "for an earlier period whose dates are not on file"}`;
}
function streamRow(w) {
  const t = w.transits;
  const flags = [!w.record_whole ? "record not whole" : "", w.still_filling ? "may still grow" : ""].filter(Boolean);
  return h("tr", {},
    h("th", { scope: "row" }, `${w.week} to ${w.week_to}`, flags.length ? h("span", { class: "row-meta", text: ` (${flags.join(", ")})` }) : null),
    h("td", { text: t ? `${t.per_day} a day (90-day median ${t.median_90d}; ${streamEarlier(t)})` : "no data yet" }),
    h("td", { text: `${w.attacks} (${streamBase(w.attacks, w.attacks_base)})` }),
    h("td", { text: w.share_within_150km === null ? "no Attack reports"
      : `${Math.round(w.share_within_150km * 100)}%, ${w.attacks_within_150km} of ${w.attacks}` }),
    h("td", { text: streamSeverity(w.severity) + (w.casualty_reports ? `; casualties in ${w.casualty_reports}` : "") }));
}
function renderHormuzStream() {
  const sec = $("hormuz-stream-sec");
  sec.hidden = !hormuzStream || !visibleProgram("wake");
  if (sec.hidden) return;
  const d = hormuzStream.data_to || {};
  $("hormuz-stream-note").replaceChildren(`${hormuzStream.what} ${hormuzStream.not_a_warning} Built `,
    timeEl(hormuzStream.generated_at), `. Ship crossings counted to ${d.transits || "no data yet"} (a whole UTC day); latest report `,
    timeEl(d.reports), `. ${hormuzStream.reports_coded} of ${hormuzStream.reports_held} reports coded.`);
  const head = ["Week (UTC)", "Ship crossings (PortWatch)", "Attack reports (UKMTO)", "Within 150 km of the strait", "Severity"];
  $("hormuz-stream").replaceChildren(h("table", { class: "stream" },
    h("thead", {}, h("tr", {}, ...head.map((t) => h("th", { scope: "col", text: t })))),
    h("tbody", {}, ...hormuzStream.weeks.slice().reverse().map(streamRow))));
  $("hormuz-stream-foot").replaceChildren(
    ...Object.values(hormuzStream.limits).map((t) => h("p", { class: "tri-caveat", text: t })),
    h("p", { class: "tri-rate", text: `Sources: ${hormuzStream.credit.transits}; ${hormuzStream.credit.reports}.` }));
}
// ---------------------------------------------------------------- space weather (tools/swx.py, data/swx.json)
// The line under "Today" and the reading beside an item. Rules kept here: a level is NOAA's and is shown as NOAA's; a
// forecast is labelled a forecast; the effect lines are printed exactly as the file gives them; and a file or a block
// that was not read says so with the reason. Missing data is never shown as a level.
const SWX_SCALES = { G: "geomagnetic storm", R: "radio blackout", S: "solar radiation storm" };
const SWX_EFFECTS = { gnss: "Satellite navigation (GNSS)", hf: "HF radio", satcom: "Satellite communications",
  spacecraft: "Spacecraft", power: "Power systems", aviation: "Aviation", radiation: "Radiation" };
// A forecast day is a UTC day, so it is written as its UTC date and never moved to the viewer's zone.
function swxDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(day)
    : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
// One scale on the line: the level and its plain name. Why a scale was not read is given under the fold.
function swxScaleRow(s, b) {
  if (!b || b.unread) return h("li", {}, h("b", { text: s }), h("span", { text: `${SWX_SCALES[s]}: not read` }));
  return h("li", {}, h("b", { text: `${s}${b.now}` }),
    h("span", { text: `${SWX_SCALES[s]}: ${b.now ? `${b.name || "level"} (level ${b.now} of 5)` : "below level 1"}` }));
}
// NOAA's 3-day forecast, one row per UTC day: the highest G level expected, and NOAA's chances for R and S.
function swxForecastRows(sc) {
  const days = new Map();
  const put = (r, text) => { if (typeof r.day === "string") days.set(r.day, [...(days.get(r.day) || []), text]); };
  const pct = (v) => Number.isFinite(v);
  for (const r of (sc.G && sc.G.forecast) || []) if (Number.isFinite(r.max)) put(r, r.max ? `G: up to G${r.max}` : "G: below G1");
  for (const r of (sc.R && sc.R.forecast) || []) {
    if (pct(r.p_r1_r2)) put(r, `R1 to R2: ${r.p_r1_r2}%`);
    if (pct(r.p_r3_plus)) put(r, `R3 or higher: ${r.p_r3_plus}%`);
  }
  for (const r of (sc.S && sc.S.forecast) || []) if (pct(r.p_s1_plus)) put(r, `S1 or higher: ${r.p_s1_plus}%`);
  return [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, parts]) =>
    h("li", {}, h("b", {}, h("time", { datetime: day }, swxDay(day)), " UTC"),
      ...parts.flatMap((t) => [" ", h("span", { class: "swx-part", text: t })])));
}
// One ICAO advisory. The words for the issuing centre, the effect, the level and the area are the file's own
// (centre_name, effect_name, level_name, area); where it gives none, the advisory's own codes are shown as they are.
// A level is one the centre observed. One it only forecast is labelled a forecast, never shown as observed.
const swxIsForecast = (a) => String(a.status || "").toLowerCase() === "forecast";
const swxAdvisoryLevel = (a) => (a.level ? `, ${a.level_name ? `${a.level_name} (${a.level})` : a.level}`
  : a.forecast_level ? `, ${a.forecast_level} forecast, none observed` : "");
function swxAdvisoryRow(a) {
  return h("li", {}, h("b", { text: `${a.effect_name || a.effect}${swxAdvisoryLevel(a)}` }),
    swxIsForecast(a) ? ", a forecast" : a.status ? `, ${String(a.status).toLowerCase()}` : "",
    a.centre ? `, issued by ${a.centre_name || a.centre}` : ", issuing centre not given",
    a.area ? `; area ${a.area}` : "", "; from ", timeEl(a.valid_from),
    a.valid_to ? [" to ", timeEl(a.valid_to)] : ", no end given");
}
// The same advisory in a few words for the line: what is affected, how strongly, and the issuing centre's code.
const swxAdvisoryShort = (a) => `${a.effect_name || a.effect}${swxAdvisoryLevel(a)}`
  + `${a.centre ? ` (${a.centre})` : ""}${swxIsForecast(a) ? ", a forecast" : ""}`;
// The fold's line. It is shut only when G, R and S were all read and all are 0; a level of 1 or more, a scale that was
// not read and an old reading all open it. A reader's own choice stands until that changes.
let swxQuiet = null;
function foldSwx(quiet, text) {
  $("swx-sum").textContent = `Space weather: ${text}`;
  if (quiet !== swxQuiet) $("swx-fold").open = !quiet;
  swxQuiet = quiet;
}
function renderSwx() {
  const box = $("swx");
  if (!box) return;
  $("swx-fold").hidden = !swx || typeof swx !== "object" || typeof swx.state !== "string";
  if ($("swx-fold").hidden) { box.hidden = true; return; }
  const old = box.querySelector("details");
  const wasOpen = old ? old.open : false;
  const https = (u) => typeof u === "string" && /^https:\/\//.test(u);
  const tail = h("p", {}, "Collected by ", https(swx.page) ? h("a", { href: swx.page, rel: "noopener" }, "Noisefloor") : "Noisefloor",
    ". ", h("a", { href: "scoring.html#swx" }, "How COP reads space weather"));
  box.hidden = false;
  // The age rule again, at the time the page is drawn: the build applied it about every two hours, and a page left
  // open or a late build can show a reading past the limit. Then the levels are not shown at all.
  const maxAge = Number.isFinite(swx.max_age_hours) && swx.max_age_hours > 0 ? swx.max_age_hours : 3;
  const made = Date.parse(swx.as_of);
  const aged = swx.state === "current" && (Number.isNaN(made) || Date.now() - made > maxAge * 3600e3);
  if (swx.state !== "current" || !swx.scales || aged) {
    const why = !aged ? [`No current space weather reading: ${swx.why || "the build gives no reason"}.`]
      : Number.isNaN(made) ? ["No current space weather reading: the last reading does not say when it was made."]
        : ["No current space weather reading: the last one was made ", timeEl(swx.as_of),
          `, and a reading over ${maxAge} hours old is never shown as current or as quiet.`];
    foldSwx(false, "no current reading");
    box.replaceChildren(h("span", { class: "hname", text: "Space weather" }),
      h("span", { class: "pill stale", text: "No current reading" }),
      h("div", { class: "hmeta swx-body" }, h("p", {}, ...why), tail));
    return;
  }
  const sc = swx.scales, adv = swx.advisories || { unread: "the build does not carry them" };
  const inForce = adv.in_force || [];
  // Series whose next advisory was due and is not on file: not known to be in force or ended, and shown as that.
  const late = adv.unread ? [] : adv.no_later || [];
  const scales = ["G", "R", "S"];
  const highs = scales.filter((s) => sc[s] && Number.isInteger(sc[s].max_24h)).map((s) => `${s}${sc[s].max_24h}`);
  const unread = scales.filter((s) => !sc[s] || sc[s].unread);
  foldSwx(!unread.length && scales.every((s) => sc[s].now === 0),
    `${scales.map((s) => (unread.includes(s) ? `${s} not read` : `${s}${sc[s].now}`)).join(", ")} now`
    + (inForce.length ? `, with ${count(inForce.length, "aviation advisory", "aviation advisories")} in force` : ""));
  const days = swxForecastRows(sc);
  const effects = Object.entries(swx.effects || {}).filter(([, v]) => typeof v === "string" && v);
  const pubs = (swx.credits || []).filter((c) => c && typeof c.publisher === "string");
  const more = h("details", { class: "swx-more" }, h("summary", { text: "Forecast, advisories, effects and sources" }),
    highs.length ? h("p", {}, h("b", { text: "Highest level in the last 24 hours: " }), `${highs.join(", ")}.`) : null,
    ...unread.map((s) => h("p", {}, h("b", { text: `${s} (${SWX_SCALES[s]}) was not read: ` }), `${(sc[s] && sc[s].unread) || "the build does not carry it"}.`)),
    h("p", {}, h("b", { text: "NOAA's forecast for the next 3 UTC days." }), " A forecast, not an observation. Each day "
      + "runs from midnight to midnight UTC. G is the highest geomagnetic storm level NOAA expects that day. The "
      + "percentages are NOAA's chance of a radio blackout (R) and of a solar radiation storm (S) at those levels."),
    days.length ? h("ul", { class: "swx-days" }, ...days) : h("p", { text: "NOAA's forecast was not read." }),
    h("p", {}, h("b", { text: "ICAO space weather advisories." }), " Issued for aviation by the centres ICAO, the UN's civil "
      + "aviation agency, has named. ", adv.unread ? `Not read: ${adv.unread}.` : inForce.length ? "In force:" : "None is in force."),
    !adv.unread && inForce.length ? h("ul", { class: "swx-adv" }, ...inForce.map(swxAdvisoryRow)) : null,
    late.length ? h("p", { text: "The next advisory of these was due and is not on file, so they are not known to be "
      + "in force or ended:" }) : null,
    late.length ? h("ul", { class: "swx-adv" }, ...late.map(swxAdvisoryRow)) : null,
    ...(effects.length ? [h("p", {}, h("b", { text: "Effects." }), " Quoted as Noisefloor's file gives them:"),
      h("dl", { class: "swx-effects" }, ...effects.flatMap(([k, v]) => [h("dt", { text: SWX_EFFECTS[k] || k }), h("dd", { text: v })]))] : []),
    pubs.length ? h("p", {}, h("b", { text: "Sources: " }), ...pubs.flatMap((c, i) => [i ? "; " : null,
      https(c.url) ? h("a", { href: c.url, rel: "noopener" }, c.publisher) : c.publisher,
      c.stale ? " (not current)" : null]), ".") : null);
  more.open = wasOpen;
  box.replaceChildren(h("span", { class: "hname", text: "Space weather" }),
    h("span", { class: "swx-asof" }, "as of ", timeEl(swx.as_of)),
    h("div", { class: "hmeta swx-body" },
      h("ul", { class: "swx-scales" }, ...scales.map((s) => swxScaleRow(s, sc[s]))),
      h("p", { text: "Levels are NOAA's, on its own scales of 1 to 5. " + (adv.unread ? "ICAO aviation advisories: not read."
        : inForce.length ? `ICAO aviation advisories in force: ${inForce.map(swxAdvisoryShort).join("; ")}.`
          : "No ICAO aviation advisory is in force.")
        + (late.length ? ` With no later advisory on file: ${late.map(swxAdvisoryShort).join("; ")}.` : "") }),
      more, tail));
}
// The space weather measured in an item's own hours (cop_swx, tools/swx.py): plain text in no tier's colour, a fact
// beside the item and never its cause. For an item still ahead it is NOAA's forecast for that day, labelled so; an
// item with no reading shows the reason alone.
function swxItemBlock(p) {
  const s = p.cop_swx;
  if (!s || typeof s !== "object" || typeof s.text !== "string") return null;
  const head = s.basis === "forecast" ? "Space weather forecast for that day" : s.basis === "none" ? null : "Space weather in these hours";
  const span = head && typeof s.from === "string"
    ? [": ", timeEl(s.from), typeof s.to === "string" && s.to !== s.from ? [" to ", timeEl(s.to)] : null] : [];
  return h("div", { class: "ladder swx-item" },
    head ? h("p", { class: "ladder-h" }, head, ...span.flat()) : null,
    h("p", { text: s.text }),
    typeof s.noaa_says === "string" && s.noaa_says ? h("p", {}, "NOAA's description of that level: ", s.noaa_says) : null,
    h("p", {}, h("a", { href: "scoring.html#swx" }, "How COP reads space weather")));
}
function renderHealth() {
  $("health").replaceChildren(...health.programs.map((hp) => {
    const prog = PROGS[hp.id];
    const lint = hp.lint;
    const bits = [];
    const through = hp.data_through || hp.data_as_of;  // a whole-day item counts to the end of its day
    bits.push(through ? ["Data through ", timeEl(through)] : ["No data"]);
    // Counted from the picture as the page reads it (15 Nov 2026): an anomaly is unusual against its program's own
    // baseline, a warning is a program's own judgment, and an item past its valid-until time no longer stands out.
    const live = today.features.filter((f) => f.properties.cop_program === hp.id && !f.properties.cop_expired);
    const unusual = live.filter((f) => f.properties.tier === "anomaly").length;
    const warned = live.filter((f) => f.properties.tier === "warning").length;
    bits.push(` · ${count(hp.items, "finding")}, ${unusual} unusual for that program`
      + (warned ? `, ${count(warned, "warning")}` : ""));
    if (hp.fetch.ok) bits.push(` · fetched in ${hp.fetch.seconds} s`);
    else bits.push(` · fetch failed${hp.from_previous ? ": showing the last good copy" : ""}`);
    if (lint) bits.push(lint.errors ? ` · ${count(lint.errors, "format problem")} (feed contract)` : " · passes the format checks (feed contract)");
    // A program that reports each source's health (config "source_health"): the sources its last run did not read well.
    const src = hp.sources;
    if (src && src.total) bits.push(src.not_read.length
      ? ` · ${src.not_read.length} of ${src.total} sources not current: ${src.not_read.map((s) => `${s.id} (${s.state || "not read"})`).join(", ")}`
      : src.total === 2 ? " · both sources current" : ` · all ${src.total} sources current`);
    const bad = hp.dropped ? hp.dropped.count : 0;  // items the build could not read, left out of the picture
    if (bad) bits.push(` · ${count(bad, "malformed item")} left out`);
    return h("div", { class: "hrow" },
      h("span", { class: "hname" }, dotFor(hp.id, { cop_stale: hp.state === "stale" }), prog.name),
      h("span", { class: `pill ${hp.state}`, text: STATE_WORD[hp.state] || hp.state }),
      h("span", { class: "hmeta" }, ...bits.flat(), " · ", h("a", { href: hp.site, rel: "noopener" }, "Open"), " · ",
        h("a", { href: hp.feed, rel: "noopener" }, "Feed")));
  }));
}
function renderBar() {
  // Programs compared by what their data covers to (data_through), so a whole-UTC-day item stamped at the day's start
  // is not read as a day older than a moment stamped at the day's end.
  const through = (p) => p.data_through || p.data_as_of;
  const live = health.programs.filter((p) => p.state !== "stale" && through(p));
  const oldest = live.sort((a, b) => through(a).localeCompare(through(b)))[0];
  const bar = $("bar-times");
  // Each reading sits in its own span, so a narrow header can wrap between readings, never inside one.
  bar.replaceChildren(h("span", { class: "bt" }, h("span", { class: "bt-long" }, "Picture built"), h("span", { class: "bt-short" }, "Built"), " ", h("b", {}, timeEl(health.generated_at))),
    h("span", { class: "bt-sep" }, " · "),
    ...(oldest ? [h("span", { class: "bt" }, "Data ", h("span", { class: "bt-long" }, "through"), h("span", { class: "bt-short" }, "to"), " ", timeEl(through(oldest))), " ",
      h("span", { class: "bt" }, `(oldest: ${PROGS[oldest.id].name})`)] : [h("span", { class: "bt" }, "No current data")]));
}
function renderCredits() {
  const box = $("credits");
  box.querySelectorAll(".prog-credit").forEach((e) => e.remove());
  for (const hp of health.programs) if (hp.attribution) box.append(h("p", { class: "prog-credit", text: hp.attribution }));
  box.querySelectorAll(".updated").forEach((e) => e.remove());
  box.append(h("p", { class: "updated" }, "Updated ", timeEl(health.generated_at), ". Not for navigation or safety decisions."));
  if (!box.querySelector(".share")) box.append(embedBlock("embed/", "COP: today's picks", 320, "Embed today's picks:"));
}
// "How COP reads", first line: what today's picture holds, counted from the snapshot (15 Nov 2026). The page used to
// say every finding was a measurement outside its usual range, while it carried forecasts and mostly routine items.
function renderHow() {
  const all = today.features.map((f) => f.properties);
  const forecasts = all.filter((p) => p.kind === "forecast").length;
  const judgments = all.filter((p) => p.kind === "assessment").length;
  const observed = all.length - forecasts - judgments;
  const anomalies = all.filter((p) => p.tier === "anomaly" && !p.cop_expired).length;
  const warnings = all.filter((p) => p.tier === "warning" && !p.cop_expired).length;
  let text = `Today's picture holds ${count(all.length, "finding")}. ${observed.toLocaleString("en-US")} `
    + `${observed === 1 ? "is a measurement or a report" : "are measurements or reports"}, each from one program, and `
    + `${anomalies ? anomalies.toLocaleString("en-US") : "none"} of them ${anomalies === 1 ? "stands" : "stand"} out against `
    + `${anomalies === 1 ? "its" : "their"} program's usual levels. `;
  if (forecasts + judgments) {
    const judged = [forecasts ? count(forecasts, "forecast") : null, judgments ? count(judgments, "assessment") : null].filter(Boolean);
    text += `${judged.join(" and ")} ${forecasts + judgments === 1 ? "is a judgment" : "are judgments"}, not `
      + `${forecasts + judgments === 1 ? "a measurement" : "measurements"}: each carries a likelihood and a separate confidence, and is `
      + `labelled as its program's own. ${warnings ? count(warnings, "is a warning", "are warnings") : "None is a warning"} today.`;
  } else {
    text += "No program has published a forecast or an assessment today. When one does, it shows here as that program's "
      + "own judgment, with a likelihood and a separate confidence.";
  }
  $("how-counts").textContent = text;
}
function renderLegend() {
  const lg = $("legend");
  const wasOpen = lg.querySelector("details") ? lg.querySelector("details").open : !phone.matches;  // folded on phones
  const d = h("details", { class: "legend-d" }, h("summary", { text: "Map key" }),
    h("div", { class: "lg-items" },
      ...CFG.programs.map((p) => h("span", { class: "lg" }, dotFor(p.id), `${p.name} (${p.family})`)),
      h("span", { class: "lg" }, dotFor(CFG.programs[0].id, { status_class: "claimed" }), "Hollow: a claim"),
      h("span", { class: "lg" }, h("span", { class: "swatch-dash", "aria-hidden": "true" }), "Dashed: country-level or a legal area"),
      h("span", { class: "lg" }, h("span", { class: "swatch-ring", "aria-hidden": "true" }), "Ring: country-level, at its label point"),
      h("span", { class: "lg" }, h("span", { class: "swatch-line", "aria-hidden": "true" }), "Line: a route or trackline in a notice"),
      h("span", { class: "lg" }, dotFor(CFG.programs[0].id, { cop_stale: true }), "Grey: no current data")));
  d.open = wasOpen;
  lg.replaceChildren(d);
}

// ---------------------------------------------------------------- URL state: place, preset, routine, selection
function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get("p") && CFG.presets[q.get("p")]) state.preset = q.get("p");
  state.tag = TAG_KEYS.has(q.get("t")) ? q.get("t") : null;
  state.theatre = THEATRES[q.get("th")] ? q.get("th") : "";
  state.routine = q.get("r") === "1";
  if (q.get("i")) state.selected = q.get("i");
  const m = /^(-?[\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)$/.exec(q.get("map") || "");
  state.view = m ? { zoom: +m[1], center: [+m[3], +m[2]] } : null;
}
let hashTimer;
// Browser title per view: the selected item's title, else the active preset, else the home title.
const HOME_TITLE = document.title;
function updateTitle() {
  const f = state.selected && BY_ID.get(state.selected);
  const t = f ? String(f.properties.title || "").trim() : "";
  const label = state.theatre ? THEATRES[state.theatre].label : state.preset !== "all" ? CFG.presets[state.preset] : "";
  const short = t.length > 70 ? t.slice(0, 69).trimEnd() + "…" : t;
  document.title = short ? `${short} · COP` : label ? `${label} · COP` : HOME_TITLE;
}
function writeHash() {
  updateTitle();
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const c = map.getCenter();
    const q = new URLSearchParams();
    if (!map.noMap) q.set("map", `${map.getZoom().toFixed(2)}/${c.lat.toFixed(2)}/${c.lng.toFixed(2)}`);
    if (state.preset !== "all") q.set("p", state.preset);
    if (state.tag) q.set("t", state.tag);
    if (state.theatre) q.set("th", state.theatre);
    if (state.routine) q.set("r", "1");
    if (state.selected) q.set("i", state.selected);
    history.replaceState(null, "", "#" + q.toString());
  }, 250);
}
map.on("moveend", writeHash);
// Back, forward or an edited address: apply the hash again. (The page's own writes use replaceState, which does not fire this.)
window.addEventListener("hashchange", () => {
  const prev = state.selected;
  state.preset = "all"; state.selected = null;
  readHash();
  refreshLayers(); renderPanel(); renderDirection();
  if (state.selected && BY_ID.has(state.selected)) select(state.selected, { fly: true });
  else { if (prev) closeCard(); state.selected = null; }
  if (state.view) map.jumpTo(state.view);
  updateTitle();
});

// ---------------------------------------------------------------- phone sheet, keys, time
const SHEETS = ["sheet-peek", "sheet-half", "sheet-full"];
function setSheet(s) {
  const panel = $("panel");
  SHEETS.forEach((x) => panel.classList.toggle(x, x === s));
  $("sheet-handle").setAttribute("aria-label", s === "sheet-full" ? "Show less of the panel" : "Show more of the panel");
}
$("sheet-handle").addEventListener("click", () => {
  const cur = SHEETS.find((s) => $("panel").classList.contains(s)) || "sheet-half";
  setSheet(SHEETS[(SHEETS.indexOf(cur) + 1) % SHEETS.length]);
});
$("show-routine").addEventListener("change", (e) => { state.routine = e.target.checked; refreshLayers(); renderPanel(); writeHash(); });
// "Filed under": every tag value carried today, grouped by framework, with how many items carry it.
$("tag-filter").replaceChildren(h("option", { value: "", text: "Any framework tag" }),
  ...TAG_CHOICES.map((g) => h("optgroup", { label: g.name },
    ...g.values.map((v) => h("option", { value: v.key, text: `${v.name} (${v.count.toLocaleString("en-US")} ${v.count === 1 ? "item" : "items"})` })))));
$("tag-filter").value = state.tag || "";
$("tag-filter").addEventListener("change", (e) => {
  state.tag = e.target.value || null; state.showAllAlso = state.showAllOff = state.showAllWarn = false;
  refreshLayers(); renderPanel(); writeHash();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.selected) closeCard(); });
if (T) { T.mountSettings($("time-settings")); T.onChange(() => renderTimes(document)); }

// ---------------------------------------------------------------- start
renderLegend();
renderPanel();
updateTitle();
if (state.view) map.jumpTo(state.view);
else if (state.theatre) map.once("load", flyToTheatre);
else map.once("load", fitPicks);
if (state.selected && BY_ID.has(state.selected)) map.once("load", () => select(state.selected, { fly: !state.view }));
