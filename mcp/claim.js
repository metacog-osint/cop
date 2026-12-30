// claim_evidence: which of COP's current items bear on a claim, what each one measures, and which layers that watch the
// claim's subject have nothing or cannot see. It finds items by the claim's words, place and subject. It does not judge
// the claim: it gives no verdict, no score and no probability, and it calls no AI model.
import {
  ToolError, attributionFor, busEnvelope, cols, countryName, decoders, findRow, foldedRows, hasWord, isExpired, isInterference,
  partGaps, partOf, publicRow, rankOf, siteOf, toObject,
} from "./tools.js";
import { readClaim, stateName } from "./docs.js";
import { WATCHES, howToRead } from "./rules.js";
import { knownCountry } from "./summary.js";

export const LISTED = { brief: 12, full: 25 };
export const PER_PROGRAM = { brief: 4, full: 8 };
const DAY = 24 * 3600 * 1000;

// The subjects a claim can name, by the start of a word, and the layers that watch each. `only` keeps the items that are
// about the subject when a program covers several.
const words = (list) => new RegExp(`^(${list.replaceAll(" ", "|")})`);
export const SUBJECTS = [
  { name: "satellite navigation interference", says: words("gps gnss jam spoof"), programs: ["noisefloor"], only: { noisefloor: isInterference } },
  { name: "internet or power outage", says: words("internet outage blackout shutdown connectivity censor telecom offline"), programs: ["blackout"] },
  { name: "shipping", says: words("ship vessel tanker maritime ukmto transits cargo freighter port$ ports$ ais$"), programs: ["wake"] },
  { name: "natural hazard", says: words("earthquake quake flood storm hurricane typhoon cyclone wildfire volcan eruption tsunami drought"), programs: ["elements", "relief"] },
  { name: "official notice", says: words("travel advisor embassy airspace notam evacuat navigational"), programs: ["cordon"] },
  { name: "cyber", says: words("ransomware hack breach cyber malware vulnerab exploit"), programs: ["vigil"] },
  { name: "prices, currency or sanctions", says: words("currency exchange price inflation sanction tariff devalu"), programs: ["headwind"] },
  { name: "space launch or orbit", says: words("rocket launch satellite orbit reentry spacecraft"), programs: ["launch", "orbit"] },
  { name: "influence operation", says: words("disinformation propaganda influence troll botnet fabricat"), programs: ["undertow"] },
  { name: "conflict", says: words("attack strike airstrike war$ clash violence fighting troop invasion invade shelling bomb missile drone ceasefire offensive"), programs: ["watchfloor", "context"] },
  { name: "humanitarian emergency", says: words("outbreak disease cholera epidemic ebola measles famine refugee humanitarian displace"), programs: ["relief"] },
];

const NOTE =
  "These are the items that share words, a place or a subject with the claim. That is not support for it, and an item here can " +
  "count against it: read what each one measures. matched_on says why an item is listed. COP does not judge the claim, and " +
  "no COP item says who caused an event or why, so a claim about blame or intent cannot be tested here. A layer with " +
  "nothing is no finding that the claim is false: layers says whether that layer could see the place at all, and an event of " +
  "the last hours may not have reached COP yet.";

// Words of a claim that say nothing of its subject, beside those that docs.js leaves out of a question.
const FILLER = new Set(("over under big huge massive major two three four five many several more most less yesterday tonight tomorrow night morning ago last past " +
  "since during after before while hit hits hitting shut down made make makes near said says claims claim claimed reported reportedly caused because " +
  "day days hour hours year years january february march april june july august september october november december 2025 2026 2027").split(" "));

const parseDay = (v, name, end) => {
  if (v == null) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? "23:59:59" : "00:00:00"}Z` : v);
  if (!Number.isFinite(t)) throw new ToolError(`${name} must be a date (2026-12-24) or an ISO 8601 time, got "${v}".`);
  return t;
};

// An item with only a day or a month covers all of it, so it is outside the dates only when the whole of it is.
function outside(o, since, until) {
  const at = String(o.data_as_of || "");
  let [from, to] = [Date.parse(at), Date.parse(at)];
  if (!Number.isFinite(from)) return since !== null || until !== null;
  if (o.data_as_of_precision === "day") { from = Date.parse(at.slice(0, 10)); to = from + DAY - 1; }
  if (o.data_as_of_precision === "month") { from = Date.parse(`${at.slice(0, 7)}-01`); to = from + 31 * DAY; }
  return (since !== null && to < since) || (until !== null && from > until);
}

// Matching items that are not listed, in words: "25 items outside the dates and 2 forecasts".
const some = (n, one, many) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
const leftWords = (l) => [...some(l.outside_dates, "item outside the dates", "items outside the dates"), ...some(l.forecasts, "forecast", "forecasts"),
  ...some(l.expired, "expired item", "expired items")].join(", ").replace(/, ([^,]*)$/, " and $1");

export function claimEvidence(index, args, now) {
  const a = args || {};
  const claim = String(a.claim || "").trim();
  const read = readClaim(claim);
  read.words = read.words.filter((w) => !FILLER.has(w));
  const given = a.country ? String(a.country).toUpperCase() : null;
  if (given && !knownCountry(given)) throw new ToolError(`"${a.country}" is not an ISO 3166-1 alpha-2 country code, such as "SD" for Sudan.`);
  const countries = given ? [given] : read.countries;
  const states = given ? [] : read.states;
  const placed = countries.length + states.length > 0;
  const since = parseDay(a.since, "since", false);
  const until = parseDay(a.until, "until", true);
  if (since !== null && until !== null && since > until) throw new ToolError("since is later than until.");
  const subjects = SUBJECTS.filter((s) => read.words.some((w) => s.says.test(w)));
  if (!read.words.length && !placed) throw new ToolError("The claim names no topic and no place to look for. Give it as a sentence, such as \"GPS was jammed near Finland\".");

  const C = cols(index);
  const D = decoders(index);
  const val = (r, k) => (C[k] === undefined ? null : D[C[k]] ? D[C[k]][r[C[k]]] : r[C[k]]);
  const folded = foldedRows(index);
  const stateNames = states.map(stateName);
  const need = placed || read.words.length === 1 ? 1 : 2; // one word in common, with no place to share, is chance
  const layers = {};
  const layer = (p) => (layers[p] ||= { there: 0, matched: 0, undated: 0, left: { forecasts: 0, expired: 0, outside_dates: 0 } });
  const left = { forecasts: 0, expired: 0, outside_dates: 0 };
  const leave = (p, why) => { left[why] += 1; layer(p).left[why] += 1; };
  const expiredParts = new Set();
  const hits = [];
  for (const r of index.rows) {
    const program = val(r, "program");
    const text = folded.get(r);
    const names = r[C.countries] || [];
    const near = C.near_countries === undefined ? [] : r[C.near_countries] || [];
    const inPlace = !placed || countries.some((c) => names.includes(c) || near.includes(c)) ||
      states.some((s, i) => (C.subdivisions === undefined ? [] : r[C.subdivisions] || []).includes(s) || (names.includes("US") && ` ${text} `.includes(` ${stateNames[i]} `)));
    if (!inPlace) continue;
    const has = read.words.filter((w) => hasWord(text, w));
    const id = String(r[C.id]);
    const about = subjects.filter((s) => s.programs.includes(program) && (!s.only || !s.only[program] || s.only[program](id)));
    const byWords = has.length >= need;
    const byPlace = placed && about.length > 0;
    const asked = byWords || byPlace || (placed && !read.words.length);
    if (val(r, "kind") === "forecast") { if (asked) leave(program, "forecasts"); continue; }
    if (C.valid_until !== undefined && isExpired(r[C.valid_until], now)) {
      if (asked) { leave(program, "expired"); expiredParts.add(partOf(id)); }
      continue;
    }
    if (outside({ data_as_of: r[C.data_as_of], data_as_of_precision: val(r, "data_as_of_precision") }, since, until)) {
      if (asked) leave(program, "outside_dates");
      if (placed) layer(program).undated += 1;
      continue;
    }
    if (placed) layer(program).there += 1;
    if (!asked) continue;
    layer(program).matched += 1;
    hits.push({ r, program, has, about, score: has.length + (about.length ? 1.5 : 0), rank: rankOf(val(r, "tier"), val(r, "prominence")), at: String(r[C.data_as_of] || ""), id });
  }
  hits.sort((x, y) => y.score - x.score || x.rank - y.rank || (y.at < x.at ? -1 : y.at > x.at ? 1 : 0) || (x.id < y.id ? -1 : 1));

  const form = a.detail === "full" ? "full" : "brief";
  const taken = {};
  const listed = hits.filter((h) => (taken[h.program] = (taken[h.program] || 0) + 1) <= PER_PROGRAM[form]).slice(0, LISTED[form]);
  const evidence = listed.map((h) => {
    const o = publicRow(toObject(index, h.r), now, siteOf(index, h.program));
    const keep = ["id", "program", "title", "kind", "tier", "data_as_of", "data_as_of_precision", "changed_at", "change", "valid_until", "countries", "near_countries", "link", "link_is", "stale", "us_person_data"];
    return {
      ...Object.fromEntries(keep.filter((k) => o[k] != null && o[k] !== false && o[k] !== "none" && !(Array.isArray(o[k]) && !o[k].length)).map((k) => [k, o[k]])),
      matched_on: { ...(h.has.length ? { words: h.has } : {}), ...(placed ? { place: true } : {}), ...(h.about.length ? { subject: h.about.map((s) => s.name) } : {}) },
    };
  });

  const watching = new Set(subjects.flatMap((s) => s.programs));
  const g = index.gps_coverage;
  const board = [...new Set([...watching, ...Object.keys(layers).filter((p) => layers[p].matched)])].sort().map((id) => {
    const p = index.programs[id];
    const n = layer(id);
    const aside = leftWords(n.left);
    if (!p) return { program: id, result: "no data", data: "absent", note: `${id} is not in this snapshot.` };
    const blind = id === "noisefloor" && g ? countries.filter((c) => g.not_covered.includes(c)) : [];
    const thin = id === "noisefloor" && g ? countries.filter((c) => g.thin.includes(c)) : [];
    const data = p.state === "stale" ? "stale" : blind.length && blind.length === countries.length && !states.length ? "blind" : blind.length || thin.length ? "partly blind" : p.state;
    const notes = [
      p.state === "stale" ? "The program was not read fresh at COP's last build: its items are a last good copy, and anything newer is missing." : null,
      blind.length ? `Noisefloor had no aircraft data over ${blind.map(countryName).join(" or ")} on ${g.day}, so interference there would go unseen.` : null,
      thin.length ? `Noisefloor heard few aircraft over ${thin.map(countryName).join(" or ")} on ${g.day}, so interference there can go unseen.` : null,
      n.matched ? null
        : aside ? `It has matches that are not listed: ${aside}.`
        : placed && !n.there && n.undated ? "Its current items for the place are all outside the dates."
        : placed && !n.there ? "It has no current item for the place, which can also mean that it does not cover it." : "None of its current items share the claim's words.",
    ].filter(Boolean);
    return { program: id, name: p.name, measures: WATCHES[id] ?? null, watches_subject: watching.has(id), result: n.matched ? "items listed or counted" : aside ? "matches left out" : "nothing found",
      matched: n.matched, ...(placed ? { items_for_the_place: n.there } : {}), data, data_as_of: p.data_as_of ?? null, ...(notes.length ? { note: notes.join(" ") } : {}) };
  });
  const rest = Object.keys(index.programs).filter((id) => !board.some((b) => b.program === id)).sort();
  const newest = Date.parse(index.bus_generated_at);
  return {
    ...busEnvelope(index, now),
    claim,
    note: NOTE,
    read_as: {
      places: [...countries.map((c) => ({ code: c, name: countryName(c) })), ...states.map((s, i) => ({ code: s, name: stateNames[i] }))],
      words: read.words,
      subjects: subjects.map((s) => s.name),
      since: since === null ? null : new Date(since).toISOString(),
      until: until === null ? null : new Date(until).toISOString(),
      note: "How the claim was read. Dates in its words are not read: pass since and until. If a place was missed, pass country." +
        (placed ? "" : " No country was found in it, so items from everywhere are compared by words alone."),
    },
    matched: hits.length,
    returned: evidence.length,
    ...(hits.length ? {} : { none: (leftWords(left) ? `Nothing is listed, but the claim matches ${leftWords(left)}: see left_out.`
      : "No current item shares the claim's words, place or subject.") + " That is no finding that the claim is false." }),
    ...(until !== null && until < newest - 2 * DAY
      ? { past_note: "The dates end before this snapshot. COP's snapshot holds what is current now, so an event that ended may have left it: history gives a place day by day." } : {}),
    evidence,
    layers: board,
    not_compared: { programs: rest, note: "No item of these layers is counted in matched, and the server's list of subjects does not tie them to the claim. They can still matter." },
    left_out: { ...left, note: "Matching items not listed: forecasts, because a forecast is no evidence that something happened, items past their valid_until, and items outside the dates." },
    how_to_read: howToRead(evidence),
    more: "get_item gives one item's measurements and sources in full. search_items takes other words.",
    attribution: attributionFor(index, evidence.map((e) => e.program)),
    data_gaps: expiredParts.size ? partGaps(index, now, null, [...expiredParts].filter(Boolean)) : [],
  };
}

// The publishers behind each listed item, from its shard. read(n) gives shard n.
export async function withPublishers(index, out, read) {
  const shards = new Map();
  for (const e of out.evidence) {
    const n = findRow(index, e.id).shard;
    if (!shards.has(n)) shards.set(n, Promise.resolve(read(n)).catch(() => null));
  }
  const evidence = await Promise.all(out.evidence.map(async (e) => {
    const doc = await shards.get(findRow(index, e.id).shard);
    const item = doc && doc.items ? doc.items[e.id] : null;
    const names = [...new Set(((item && item.properties.sources) || []).map((s) => s && s.publisher).filter(Boolean))];
    return { ...e, publishers: names };
  }));
  return { ...out, evidence };
}
