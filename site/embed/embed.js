// Embed cards: ?item=<id> draws one item from COP's current picture; no item draws today's picks. Framed by other
// sites (see _headers, /embed/*), so text goes in as text, never as HTML, and every link opens COP in a new tab.
import { withCountryNames } from "../country-names.js";

const T = window.TicTime;
const COP = "https://cop.theintelligence.company/";
const $ = (id) => document.getElementById(id);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k === "text") el.textContent = v; else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
}
const out = (href, text) => h("a", { href, target: "_blank", rel: "noopener", text });
const timeEl = (iso) => (iso ? h("time", { datetime: iso, "data-tic": "datetime" }, iso) : h("span", { text: "unknown" }));
// A day or month source time is a UTC date, shown as written and never moved into the viewer's zone.
const asOfEl = (p) => {
  if (!p.data_as_of) return h("span", { text: "unknown" });
  if (p.data_as_of_precision === "day") return h("span", { text: `${p.data_as_of.slice(0, 10)} (UTC date)` });
  if (p.data_as_of_precision === "month") return h("span", { text: `${p.data_as_of.slice(0, 7)} (UTC month)` });
  return timeEl(p.data_as_of);
};
const getJSON = async (u) => { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); };
const itemHref = (id) => `${COP}#i=${encodeURIComponent(id)}`;
const foot = () => h("p", { class: "em-foot" }, "COP, The Intelligence Company. Publicly available information. ",
  out(COP, "Open COP"));

// The same status words as the item card on the map (cop.js), so an embed never says more than COP does.
export function badgesFor(p, progName, opts = {}) {
  const b = [];
  if (p.kind === "forecast") b.push("Forecast: a probability, not a measurement");
  else if (p.kind === "assessment") b.push("Judgment: a probability, not a measurement");
  else if (p.tier === "anomaly") b.push(p.status_class === "assessed" ? "Measured, not a warning" : "Measured or reported, not a judgment");
  else if (p.tier === "routine") b.push(p.baseline_ref ? "Ordinary: inside its usual range" : "Ordinary: a record, not compared with a usual level");
  if (p.tier === "warning") b.push(`Warning: ${progName}'s judgment`);
  if (opts.expired) b.push("Expired: past its valid-until time");
  if (p.cop_stale) b.push(`No current data from ${progName}`);
  return b;
}

// Reads the agent index (data/agent/index.json, about a fifth of the bus on the wire) and, for one item, its shard.
function rowsById(index) {
  const col = Object.fromEntries(index.fields.map((f, i) => [f, i]));
  const m = new Map();
  for (const r of index.rows) m.set(r[col.id], { title: r[col.title], countries: r[col.countries], shard: r[col.shard] });
  return m;
}

async function itemCard(id, index, names) {
  const row = rowsById(index).get(id);
  const shard = row ? await getJSON(`../data/agent/items/${String(row.shard).padStart(2, "0")}.json`) : null;
  const f = shard && shard.items[id];
  if (!f) {
    return [h("h1", { text: "Not on COP's current picture" }),
      h("p", { class: "em-meta", text: "This item has ended or its id is not known. COP keeps every item it has shown in its ledger." }),
      foot()];
  }
  const p = f.properties, prog = names.get(p.cop_program) || p.cop_program || "A program";
  const expired = typeof p.valid_until === "string" && Date.parse(p.valid_until) < Date.now();
  return [h("p", { class: "em-prog", text: prog }),
    h("h1", {}, out(itemHref(id), withCountryNames(String(p.title || id), p.countries))),
    h("div", { class: "em-badges" }, badgesFor(p, prog, { expired }).map((t) => h("span", { class: "em-badge", text: t }))),
    h("p", { class: "em-meta" }, "Data as of ", asOfEl(p), " · on COP's picture as of ", timeEl(index.bus_generated_at || index.generated_at || null)),
    h("p", { class: "em-meta", text: `Measured or reported by ${prog}, not judged by COP.` }),
    foot()];
}

function picksCard(picks, index, names) {
  const byId = rowsById(index);
  const rows = (picks.picks || []).map((k) => {
    const r = byId.get(k.id) || {};
    return h("li", {}, h("strong", { text: `${names.get(k.program) || k.program}: ` }),
      out(itemHref(k.id), withCountryNames(String(r.title || k.id), r.countries)), ` (${k.reason})`);
  });
  return [h("h1", { text: "COP: today's picks" }),
    h("p", { class: "em-meta" }, "As of ", timeEl(picks.generated_at || null),
      ". Each program's strongest unusual reading by its own rules: measurements, not warnings, never ranked across programs."),
    rows.length ? h("ol", { class: "em-picks" }, rows) : h("p", { text: "No picks in this run. That is not an all-clear." }),
    foot()];
}

async function main() {
  const id = new URLSearchParams(location.search).get("item");
  const [index, picks] = await Promise.all(["../data/agent/index.json", "../data/picks.json"].map(getJSON));
  const names = new Map(Object.entries(index.programs || {}).map(([k, v]) => [k, v.name]));
  $("card").replaceChildren(...(id ? await itemCard(id, index, names) : picksCard(picks, index, names)));
  if (T) T.renderAll(document);
}
if (typeof document !== "undefined" && $("card")) {
  main().catch(() => $("card").replaceChildren(h("p", { class: "em-meta", text: "COP could not be read just now. " }), foot()));
}
