// The kit's framework tags on COP's page: the words for each tag, the "Same topic in another layer" join and the
// one-tag filter. No DOM here, so tests/tags.test.js reads it as is. The rules match the MCP server's (mcp/tools.js
// sameTopic): other programs only, expired items left out, warnings then anomalies then routine, newest first, at
// most 10 listed. Labels come from the kit's vocab/frameworks.json and vocab/infrastructure.json, vendored to
// site/vendor/vocab/ (tests/test_vendor_vocab.py checks they match the kit).

export const TAGS = ["pmesii_pt", "ie_aspect", "ascope", "ncf"];
export const SAME_TOPIC_MAX = 10;
const TIER_RANK = { warning: 0, anomaly: 1, routine: 2 };
// Prominence (Orbit, orbit-2.89) orders items of one tier for reading; none counts as standard. Same rule as the MCP server.
const PROMINENCE_RANK = { lead: 0, standard: 1, background: 2 };

// Each tag's name on the page, with what it is in plain words (memory: explain terms in place).
export const TAG_LABEL = {
  pmesii_pt: { name: "Operational variables", short: "PMESII-PT",
    explain: "PMESII-PT, the variables military planners use to describe a place: political, military, economic, social, information, infrastructure, physical environment and time (FM 3-0)." },
  ie_aspect: { name: "Information environment", short: "aspect",
    explain: "Which of the information environment's three aspects the item concerns: information itself, the physical means that carry it, or how people perceive and act (Joint Concept for Operating in the Information Environment)." },
  ascope: { name: "Civil considerations", short: "ASCOPE",
    explain: "ASCOPE, the civil considerations: areas, structures, capabilities, organizations, people (as groups, never individuals) and events (JP 3-57)." },
  ncf: { name: "Topic", short: "critical function",
    explain: "A topic from CISA's National Critical Functions, borrowed as a list of topics for events anywhere, not as a claim about US infrastructure." },
};

export const TAG_NOTE = "Filed under: how each program files its items under doctrine frameworks and a list of topics. "
  + "These say what an item is about, not how serious it is.";

export const SAME_TOPIC_NOTE = "Items from other programs filed under one of this item's topics. A shared topic is how "
  + "the programs file their items; it does not mean the events are linked, that one caused the other, or that "
  + "anything will follow. Read each item on its own terms.";

const pretty = (v) => { const s = String(v).replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : typeof v === "string" && v ? [v] : []);

// vocab: { frameworks, infrastructure } as the kit's JSON files hold them, or null when they could not be read.
export function valueName(vocab, tag, value) {
  if (vocab && tag === "ncf") {
    const f = vocab.infrastructure && vocab.infrastructure.ncf && vocab.infrastructure.ncf[value];
    if (f && f.name) return f.name;
  } else if (vocab && vocab.frameworks && vocab.frameworks[tag]) {
    const n = (vocab.frameworks[tag].values || {})[value];
    if (typeof n === "string") return tag === "ie_aspect" ? pretty(value) : n;
  }
  return pretty(value);
}

// A short gloss for a value whose name alone is not plain (the information environment's aspects), else null.
export function valueNote(vocab, tag, value) {
  if (tag !== "ie_aspect" || !vocab || !vocab.frameworks || !vocab.frameworks.ie_aspect) return null;
  const n = (vocab.frameworks.ie_aspect.values || {})[value];
  return typeof n === "string" ? n.replace(/\.$/, "") : null;
}

// The card's lines: one per tag the item carries, in TAGS order.
export function tagLines(p, vocab) {
  return TAGS.map((tag) => ({ tag, ...TAG_LABEL[tag],
    values: list(p[tag]).map((v) => ({ value: v, name: valueName(vocab, tag, v), note: valueNote(vocab, tag, v) })) }))
    .filter((l) => l.values.length);
}

// The map keeps flat properties, so the tags travel as one string: ",pmesii_pt:political,ncf:provide_pnt,".
export const tagKey = (tag, value) => `${tag}:${value}`;
export function tagString(p) {
  const keys = TAGS.flatMap((tag) => list(p[tag]).map((v) => tagKey(tag, v)));
  return keys.length ? `,${keys.join(",")},` : "";
}
export const hasTag = (p, key) => !key || (typeof p.cop_tags === "string" ? p.cop_tags : tagString(p)).includes(`,${key},`);

// Filter choices: every tag value carried today, per tag in the vocab's own order, with how many items carry it.
export function tagChoices(features, vocab) {
  const n = new Map();
  for (const f of features) for (const tag of TAGS) for (const v of new Set(list(f.properties[tag]))) {
    const k = tagKey(tag, v);
    n.set(k, (n.get(k) || 0) + 1);
  }
  return TAGS.map((tag) => {
    const order = tag === "ncf"
      ? Object.keys((vocab && vocab.infrastructure && vocab.infrastructure.ncf) || {})
      : Object.keys((vocab && vocab.frameworks && vocab.frameworks[tag] && vocab.frameworks[tag].values) || {});
    const values = [...n].filter(([k]) => k.startsWith(`${tag}:`)).map(([k, count]) => {
      const value = k.slice(tag.length + 1);
      return { key: k, value, name: valueName(vocab, tag, value), count };
    });
    const at = (v) => { const i = order.indexOf(v.value); return i < 0 ? 1e9 : i; };
    values.sort((a, b) => at(a) - at(b) || (a.name < b.name ? -1 : 1));
    return { tag, ...TAG_LABEL[tag], values };
  }).filter((g) => g.values.length);
}

// Other programs' items that share one of p's ncf topics. Each feature's properties carry cop_program, tier,
// data_as_of, id and cop_expired as the page sets them.
export function sameTopic(features, p) {
  const keys = list(p.ncf);
  if (!keys.length) return { ncf: keys, matched: 0, items: [], more: 0 };
  const hits = [];
  for (const f of features) {
    const q = f.properties;
    if (q.cop_program === p.cop_program || q.cop_expired) continue;
    const shared = list(q.ncf).filter((v) => keys.includes(v));
    if (shared.length) hits.push({ f, shared, rank: (TIER_RANK[q.tier] ?? 9) * 10 + (PROMINENCE_RANK[q.prominence] ?? PROMINENCE_RANK.standard), at: String(q.data_as_of || ""), id: String(q.id) });
  }
  hits.sort((x, y) => x.rank - y.rank || (y.at < x.at ? -1 : y.at > x.at ? 1 : 0) || (x.id < y.id ? -1 : 1));
  return { ncf: keys, matched: hits.length, items: hits.slice(0, SAME_TOPIC_MAX),
    more: Math.max(0, hits.length - SAME_TOPIC_MAX) };
}
