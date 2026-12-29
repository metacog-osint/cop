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
let names = null;
function countryNames() {
  if (names) return names;
  names = new Map(Object.entries(ALIASES));
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of A) for (const b of A) if (knownCountry(a + b)) names.set(fold(countryName(a + b)), a + b);
  return names;
}

// {country, rest}: the first country a query names (its longest name), and the query without it.
export function readQuery(query) {
  const words = fold(query).split(" ").filter(Boolean);
  for (let n = Math.min(6, words.length); n > 0; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const code = countryNames().get(words.slice(i, i + n).join(" "));
      if (code) return { country: code, rest: topic([...words.slice(0, i), ...words.slice(i + n)]) };
    }
  }
  return { country: null, rest: topic(words) };
}
const topic = (words) => (words.length ? searchWords(words.join(" ")) : []).filter((w) => !ASKING.has(w) && w.length > 1);

const day = (o) => String(o.data_as_of || "").slice(0, o.data_as_of_precision === "month" ? 7 : o.data_as_of_precision === "day" ? 10 : 16).replace("T", " ") +
  (o.data_as_of_precision ? "" : " UTC");
const marks = (o) => [o.kind && o.kind !== "observation" ? o.kind : null, o.stale ? "stale: a last good copy" : null, o.expired ? "expired: no longer current" : null].filter(Boolean);
const itemTitle = (o, name) => `${o.title} [${[name, `data as of ${day(o)}`, ...marks(o)].join("; ")}]`;
// The item's own page, or its place on COP's map: never only the program's front page, which does not show it.
const itemUrl = (o) => (o.link && !o.link_is ? o.link : `${SITE_URL}/#i=${encodeURIComponent(o.id)}`);

const countryDoc = (code, index) => ({ id: `cop:country:${code}`, url: `${SITE_URL}/`,
  title: `${countryName(code)}: COP's current items by program, what changed and what could not be read [as of ${String(index.bus_generated_at).slice(0, 16).replace("T", " ")} UTC]` });

// gaps: the programs with no current data (guide.js dataGaps).
export function searchDocs(index, query, gaps, now) {
  const { country, rest } = readQuery(query);
  const found = new Map();
  const add = (o) => {
    if (o && !found.has(o.id) && found.size < RESULTS_MAX) found.set(o.id, { id: o.id, title: itemTitle(o, (index.programs[o.program] || {}).name || o.program), url: itemUrl(o) });
  };
  const run = (text, limit = RESULTS_MAX) => searchItems(index, { ...(country ? { country } : {}), ...(text ? { text } : {}), limit }, now);
  let whole = false;
  if (rest.length || country) {
    const all = run(rest.join(" "));
    whole = all.matched > 0;
    all.items.forEach(add);
    if (!whole) {
      add(all.newest_expired);
      (all.closest || []).forEach(add);
      // Nothing has two of the words together: the items that carry the rarest of them, a few for each word.
      if (!all.closest) {
        Object.entries(all.words_found || {}).filter(([, n]) => n).sort((a, b) => a[1] - b[1]).forEach(([w]) => run(w, 3).items.forEach(add));
      }
    }
  }
  const results = [...(country ? [countryDoc(country, index)] : []), ...found.values()].slice(0, RESULTS_MAX);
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
