// A layer's last 21 days as a small line (D8-UX-COP-7): one figure a day from direction.json's "daily", oldest first,
// the last 7 days (the window the direction test reads) shaded. A day the program was not read is a gap in the line,
// never a zero. The line is drawn to the layer's own highest day, so two layers' lines are never compared by height.
const SVG = "http://www.w3.org/2000/svg";
export const SPARK_W = 84, SPARK_H = 18, PAD = 2;

// Pure geometry, so it can be tested without a page: line segments (runs of read days) and the shaded band.
export function sparkGeometry(values, recentDays, w = SPARK_W, hgt = SPARK_H) {
  const n = values.length;
  const read = values.filter((v) => typeof v === "number");
  if (n < 2 || !read.length) return null;
  const max = Math.max(...read), min = Math.min(0, ...read);
  const step = (w - 2 * PAD) / (n - 1);
  const x = (i) => +(PAD + i * step).toFixed(2);
  const y = (v) => +(max === min ? hgt / 2 : hgt - PAD - ((v - min) / (max - min)) * (hgt - 2 * PAD)).toFixed(2);
  const segments = [];
  let run = [];
  values.forEach((v, i) => {
    if (typeof v === "number") run.push([x(i), y(v)]);
    else if (run.length) { segments.push(run); run = []; }
  });
  if (run.length) segments.push(run);
  const first = Math.max(0, n - recentDays);
  const shadeX = +(x(first) - step / 2).toFixed(2);
  return { segments, shade: { x: Math.max(0, shadeX), width: +(w - Math.max(0, shadeX)).toFixed(2) }, max, gaps: n - read.length };
}

// What a screen reader is told: the figures, not the shape.
export function sparkLabel(daily, unit = "a day") {
  const v = daily.values, r = daily.recent_days;
  const fmt = (xs) => xs.map((x) => (typeof x === "number" ? String(+x.toFixed(1)) : "not read")).join(", ");
  return `Last ${v.length} days, oldest first, ${unit}, through ${daily.through} (UTC): ${fmt(v.slice(0, v.length - r))}; `
    + `last ${r} days (shaded): ${fmt(v.slice(v.length - r))}.`;
}

export function sparkline(daily, unit) {
  if (!daily || !Array.isArray(daily.values)) return null;
  const g = sparkGeometry(daily.values, daily.recent_days || 7);
  if (!g) return null;
  const el = (tag, attrs) => {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const svg = el("svg", { class: "spark", viewBox: `0 0 ${SPARK_W} ${SPARK_H}`, width: SPARK_W, height: SPARK_H,
    role: "img", "aria-label": sparkLabel(daily, unit) });
  svg.append(el("rect", { class: "spark-shade", x: g.shade.x, y: 0, width: g.shade.width, height: SPARK_H }));
  for (const seg of g.segments) {
    if (seg.length === 1) svg.append(el("circle", { class: "spark-dot", cx: seg[0][0], cy: seg[0][1], r: 1.2 }));
    else svg.append(el("polyline", { class: "spark-line", points: seg.map((p) => p.join(",")).join(" ") }));
  }
  const title = el("title", {});
  title.textContent = `Last ${daily.values.length} days, the last ${daily.recent_days || 7} shaded; the line is drawn to this layer's own highest day.`;
  svg.prepend(title);
  return svg;
}
