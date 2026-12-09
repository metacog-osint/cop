// Structural fragility (fragility.html): draws site/fragility/vdem.json (tools/fragility.py). Text goes in as text.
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
const fmt = (v) => v.toFixed(2);
const chg = (v) => (v == null ? "" : `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(2)}`);
const val = (c, k) => (c.indices[k] ? c.indices[k].value : null);

async function main() {
  const r = await fetch("fragility/vdem.json", { cache: "no-cache" });
  if (!r.ok) throw new Error(r.status);
  const d = await r.json();
  const keys = Object.keys(d.indices);
  $("terms").replaceChildren(h("dl", { class: "fr-terms" }, keys.flatMap((k) => [
    h("dt", { text: `${d.indices[k].label} (${d.indices[k].direction})` }),
    h("dd", { text: d.indices[k].meaning }),
  ])));
  // A link from a place page or the map card arrives as fragility.html?c=<part of the country name>.
  const wanted = (new URLSearchParams(location.search).get("c") || "").trim().slice(0, 60);
  let sortKey = "name", dir = 1, q = wanted.toLowerCase();
  const input = h("input", { type: "search", id: "fr-q", placeholder: "Filter by country", "aria-label": "Filter by country" });
  input.value = wanted;
  const body = h("tbody");
  const head = h("tr");
  const sortBy = (k) => { dir = sortKey === k ? -dir : 1; sortKey = k; draw(); };
  const th = (k, label) => h("th", { scope: "col" }, h("button", { type: "button", text: label }));
  const cols = [["name", "Country"], ["regime", "Regime type"], ...keys.map((k) => [k, d.indices[k].label])];
  cols.forEach(([k, label]) => {
    const t = th(k, label);
    t.firstChild.addEventListener("click", () => sortBy(k));
    head.append(t);
  });
  function draw() {
    const rows = d.countries.filter((c) => c.name.toLowerCase().includes(q));
    const pick = (c) => (sortKey === "name" ? c.name : sortKey === "regime" ? (c.regime || "") : (val(c, sortKey) ?? -1));
    rows.sort((a, b) => { const x = pick(a), y = pick(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    body.replaceChildren(...rows.map((c) => h("tr", {},
      h("th", { scope: "row", text: c.name }),
      h("td", { text: c.regime || "" }),
      ...keys.map((k) => {
        const i = c.indices[k];
        return h("td", { class: "fr-n" }, i ? fmt(i.value) : "\u2013", i && i.change != null ? h("span", { class: "fr-ch", text: chg(i.change) }) : null);
      }))));
    $("count").textContent = rows.length || !q ? `${rows.length} of ${d.countries.length} countries`
      : `No row for "${input.value.trim()}": V-Dem does not code every country or territory (${d.countries.length} are coded).`;
  }
  input.addEventListener("input", () => { q = input.value.trim().toLowerCase(); draw(); });
  $("body").replaceChildren(
    h("div", { class: "fr-filter" }, input, h("span", { id: "count", class: "note", text: "" })),
    h("div", { class: "fr-wrap" }, h("table", { class: "doc-table fr-grid" },
      h("caption", { class: "note", text: `Coded year ${d.year}; the small figure is the change since ${d.year - d.change_years}. A dash means V-Dem did not code it.` }),
      h("thead", {}, head), body)));
  draw();
  $("credits").replaceChildren(
    h("p", { class: "note", text: `${d.source.name}. ${d.source.citation}` }),
    h("p", { class: "note", text: `Licence: ${d.source.licence}. ${d.source.terms}` }));
}
main().catch(() => { $("body").replaceChildren(h("p", { class: "note", text: "The fragility data could not be loaded." })); });
