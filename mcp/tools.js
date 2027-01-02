// The tools of COP's MCP server, as plain functions over the files tools/agent_index.py writes to site/data/agent/
// (index.json, items/NN.json, programs.json, verdict.json) plus COP's own data/picks.json. No SDK and no Cloudflare
// imports, so `node --test mcp/` can run them directly. server.js wraps them for MCP.
//
// Every result carries `as_of` (when the data it rests on was built), `stale` where a part is a last good copy, and
// the attribution lines of the programs it draws on, so an agent can cite and date every answer.

import { NOTICES_NAME, NOTICES_NOTE, WATCHES, kindWords, ruleFor } from "./rules.js";

export const LIMIT_DEFAULT = 20;
export const LIMIT_MAX = 50;
export const KINDS = ["observation", "assessment", "forecast"];
export const TIERS = ["routine", "anomaly", "warning"]; // routine and anomaly are measured; warning is judged
const TIER_RANK = { warning: 0, anomaly: 1, routine: 2 };
// An item's prominence (Orbit, from orbit-2.89) orders items of one tier for reading; it is not a tier. An item with
// none counts as standard. Tier decides first, prominence second, then the caller's own tie-breaks.
const PROMINENCE_RANK = { lead: 0, standard: 1, background: 2 };
export const rankOf = (tier, prominence) => (TIER_RANK[tier] ?? 9) * 10 + (PROMINENCE_RANK[prominence] ?? PROMINENCE_RANK.standard);
const HOUR = 3600 * 1000;

const MEASURED_NOTE =
  "Every item here is a measurement or a report (kind observation), not a warning or a prediction, unless its tier " +
  "is warning or its kind is assessment or forecast. Tier anomaly means unusual against that program's own baseline.";

export class ToolError extends Error {}

// The kit's framework tags and topic key, each a list on every item (tools/agent_index.py TAGS): PMESII-PT
// operational variables, the information environment's aspects, ASCOPE civil considerations, and CISA's National
// Critical Functions (`ncf`), the suite's topic key.
export const TAGS = ["pmesii_pt", "ie_aspect", "ascope", "ncf"];
export const SAME_TOPIC_MAX = 10;
const TAG_NOTE =
  "pmesii_pt, ie_aspect and ascope are how each program files its items under the doctrine frameworks (the kit's " +
  "vocab/frameworks.json); ncf is the topic key, CISA's National Critical Functions used as a list of topics " +
  "(vocab/infrastructure.json). They say what an item is about, not how serious it is.";
const SAME_TOPIC_NOTE =
  "Items from other programs that carry one of this item's ncf topic keys, so the same topic in another layer. A " +
  "shared key is how the programs file their items; it does not mean the events are linked, that one caused the " +
  "other, or that anything will follow. Read each item on its own terms.";

// Index rows are columnar ({fields, rows}). The hot path filters the raw arrays by column number and builds objects
// only for the rows it returns: turning all ~1,000 rows into objects first cost more CPU than the search itself.
// Columns listed in `codes` (program, kind, tier, status_class, us_person_data, stale; 15 Nov 2026; and
// data_as_of_precision, 16 Nov 2026) hold a number into
// codes[column], so filters compare numbers and only returned rows are decoded. An index without `codes` reads as is.
const columnsCache = new WeakMap();
export function cols(index) {
  let c = columnsCache.get(index);
  if (!c) {
    c = Object.fromEntries(index.fields.map((k, i) => [k, i]));
    columnsCache.set(index, c);
  }
  return c;
}

const decodersCache = new WeakMap();
export function decoders(index) {
  let d = decodersCache.get(index);
  if (!d) {
    const codes = index.codes || {};
    d = index.fields.map((k) => codes[k] || null);
    decodersCache.set(index, d);
  }
  return d;
}

// The stored form of a value in a column: its code, or -1 when no row has it (so nothing matches).
function stored(index, field, value) {
  const list = (index.codes || {})[field];
  return list ? list.indexOf(value) : value;
}

export function toObject(index, r) {
  const f = index.fields;
  const d = decoders(index);
  const o = {};
  for (let i = 0; i < f.length; i++) o[f[i]] = d[i] ? d[i][r[i]] : r[i];
  return o;
}

// Every row as an object (tests and small callers; the tools themselves don't need it).
const objects = new WeakMap();
export function rowsOf(index) {
  if (!objects.has(index)) objects.set(index, index.rows.map((r) => toObject(index, r)));
  return objects.get(index);
}

function ageHours(iso, now) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? Math.round(((now - t) / HOUR) * 10) / 10 : null;
}

export const SITE_URL = "https://cop.theintelligence.company";
export const COP_CREDIT = `COP, The Intelligence Company (${SITE_URL})`;

export function attributionFor(index, programIds) {
  const out = [COP_CREDIT];
  for (const id of [...new Set(programIds)].sort()) {
    const p = index.programs[id];
    if (p && p.attribution) out.push(p.attribution);
  }
  return out;
}

// An item past its own valid_until is expired (since 24 Nov 2026): its program still lists it, but what it
// reports no longer holds. Every row says so, judged at the time of the call, since the snapshot is up to 2 h old.
export function isExpired(validUntil, now) {
  const t = Date.parse(validUntil || "");
  return Number.isFinite(t) && t < now;
}

// site: the program's own site, given in `link`'s place for an item with no page of its own (28 Dec 2026: 302 items),
// so every row can be cited by an id and an address.
export function publicRow(r, now, site = null) {
  const { shard, near_countries: near, ...rest } = r; // shard is the server's business
  if (near && near.length) rest.near_countries = near;
  if (!rest.link && site) Object.assign(rest, { link: site, link_is: "the program's site; this item has no page of its own" });
  if (rest.data_as_of_precision == null) delete rest.data_as_of_precision; // said only for a date-only item
  if (rest.level_changed_at == null) delete rest.level_changed_at; // said only for a volcano alert (rules.js)
  if (rest.change == null) { delete rest.change; delete rest.changed_at; } // said only for a notice that changed
  if (now !== undefined) rest.expired = isExpired(rest.valid_until, now);
  return rest;
}

export function busEnvelope(index, now) {
  return {
    as_of: index.bus_generated_at,
    age_hours: ageHours(index.bus_generated_at, now),
    source: index.bus_url,
  };
}

// --- parts of a program that are not current -------------------------------------------------------------------------

// A program is judged by its newest item, so one part can be weeks old behind a "fresh" program (Wake's port and
// chokepoint counts, Dec 2026: read by hand once a week, beside UKMTO's reports, read hourly). A part is the items of
// one program that share the second piece of their id (wake:port:...). It is not current when every one of its items
// is marked stale by the build or is past its own valid_until, and the newest was measured over LANE_OLD_DAYS ago.
export const LANE_OLD_DAYS = 7;
const partsCache = new WeakMap();
export function partOf(id) {
  const p = String(id || "").split(":");
  return p.length > 2 && /^[a-z][a-z-]*$/.test(p[1]) ? `${p[0]}:${p[1]}` : null;
}
function parts(index) {
  let out = partsCache.get(index);
  if (out) return out;
  const C = cols(index);
  const staleCodes = decoders(index)[C.stale];
  const progs = decoders(index)[C.program];
  out = new Map();
  for (const r of index.rows) {
    const part = partOf(r[C.id]);
    if (!part) continue;
    let x = out.get(part);
    if (!x) out.set(part, (x = { part, program: progs ? progs[r[C.program]] : r[C.program], items: 0, unexpiring: false, all_stale: true, newest: "", valid_to: "" }));
    x.items += 1;
    if (!(staleCodes ? staleCodes[r[C.stale]] : r[C.stale])) x.all_stale = false;
    x.newest = String(r[C.data_as_of] || "") > x.newest ? String(r[C.data_as_of]) : x.newest;
    const until = C.valid_until === undefined ? null : r[C.valid_until];
    if (!until) x.unexpiring = true;
    else if (until > x.valid_to) x.valid_to = until;
  }
  partsCache.set(index, out);
  return out;
}

// [{domain, state, data_as_of, items, note}], one for each part that is not current, in the shape of data_gaps. A
// program that is itself stale is left to its own gap.
export function partGaps(index, now, programIds = null, only = null) {
  const out = [];
  for (const x of parts(index).values()) {
    if (programIds && !programIds.includes(x.program)) continue;
    if (only && !only.includes(x.part)) continue;
    const prog = (index.programs || {})[x.program] || {};
    if (prog.state === "stale") continue;
    const done = x.all_stale || (!x.unexpiring && isExpired(x.valid_to, now));
    if (!done || !(now - Date.parse(x.newest) > LANE_OLD_DAYS * 24 * HOUR)) continue;
    const day = x.newest.slice(0, 10);
    out.push({ domain: x.part, state: "stale", data_as_of: x.newest, items: x.items,
      note: `${prog.name || x.program}'s ${x.part.split(":")[1]} items (${x.items}, ids ${x.part}:...) end on ${day}` +
        `${x.valid_to && isExpired(x.valid_to, now) ? ` and ran past their valid_until on ${x.valid_to.slice(0, 10)}` : ""}: ` +
        "there is no current reading of them, though the program's other items are current. Give the date with any " +
        "figure from them (search_items with include_expired true lists them)." });
  }
  return out.sort((a, b) => (a.domain < b.domain ? -1 : 1));
}

// --- space weather ---------------------------------------------------------------------------------------------------

// Noisefloor collects space weather once for the suite; COP's build reads that one file (tools/swx.py) and
// tools/agent_index.py carries the status in programs.json as `space_weather`. Here it is only laid out and dated.
// The rule, as tools/swx.py states it in the status (`voice`); used when a build carried no status at all.
export const SWX_RULE =
  "Space weather is shown as measured: NOAA's levels are NOAA's classification, forecasts are labelled forecasts, " +
  "and a reading beside an item is never given as the item's cause.";
export const SWX_COLLECTED_BY = "Noisefloor, The Intelligence Company";
const SWX_NOTE =
  "Collected by Noisefloor from NOAA SWPC, the ICAO space weather centres and ESA; COP reads Noisefloor's one file. " +
  "noaa_scales_now is NOAA's own classification at as_of on its G (geomagnetic storm), R (radio blackout) and S " +
  "(solar radiation storm) scales, level 0 to 5 (0 is below the scale's lowest level): quote a level as NOAA's. " +
  "noaa_forecast is NOAA's forecast for the next 3 UTC days (G: the highest level and Kp expected that day; R and " +
  "S: NOAA's probabilities in percent): call it a forecast, never an observation. icao_advisories lists the ICAO " +
  "space weather advisories in force with the centre that issued each (status forecast marks one issued as a " +
  "forecast). effects are quoted exactly as Noisefloor's file gives them. A part marked not_read has no current " +
  "reading, which is never the same as quiet. get_item gives what was measured in one item's own hours.";
const SWX_NONE_NOTE =
  "No current reading: space weather was not read, or the last reading is too old to give as current. This says " +
  "nothing about conditions, so never report it as quiet, calm or level 0.";
const SWX_FORECAST_LABEL = "NOAA's forecast for the next 3 UTC days: a forecast, not an observation.";
export const SWX_BESIDE_NOTE =
  "space_weather_in_its_hours (null for a kind of item COP puts none beside) is the space weather measured in " +
  "this item's own hours: NOAA's planetary Kp and the G level NOAA gives it, and the ICAO advisories that covered " +
  "those hours. basis says what it rests on: observed, estimated (NOAA's values not yet final), forecast (NOAA's " +
  "forecast for an item still ahead: call it a forecast) or none (no reading for those hours, which is never the " +
  "same as quiet). It is a fact beside the item: never present it as the item's cause.";

function swxNone(doc, why, now) {
  const asOf = (doc && doc.as_of) || null;
  return {
    state: "none",
    reading: "no current reading",
    why,
    as_of: asOf,
    age_hours: asOf ? ageHours(asOf, now) : null,
    summary: `No current space weather reading: ${why}.`,
    note: SWX_NONE_NOTE,
    collected_by: (doc && doc.collected_by) || SWX_COLLECTED_BY,
    source: (doc && doc.source) || null,
    rule: (doc && doc.voice) || SWX_RULE,
  };
}

// doc: programs.json's `space_weather` (absent in data built before it was carried). The build judges the reading
// current when Noisefloor's file is at most max_age_hours old; the same line is held again at the time of the call,
// since the snapshot itself can be hours old: an old reading is no current reading, never the level "now".
export function spaceWeather(doc, now) {
  if (!doc || typeof doc !== "object") return swxNone(null, "this snapshot carries no space weather status", now);
  if (doc.state !== "current") return swxNone({ ...doc, as_of: null }, doc.why || "the build gave no reason", now);
  const age = ageHours(doc.as_of, now);
  if (age === null) return swxNone({ ...doc, as_of: null }, "the reading does not say when it was made", now);
  const max = Number.isFinite(doc.max_age_hours) ? doc.max_age_hours : null;
  if (max !== null && age > max) {
    return swxNone(doc, `the last reading was made ${age} hours ago; over ${max} hours reads as no current ` +
      "reading, never as quiet", now);
  }
  const scales = doc.scales || {};
  const levels = {};
  const forecast = { label: SWX_FORECAST_LABEL };
  for (const s of ["G", "R", "S"]) {
    const b = scales[s];
    if (!b || typeof b !== "object" || "unread" in b || !Number.isInteger(b.now)) {
      const why = (b && b.unread) || "the status does not carry it";
      levels[s] = { not_read: why };
      forecast[s] = { not_read: why };
      continue;
    }
    const { now: level, forecast: rows, ...rest } = b;
    levels[s] = { level, ...rest };
    forecast[s] = Array.isArray(rows) ? rows : [];
  }
  const adv = doc.advisories || {};
  return {
    state: "current",
    reading: "current",
    as_of: doc.as_of,
    age_hours: age,
    summary: doc.summary ?? null,
    note: SWX_NOTE,
    collected_by: doc.collected_by || SWX_COLLECTED_BY,
    source: doc.source ?? null,
    noaa_scales_now: levels,
    noaa_forecast: forecast,
    icao_advisories: Array.isArray(adv.in_force)
      // no_later: the centre's next advisory was due and is not on file, so neither in force nor ended
      ? { in_force: adv.in_force, no_later: Array.isArray(adv.no_later) ? adv.no_later : [] }
      : { not_read: adv.unread || "the status does not carry them" },
    effects: doc.effects || {},
    credits: Array.isArray(doc.credits) ? doc.credits : [],
    rule: doc.voice || SWX_RULE,
  };
}

// --- suite_status ---------------------------------------------------------------------------------------------------

// index: index.json, or null; with it, a program with a part that is not current says so and reads "partly stale".
export function suiteStatus(programs, now, index = null) {
  const gaps = index ? partGaps(index, now) : [];
  const inCop = (p) => {
    const mine = gaps.filter((g) => index.programs[p.id] && g.domain.startsWith(`${p.id}:`));
    if (!p.cop || !mine.length) return p.cop ?? null;
    return { ...p.cop, state: "partly stale", newest_item_state: p.cop.state,
      not_current: mine.map(({ domain, data_as_of, items }) => ({ part: domain, items, data_as_of })) };
  };
  return {
    as_of: programs.bus_generated_at,
    age_hours: ageHours(programs.bus_generated_at, now),
    source: programs.bus_url,
    rebuilt_every_hours: programs.bus_refresh_hours,
    note:
      "COP merges every live program's feed into one snapshot. state: fresh, late or stale judges each program's " +
      "newest data against its own fresh_hours and stale_hours; partly stale means the newest items are current but " +
      "the parts named in not_current are not, each with the date its data ends; a program with from_previous true failed to fetch " +
      "and shows its last good copy. Planned programs publish nothing yet. page_check is the hub's last site check " +
      "of the program's page (opened in headless Chrome twice a day): ok false means the page failed to load, run " +
      "its scripts or draw its map, whatever its data says; null means the check does not cover that page or was " +
      "not readable at COP's last build. in_cop.refresh is the program's expected schedule (every_hours, runs, UTC " +
      "start times), its last update as COP read it and status: on_time, or late when the last update is more than " +
      "late_after_hours old at COP's build (a run missed), or not_read; the same table is on the page /refresh.html. " +
      "layer_freshness (on Noisefloor) names each of its layers whose own freshness is not ok, with the newest day " +
      "and the window allowed; read false means Noisefloor's board was not read, which is not the same as every " +
      "layer being fine, and it never changes the program's state above. " +
      "space_weather is the space weather status Noisefloor collects for the suite (its own note says how to quote it).",
    page_check: programs.page_check ?? null,
    space_weather: spaceWeather(programs.space_weather, now),
    programs: programs.programs.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      ...(p.status_note ? { status_note: p.status_note } : {}),
      family: p.family,
      watches: WATCHES[p.id] || (p.owns || []).join("; ") || null,
      site: p.site ?? null,
      feed: p.feed ?? null,
      terms: p.terms ?? null,
      fresh_hours: p.fresh_hours ?? null,
      stale_hours: p.stale_hours ?? null,
      in_cop: inCop(p),
      page_check: p.page_check ?? null,
      ...(p.layer_freshness ? { layer_freshness: p.layer_freshness } : {}),
    })),
  };
}

// --- how late a source usually is ------------------------------------------------------------------------------------

// tools/delays.py measures it from COP's ledger, by the kind of item and its first source. kindOf mirrors kind_of there.
export function kindOf(id) {
  const s = String(id || "");
  if (!s.includes(":")) return s.split("-").slice(0, 2).join("-");
  const [head, ...rest] = s.split(":");
  const word = rest.slice(0, -1).find((x) => /^[A-Za-z][A-Za-z0-9-]*$/.test(x));
  return word ? `${head}:${word}` : head;
}
const hasFigure = (s) => ["event", "dated"].some((b) => s[b] && s[b].median_hours !== undefined);
const delayRow = ({ program, source, ...rest }) => rest; // eslint-disable-line no-unused-vars

// One program's sources: those with a figure, and the rest by name with the reason they have none.
export function usualDelay(delays, id) {
  if (!delays) return null;
  const mine = (delays.sources || []).filter((s) => s.program === id);
  const why = (s) => {
    const sum = (k) => Math.max((s.event || {})[k] || 0, (s.dated || {})[k] || 0);
    if (sum("found_late") >= s.rows / 2) return `${sum("found_late")} of ${s.rows} items were there before COP began to read the source on ${s.from_day}`;
    if (sum("ahead") >= s.rows / 2) return `${sum("ahead")} of ${s.rows} items are dated ahead of the day they were seen`;
    if (s.build_time_only) return "the item's date is only the time the program read it";
    return `${s.rows} items, under the ${delays.min_rows} it takes`;
  };
  return { window: delays.window, note: delays.note, sources: mine.filter(hasFigure).map(delayRow),
    no_figure: mine.filter((s) => !hasFigure(s)).map((s) => `${s.kind} (${s.publisher || s.source || "no source named"}): ${why(s)}`) };
}

function itemDelay(delays, program, id, sources) {
  const src = ((sources || [])[0] || {}).id ?? null;
  const s = delays && (delays.sources || []).find((x) => x.program === program && x.kind === kindOf(id) && x.source === src);
  if (!s || !hasFigure(s)) return null;
  const at = (b, from) => (s[b] && s[b].median_hours !== undefined
    ? `${s[b].median_hours} hours after ${from} (nine in ten within ${s[b].slow_hours}${s[b].day_precision ? "; the dates give only the day, so this can be up to 24 hours too long" : ""})` : null);
  return `Items of this kind from ${s.publisher || s.source} usually reach COP ${[at("event", "what they describe began"), at("dated", "the date on them")].filter(Boolean).join(", and ")}, ` +
    `measured from ${delays.window.from} to ${delays.window.to}. It describes the past, not this item.`;
}

// suite_status for one program: its whole entry, with nothing left out.
export function oneProgram(status, id, delays = null) {
  if (!id) return status;
  const programs = status.programs.filter((p) => p.id === id);
  if (!programs.length) throw new ToolError(`No program "${id}". Programs: ${status.programs.map((p) => p.id).join(", ")}.`);
  const { as_of, age_hours, source, rebuilt_every_hours, note } = status;
  return { as_of, age_hours, source, rebuilt_every_hours, note, one_program: id, programs, usual_delay: usualDelay(delays, id) };
}

// --- search_items ---------------------------------------------------------------------------------------------------

// The words of a search, and of the text they are looked for in: lower case, no accents, split at anything that is not
// a letter or a digit. "Words to find" means every word, in any order (28 Dec 2026: the whole string was matched as one
// piece, so "Strait of Hormuz attack" found nothing beside "Attack, Strait of Hormuz").
const SMALL_WORDS = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "near", "of", "on", "or", "the", "to", "with"]);
export function fold(s) {
  const t = String(s || "");
  if (/^[\x00-\x7f]*$/.test(t)) return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); // most titles, and much faster
  return t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function searchWords(text) {
  const all = [...new Set(fold(text).split(" ").filter(Boolean))];
  const kept = all.filter((w) => !SMALL_WORDS.has(w));
  return kept.length ? kept : all;
}
// A plural finds its singular ("attacks", "Attack"). A word of up to three letters must start a word ("war" is not in
// "Delaware"); a longer one may sit inside one, as before.
export function hasWord(folded, w) {
  const find = (x) => (x.length > 3 ? folded.includes(x) : ` ${folded}`.includes(` ${x}`));
  return find(w) || (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") && find(w.slice(0, -1)));
}
const foldedCache = new WeakMap();
export function foldedRows(index) {
  let f = foldedCache.get(index);
  if (!f) {
    const C = cols(index);
    f = new Map(index.rows.map((r) => [r, fold(`${r[C.title] || ""} ${r[C.id] || ""} ${kindWords(r[C.id])}`)]));
    foldedCache.set(index, f);
  }
  return f;
}
const CLOSEST_MAX = 5;

// A search for GPS interference in a place that finds none (29 Dec 2026): the result said nothing of why that proves
// little, and direction.json, which does, covers only COP's own areas. The rows Noisefloor files there can be of another
// kind (a count of military aircraft), so the note rests on the interference items alone.
const GPS_WORD = /^(gps|gnss|jam\w*|spoof\w*)$/;
const NOT_INTERFERENCE = /^noisefloor-(milair|roti|limb|swx|summary)/;
export const isInterference = (id) => /^noisefloor-/.test(id) && !NOT_INTERFERENCE.test(id);
let regionNames = null; // made once: making one for each name took most of the first call's time
export function countryName(code) {
  try { return (regionNames ||= new Intl.DisplayNames(["en"], { type: "region" })).of(code) || code; } catch { return code; }
}
function gpsNote(index, { programs, words, country, placed, hits }) {
  if (programs && !programs.includes("noisefloor")) return {};
  const gps = words.some((w) => GPS_WORD.test(w) || (programs && w === "interference"));
  if (!gps && (words.length || !programs)) return {}; // the search is not about GPS
  if (!placed && hits.length) return {};
  if (hits.some((h) => isInterference(h[3]))) return {};
  const c = index.gps_coverage;
  const on = c && country && (c.not_covered.includes(country) ? "had no aircraft data" : c.thin.includes(country) ? "heard few aircraft" : null);
  return { gps_note: "No GPS interference item matches. That is no finding that GPS worked normally: Noisefloor sees " +
    "interference only through the aircraft it hears, so where few aircraft are heard, interference can go unseen." +
    (on ? ` It ${on} over ${countryName(country)} on ${c.day}.` : "") };
}

function toRad(d) {
  return (d * Math.PI) / 180;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Distance from (lat, lon) to an item: to its box when it has one (0 inside it), else to its point.
export function distanceKm(row, lat, lon) {
  if (row.bbox) {
    const [w, s, e, n] = row.bbox;
    const clat = Math.min(Math.max(lat, s), n);
    const clon = w <= e ? Math.min(Math.max(lon, w), e) : lon; // a box across the antimeridian: compare latitude only
    return haversineKm(lat, lon, clat, clon);
  }
  if (row.point) return haversineKm(lat, lon, row.point[1], row.point[0]);
  return null;
}

// opts is for show_map (mcp/map.js), which may list more and counts the matches that have a point.
export function searchItems(index, args, now, opts = {}) {
  const a = args || {};
  const known = Object.keys(index.programs);
  const programs = a.program == null ? null : [].concat(a.program);
  for (const p of programs || []) {
    if (!known.includes(p)) throw new ToolError(`Unknown program "${p}". Programs in the snapshot: ${known.join(", ")}.`);
  }
  const country = a.country ? String(a.country).toUpperCase() : null;
  const state = a.state ? String(a.state).toUpperCase() : null;
  const words = a.text ? searchWords(a.text) : [];
  if (a.text && !words.length) throw new ToolError(`text "${a.text}" has no letters or digits to look for.`);
  const folded = words.length ? foldedRows(index) : null;
  const since = a.since ? Date.parse(a.since) : null;
  if (a.since && !Number.isFinite(since)) throw new ToolError(`since must be an ISO 8601 time, got "${a.since}".`);
  const near = a.near || null;
  const limit = Math.min(Math.max(1, a.limit ?? opts.limit ?? LIMIT_DEFAULT), opts.max ?? LIMIT_MAX);
  const offset = Math.max(0, Math.floor(a.offset ?? 0));
  const includeExpired = Boolean(a.include_expired);
  const tagWants = tagFilters(index, a);
  const groupBy = a.group_by == null ? null : String(a.group_by);
  if (groupBy !== null && !TAGS.includes(groupBy)) throw new ToolError(`group_by must be one of ${TAGS.join(", ")}.`);
  if (groupBy !== null && cols(index)[groupBy] === undefined) {
    throw new ToolError(`This snapshot's index carries no ${groupBy} column, so it cannot be grouped by it.`);
  }

  const C = cols(index);
  const wantPrograms = programs && programs.map((p) => stored(index, "program", p));
  const wantKind = a.kind ? stored(index, "kind", a.kind) : null;
  const wantTier = a.tier ? stored(index, "tier", a.tier) : null;
  const tiers = decoders(index)[C.tier];
  const proms = C.prominence === undefined ? null : decoders(index)[C.prominence];
  const rank = (r) => rankOf(tiers ? tiers[r[C.tier]] : r[C.tier],
    C.prominence === undefined ? null : proms ? proms[r[C.prominence]] : r[C.prominence]);
  const hits = []; // [rank, distance or 0, data_as_of, id, raw row]
  let expiredOut = 0;
  let lastExpired = null; // the newest expired match, and how many share its date
  let lastExpiredTies = 0;
  const expiredParts = new Set();
  const found = Object.fromEntries(words.map((w) => [w, 0])); // items each word is in, after the other filters
  const partial = []; // [words found, rank, data_as_of, id, raw row]: some of the words, not all
  let nearCountry = 0;
  let noPlace = 0;
  for (const r of index.rows) {
    if (wantPrograms && !wantPrograms.includes(r[C.program])) continue;
    if (wantKind !== null && r[C.kind] !== wantKind) continue;
    if (wantTier !== null && r[C.tier] !== wantTier) continue;
    let byNearness = false;
    let unplaced = false;
    if (country && !(r[C.countries] || []).includes(country)) {
      const near_ = C.near_countries === undefined ? [] : r[C.near_countries] || [];
      if (near_.includes(country)) byNearness = true;
      else if (!(r[C.countries] || []).length && !near_.length) unplaced = true;
      else continue;
    }
    if (state && !(C.subdivisions === undefined ? [] : r[C.subdivisions] || []).includes(state)) continue;
    if (tagWants.length && !tagWants.every(([col, fits]) => fits(r[col]))) continue;
    if (since !== null) {
      const t = Date.parse(r[C.data_as_of] || r[C.published_at] || "");
      if (!(t >= since)) continue;
    }
    let km = null;
    if (near) {
      km = distanceKm({ point: r[C.point], bbox: r[C.bbox] }, near.lat, near.lon);
      if (km === null || km > near.km) continue;
    }
    const gone = !includeExpired && C.valid_until !== undefined && isExpired(r[C.valid_until], now);
    if (words.length) {
      const has = words.filter((w) => hasWord(folded.get(r), w));
      if (!unplaced && !gone) for (const w of has) found[w] += 1;
      if (has.length < words.length) {
        if (has.length && !unplaced && !gone) partial.push([has.length, rank(r), String(r[C.data_as_of] || ""), String(r[C.id]), r]);
        continue;
      }
    }
    if (unplaced) {
      if (!gone) noPlace++;
      continue;
    }
    if (gone) {
      expiredOut++;
      expiredParts.add(partOf(r[C.id]));
      const at = String(r[C.data_as_of] || "");
      const best = lastExpired ? String(lastExpired[C.data_as_of] || "") : null;
      lastExpiredTies = at === best ? lastExpiredTies + 1 : at > best || best === null ? 1 : lastExpiredTies;
      if (best === null || at > best || (at === best && String(r[C.id]) < String(lastExpired[C.id]))) lastExpired = r;
      continue;
    }
    if (byNearness) nearCountry++;
    hits.push([rank(r), km ?? 0, String(r[C.data_as_of] || ""), String(r[C.id]), r, km]);
  }
  hits.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (y[2] < x[2] ? -1 : y[2] > x[2] ? 1 : 0) || (x[3] < y[3] ? -1 : 1));
  // Only expired items match: their newest is the last reading there is, so it is given and not only counted.
  const last = !hits.length && lastExpired ? toObject(index, lastExpired) : null;
  const groups = groupBy === null ? null : groupCounts(index, groupBy, hits.map((h) => h[4]));
  // Paging (17 Nov 2026): offset skips that many matches in this order, so offset 50 then 100 walks every match.
  const page = hits.slice(offset, offset + limit).map((h) => {
    const o = toObject(index, h[4]);
    return h[5] === null ? o : { ...o, distance_km: Math.round(h[5] * 10) / 10 };
  });
  return {
    ...busEnvelope(index, now),
    matched: hits.length,
    ...(opts.countPlaced ? { matched_with_place: hits.filter((h) => h[4][C.point]).length } : {}),
    returned: page.length,
    ...(expiredOut
      ? { expired_left_out: expiredOut, expired_note: `${expiredOut} matching ${expiredOut === 1 ? "item is" : "items are"} past valid_until and left out; pass include_expired true to list ${expiredOut === 1 ? "it" : "them"} (each row says expired).` }
      : {}),
    ...(last
      ? { newest_expired: publicRow(last, now, siteOf(index, last.program)),
          newest_expired_note: "No current item matches. newest_expired is the newest item that did, and it is past its valid_until: " +
            "give what it says with its date as the last reading, and say that there is no current one." +
            (lastExpiredTies > 1 ? ` ${lastExpiredTies - 1} more expired ${lastExpiredTies === 2 ? "match has" : "matches have"} the same date.` : "") }
      : {}),
    ...(nearCountry
      ? { near_country: nearCountry, near_country_note: `${nearCountry} of the matches name no country (most are reports at sea) and are ` +
          `here because they lie within 200 km of ${country}: see near_countries on the row. That is a distance, and it ` +
          "says nothing about whose waters they are in or who was responsible." }
      : {}),
    ...(noPlace
      ? { no_country_left_out: noPlace, no_country_note: `${noPlace} more items fit the other filters but name no country and have no place ` +
          "near one, so this search cannot say whether they concern it; search without country to see them." }
      : {}),
    ...gpsNote(index, { programs, words, country, placed: Boolean(country || state || near), hits }),
    ...(words.length && !hits.length ? noMatch(words, found, partial, expiredOut) : {}),
    ...(offset ? { offset } : {}),
    ...(hits.length > offset + page.length
      ? {
          next_offset: offset + page.length,
          more: `${hits.length - offset - page.length} more; pass offset ${offset + page.length} for the next page, or narrow the filters`,
        }
      : {}),
    order: `warnings, then anomalies, then routine; within each, lead, standard, then background items where a program labels prominence (none counts as standard); then ${near ? "nearest" : "newest"} first`,
    ...(groups
      ? {
          group_by: groupBy,
          groups,
          groups_note:
            `Every match counted under each ${groupBy} value it carries, so an item with two values counts twice ` +
            "and the counts can add up to more than matched; untagged counts matches with none. Counts of items, " +
            "never of measurements added together. " + TAG_NOTE,
        }
      : {}),
    note: MEASURED_NOTE,
    items: page.map((r) => publicRow(r, now, siteOf(index, r.program))),
    attribution: attributionFor(index, [...page, ...(last ? [last] : [])].map((r) => r.program)),
    data_gaps: expiredParts.size ? partGaps(index, now, null, [...expiredParts].filter(Boolean)) : [],
  };

  // Nothing carries every word: say which words were found, and list the items that carry the most of them.
  function noMatch(ws, counts, some, expired) {
    some.sort((x, y) => y[0] - x[0] || x[1] - y[1] || (y[2] < x[2] ? -1 : y[2] > x[2] ? 1 : 0) || (x[3] < y[3] ? -1 : 1));
    const best = some.length ? some[0][0] : 0;
    const top = some.filter((x) => x[0] === best);
    return {
      words_found: counts,
      no_match_note:
        "No current item carries every word of text in its title, its id or the name of its kind" +
        (expired ? `, though ${expired} expired ones do (include_expired true lists them)` : "") +
        ". words_found counts the items that carry each word. This is a search of titles and kinds, so it is no finding that " +
        "nothing happened: try fewer or other words, or country, near or program.",
      // One word in common is chance ("day"); two or more make a near miss worth listing.
      ...(top.length && best > 1 && best < ws.length
        ? { closest_carry: `${best} of ${ws.length} words`, closest_total: top.length,
            closest: top.slice(0, CLOSEST_MAX).map((x) => {
              const o = toObject(index, x[4]);
              return publicRow(o, now, siteOf(index, o.program));
            }) }
        : {}),
    };
  }
}

export function siteOf(index, program) {
  return ((index.programs || {})[program] || {}).site ?? null;
}

// A tag filter: [column number, does a stored cell fit]. A row fits when it carries any of the values asked for;
// several tags must all fit. A value outside the kit's vocabulary is refused, naming the allowed ones.
function tagFilters(index, a) {
  const C = cols(index);
  const out = [];
  for (const k of TAGS) {
    if (a[k] == null) continue;
    const want = [].concat(a[k]).map(String);
    const vocab = (index.tag_vocab || {})[k];
    const bad = vocab ? want.filter((v) => !vocab.includes(v)) : [];
    if (bad.length) throw new ToolError(`Unknown ${k} value "${bad[0]}". Values: ${vocab.join(", ")}.`);
    if (C[k] === undefined) throw new ToolError(`This snapshot's index carries no ${k} column, so it cannot filter by it.`);
    const list = (index.codes || {})[k];
    if (list) {
      const fit = list.map((vals) => (vals || []).some((v) => want.includes(v)));
      out.push([C[k], (cell) => fit[cell] === true]);
    } else out.push([C[k], (cell) => (cell || []).some((v) => want.includes(v))]);
  }
  return out;
}

function tagValues(index, k, cell) {
  const list = (index.codes || {})[k];
  return (list ? list[cell] : cell) || [];
}

function groupCounts(index, k, rows) {
  const C = cols(index);
  const n = new Map();
  for (const r of rows) {
    const vals = tagValues(index, k, r[C[k]]);
    for (const v of vals.length ? new Set(vals) : ["untagged"]) n.set(v, (n.get(v) || 0) + 1);
  }
  return [...n].map(([value, count]) => ({ value, count })).sort((x, y) => y.count - x.count || (x.value < y.value ? -1 : 1));
}

// Items in other programs' layers that share one of this row's ncf topic keys: warnings, then anomalies, then
// routine; newest first. Expired items are left out, as search_items does by default.
export function sameTopic(index, row, now) {
  const C = cols(index);
  const keys = row.ncf || [];
  if (C.ncf === undefined || !keys.length) return { ncf: keys, matched: 0, items: [], note: SAME_TOPIC_NOTE };
  const tiers = decoders(index)[C.tier];
  const proms = C.prominence === undefined ? null : decoders(index)[C.prominence];
  const progs = decoders(index)[C.program];
  const hits = [];
  for (const r of index.rows) {
    const program = progs ? progs[r[C.program]] : r[C.program];
    if (program === row.program) continue;
    const shared = tagValues(index, "ncf", r[C.ncf]).filter((v) => keys.includes(v));
    if (!shared.length) continue;
    if (C.valid_until !== undefined && isExpired(r[C.valid_until], now)) continue;
    hits.push([rankOf(tiers ? tiers[r[C.tier]] : r[C.tier],
      C.prominence === undefined ? null : proms ? proms[r[C.prominence]] : r[C.prominence]),
      String(r[C.data_as_of] || ""), String(r[C.id]), r, shared]);
  }
  hits.sort((x, y) => x[0] - y[0] || (y[1] < x[1] ? -1 : y[1] > x[1] ? 1 : 0) || (x[2] < y[2] ? -1 : 1));
  const byProgram = {};
  for (const h of hits) {
    const p = progs ? progs[h[3][C.program]] : h[3][C.program];
    byProgram[p] = (byProgram[p] || 0) + 1;
  }
  return {
    ncf: keys,
    matched: hits.length,
    by_program: byProgram,
    items: hits.slice(0, SAME_TOPIC_MAX).map((h) => {
      const o = toObject(index, h[3]);
      return { id: o.id, program: o.program, kind: o.kind, tier: o.tier, title: o.title, data_as_of: o.data_as_of,
        countries: o.countries, link: o.link, shared_ncf: h[4] };
    }),
    ...(hits.length > SAME_TOPIC_MAX
      ? { more: `${hits.length - SAME_TOPIC_MAX} more; search_items with ncf ${JSON.stringify(keys)} lists them all` }
      : {}),
    note: SAME_TOPIC_NOTE,
  };
}

// --- get_item -------------------------------------------------------------------------------------------------------

export function findRow(index, id) {
  const i = cols(index).id;
  const r = index.rows.find((x) => x[i] === id);
  return r ? toObject(index, r) : null;
}

// --- lane records ----------------------------------------------------------------------------------------------------

// The lane an item belongs to (lanes.json, mirrors tools/lane_log.py lane_for): the first lane whose match fits, a
// lane with id prefixes before its program's catch-all.
export function laneFor(lanes, program, id) {
  for (const lane of (lanes && lanes.lanes) || []) {
    const m = lane.match;
    if (!m || m.program !== program) continue;
    if (m.id_prefixes && !m.id_prefixes.some((p) => String(id).startsWith(p))) continue;
    return lane;
  }
  return null;
}

// The one record line an item or pick carries: counts only, with the replay figures where the lane has them.
export function laneLine(lanes, program, id) {
  const lane = laneFor(lanes, program, id);
  if (!lane) return null;
  return {
    lane: lane.id,
    name: lane.name,
    text: lane.text,
    flagged: lane.flagged ?? null,
    since: lane.since ?? null,
    scored: lane.scored ?? 0,
    method_version: lane.method_version ?? null,
    replay: lane.replay ? lane.replay.text : null,
    // Another program's own record of this lane's items (Verdict's of Vis's forecasts): a link, never its figures.
    scored_elsewhere: lane.scored_elsewhere ?? null,
  };
}

export const LANE_NOTE =
  "A lane is one kind of item from one program. Its record counts what it flagged and, once Verdict scores them, " +
  "how many a second source confirmed, how many were withdrawn and how many stayed unconfirmed. Counts only: no " +
  "rate or skill figure before 30 independently scored items, and the pick order does not change. A replay figure " +
  "is labelled replay and comes from a labelled past set, not from live items. Vis's lane is scored outside the " +
  "lane records: Verdict scores Vis's forecasts against METAR observations in its own record (scored_elsewhere " +
  "links it). COP restates none of its figures: cite them from that record, where rows with too few forecasts " +
  "are marked as such, never as a lane count, and never add them to one. A record " +
  "describes how a measurement has behaved; it is not a warning and gives no likelihood to any item, so never " +
  "present it as one.";

export function laneRecord(lanes, args, now) {
  if (!lanes) {
    throw new ToolError(
      "The lane records were not built for this snapshot. That says nothing about any lane: use search_items for " +
        "each program's own items.",
    );
  }
  const id = args && args.lane ? String(args.lane).toLowerCase() : null;
  const rows = (lanes.lanes || []).filter((x) => !id || x.id === id);
  if (id && !rows.length) throw new ToolError(`No lane "${id}". Call lane_record with no lane for the list.`);
  return {
    as_of: lanes.generated_at,
    age_hours: ageHours(lanes.generated_at, now),
    note: LANE_NOTE,
    not_a_warning: lanes.not_a_warning,
    min_scored_for_rate: lanes.min_scored_for_rate,
    pick_order: lanes.pick_order,
    lanes: rows,
  };
}

export function getItem(index, shardDoc, id, now, lanes = null, delays = null) {
  const row = findRow(index, id);
  const feature = row && shardDoc && shardDoc.items ? shardDoc.items[id] : null;
  if (!feature) {
    throw new ToolError(
      `No item "${id}" in the current snapshot (built ${index.bus_generated_at}). Items leave the snapshot when ` +
        "their program stops publishing them; search_items lists what is there now.",
    );
  }
  const prog = index.programs[row.program] || {};
  // COP's build puts `cop_swx` on the kinds of item space weather can bear on (tools/swx.py); it is given beside
  // the item under its own name, as stored, and stays in the item's properties too.
  const swx = feature.properties && feature.properties.cop_swx;
  const p = feature.properties || {};
  return {
    ...busEnvelope(index, now),
    stale: row.stale,
    expired: isExpired(row.valid_until, now),
    // What to cite: the id, an address, and the publishers whose data it is.
    cite: {
      id, link: row.link || siteOf(index, row.program), program: prog.name ?? row.program, data_as_of: row.data_as_of,
      publishers: [...new Set((Array.isArray(p.sources) ? p.sources : []).map((s) => s && s.publisher).filter(Boolean))],
    },
    program: { id: row.program, name: prog.name ?? null, state: prog.state ?? null, licence: prog.licence ?? null },
    note:
      "properties.sources lists every source with its publisher, licence and grade; cite them. " +
      "Feed contract: https://github.com/metacog-osint/tic-doctrine (tic-feed/2). " + MEASURED_NOTE + " " +
      SWX_BESIDE_NOTE,
    how_to_read: (ruleFor(row.program, id) || {}).full ?? null,
    item: feature,
    space_weather_in_its_hours: swx && typeof swx === "object" ? swx : null,
    lane_record: laneLine(lanes, row.program, id),
    usual_delay: itemDelay(delays, row.program, id, p.sources),
    same_topic_in_other_layers: sameTopic(index, row, now),
    attribution: attributionFor(index, [row.program]),
    data_gaps: partOf(id) ? partGaps(index, now, null, [partOf(id)]) : [],
  };
}

// --- top_picks ------------------------------------------------------------------------------------------------------

// Watchfloor and Context both read GDELT (15 Nov 2026): COP counts them as one voice per zone, so a pick of that voice
// carries each program's reading of the zone under `readings`, each its own item with its own id, link and licence.
function readingOf(index, r, now) {
  const row = findRow(index, r.id);
  const prog = index.programs[r.program] || {};
  return {
    ...(row ? publicRow(row, now, siteOf(index, row.program)) : { id: r.id, program: r.program, missing: true }),
    warning_problem_id: r.warning_problem_id ?? null,
    strength: r.strength ?? null,
    licence: prog.licence ?? null,
  };
}

// direction: site/data/direction.json or null. Its picks list says which moving places each pick falls in.
// lanes: site/data/lanes.json or null. Each pick carries its lane's record line; the order never depends on it.
export function topPicks(index, picks, now, direction = null, lanes = null) {
  const places = new Map(((direction && direction.picks) || []).map((x) => [x.pick, x]));
  const items = [];
  for (const p of picks.picks || []) {
    const r = findRow(index, p.id);
    const item = { rank: p.n, reason: p.reason, ...(r ? publicRow(r, now, siteOf(index, r.program)) : { id: p.id, program: p.program, missing: true }) };
    if (p.voice) Object.assign(item, { voice: p.voice, readings: (p.readings || []).map((x) => readingOf(index, x, now)) });
    if (lanes) item.lane_record = laneLine(lanes, item.program, item.id);
    const at = places.get(p.id);
    if (at) {
      item.places = at.places;
      item.in_rising_place = Boolean(at.rising);
      if (at.rising) {
        const names = at.places.filter((x) => x.direction === "rising").map((x) => `${x.name} (${x.up.join(", ")} up)`);
        item.reason = `${p.reason}. Listed first: it falls in a place COP reads as Rising: ${names.join("; ")}`;
      }
    }
    items.push(item);
  }
  // A pick in a Rising place comes first; the rest keep their order. picked_rank is the build's own order.
  items.forEach((x) => { x.picked_rank = x.rank; });
  items.sort((a, b) => Number(Boolean(b.in_rising_place)) - Number(Boolean(a.in_rising_place)) || a.picked_rank - b.picked_rank);
  items.forEach((x, i) => { x.rank = i + 1; });
  return {
    ...busEnvelope(index, now),
    note:
      "Each pick is one program's strongest measured anomaly that has a place, one program at a time. Picks are " +
      "measurements, not warnings, and strength is never compared across programs. Watchfloor and Context both " +
      "read GDELT, so they count as one voice: they share one place in each round, a zone gives at most one pick, " +
      "and that pick lists both programs' readings of the zone under readings (its own first). Their agreement is " +
      "one source read twice, never two independent confirmations; cite each reading by its own id. Picks are " +
      "chosen when the snapshot is built and never include an item already past its valid_until; a pick marked " +
      "expired true has passed it since, so treat it as no longer current. places lists the places on COP's " +
      "direction board that a pick falls in, when that place is moving; a pick in a place read as Rising is listed " +
      "first and its reason says so (picked_rank is its order before that). A place's word counts layers moving " +
      "against their own last two weeks: it is not a warning and says nothing about the pick's cause. lane_record is " +
      "the record of the pick's lane (counts only; see lane_record): it never changes the order.",
    direction_as_of: direction ? direction.generated_at ?? null : null,
    picks: items,
    attribution: attributionFor(index, items.flatMap((i) => [i.program, ...(i.readings || []).map((x) => x.program)])),
  };
}

// --- outage_triage --------------------------------------------------------------------------------------------------

export const TRIAGE_PROGRAMS = ["blackout", "elements", "cordon", "watchfloor"];

export function outageTriage(index, triage, args, now) {
  if (!triage) {
    throw new ToolError(
      "Outage triage was not built for this snapshot. That says nothing about outages: use search_items with " +
        "program [\"blackout\"] for Blackout's own items.",
    );
  }
  const country = args && args.country ? String(args.country).toUpperCase() : null;
  const records = (triage.records || []).filter((r) => !country || r.country === country);
  const blackout = (triage.layer_states || {}).blackout;
  const dead = blackout === "stale" || blackout === "missing";
  const notRead = (triage.not_read || []).filter((r) => !country || (r.countries || []).includes(country));
  const notReadText = notRead.length
    ? ` Blackout carries ${notRead.length === 1 ? "a report" : `${notRead.length} reports`} that triage does not read ` +
      `(not_read): ${notRead.map((r) => `${r.id} (${r.source})`).join("; ")}. Use get_item on ${notRead.length === 1 ? "it" : "each"}.`
    : "";
  return {
    as_of: triage.snapshot_generated_at,
    age_hours: ageHours(triage.snapshot_generated_at, now),
    source: index.bus_url,
    join: triage.join.id,
    what: triage.what,
    note:
      triage.not_a_warning +
      " Quote a reading with its base_rate and caveats, and say what each layer showed in its own words (layers.*.showed). " +
      "The readings: natural, tension context (a fresh security or demonstration notice, or press attention unusual " +
      "against the country's own last 28 days, with no active hazard: the context the outage sits in, never its cause), " +
      "open, unconfirmed (a single-source dip, no reading given), incomplete (a layer has no current data). " +
      "No reading says an outage was deliberate; Blackout's own outage item says whether OONI's blocking supports a " +
      "shutdown, with no probability. Each record's " +
      "outage.source says which Blackout kind it is (IODA, a Cloudflare-verified anomaly or a Radar Outage Center " +
      "entry); started_at is when it began; network is set when Cloudflare saw it on one network; stated_cause is " +
      "Cloudflare's own, quoted. unplaced lists Radar entries that name no place and so are not read. not_read lists Blackout's outage reports of a kind triage does not read (NetBlocks' reports): a country there has a report, so never say it has no outage. Records with outage_kind \"power\" are US state power outages (Blackout's BO-IND-14, " +
      "ODIN's reporting utilities, us_state names the state): they are read against hazards in or near that state, " +
      "Cordon and Watchfloor answer \"Not covered\" there (neither nothing found nor no data), so they read natural, " +
      "open or incomplete only (power_readings), and eaglei is how often that state goes over the line in EAGLE-I's " +
      "history. A hazard row with ended_at had ended before the snapshot: it comes from Elements' list of items that " +
      "ended in the last 7 days (ended_items gives that list's state; when it is missing the caveats say so). " +
      "The time windows are provisional. question_draft (whether OONI's own hourly counts show blocking rising in " +
      "the country, settled on OONI's API; a full shutdown silences the probes, so it can read No) and " +
      "cause_question_draft (whether an outside " +
      "source names a government order) are drafted questions that could score the reading later: a draft is not a " +
      "registered Verdict forecast and has no likelihood, so never quote one as a forecast (list_forecasts has the " +
      "registered ones). replay_rate (internet-outage records) and replay say how often Access Now's documented 2025 " +
      "shutdowns (the STOP dataset, replayed through triage) would have read the same way, beside how often those " +
      "countries' ordinary days would have: quote both figures together with replay.caveats (what both runs say) " +
      "and the record's replay_rate.caveats (what its own run adds; replay.two_layer.caveats and " +
      "replay.three_layer.caveats give each run's), credit Access Now, " +
      "#KeepItOn STOP, and never say triage detects, finds or predicts shutdowns. A record with no replay_rate " +
      "(US power, unconfirmed) has no replay figure.",
    readings: triage.readings,
    ...(triage.power_readings ? { power_readings: triage.power_readings } : {}),
    layer_states: triage.layer_states,
    windows: triage.windows,
    ...(triage.ended_items ? { ended_items: triage.ended_items } : {}),
    base_rates: triage.base_rates,
    replay: triage.replay || null,
    ...(triage.replay ? {} : { replay_note: "No STOP replay figures were available for this snapshot; the readings carry none." }),
    ...(triage.base_rates ? {} : { base_rates_note: "No base rates were available for this snapshot; the readings stand without them." }),
    count: records.length,
    ...(records.length
      ? {}
      : {
          none: dead
            ? "Blackout has no current data, so there is nothing to triage. That is not the same as no outages."
            : country
              ? `No outage for ${country} in the kinds triage reads (${(triage.inputs || []).join(", ")}).${notReadText}`
              : `No outages in the kinds triage reads (${(triage.inputs || []).join(", ")}).${notReadText}`,
        }),
    not_read: notRead,
    records,
    attribution: [...attributionFor(index, TRIAGE_PROGRAMS), ...(triage.replay ? [triage.replay.attribution] : [])],
  };
}

// --- named_join -----------------------------------------------------------------------------------------------------

// COP's named joins, as config/joins.json lists them (a test checks they match): which ones are published, and for
// those, the place argument of the per-join tool that named_join stands in for. outage_triage and three_signal stay
// as aliases.
export const NAMED_JOINS = {
  "three-signal": { published: true, place_arg: "area", alias: "three_signal" },
  "outage-triage": { published: true, place_arg: "country", alias: "outage_triage" },
  "undertow-sanctions": { published: false },
  "undertow-elections": { published: false },
  "storm-hours": { published: false },
  "coincidence": { published: false },
};

export function namedJoin(index, docs, args, now) {
  const id = String((args && args.id) || "").toLowerCase();
  const join = NAMED_JOINS[id];
  if (!join) {
    throw new ToolError(`No join "${id}". COP's named joins: ${Object.keys(NAMED_JOINS).join(", ")}.`);
  }
  if (!join.published) {
    throw new ToolError(
      `The join "${id}" is built but not published, so it is not served here. That says nothing about the places ` +
        "it reads: use search_items for each program's own items.",
    );
  }
  const place = args && args.place ? String(args.place) : undefined;
  const sub = place ? { [join.place_arg]: place } : {};
  const out = id === "three-signal" ? threeSignal(index, docs.threeSignal, sub, now) : outageTriage(index, docs.triage, sub, now);
  return { named_join: id, ...out };
}

// --- three_signal ---------------------------------------------------------------------------------------------------

export const THREE_SIGNAL_PROGRAMS = ["noisefloor", "cordon", "blackout", "vis", "watchfloor", "wake"]; // wake: UKMTO's reports, join 0.4

export function threeSignal(index, doc, args, now) {
  if (!doc) {
    throw new ToolError(
      "The three-signal join was not built for this snapshot. That says nothing about the area: use search_items " +
        "with near (lat 27.2, lon 56.4, km 900) for each program's own items.",
    );
  }
  const area = args && args.area ? String(args.area).toLowerCase() : null;
  const records = (doc.records || []).filter((r) => !area || r.area === area);
  if (area && !records.length) throw new ToolError(`No area "${area}" in the three-signal join.`);
  return {
    as_of: doc.snapshot_generated_at,
    age_hours: ageHours(doc.snapshot_generated_at, now),
    source: index.bus_url,
    join: doc.join.id,
    what: doc.what,
    note:
      doc.not_a_warning +
      " Report what each signal's items show in their own words (signals.*.items, with ids to cite), which signals " +
      "were present only at their usual rate (signals_at_usual_rate, not counted), the tightest " +
      "span, Vis's weather as context (weather.text; Vis's items are forecasts, not official forecasts) and the base " +
      "rate. context.ukmto lists UKMTO's reports in the circle (via Wake; credit UKMTO, Royal Navy): they are not " +
      "verified and name no one responsible, \"Attack\" is UKMTO's report type and not a finding, and the attacks " +
      "count toward the notice only when context.ukmto.counts is true (above their own rate). " +
      "Do not state what the pattern means. The time windows are provisional. question_draft is a drafted " +
      "question that could score the reading later: it is not a registered Verdict forecast and has no likelihood.",
    readings: doc.readings,
    windows: doc.windows,
    archive_given: doc.archive_given,
    count: records.length,
    notices_note: NOTICES_NOTE.three_signal,
    records: records.map((r) => (r.signals && r.signals.notice
      ? { ...r, signals: { ...r.signals, notice: { name: NOTICES_NAME, ...r.signals.notice } } }
      : r)),
    attribution: attributionFor(index, THREE_SIGNAL_PROGRAMS),
  };
}

// --- direction ------------------------------------------------------------------------------------------------------

export const DIRECTION_PROGRAMS = ["noisefloor", "cordon", "blackout", "wake", "watchfloor"];

export function direction(index, doc, args, now) {
  if (!doc) {
    throw new ToolError(
      "The direction of concern was not built for this snapshot. That says nothing about any place: use " +
        "search_items for each program's own items.",
    );
  }
  const area = args && args.area ? String(args.area).toLowerCase() : null;
  // The word is held: a new one is published only when two days in a row read it, while up and down are today's. On the
  // first day the two disagree (Steady beside a layer up), and `reading` then carries today's word.
  const strip = ({ press_zone, ...x }) => (!x.reading ? x : { ...x, // eslint-disable-line no-unused-vars
    word_note: `The published word is still ${x.word}, and today's layers read ${x.reading}. A new word is published once ` +
      "two days in a row read it, so say both: up and down are today's layers." });
  const problems = (doc.problems || []).filter((x) => !area || x.area === area).map(strip);
  const areas = (doc.areas || []).filter((x) => !area || x.area === area).map(strip);
  if (area && !problems.length && !areas.length) throw new ToolError(`No place "${area}" on the direction board.`);
  return {
    as_of: doc.generated_at,
    age_hours: ageHours(doc.generated_at, now),
    source: index.bus_url,
    join: doc.join.id,
    what: doc.what,
    note:
      doc.not_a_warning +
      " Each place's word (Rising, Easing, Mixed, Edging up, Edging down, Steady, Building a baseline) counts how " +
      "many of its layers moved against their own 14 days before. It is the published word, and it changes only once " +
      "two days in a row read a new one; up and down name the layers moving today. Where today reads differently, " +
      "reading holds today's word and word_note says so: give both. Quote the word with the layers named in up and " +
      "down, and each layer's own text. A layer marked condition (ship transits) is shown beside the reading and never " +
      "counted, since PortWatch lags by up to 16 days. since is the day the current word began and was the word " +
      "before it. record is Verdict's count of how the registered questions have resolved; it scores forecasts, not " +
      "these words. A layer's state quiet means it was read and showed none in 21 days, and thin means it had no current " +
      "data or too little history. On the GPS layer, blind means Noisefloor had no aircraft data there and partly_blind " +
      "that it had none, or little, over some of the place: neither is a finding of no interference. Cite the item ids a layer gives. Thresholds: https://cop.theintelligence.company/scoring.html",
    notices_note: NOTICES_NOTE.direction,
    windows: doc.windows,
    summary: doc.summary,
    rising: doc.rising,
    easing: doc.easing,
    problems,
    areas,
    record: recordOf(doc.record, now),
    attribution: attributionFor(index, DIRECTION_PROGRAMS),
  };
}

// Verdict's count as the board carries it; `next` is the next question to check, which can be past its day.
function recordOf(record, now) {
  const next = record && record.next;
  if (!next || !(Date.parse(next.check_after || "") < now)) return record ?? null;
  return { ...record, next: { ...next, overdue: true,
    note: "This question's check day has passed and Verdict has recorded no outcome yet." } };
}

// --- Verdict --------------------------------------------------------------------------------------------------------

function verdictPart(verdict, part) {
  const p = verdict[part];
  if (!p) throw new ToolError(`Verdict's ${part} could not be fetched for this snapshot and no earlier copy exists.`);
  return p;
}

function verdictEnvelope(verdict, part, now) {
  const p = verdict[part];
  return {
    as_of: p.fetched_at ?? verdict.generated_at,
    age_hours: ageHours(p.fetched_at ?? verdict.generated_at, now),
    stale: Boolean(p.stale),
    source: verdict.source,
  };
}

export const FORECAST_STATUSES = ["open", "resolved", "all"];

export function listForecasts(verdict, args, now) {
  const part = verdictPart(verdict, "forecasts");
  const status = (args && args.status) || "all";
  // An open question past its resolve_by is not a live forecast: its window has closed and no outcome is recorded.
  const items = (part.data.items || []).filter((f) => status === "all" || f.status === status).map((f) => {
    const by = Date.parse(f.resolve_by || "");
    return f.status === "open" && by < now ? { ...f, overdue: true, days_overdue: Math.floor((now - by) / DAY) } : f;
  });
  const overdue = items.filter((f) => f.overdue).length;
  return {
    ...verdictEnvelope(verdict, "forecasts", now),
    ledger_as_of: part.data.as_of ?? null,
    note:
      "Verdict logs each forecast before its outcome can be known, with the rule that will settle it; nothing " +
      "registered is edited or removed. probability is the number; likelihood is its ICD 203 term; confidence is " +
      "separate from likelihood. Quote them as given.",
    count: items.length,
    overdue,
    ...(overdue
      ? { overdue_note: `${overdue} of these ${overdue === 1 ? "is" : "are"} still marked open past ${overdue === 1 ? "its" : "their"} resolve_by date ` +
          "(overdue true): the window has closed and Verdict has recorded no outcome yet. Say so, and never give the " +
          "probability as a view of what is still to come." }
      : {}),
    forecasts: items,
    attribution: [verdict.attribution],
  };
}

export function forecastRecord(verdict, now) {
  const part = verdictPart(verdict, "scores");
  const s = part.data || {};
  const resolved = s.resolved ?? 0;
  return {
    ...verdictEnvelope(verdict, "scores", now),
    note:
      resolved === 0
        ? "No forecast has resolved yet, so there is no accuracy record. Do not infer skill from the open forecasts."
        : "Brier score (lower is better) with its decomposition and skill against the base rate, by program.",
    scores: s,
    attribution: [verdict.attribution],
  };
}

const DAY = 24 * HOUR;

export const EVENT_ORIGINS = ["verdict", "cordon", "orbit", "launch"];
// From COP's events.json; the rest come from Verdict's calendar. Launch took scheduled launches over from Orbit
// (Ascent move): while both list them, events.json keeps Launch's copy of a launch both list.
const PROGRAM_ORIGINS = new Set(["orbit", "launch"]);

// programEvents: agent/events.json (Launch's scheduled launches; Orbit's until orbit-2.32), or null when the build did not write it.
export function upcomingEvents(verdict, programEvents, args, now) {
  const days = Math.min(Math.max(1, (args && args.days) ?? 30), 366);
  const origin = args && args.origin;
  const wantVerdict = !origin || !PROGRAM_ORIGINS.has(origin);
  const wantPrograms = !origin || PROGRAM_ORIGINS.has(origin);
  const calendar = verdict && verdict.calendar;
  if (wantVerdict && !calendar && !(wantPrograms && programEvents)) {
    throw new ToolError("Verdict's calendar could not be fetched for this snapshot and no earlier copy exists.");
  }
  if (wantPrograms && !programEvents && !wantVerdict) {
    throw new ToolError("COP's program events (events.json) were not built for this snapshot.");
  }
  const from = new Date(now).toISOString().slice(0, 10);
  const to = new Date(now + days * DAY).toISOString().slice(0, 10);
  const inWindow = (e) => e.date && e.date >= from && e.date <= to && (!origin || e.origin === origin);
  const nowIso = new Date(now).toISOString();
  const fromVerdict = wantVerdict && calendar ? (calendar.data.events || []).filter(inWindow) : [];
  // A launch whose stated time has passed has gone or slipped; the program's next run says which.
  const fromPrograms =
    wantPrograms && programEvents
      ? (programEvents.events || []).filter(
          // A predicted reentry stays until its window closes: the true time can fall anywhere in it.
          (e) => inWindow(e) && !(e.kind === "reentry-prediction" ? (e.window_closes || e.at) < nowIso : e.at && e.at < nowIso))
      : [];
  const events = [...fromVerdict, ...fromPrograms].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.at || "").localeCompare(b.at || "") || a.id.localeCompare(b.id),
  );
  const progs = (programEvents && programEvents.programs) || {};
  const missing = [];
  if (wantVerdict && !calendar) missing.push("verdict calendar");
  if (wantPrograms && !programEvents) missing.push("program events");
  const attribution = [];
  if (wantVerdict && calendar) attribution.push(verdict.attribution);
  for (const o of ["orbit", "launch"]) {
    const prog = progs[o];
    if (prog && prog.attribution && fromPrograms.some((e) => e.origin === o)) attribution.push(prog.attribution);
  }
  if (!attribution.length) attribution.push(COP_CREDIT);
  return {
    ...(calendar
      ? verdictEnvelope(verdict, "calendar", now)
      : { as_of: programEvents.bus_generated_at, age_hours: ageHours(programEvents.bus_generated_at, now),
          stale: false, source: programEvents.bus_url }),
    ...(programEvents
      ? Object.fromEntries(["orbit", "launch"].map((o) => [o, progs[o]
          ? { as_of: progs[o].data_as_of ?? null, age_hours: ageHours(progs[o].data_as_of, now), state: progs[o].state ?? null }
          : null]))
      : {}),
    ...(missing.length ? { missing } : {}),
    window: { from, to },
    note:
      "Dated, resolvable events worth forecasting. verified false means the date comes from secondary reporting. " +
      "origin cordon marks events Cordon found (bulletin expiries, travel advisory changes). origin launch marks " +
      "Launch's scheduled orbital launches: kind launch is a listed launch, whose time is the provider's or press's " +
      "as Launch Library 2 lists it, often moves, and is given to the precision it states (net_precision; at is null " +
      "when only the day is known); launch_status is Launch Library 2's (Go for Launch, To Be Confirmed, To Be " +
      "Determined). origin orbit now lists predicted reentries: kind reentry-prediction is USSPACECOM's own TIP " +
      "prediction of when an object comes down, as Space-Track.org issues it and not checked by The Intelligence " +
      "Company. It is a prediction, never an observed reentry (occurred is false): at and predicted_at are the " +
      "message's predicted time, window_min the window it gives (window_opens to window_closes), and the true " +
      "reentry can fall anywhere in it or outside it. No place is given. It stays listed until its window closes. " +
      "Orbit stopped listing scheduled launches at orbit-2.32, so older orbit launch events are gone. For origin launch, kind closure is a launch-site closure with no listed launch, whose time " +
      "is the closure window's opening, not a launch time, and which is not a finding that a launch is coming " +
      "(evidence names what each rests on). A launch whose time has passed is left out. Use get_item with an orbit " +
      "or launch event's id for its sources.",
    count: events.length,
    events,
    attribution,
  };
}

// --- history --------------------------------------------------------------------------------------------------------

export const HISTORY_DAYS_MAX = 31;
const HISTORY_LIMIT_MAX = 100;
export const HISTORY_NOTE =
  "What each layer showed for this place, day by day, from COP's daily snapshots (readings: runs of days with the " +
  "same reading), with what was new, changed or ended (events), each change once: from the program's own log where " +
  "it keeps one (manifest programs.<id>.events_from), else from COP's ledger. A " +
  "reading is a measurement or report as its program published it, not a warning. days_read counts the days the " +
  "program's feed was read in the range: a day read with no reading here means the program showed nothing for the " +
  "place, while a day not read says nothing. A row with a note cannot be compared with rows outside its period " +
  "(a change of scope or a named break), and rows should be compared within one method_version. Id churn (a " +
  "subject ended and new again at the same time under a new id) is left out unless include_churn is set. Cite item " +
  "ids. The whole set, as Parquet, is listed in files (manifest: https://cop.theintelligence.company/data/history/manifest.json).";

// The Mondays of the weeks from..to touch: the place files are one per place and week (tools/history.py week_of).
export function historyWeeks(from, to) {
  const out = [];
  const t0 = Date.parse(from + "T00:00:00Z");
  let t = t0 - ((new Date(t0).getUTCDay() + 6) % 7) * DAY;
  const end = Date.parse(to + "T00:00:00Z");
  while (t <= end) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 7 * DAY;
  }
  return out;
}

export function historyRange(args, now) {
  const days = Math.min(Math.max(Number(args?.days) || 7, 1), HISTORY_DAYS_MAX);
  let from = args?.start;
  if (!from) from = new Date(now - (days - 1) * DAY).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !Number.isFinite(Date.parse(from + "T00:00:00Z"))) {
    throw new ToolError(`start must be a date as YYYY-MM-DD, not "${from}".`);
  }
  const to = new Date(Date.parse(from + "T00:00:00Z") + (days - 1) * DAY).toISOString().slice(0, 10);
  return { from, to, days };
}

export function historyPlaceKey(place) {
  const p = String(place || "").trim();
  if (/^[A-Za-z]{2}$/.test(p)) return p.toUpperCase();
  if (/^[a-z0-9-]{3,40}$/.test(p.toLowerCase())) return p.toLowerCase();
  throw new ToolError(`place must be a two-letter ISO country code (IR, UA) or an area key (gulf, ukraine), not "${p}".`);
}

function rowsAsObjects(block) {
  if (!block || !Array.isArray(block.cols)) return [];
  return (block.rows || []).map((r) => Object.fromEntries(block.cols.map((c, i) => [c, r[i]])));
}

export function history(index, manifest, placeDocs, args, now) {
  if (!manifest) {
    throw new ToolError("COP's history set was not built for this deployment. That says nothing about any place.");
  }
  const place = historyPlaceKey(args?.place);
  const { from, to, days } = historyRange(args, now);
  const program = args?.program ? String(args.program).toLowerCase() : null;
  const limit = Math.min(Math.max(Number(args?.limit) || 20, 1), HISTORY_LIMIT_MAX);
  const churn = Boolean(args?.include_churn);
  const readDays = manifest.read_days || {};
  const byProgram = new Map();
  const slot = (p) => {
    if (!byProgram.has(p)) byProgram.set(p, { readings: [], events: [], churn_left_out: 0 });
    return byProgram.get(p);
  };
  for (const doc of placeDocs.filter(Boolean)) {
    for (const r of rowsAsObjects(doc.runs)) {
      if (r.to < from || r.from > to || (program && r.program !== program)) continue;
      slot(r.program).readings.push(r);
    }
    for (const e of rowsAsObjects(doc.events)) {
      const day = String(e.at || "").slice(0, 10);
      if (day < from || day > to || (program && e.program !== program)) continue;
      const s = slot(e.program);
      if (e.churn && !churn) {
        s.churn_left_out += 1;
        continue;
      }
      s.events.push(e);
    }
  }
  const programs = [];
  for (const [p, s] of [...byProgram.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const read = (readDays[p] || []).filter((d) => d >= from && d <= to);
    const tierRank = (r) => TIER_RANK[r.tier] ?? 3;
    s.readings.sort((a, b) => tierRank(a) - tierRank(b) || b.to.localeCompare(a.to) || a.subject_id.localeCompare(b.subject_id));
    const notes = [...new Set([...s.readings, ...s.events].map((r) => r.note).filter(Boolean))].sort();
    programs.push({
      program: p,
      days_read: read.length,
      method_versions: [...new Set(s.readings.map((r) => r.method_version).filter(Boolean))].sort(),
      not_comparable: notes,
      subjects: new Set(s.readings.map((r) => r.subject_id)).size,
      readings: s.readings.slice(0, limit),
      readings_total: s.readings.length,
      events: s.events.slice(0, limit),
      events_total: s.events.length,
      churn_left_out: s.churn_left_out,
    });
  }
  const missingPrograms = Object.keys(manifest.programs || {}).filter(
    (p) => (!program || p === program) && !byProgram.has(p),
  );
  return {
    as_of: manifest.built_at,
    age_hours: ageHours(manifest.built_at, now),
    place,
    from,
    to,
    days,
    history_first_day: manifest.first_day,
    history_last_day: manifest.last_day,
    note: HISTORY_NOTE,
    before_history: from < (manifest.first_day || "") ? `COP's history starts on ${manifest.first_day}.` : null,
    programs,
    no_rows_here: missingPrograms.map((p) => ({
      program: p,
      days_read: (readDays[p] || []).filter((d) => d >= from && d <= to).length,
    })),
    files: (manifest.files || []).map((f) => ({ ...f, url: `https://cop.theintelligence.company/data/history/${f.name}` })),
    attribution: attributionFor(index, [...byProgram.keys()]),
  };
}
