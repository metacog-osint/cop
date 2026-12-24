// The direction cards' 21-day line (site/sparkline.js): gaps stay gaps, the last 7 days are shaded, and a screen
// reader is given the figures (D8-UX-COP-7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sparkGeometry, sparkLabel, SPARK_W, SPARK_H } from "../site/sparkline.js";

const days = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test("a day not read breaks the line; it is never drawn as a zero", () => {
  const v = days(21, (i) => (i === 3 ? null : i % 4));
  const g = sparkGeometry(v, 7);
  assert.equal(g.segments.length, 2);
  assert.equal(g.segments[0].length, 3);
  assert.equal(g.segments[1].length, 17);
  assert.equal(g.gaps, 1);
});

test("the last 7 days are shaded to the right edge, and every point stays inside the box", () => {
  const g = sparkGeometry(days(21, (i) => i * 2), 7);
  assert.equal(+(g.shade.x + g.shade.width).toFixed(2), SPARK_W);
  const step = (SPARK_W - 4) / 20;
  assert.ok(Math.abs(g.shade.x - (2 + 14 * step - step / 2)) < 0.01);
  for (const [x, y] of g.segments.flat()) assert.ok(x >= 0 && x <= SPARK_W && y >= 0 && y <= SPARK_H, `${x},${y}`);
  const top = g.segments[0].at(-1), bottom = g.segments[0][0];
  assert.ok(top[1] < bottom[1], "the highest day is drawn highest");
});

test("nothing read, or a flat line, is handled", () => {
  assert.equal(sparkGeometry(days(21, () => null), 7), null);
  const flat = sparkGeometry(days(21, () => 0), 7);
  assert.ok(flat.segments[0].every(([, y]) => y === SPARK_H / 2));
});

test("the label reads the figures, the shaded week apart", () => {
  const s = sparkLabel({ through: "2026-12-22", recent_days: 7, values: [...days(13, () => 0), null, ...days(7, (i) => i)] }, "count a day");
  assert.match(s, /^Last 21 days, oldest first, count a day, through 2026-12-22 \(UTC\): 0, 0/);
  assert.match(s, /0, not read; last 7 days \(shaded\): 0, 1, 2, 3, 4, 5, 6\.$/);
});

test("the direction cards draw it, and the data carries it", () => {
  const js = readFileSync(new URL("../site/cop.js", import.meta.url), "utf-8");
  assert.match(js, /import \{ sparkline \} from "\.\/sparkline\.js";/);
  assert.match(js, /h\("dd", \{\}, sparkline\(l\.daily,/);
  assert.match(readFileSync(new URL("../site/cop.css", import.meta.url), "utf-8"), /\.spark-shade \{/);
  assert.match(readFileSync(new URL("../tools/direction.py", import.meta.url), "utf-8"), /out\["daily"\] = _daily\(through,/);
});
