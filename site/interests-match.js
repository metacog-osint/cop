// Bring your own warning problem (interests.html): check an interests file and match it against COP's snapshot.
// No DOM here, so the tests run it in Node. Matching is the doctrine kit's own `tips()`, the rule every program uses
// to read the bus; this module only checks the file and groups the result.
import { tips } from "./vendor/tic-doctrine.js";

const LIST_KEYS = ["programs", "tiers", "kinds", "status_class", "response_stage_prefix", "title_any", "title_none", "areas"];
const OPS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "in", "contains"]);
const TIER_RANK = { warning: 0, anomaly: 1, routine: 2 };

/** Parse and check an interests file. Returns { doc, errors, warnings }; doc is null when there are errors. */
export function parseInterests(text, knownPrograms = []) {
  const errors = [];
  const warnings = [];
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return { doc: null, errors: [`The file is not valid JSON: ${e.message}`], warnings };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { doc: null, errors: ["The file must be one JSON object, with an \"interests\" list."], warnings };
  }
  const areas = doc.areas ?? {};
  const boxes = doc.boxes ?? {};
  if (typeof areas !== "object" || Array.isArray(areas)) errors.push("\"areas\" must be an object of area name to country codes.");
  else {
    for (const [name, list] of Object.entries(areas)) {
      if (!Array.isArray(list) || !list.every((c) => typeof c === "string" && /^[A-Z]{2}$/.test(c))) {
        errors.push(`Area "${name}" must be a list of two-letter country codes in capitals, such as ["TW"].`);
      }
    }
  }
  if (typeof boxes !== "object" || Array.isArray(boxes)) errors.push("\"boxes\" must be an object of area name to [west, south, east, north].");
  else {
    for (const [name, box] of Object.entries(boxes)) {
      const list = Array.isArray(box) && typeof box[0] === "number" ? [box] : box;
      const ok = Array.isArray(list) && list.length > 0 && list.every((b) => Array.isArray(b) && b.length === 4 &&
        b.every((n) => typeof n === "number" && Number.isFinite(n)) && b[0] < b[2] && b[1] < b[3] &&
        b[1] >= -90 && b[3] <= 90 && b[0] >= -180 && b[2] <= 180);
      if (!ok) errors.push(`Box "${name}" must be [west, south, east, north] in degrees, west below east and south below north.`);
    }
  }
  const named = new Set([...Object.keys(areas || {}), ...Object.keys(boxes || {})]);
  if (!Array.isArray(doc.interests) || !doc.interests.length) {
    errors.push("The file needs an \"interests\" list with at least one interest.");
  } else {
    const ids = new Set();
    const known = new Set(knownPrograms);
    doc.interests.forEach((it, i) => {
      const label = it && typeof it.id === "string" && it.id ? `Interest "${it.id}"` : `Interest ${i + 1}`;
      if (!it || typeof it !== "object" || Array.isArray(it)) { errors.push(`${label} must be an object.`); return; }
      if (typeof it.id !== "string" || !it.id.trim()) errors.push(`${label} needs an "id".`);
      else if (ids.has(it.id)) errors.push(`${label} appears twice; each id must be different.`);
      else ids.add(it.id);
      for (const key of LIST_KEYS) {
        if (key in it && !(Array.isArray(it[key]) && it[key].every((v) => typeof v === "string"))) {
          errors.push(`${label}: "${key}" must be a list of words.`);
        }
      }
      if (!Array.isArray(it.programs) || !it.programs.length) errors.push(`${label} needs "programs", a list such as ["noisefloor"].`);
      else if (known.size) {
        const unknown = it.programs.filter((p) => typeof p === "string" && !known.has(p));
        if (unknown.length) warnings.push(`${label}: COP has no program called ${unknown.map((p) => `"${p}"`).join(", ")}, so nothing from it can match.`);
      }
      for (const a of Array.isArray(it.areas) ? it.areas : []) {
        if (typeof a === "string" && !named.has(a)) errors.push(`${label} names area "${a}", which is not in "areas" or "boxes".`);
      }
      if ("where" in it) {
        if (!Array.isArray(it.where)) errors.push(`${label}: "where" must be a list of tests.`);
        else it.where.forEach((w, j) => {
          if (!w || typeof w.path !== "string" || !OPS.has(w.op) || !("value" in w)) {
            errors.push(`${label}: test ${j + 1} in "where" needs "path", "op" (${[...OPS].join(", ")}) and "value".`);
          }
        });
      }
    });
    if (!named.size && doc.interests.some((it) => it && !it.anywhere && !it.global)) {
      warnings.push("No areas or boxes are named, so every interest reads the whole world.");
    }
  }
  return { doc: errors.length ? null : doc, errors, warnings };
}

/** Snapshot features as the items `tips()` reads: feature properties with the geometry beside them. */
export function busItems(geojson) {
  return (geojson && Array.isArray(geojson.features) ? geojson.features : [])
    .filter((f) => f && f.properties)
    .map((f) => ({ ...f.properties, _geometry: f.geometry }));
}

function order(a, b) {
  if (a.stale !== b.stale) return a.stale ? 1 : -1;
  const t = (TIER_RANK[a.item.tier] ?? 3) - (TIER_RANK[b.item.tier] ?? 3);
  if (t) return t;
  return String(b.item.data_as_of || "").localeCompare(String(a.item.data_as_of || ""));
}

/** Match a checked interests file against a snapshot: one group per interest, in the file's order. */
export function matchInterests(geojson, doc) {
  const hits = tips(busItems(geojson), doc);
  return (doc.interests || []).map((interest) => {
    const rows = hits.filter((t) => t.interest_id === interest.id).sort(order);
    return {
      id: interest.id,
      about: interest.about || "",
      programs: interest.programs || [],
      rows,
      stale: rows.filter((r) => r.stale).length,
    };
  });
}

/** A link is drawn only when it is an http or https address. */
export function safeLink(url) {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
