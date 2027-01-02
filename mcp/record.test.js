// The record kit against Verdict's own published figures (a copy of its public record of 29 December 2026), and the
// luck test on made-up records only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { BINS, LUCK_MIN, brier, briefKit, chanceShare, luckTest, recordKit, units } from "./record.js";
import { BRIEF_MAX } from "./brief.js";
import { ToolError } from "./tools.js";
import { ROOT } from "./testkit.js";

const verdict = JSON.parse(readFileSync(path.join(ROOT, "tests/fixtures/verdict-resolved/verdict.json"), "utf8"));
const copy = () => structuredClone(verdict);
const NOW = Date.parse("2026-12-29T21:00:00Z");
const HORMUZ = "verdict:2026-11-29:ukmto-hormuz-attacks-8-plus";
const VOIDED = "verdict:2026-12-02:bahrain-intercepts-iranian-attack";

// Made-up single forecasts, one a day.
const made = (pairs) => pairs.map(([probability, outcome], i) => ({ id: `made:${String(i).padStart(3, "0")}`, probability, outcome,
  weight: 1, cluster: null, resolved_at: new Date(Date.UTC(2030, 0, 1 + i)).toISOString() }));

test("the score worked out from the rows equals the one Verdict publishes", () => {
  const out = recordKit(verdict, {}, NOW);
  assert.equal(out.matches_published, true);
  assert.deepEqual([out.recomputed.n, out.recomputed.n_independent, out.recomputed.brier], [13, 8, 0.155]);
  const all = verdict.scores.data.by_program.all;
  for (const k of ["brier_per_forecast", "reliability", "resolution", "uncertainty", "n_with_reference", "brier_reference"]) {
    assert.ok(Math.abs(out.recomputed[k] - all[k]) <= 0.000101, k);
  }
});

test("the written steps, followed by hand, give the same score", () => {
  const { forecasts, clusters, recomputed } = recordKit(verdict, {}, NOW);
  const weight = (r) => (r.cluster ? 1 / clusters[r.cluster].size : 1);
  const total = forecasts.reduce((t, r) => t + weight(r), 0);
  const score = forecasts.reduce((t, r) => t + weight(r) * (r.probability - r.outcome) ** 2, 0) / total;
  assert.ok(Math.abs(score - recomputed.brier) < 0.0001);
});

test("every settled forecast carries what a check needs, and names no person", () => {
  const out = recordKit(verdict, {}, NOW);
  assert.equal(out.forecasts.length, 13);
  for (const r of out.forecasts) for (const k of ["probability", "rule", "resolution_source", "evidence", "registered_at", "known_at", "resolved_at"]) assert.ok(r[k] != null, `${r.id} ${k}`);
  assert.equal(out.forecasts.filter((r) => r.cluster).length, 6);
  assert.deepEqual(out.voided.map((r) => r.id), [VOIDED]);
  assert.ok(out.voided[0].void_if && out.voided[0].void_reason);
  assert.deepEqual(out.registered_before_known.not_before, []);
  assert.doesNotMatch(JSON.stringify(out), /approved_by|basis/);
});

test("a forecast registered after its answer was known is named", () => {
  const v = copy();
  const f = v.forecasts.data.items.find((x) => x.id === HORMUZ);
  f.published_at = f.known_at;
  assert.deepEqual(recordKit(v, {}, NOW).registered_before_known.not_before, [HORMUZ]);
});

test("the reader's own outcomes change the reader's score and nothing else", () => {
  const plain = recordKit(verdict, {}, NOW);
  assert.equal("your_outcomes" in plain, false);
  const out = recordKit(verdict, { outcomes: { [HORMUZ]: 1, [VOIDED]: 1 } }, NOW);
  assert.deepEqual(out.recomputed, plain.recomputed);
  assert.deepEqual(out.your_outcomes.changed, [{ id: HORMUZ, verdict: 0, yours: 1 }, { id: VOIDED, verdict: "void", yours: 1 }]);
  assert.equal(out.your_outcomes.score.n, 14);
  assert.equal(out.your_outcomes.score.brier, 0.1292); // (1.24008 - 0.3025 + 0.2025 + 0.0225) / 9
  const voided = recordKit(verdict, { outcomes: { [HORMUZ]: "void" } }, NOW).your_outcomes;
  assert.equal(voided.score.n, 12);
  assert.deepEqual(recordKit(verdict, { outcomes: { [HORMUZ]: 0 } }, NOW).your_outcomes.changed, []);
  assert.throws(() => recordKit(verdict, { outcomes: { "verdict:none": 1 } }, NOW), ToolError);
});

test("a wrong published score is reported, and missing parts are said plainly", () => {
  const v = copy();
  v.scores.data.by_program.all.brier = 0.1;
  assert.match(recordKit(v, {}, NOW).mismatch_note, /differ/);
  assert.equal(recordKit({ ...copy(), scores: null }, {}, NOW).matches_published, null);
  assert.throws(() => recordKit({ ...copy(), forecasts: null }, {}, NOW), ToolError);
  const none = copy();
  none.forecasts.data.items = [];
  none.scores.data = { registered: 1, resolved: 0, by_program: {} };
  const out = recordKit(none, {}, NOW);
  assert.match(out.note, /nothing to check/);
  assert.equal(out.recomputed, null);
  assert.equal(out.matches_published, true);
});

test("the decomposition adds up when each bin holds one probability", () => {
  const s = brier(made([[0.15, 0], [0.15, 1], [0.95, 1], [0.95, 1]]));
  assert.equal(BINS, 10);
  assert.ok(Math.abs(s.reliability - s.resolution + s.uncertainty - s.brier) < 0.0003);
});

test("the luck result is withheld below 30 independent forecasts, clusters counting once", () => {
  const out = recordKit(verdict, {}, NOW).luck_test;
  assert.equal(out.needs, LUCK_MIN);
  assert.match(out.withheld, /There are 8 now/);
  assert.equal("looks" in out, false);
  assert.doesNotMatch(JSON.stringify(out), /"chance_share"/);
  assert.ok(luckTest(made(Array(29).fill([0.9, 1]))).withheld);
  const linked = made(Array(60).fill([0.9, 1])).map((r) => ({ ...r, cluster: "one", weight: 1 / 60 }));
  assert.ok(luckTest(linked).withheld, "sixty linked forecasts are one");
});

test("the luck test separates a sorted record from one that could be chance", () => {
  const good = made(Array.from({ length: 30 }, (_, i) => (i % 2 ? [0.9, 1] : [0.1, 0])));
  const flat = made(Array.from({ length: 30 }, (_, i) => [0.7, i % 2]));
  const wrong = made(Array.from({ length: 30 }, (_, i) => (i % 2 ? [0.1, 1] : [0.9, 0])));
  assert.equal(luckTest(good).looks[0].chance_share, 0.0005);
  assert.equal(luckTest(flat).looks[0].chance_share, 1, "one probability for every question sorts nothing");
  assert.equal(luckTest(wrong).looks[0].chance_share, 1);
  assert.deepEqual(luckTest(good), luckTest(good), "the same data give the same answer");
});

test("the shuffles agree with an exact count on a small record", () => {
  // Three of six came true, with the three highest probabilities: one of the 20 ways to choose three does as well.
  const small = made([[0.9, 1], [0.8, 1], [0.7, 1], [0.4, 0], [0.3, 0], [0.2, 0]]);
  assert.ok(Math.abs(chanceShare(small) - 1 / 20) < 0.015);
});

test("a chance record gives small shares no more often than chance does", () => {
  // Outcomes set by a fixed sequence that has nothing to do with the probabilities.
  let x = 12345;
  const next = () => (x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const shares = Array.from({ length: 200 }, () =>
    chanceShare(made(Array.from({ length: 30 }, () => [Math.round(next() * 100) / 100, next() < 0.5 ? 1 : 0])), 300));
  const small = shares.filter((s) => s <= 0.05).length;
  assert.ok(small <= 20, `${small} of 200 at or below 0.05`);
  assert.ok(shares.filter((s) => s > 0.5).length > 60);
});

test("a look never changes once made, and later looks are added beside it", () => {
  const rows = made(Array.from({ length: 65 }, (_, i) => [((i * 37) % 100) / 100, (i * 7) % 3 ? 1 : 0]));
  const first = luckTest(rows.slice(0, 30)).looks;
  const later = luckTest([...rows].reverse()).looks;
  assert.deepEqual(later[0], first[0]);
  assert.deepEqual(later.map((l) => l.independent), [30, 60]);
});

test("a cluster is one unit with its members' means", () => {
  const rows = made([[0.9, 1], [0.7, 0], [0.2, 0]]);
  rows[0].cluster = rows[1].cluster = "c";
  assert.deepEqual(units(rows).map((u) => [Number(u.probability.toFixed(2)), u.outcome]), [[0.8, 0.5], [0.2, 0]]);
});

test("the default result is short and still says what is withheld", () => {
  const b = briefKit(recordKit(verdict, {}, NOW));
  assert.ok(JSON.stringify(b).length < BRIEF_MAX / 1.5, String(JSON.stringify(b).length));
  assert.equal(b.forecasts.length, 13);
  assert.match(b.luck_test.withheld, /withheld/);
  assert.equal("rule" in b.forecasts[0], false);
  const many = copy();
  many.forecasts.data.items = Array.from({ length: 300 }, (_, i) => ({ ...verdict.forecasts.data.items[0], id: `verdict:made:${i}` }));
  const long = briefKit(recordKit(many, {}, NOW));
  assert.ok(JSON.stringify(long).length <= BRIEF_MAX, String(JSON.stringify(long).length));
  assert.match(long.more, /270 earlier/);
});
