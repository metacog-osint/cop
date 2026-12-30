// The shape of each tool's result, as its outputSchema: the keys a client can rely on in both the brief and the full
// form, and no more. Every object may carry further keys. They are kept short because tools/list is read whole by the
// model on every connection (mcp/schemas.test.js holds the size and checks real results against them).

import * as z from "zod";

const open = (shape) => z.looseObject(shape);
const text = z.string();
const maybe = z.string().nullable();
const count = z.number(); // int() would add its bounds to every schema
const listOf = (shape) => z.array(open(shape));
const row = { id: text, program: text, title: text };

const dated = {
  as_of: maybe, // when the data was built, UTC
  data_gaps: listOf({ domain: text, state: text }), // what could not be read; empty means nothing is missing
};

export const OUTPUT = {
  suite_status: open({ ...dated, programs: listOf({ id: text }) }),
  search_items: open({ ...dated, matched: count, items: listOf(row) }),
  get_item: open({ ...dated, stale: z.boolean(), expired: z.boolean(), cite: open({ id: text, data_as_of: maybe }), item: open({}) }),
  top_picks: open({ ...dated, picks: listOf({ id: text }) }),
  outage_triage: open({ ...dated, count, records: listOf({}) }),
  list_forecasts: open({ ...dated, count, forecasts: listOf({ id: text, status: text }) }),
  forecast_record: open({ ...dated, scores: open({}) }),
  upcoming_events: open({ ...dated, count, events: listOf({ id: text, date: text }) }),
  three_signal: open({ ...dated, count, records: listOf({ area: text }) }),
  direction: open({ ...dated, problems: listOf({ area: text, word: text }), areas: listOf({ area: text, word: text }) }),
  lane_record: open({ ...dated, lanes: listOf({ id: text }) }),
  history: open({ ...dated, place: text, programs: listOf({ program: text }) }),
  named_join: open({ ...dated, named_join: text, count, records: listOf({}) }),
  country_summary: open({ ...dated, country: text, programs: listOf({ program: text, items: count }), notable: listOf(row),
    no_current_data: listOf({ what: text, why: text }) }),
  claim_evidence: open({ ...dated, claim: text, evidence: listOf(row), layers: listOf({ program: text, result: text }) }),
  check_forecasts: open({ ...dated, forecasts: listOf({ id: text, probability: count, outcome: count }), luck_test: open({ needs: count }) }),
  show_map: open({ ...dated, matched: count, on_map: count, not_drawn: count, no_place: count, items: listOf(row) }),
  // Whole and closed, as OpenAI's guide gives them.
  search: z.object({ results: z.array(z.object({ id: text, title: text, url: text })) }),
  fetch: z.object({ id: text, title: text, text, url: text, metadata: z.record(text, text) }),
};
