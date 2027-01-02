// search and fetch: COP's items in the two-tool shape that OpenAI's MCP guide asks for, so that ChatGPT's deep research
// and company knowledge can read them (https://developers.openai.com/api/docs/mcp, read 29 Dec 2026). search takes one
// query string and returns {results: [{id, title, url}]}. fetch takes one id and returns {id, title, text, url,
// metadata}. Neither result has room for a note beside it, so what search_items says in notes is said here in each
// title (the program, the date of the data, stale or expired) and in the text of a document.
//
// Two documents are not items: cop:country:XX is country_summary, and cop:status is what each program covers and how
// fresh it is. cop:status ends a search that found nothing with every word, so an empty answer is never read as quiet.

import { ToolError, SITE_URL, countryName, fold, getItem, isExpired, searchItems, searchWords } from "./tools.js";
import { countrySummary, knownCountry } from "./summary.js";
import { BRIEF } from "./brief.js";

export const RESULTS_MAX = 10;
export const STATUS_ID = "cop:status";
export const COUNTRY_ID = /^cop:country:([A-Za-z]{2})$/;

// Words of a question that say nothing of its topic.
const ASKING = new Set(("what whats which who whose when where why how is are was were be been being do does did has have had can could will would " +
  "should there any some all about tell me us give show list find search look latest recent recently current currently now today " +
  "news new update updates status situation happening happened going right this that these those it its their latest week month " +
  "please information info data details report reports summary overview cop").split(" "));
// Names in use that Intl gives another way, folded.
const ALIASES = { usa: "US", "u s": "US", "u s a": "US", america: "US", uk: "GB", "u k": "GB", britain: "GB", "great britain": "GB", uae: "AE", burma: "MM",
  myanmar: "MM", drc: "CD", "dr congo": "CD", "democratic republic of the congo": "CD", "ivory coast": "CI", palestine: "PS", gaza: "PS", turkey: "TR",
  turkiye: "TR", "czech republic": "CZ", "hong kong": "HK", swaziland: "SZ", macedonia: "MK", "cape verde": "CV", "east timor": "TL" };
// US states (ISO 3166-2). A bare "Washington" is as often the city or the government, so only its longer names are read.
const STATES = Object.fromEntries(("AL alabama,AK alaska,AZ arizona,AR arkansas,CA california,CO colorado,CT connecticut,DE delaware,FL florida," +
  "HI hawaii,ID idaho,IL illinois,IN indiana,IA iowa,KS kansas,KY kentucky,LA louisiana,ME maine,MD maryland,MA massachusetts,MI michigan,MN minnesota," +
  "MS mississippi,MO missouri,MT montana,NE nebraska,NV nevada,NH new hampshire,NJ new jersey,NM new mexico,NY new york,NC north carolina,ND north dakota," +
  "OH ohio,OK oklahoma,OR oregon,PA pennsylvania,RI rhode island,SC south carolina,SD south dakota,TN tennessee,TX texas,UT utah,VT vermont,VA virginia," +
  "WA washington state,WV west virginia,WI wisconsin,WY wyoming,DC washington dc,DC washington d c,DC district of columbia")
  .split(",").map((x) => [x.slice(3), `US-${x.slice(0, 2)}`]));
// Places whose name holds a country's or a state's and which are neither: their words are looked for as they stand.
const OTHER_PLACES = ["south china sea", "east china sea", "china sea", "philippine sea", "northern ireland", "jersey city", "kansas city", "new england", "washington"];
// The same by pattern: "Gulf of Guinea", "Sea of Japan", "Lake Michigan"; "Taiwan Strait", "Niger Delta", "Ohio River".
const WATER_OF = new Set(["gulf", "sea", "bay", "strait", "straits"]);
const WATER_AFTER = new Set(["strait", "straits", "channel", "river", "delta"]);
const GEORGIA = "GE or US-GA"; // the one name that is both a country's and a state's

export const stateName = (code) => (code === "US-GA" ? "georgia" : Object.keys(STATES).find((k) => STATES[k] === code));

let names = null;
function placeNames() {
  if (names) return names;
  names = new Map(Object.entries(ALIASES));
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of A) for (const b of A) if (knownCountry(a + b)) names.set(fold(countryName(a + b)), a + b);
  for (const [name, code] of Object.entries(STATES)) names.set(name, code);
  for (const name of OTHER_PLACES) names.set(name, null);
  names.set("georgia", GEORGIA).set("state of georgia", "US-GA").set("republic of georgia", "GE").set("country of georgia", "GE").set("south georgia", "GS");
  return names;
}

// {country, state, either, rest, place}: the first country or US state that a query names, the words of its topic, and those
// of them that name a place which is neither, to be found together or not at all. The longest
// name wins, so "New Mexico" is not Mexico. either is true for a bare "Georgia", which is a country and a state.
function scan(words) {
  const taken = new Array(words.length).fill(false); // words of a place that is no country: kept, and read as nothing else
  const found = []; // [start, end, code]
  const other = [];
  for (let n = Math.min(6, words.length); n > 0; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      if (taken.slice(i, i + n).some(Boolean)) continue;
      const code = placeNames().get(words.slice(i, i + n).join(" "));
      if (code === undefined) continue;
      let [from, to] = [i, i + n];
      if (code) {
        if (words[i - 1] === "of" && WATER_OF.has(words[i - 2])) from = i - 2;
        else if (words[i - 1] === "lake") from = i - 1;
        else if (WATER_AFTER.has(words[to]) && words[to + 1] !== "of") to += 1; // "Iran Strait of Hormuz" is Iran and the strait
      }
      taken.fill(true, from, to);
      if (code && from === i && to === i + n) found.push([i, to, code]);
      else other.push(...words.slice(from, to));
    }
  }
  return { found: found.sort((x, y) => x[0] - y[0]), other };
}

export function readQuery(query) {
  const words = fold(query).split(" ").filter(Boolean);
  const { found, other } = scan(words);
  const place = topic(other);
  if (!found.length) return { country: null, state: null, either: false, rest: topic(words), place };
  const us = found.find((x) => x[2] === "US");
  const state = found.find((x) => x[2].startsWith("US-") || x[2] === GEORGIA);
  // "Georgia, USA" and "Texas, United States" are the state. The two names are both left out of the topic.
  const use = us && state ? [us, state] : [found[0]];
  const code = us && state ? state[2].replace(GEORGIA, "US-GA") : found[0][2];
  const rest = topic(words.filter((_, i) => !use.some(([from, to]) => i >= from && i < to)));
  if (code === GEORGIA) return { country: "GE", state: "US-GA", either: true, rest, place };
  return code.length === 2 ? { country: code, state: null, either: false, rest, place } : { country: "US", state: code, either: false, rest, place };
}
// Every country and US state that a sentence names, the words of its topic, and those that name another place.
export function readClaim(claim) {
  const words = fold(claim).split(" ").filter(Boolean);
  const { found, other } = scan(words);
  const codes = [...new Set(found.flatMap((x) => (x[2] === GEORGIA ? ["GE", "US-GA"] : [x[2]])))];
  const states = codes.filter((c) => c.includes("-"));
  return { countries: codes.filter((c) => !c.includes("-") && !(c === "US" && states.length)), states, place: topic(other),
    words: topic(words.filter((_, i) => !found.some(([from, to]) => i >= from && i < to))) };
}
// "attacked" also finds "attack": the ending is cut, and a word is found anywhere inside a longer one.
const stem = (w) => w.replace(/^(.{5,})(?:ed|ing)$/, "$1");
const topic = (words) => (words.length ? searchWords(words.join(" ")) : []).filter((w) => !ASKING.has(w) && w.length > 1).map(stem);

const day = (o) => String(o.data_as_of || "").slice(0, o.data_as_of_precision === "month" ? 7 : o.data_as_of_precision === "day" ? 10 : 16).replace("T", " ") +
  (o.data_as_of_precision ? "" : " UTC");
const marks = (o) => [o.kind && o.kind !== "observation" ? o.kind : null, o.stale ? "stale: a last good copy" : null, o.expired ? "expired: no longer current" : null].filter(Boolean);
const itemTitle = (o, name, where = null) => `${o.title} [${[where, name, `data as of ${day(o)}`, ...marks(o)].filter(Boolean).join("; ")}]`;
// The item's own page, or its place on COP's map: never only the program's front page, which does not show it.
const itemUrl = (o) => (o.link && !o.link_is ? o.link : `${SITE_URL}/#i=${encodeURIComponent(o.id)}`);

const countryDoc = (code, index, either = false) => ({ id: `cop:country:${code}`, url: `${SITE_URL}/`,
  title: `${countryName(code)}${either ? ", the country (items for the US state are marked)" : ""}: COP's current items by program, what changed and what could not be read [as of ${String(index.bus_generated_at).slice(0, 16).replace("T", " ")} UTC]` });

// gaps: the programs with no current data (guide.js dataGaps).
export function searchDocs(index, query, gaps, now) {
  const { country, state, either, rest, place } = readQuery(query);
  // A state is searched by the place its programs gave the item, then by its name in the titles of US items.
  const inWords = state && stateName(state);
  const readings = [
    ...(country && (!state || either) ? [{ filter: { country }, rest, where: either ? "Georgia, the country" : null }] : []),
    ...(state ? [{ filter: { state }, rest, where: either ? "Georgia, the US state" : null },
      { filter: { country: "US" }, rest: [...inWords.split(" "), ...rest], where: either ? "Georgia, the US state" : null, named: true }] : []),
    ...(!country && rest.length ? [{ filter: {}, rest, where: null }] : []),
  ];
  const found = new Map();
  const add = (o, where) => {
    if (o && !found.has(o.id)) found.set(o.id, { id: o.id, title: itemTitle(o, (index.programs[o.program] || {}).name || o.program, where), url: itemUrl(o) });
  };
  const run = (r, words, limit) => searchItems(index, { ...r.filter, ...(words.length ? { text: words.join(" ") } : {}), limit }, now);
  const each = either ? Math.floor(RESULTS_MAX / 2) - 1 : RESULTS_MAX; // so that both Georgias show
  const all = readings.map((r) => ({ r, got: run(r, r.rest, each) }));
  const whole = all.some((x) => x.got.matched > 0);
  for (const { r, got } of all) for (const o of got.items) add(o, r.where);
  if (!whole) {
    for (const { r, got } of all) {
      if (r.named) continue; // a US item with "new" and "fire" in its title says nothing of New Mexico
      add(got.newest_expired, r.where);
      if (place.length) { // items of the place itself, and never of a country whose name is part of it
        run(r, place, RESULTS_MAX).items.forEach((o) => add(o, r.where));
        continue;
      }
      (got.closest || []).forEach((o) => add(o, r.where));
      // Nothing has two of the words together: the items that carry the rarest of them, a few for each word.
      if (!got.closest) {
        Object.entries(got.words_found || {}).filter(([, n]) => n).sort((x, y) => x[1] - y[1]).forEach(([w]) => run(r, [w], 3).items.forEach((o) => add(o, r.where)));
      }
    }
  }
  const results = [...(country && (!state || either) ? [countryDoc(country, index, either)] : []), ...found.values()].slice(0, RESULTS_MAX);
  if (!whole || gaps.length) {
    const said = [whole ? null : "No current COP item matches every word of this search, which is no finding that nothing happened",
      gaps.length ? `no current data from ${gaps.map((g) => (index.programs[g.domain] || {}).name || g.domain).join(", ")}` : null].filter(Boolean).join("; ");
    results.splice(RESULTS_MAX - 1);
    results.push({ id: STATUS_ID, title: `${said}. What each COP program covers and how fresh it is`, url: `${SITE_URL}/refresh.html` });
  }
  return { results };
}

const line = (label, v) => (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) ? null : `${label}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
const sourceLine = (s) => `- ${[s.publisher, s.title, s.url, s.licence && `licence ${s.licence}`, s.grade && `grade ${s.grade}`].filter(Boolean).join(", ")}`;
const strings = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));

// One item as a document: how to read it and its date come before what it says.
export function itemDoc(index, shard, id, gaps, now, delays = null) {
  const got = BRIEF.get_item(getItem(index, shard, id, now, null, delays), {});
  const { title, summary, sources, ...props } = got.item.properties;
  const o = { ...props, id, title, stale: got.stale, expired: isExpired(props.valid_until, now), link: got.cite.link };
  const own = props.link || (props.visual || {}).url || (got.program.id === "cordon" ? ((sources || [])[0] || {}).url : null);
  const missing = [...got.data_gaps, ...gaps.filter((g) => g.domain === got.program.id)];
  const text = [
    title,
    `Program: ${got.program.name}, The Intelligence Company. Data as of ${day(o)}. COP's snapshot was built ${got.as_of}.`,
    o.stale ? "STALE: the program was not read fresh, and this is its last good copy." : null,
    o.expired ? `EXPIRED: this item passed its valid_until (${props.valid_until}), so what it reports is no longer current.` : null,
    ...missing.map((g) => `No current data: ${g.note}`),
    line("How to read it", got.how_to_read),
    props.kind === "observation" && props.tier !== "warning"
      ? "It is a measurement or a report, not a warning or a prediction. Tier anomaly means unusual against that program's own baseline." : null,
    line("Summary", summary),
    line("Space weather in its hours, a fact beside the item and never its cause", got.space_weather_in_its_hours),
    line("Usual delay", got.usual_delay),
    "Sources:", ...(sources || []).map(sourceLine),
    line("The item's other fields, as published", props),
    line("Credit", got.attribution.join(" ")),
  ].filter(Boolean).join("\n");
  return { id, title: itemTitle(o, got.program.name), text, url: itemUrl({ id, link: own }),
    metadata: strings({ program: got.program.id, kind: props.kind, tier: props.tier, data_as_of: props.data_as_of, data_as_of_precision: props.data_as_of_precision, valid_until: props.valid_until,
      stale: o.stale, expired: o.expired, countries: (props.countries || []).join(", "), us_person_data: props.us_person_data,
      publishers: got.cite.publishers.join("; "), licence: got.program.licence, snapshot_built: got.as_of }) };
}

export function countryDocument(index, docs, code, gaps, now) {
  const full = countrySummary(index, docs, { country: code }, now);
  const b = BRIEF.country_summary(full, {});
  return { ...countryDoc(full.country, index), text: JSON.stringify({ ...b, data_gaps: [...(b.data_gaps || []), ...gaps] }),
    metadata: strings({ country: full.country, snapshot_built: full.as_of }) };
}

export function statusDocument(status, gaps) {
  const b = BRIEF.suite_status(status, {});
  return { id: STATUS_ID, title: `What each COP program covers and how fresh it is [as of ${b.as_of}]`, url: `${SITE_URL}/refresh.html`,
    text: JSON.stringify({ ...b, data_gaps: gaps }), metadata: strings({ snapshot_built: b.as_of }) };
}

export function countryOf(id) {
  const m = COUNTRY_ID.exec(id);
  if (!m) return null;
  const code = m[1].toUpperCase();
  if (!knownCountry(code)) throw new ToolError(`"${m[1]}" is not an ISO 3166-1 alpha-2 country code.`);
  return code;
}
