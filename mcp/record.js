// Lets a reader check Verdict's forecast record: every resolved forecast with its probability, outcome and settling
// rule, the Brier score worked out again from those rows, the same score under the reader's own outcomes, and a test
// of whether the record could be luck. Reads only the public copy of Verdict's data (verdict.json).
//
// The score follows Verdict's published formula (tools/verdict.py in metacog-osint/verdict): a forecast in a declared
// cluster of k linked questions weighs 1/k, a voided forecast is not scored, and the decomposition uses ten bins.
import { ToolError } from "./tools.js";

export const BINS = 10;
export const LUCK_MIN = 30; // independent resolved forecasts, the same line Verdict draws for its skill figures
export const LUCK_DRAWS = 2000;
export const LUCK_SEED = 20261229;
const BRIEF_ROWS = 30;

const sum = (v, f) => v.reduce((t, x) => t + f(x), 0);
const round = (x, places = 4) => Number(x.toFixed(places));

// rows: [{ probability, outcome (0 or 1), weight, reference }] -> the score, or null when there is nothing to score.
export function brier(rows) {
  if (!rows.length) return null;
  const weight = sum(rows, (r) => r.weight);
  const base = sum(rows, (r) => r.weight * r.outcome) / weight;
  const bins = new Map();
  for (const r of rows) {
    const b = Math.min(Math.floor(r.probability * BINS), BINS - 1);
    bins.set(b, [...(bins.get(b) || []), r]);
  }
  const mean = (v, key) => sum(v, (r) => r.weight * r[key]) / sum(v, (r) => r.weight);
  const overBins = (f) => sum([...bins.values()], (v) => sum(v, (r) => r.weight) * f(v)) / weight;
  const error = (r, p) => (p - r.outcome) ** 2;
  const referenced = rows.filter((r) => r.reference != null);
  return {
    n: rows.length,
    n_independent: round(weight, 2),
    brier: round(sum(rows, (r) => r.weight * error(r, r.probability)) / weight),
    brier_per_forecast: round(sum(rows, (r) => error(r, r.probability)) / rows.length),
    base_rate: round(base),
    reliability: round(overBins((v) => (mean(v, "probability") - mean(v, "outcome")) ** 2)),
    resolution: round(overBins((v) => (mean(v, "outcome") - base) ** 2)),
    uncertainty: round(base * (1 - base)),
    n_with_reference: referenced.length,
    brier_reference: referenced.length
      ? round(sum(referenced, (r) => r.weight * error(r, r.reference)) / sum(referenced, (r) => r.weight))
      : null,
  };
}

// --- The luck test --------------------------------------------------------------------------------------------------

export const LUCK_METHOD = [
  "Question: if Verdict's probabilities had been handed out to its questions at random, how often would they have scored as well as they did?",
  "Order the resolved forecasts by the time their outcome was recorded, then by id. Voided forecasts are left out.",
  `Stop at the first forecast that brings the independent count to ${LUCK_MIN}. Those forecasts are look 1. Look 2 stops at ${2 * LUCK_MIN}, look 3 at ${3 * LUCK_MIN}, and so on. Every look is shown, and a look does not change when later forecasts resolve.`,
  "Make one unit of each forecast, and one unit of each cluster with the mean probability and the mean outcome of its members in the look.",
  "Add up probability times outcome over the units. For the same probabilities and outcomes, a higher total always means a lower (better) Brier score.",
  `Shuffle the probabilities over the units ${LUCK_DRAWS} times and count the shuffles whose total is at least as high. The seed is fixed, so the same data give the same answer.`,
  `chance_share is (that count + 1) / (${LUCK_DRAWS} + 1).`,
];
export const LUCK_LIMITS =
  "A small chance_share says that the higher probabilities went to the questions that came true more often than a random " +
  "handing-out would give. It does not say that the probabilities were the right size, that the questions were hard, or " +
  "that later forecasts will do as well. With several looks, one small value among them is more likely to be chance. " +
  "No pass mark is set.";

// mulberry32: a small generator whose sequence depends only on the seed.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function units(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = r.cluster || r.id;
    by.set(key, [...(by.get(key) || []), r]);
  }
  return [...by.values()].map((v) => ({
    probability: sum(v, (r) => r.probability) / v.length,
    outcome: sum(v, (r) => r.outcome) / v.length,
  }));
}

export function chanceShare(rows, draws = LUCK_DRAWS, seed = LUCK_SEED) {
  const u = units(rows);
  const p = Float64Array.from(u, (x) => x.probability);
  const o = Float64Array.from(u, (x) => x.outcome);
  const observed = sum(u, (x) => x.probability * x.outcome) - 1e-9; // equal totals can differ in the last binary digit
  const next = random(seed);
  let reached = 0;
  for (let d = 0; d < draws; d++) {
    let total = 0;
    for (let i = p.length - 1; i >= 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const taken = p[j];
      p[j] = p[i];
      p[i] = taken;
      total += taken * o[i];
    }
    if (total >= observed) reached += 1;
  }
  return round((reached + 1) / (draws + 1));
}

export function luckTest(rows) {
  const ordered = [...rows].sort((a, b) =>
    (a.resolved_at < b.resolved_at ? -1 : a.resolved_at > b.resolved_at ? 1 : a.id < b.id ? -1 : 1));
  const independent = round(sum(rows, (r) => r.weight), 2);
  const looks = [];
  let count = 0;
  ordered.forEach((r, i) => {
    count += r.weight;
    if (count < LUCK_MIN * (looks.length + 1) - 1e-9) return;
    const seen = ordered.slice(0, i + 1);
    looks.push({ look: looks.length + 1, forecasts: seen.length, independent: round(count, 2),
      through: r.resolved_at, chance_share: chanceShare(seen) });
  });
  return {
    ...(looks.length
      ? { looks }
      : { withheld: `The result is withheld until ${LUCK_MIN} independent forecasts have resolved. There are ${independent} now, a cluster of linked questions counting once.` }),
    needs: LUCK_MIN,
    independent,
    method: LUCK_METHOD,
    limits: LUCK_LIMITS,
  };
}

// --- The kit --------------------------------------------------------------------------------------------------------

const STEPS = [
  "Take every row of forecasts. Rows under voided are not scored: the question's own void_if condition was met.",
  "For each row, error = (probability - outcome) squared, with outcome 1 for yes and 0 for no.",
  "weight is 1, or 1/k for a member of a declared cluster of k linked questions that one decision is likely to settle.",
  "brier = sum(weight x error) / sum(weight). Lower is better. A forecast of 0.5 always scores 0.25.",
  "brier_per_forecast is the plain mean of error, with every row counted once.",
  "n_independent = sum(weight), and base_rate = sum(weight x outcome) / sum(weight).",
  "To disagree with an outcome, read the rule and the evidence, then pass outcomes with the forecast's id and 1, 0 or \"void\".",
];

const rowOf = (f) => ({
  id: f.id,
  title: f.title,
  probability: f.probability,
  outcome: f.outcome,
  weight: f.cluster && f.cluster.size ? 1 / f.cluster.size : 1,
  cluster: f.cluster ? f.cluster.id : null,
  reference: f.reference ? f.reference.probability : null,
  registered_at: f.published_at ?? null,
  known_at: f.known_at ?? null,
  resolved_at: f.resolved_at ?? null,
  rule: f.rule ?? null,
  resolution_source: f.resolution_source ?? null,
  evidence: f.evidence ?? null,
});

const isScored = (r) => r.outcome === 0 || r.outcome === 1;
const COMPARED = ["n", "n_independent", "brier", "brier_per_forecast", "base_rate", "reliability", "resolution", "uncertainty"];

function sameScore(a, b) {
  if (!a || !b) return !a && !b;
  return COMPARED.every((k) => Math.abs(a[k] - b[k]) <= 0.000101); // both sides are rounded to four places
}

// args.outcomes: { "<forecast id>": 1, 0 or "void" }, the reader's own reading of settled questions.
function readerView(rows, outcomes) {
  const known = new Map(rows.map((r) => [r.id, r]));
  const changed = [];
  for (const [id, yours] of Object.entries(outcomes)) {
    const r = known.get(id);
    if (!r) throw new ToolError(`${id} is not a resolved or voided Verdict forecast, so it has no outcome to change. The ids are in this tool's own result.`);
    const verdicts = isScored(r) ? r.outcome : "void";
    if (yours !== verdicts) changed.push({ id, verdict: verdicts, yours });
  }
  const mine = rows.map((r) => (r.id in outcomes ? { ...r, outcome: outcomes[r.id] } : r)).filter(isScored);
  return {
    changed,
    score: brier(mine),
    note: "The score with your outcomes in place of Verdict's. It is your reading of these rules and not Verdict's record: say so when you quote it.",
  };
}

export function recordKit(verdict, args, now) {
  const part = verdict.forecasts;
  if (!part) throw new ToolError("Verdict's forecasts could not be fetched for this snapshot and no earlier copy exists.");
  const settled = (part.data.items || []).filter((f) => f.status === "resolved" || f.status === "void");
  const rows = settled.map(rowOf);
  const scored = rows.filter(isScored);
  const score = brier(scored);
  const published = verdict.scores && verdict.scores.data.by_program ? verdict.scores.data.by_program.all ?? null : null;
  const matches = verdict.scores ? sameScore(score, published) : null;
  const clusters = {};
  for (const f of settled) if (f.cluster) clusters[f.cluster.id] = { size: f.cluster.size, reason: f.cluster.reason ?? null, declared_at: f.cluster.declared_at ?? null };
  const late = scored.filter((r) => !(Date.parse(r.registered_at) < Date.parse(r.known_at))).map((r) => r.id);
  const asOf = part.fetched_at ?? verdict.generated_at;
  const outcomes = (args && args.outcomes) || {};
  return {
    as_of: asOf,
    age_hours: round((now - Date.parse(asOf)) / 3600000, 1),
    stale: Boolean(part.stale),
    source: verdict.source,
    ledger_as_of: part.data.as_of ?? null,
    note: score
      ? "Everything needed to check Verdict's record by hand. recomputed is worked out here from the rows in forecasts; published is Verdict's own figure."
      : "No forecast has resolved yet, so there is nothing to check.",
    recomputed: score,
    published: published ? Object.fromEntries(COMPARED.map((k) => [k, published[k]])) : null,
    matches_published: matches,
    ...(matches === false ? { mismatch_note: "The two differ. Verdict's forecasts and scores are separate files, so one can be newer than the other; otherwise the published score is wrong and should be reported." } : {}),
    registered_before_known: { checked: scored.length, not_before: late,
      note: "Whether each forecast was registered before its answer could be known (registered_at earlier than known_at)." },
    ...(Object.keys(outcomes).length ? { your_outcomes: readerView(rows, outcomes) } : {}),
    how_to_recompute: STEPS,
    luck_test: luckTest(scored),
    clusters,
    forecasts: scored.map((r) => ({ ...r, weight: round(r.weight), error: round((r.probability - r.outcome) ** 2) })),
    voided: settled.filter((f) => f.status === "void").map((f) => ({ ...rowOf(f), outcome: "void", void_if: f.void_if ?? null, void_reason: f.void_reason ?? null })),
    attribution: [verdict.attribution],
  };
}

// The default result: every figure, with the long texts left to detail "full".
export function briefKit(out) {
  const short = (r) => {
    const { rule, void_if, resolution_source, known_at, registered_at, ...rest } = r;
    return Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== null && !(k === "weight" && v === 1)));
  };
  const { method, ...luck } = out.luck_test;
  const newest = [...out.forecasts].sort((a, b) => (a.resolved_at < b.resolved_at ? 1 : -1)).slice(0, BRIEF_ROWS);
  return {
    ...out,
    note: `${out.note} detail "full" adds each settling rule, its source and dates, and the luck test's method. No weight means 1.`,
    luck_test: luck,
    clusters: Object.fromEntries(Object.entries(out.clusters).map(([id, c]) => [id, { size: c.size }])),
    forecasts: newest.map(short),
    ...(newest.length < out.forecasts.length ? { more: `${out.forecasts.length - newest.length} earlier forecasts; detail "full" gives them all.` } : {}),
    voided: out.voided.map(short),
  };
}
