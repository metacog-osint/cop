// country_summary: what every program's layer shows for one country, in one call, from files the server already reads
// (index.json, direction.json, triage.json). It counts and lists. It adds no measurement to another, ranks no country
// and says nothing of cause. The history files are not read here: one busy country's week is over a megabyte.

import {
  DIRECTION_PROGRAMS, ToolError, attributionFor, busEnvelope, cols, countryName, decoders, direction, isExpired, outageTriage,
  partGaps, partOf, publicRow, rankOf, siteOf, toObject,
} from "./tools.js";
import { NOTICES_NOTE } from "./rules.js";

export const CHANGED_DAYS = 7;
export const NOTABLE_MAX = 30; // detail full
export const PER_PROGRAM_MAX = 6; // so that a program with many items does not hide the others
const DAY = 24 * 3600 * 1000;

// The countries of each place on the direction board, as config/areas.json lists them (a test checks they match).
export const PLACE_COUNTRIES = {
  gulf: ["IR", "AE", "OM", "QA", "BH", "KW", "SA", "IQ"],
  ukraine: ["UA"],
  "russia-nato": ["BY", "DK", "EE", "FI", "LT", "LV", "NO", "PL", "RU", "SE"],
  taiwan: ["TW"],
  "south-china-sea": ["PH", "VN"],
  korea: ["KP", "KR"],
  "israel-gaza-lebanon": ["IL", "LB", "PS"],
  "iran-red-sea": ["IR", "YE"],
  "india-pakistan": ["IN", "PK"],
  sudan: ["SD"],
  "ethiopia-eritrea": ["ER", "ET"],
  somalia: ["DJ", "SO"],
  sahel: ["BF", "ML", "NE"],
  "drc-rwanda": ["CD", "RW"],
  myanmar: ["MM"],
  venezuela: ["VE"],
  cuba: ["CU"],
};

const NOTE =
  "A count and a list, not an assessment: it gives no score, no ranking of countries and no cause, and items of different " +
  "programs are never added together into a reading. programs counts each program's current items that name the country, " +
  "or lie within 200 km of it at sea (near). anomalies are the items that are unusual against that program's own " +
  "baseline, which the title or get_item gives. An anomaly is not a warning. notable lists items whose own record says " +
  `they changed in the last ${CHANGED_DAYS} days first, then warnings and anomalies. A routine item is counted and not listed, and can ` +
  "still matter: UKMTO's attack reports are always routine. newest is a program's latest item when notable lists none of its items. " +
  "no_item names the programs that were read and have nothing for the country now, which can also mean that the program does " +
  "not cover it. no_current_data names what could not be read or seen there: never report it as quiet.";
const BOARD_NOTE =
  "Each layer's last 7 days against its 14 days before, for the whole place named and not for this country alone. A word " +
  "counts the layers that moved. It is not a warning, a forecast or a finding of cause.";

export function placesOf(country) {
  return Object.keys(PLACE_COUNTRIES).filter((k) => PLACE_COUNTRIES[k].includes(country));
}

// A code Intl knows as a country or territory. Intl gives an unknown code back as it is, and names a retired code (SU, FX,
// ZR) after the country that has it now, so a code that Intl would replace is not one.
export function knownCountry(code) {
  return /^[A-Z]{2}$/.test(code) && countryName(code) !== code && Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}` && !["EU", "UN", "EZ", "ZZ", "QO", "XA", "XB"].includes(code);
}

// When an item's own record says that it changed: a notice's level or text, a volcano's alert level. A text update with
// no change of level is not a change here.
function changedAt(o, now) {
  const at = o.change && !/^text updated/.test(o.change) ? o.changed_at : o.level_changed_at;
  const t = Date.parse(at || "");
  return Number.isFinite(t) && t <= now && now - t <= CHANGED_DAYS * DAY ? at : null;
}

export function countrySummary(index, docs, args, now) {
  const country = String((args && args.country) || "").toUpperCase();
  if (!knownCountry(country)) throw new ToolError(`"${country}" is not an ISO 3166-1 alpha-2 country code, such as "SD" for Sudan.`);
  const C = cols(index);
  const D = decoders(index);
  const val = (r, k) => (C[k] === undefined ? null : D[C[k]] ? D[C[k]][r[C[k]]] : r[C[k]]);
  const by = new Map();
  const slot = (p) => {
    if (!by.has(p)) by.set(p, { items: 0, warnings: 0, anomalies: 0, routine: 0, near: 0, expired: 0, stale: 0, newest: null });
    return by.get(p);
  };
  const expiredParts = new Set();
  const seen = [];
  for (const r of index.rows) {
    const names = (r[C.countries] || []).includes(country);
    const near = !names && C.near_countries !== undefined && (r[C.near_countries] || []).includes(country);
    if (!names && !near) continue;
    const s = slot(val(r, "program"));
    if (C.valid_until !== undefined && isExpired(r[C.valid_until], now)) {
      s.expired += 1;
      expiredParts.add(partOf(r[C.id]));
      continue;
    }
    const tier = val(r, "tier");
    s.items += 1;
    s[tier === "warning" ? "warnings" : tier === "anomaly" ? "anomalies" : "routine"] += 1;
    if (near) s.near += 1;
    if (val(r, "stale")) s.stale += 1;
    const at = String(r[C.data_as_of] || "");
    if (!s.newest || at > String(s.newest[C.data_as_of] || "")) s.newest = r;
    const changed = changedAt({ change: val(r, "change"), changed_at: val(r, "changed_at"), level_changed_at: val(r, "level_changed_at") }, now);
    if (changed || tier === "warning" || tier === "anomaly") {
      seen.push([changed ? 0 : 1, rankOf(tier, val(r, "prominence")), at, String(r[C.id]), r, changed]);
    }
  }
  seen.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (y[2] < x[2] ? -1 : y[2] > x[2] ? 1 : 0) || (x[3] < y[3] ? -1 : 1));
  const taken = {};
  const notable = seen.filter((x) => {
    const p = val(x[4], "program");
    taken[p] = (taken[p] || 0) + 1;
    return taken[p] <= PER_PROGRAM_MAX;
  }).slice(0, NOTABLE_MAX).map((x) => {
    const o = toObject(index, x[4]);
    return { ...publicRow(o, now, siteOf(index, o.program)), ...(x[5] ? { changed_recently: true } : {}) };
  });
  const listed = new Set(notable.map((o) => o.program));

  const programs = [];
  const noItem = [];
  const gaps = [];
  for (const [id, p] of Object.entries(index.programs)) {
    const s = by.get(id);
    if (p.state === "stale") {
      gaps.push({ what: id, why: "stale", data_as_of: p.data_as_of ?? null, note: `${p.name}'s feed is stale: any item here is a last good copy.` });
    }
    if (!s || !s.items) {
      if (p.state !== "stale") noItem.push(s ? { program: id, expired: s.expired } : { program: id });
      continue;
    }
    const newest = listed.has(id) ? null : toObject(index, s.newest);
    programs.push({ program: id, name: p.name, state: p.state, data_as_of: p.data_as_of, items: s.items, warnings: s.warnings,
      anomalies: s.anomalies, routine: s.routine, near: s.near, expired_left_out: s.expired, last_good_copies: s.stale,
      ...(newest ? { newest: publicRow(newest, now, siteOf(index, id)) } : {}) });
  }
  const g = index.gps_coverage;
  if (g && (g.not_covered.includes(country) || g.thin.includes(country))) {
    const none = g.not_covered.includes(country);
    gaps.push({ what: "GPS interference", why: none ? "blind" : "partly blind", data_as_of: g.day,
      note: `Noisefloor ${none ? "had no aircraft data" : "heard few aircraft"} over ${countryName(country)} on ${g.day}, so interference there can go unseen.` });
  }
  const parts = expiredParts.size ? partGaps(index, now, null, [...expiredParts].filter(Boolean)) : [];
  for (const x of parts) gaps.push({ what: x.domain, why: "out of date", data_as_of: x.data_as_of, note: "data_gaps says more." });

  const board = placesOf(country);
  let places = [];
  if (docs.direction && board.length) {
    const d = direction(index, docs.direction, {}, now);
    places = [...d.problems, ...d.areas].filter((x) => board.includes(x.area));
  }
  const tri = docs.triage ? outageTriage(index, docs.triage, { country }, now) : null;
  return {
    ...busEnvelope(index, now),
    country,
    name: countryName(country),
    note: NOTE,
    programs,
    no_item: noItem,
    no_current_data: gaps,
    notable_total: seen.length,
    notable,
    order: `changed in the last ${CHANGED_DAYS} days, then warnings, then anomalies; within each, newest first`,
    notable_per_program: PER_PROGRAM_MAX,
    direction: places.length
      ? { note: BOARD_NOTE, notices_note: NOTICES_NOTE.direction, as_of: docs.direction.generated_at, places }
      : { note: !docs.direction ? "The direction board was not built for this snapshot." : `The direction board has no place that takes in ${countryName(country)}, so no layer's movement is given for it.`, places },
    outage_triage: tri
      ? { count: tri.count, ...(tri.none ? { none: tri.none } : {}), records: tri.records }
      : { none: "Outage triage was not built for this snapshot. That says nothing about outages." },
    more: { every_item: `search_items with country "${country}"`, by_day: `history with place "${country}"`, one_item: "get_item with an id", map: "https://cop.theintelligence.company/" },
    attribution: attributionFor(index, [...programs.map((p) => p.program), ...(places.length ? DIRECTION_PROGRAMS : [])]),
    data_gaps: parts,
  };
}
