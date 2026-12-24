// Bring your own warning problem: the page. Reads data/today.geojson and interests-example.json from this site only;
// the interests file stays in the browser. Text goes in as text.
import { parseInterests, matchInterests, safeLink } from "./interests-match.js";

const T = window.TicTime;
const $ = (id) => document.getElementById(id);
const SHOW = 10;
const TIER = { routine: "routine", anomaly: "unusual", warning: "warning" };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k === "text") el.textContent = v; else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
}
const getJSON = async (u) => { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); };
const getText = async (u) => { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.text(); };
const timeEl = (iso) => (iso ? h("time", { datetime: iso, "data-tic": "datetime" }, iso) : null);

let snapshot = null;
let example = "";
let names = {};

function row(t) {
  const it = t.item;
  const link = safeLink(it.link);
  const title = link ? h("a", { href: link, rel: "noopener", text: it.title || it.id }) : h("span", { text: it.title || it.id });
  const meta = [names[t.program] || t.program, TIER[it.tier] || it.tier];
  if (t.areas && t.areas.length) meta.push(t.areas.join(", "));
  return h("li", { class: t.stale ? "ix-item ix-stale" : "ix-item" },
    title,
    h("span", { class: "ix-meta" }, ` · ${meta.filter(Boolean).join(" · ")}`,
      it.data_as_of ? " · data " : null, timeEl(it.data_as_of),
      t.stale ? h("strong", { text: " · COP could not read its program this time, so this is the last good copy" }) : null),
    h("span", { class: "ix-id", text: ` ${it.id}` }));
}

function group(g) {
  const count = g.rows.length;
  const head = h("h3", {}, h("span", { class: "ix-gid", text: g.id }), " ", g.about || g.programs.join(", "));
  const sum = h("p", { class: "ix-count", text: count
    ? `${count} item${count === 1 ? "" : "s"}${g.stale ? `, ${g.stale} grey` : ""}`
    : `No item from ${g.programs.join(", ")} matches in this picture. That is not an all-clear.` });
  const out = h("section", { class: "ix-group" }, head, sum);
  if (!count) return out;
  const list = h("ul", { class: "ix-list" }, g.rows.slice(0, SHOW).map(row));
  out.append(list);
  if (count > SHOW) {
    const more = h("button", { type: "button", class: "ix-more", text: `Show all ${count}` });
    more.addEventListener("click", () => {
      list.replaceChildren(...g.rows.map(row));
      more.remove();
      T && T.renderAll(list);
    });
    out.append(more);
  }
  return out;
}

function run() {
  const errBox = $("ix-errors");
  const known = Object.keys((snapshot && snapshot.cop_programs) || {});
  const { doc, errors, warnings } = parseInterests($("ix-file").value, known);
  errBox.replaceChildren();
  if (errors.length) {
    errBox.append(h("p", { text: "The file was not run:" }), h("ul", {}, errors.map((e) => h("li", { text: e }))));
    $("ix-file").setAttribute("aria-invalid", "true");
    return;
  }
  $("ix-file").removeAttribute("aria-invalid");
  if (!snapshot) {
    $("ix-results").replaceChildren(h("p", { class: "note", text: "COP's picture could not be read, so nothing can be matched. That says nothing about the world." }));
    return;
  }
  const groups = matchInterests(snapshot, doc);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  $("ix-results").replaceChildren(...[
    h("p", { class: "rr-meta" }, `${total} match${total === 1 ? "" : "es"} across ${groups.length} interest${groups.length === 1 ? "" : "s"}, from COP's picture built `,
      timeEl(snapshot.generated_at), ` (${(snapshot.features || []).length} items).`),
    warnings.length ? h("ul", { class: "ix-warn" }, warnings.map((w) => h("li", { text: w }))) : null,
    ...groups.map(group)].filter(Boolean));
  if (T) T.renderAll($("ix-results"));
}

async function main() {
  const [snap, ex] = await Promise.allSettled([getJSON("data/today.geojson"), getText("interests-example.json")]);
  if (ex.status === "fulfilled") example = ex.value;
  $("ix-file").value = example;
  if (snap.status === "fulfilled") {
    snapshot = snap.value;
    names = Object.fromEntries(Object.entries(snapshot.cop_programs || {}).map(([id, p]) => [id, p.name || id]));
    $("bar-times").replaceChildren("Picture built ", timeEl(snapshot.generated_at));
  } else {
    $("bar-times").textContent = "COP's picture could not be read";
  }
  run();
}

$("ix-form").addEventListener("submit", (e) => { e.preventDefault(); run(); });
$("ix-reset").addEventListener("click", () => { $("ix-file").value = example; run(); });
if (T) { T.mountSettings($("time-settings")); T.onChange(() => T.renderAll(document)); }
main().finally(() => { if (T) T.renderAll(document); });
