// The brief form of each tool's result, which is what a tool returns unless it is asked for detail "full".
//
// Measured on 28 Dec 2026, a week's history of the Gulf was 97,741 characters, all outages 48,134 and suite_status, the
// tool the server told agents to start with, 45,987. Much of that was licence text and tables that the question did not
// need, and a client may cut a long result or move it to a file. A brief result keeps the reading, its base rate and
// caveats, the ids to cite and data_gaps, and says what it left out. Nothing is worded differently from the full form.
// mcp/size.test.js holds each one under BRIEF_MAX.

import { howToRead } from "./rules.js";
import { briefKit } from "./record.js";

export const BRIEF_MAX = 16000; // characters of JSON, for any call with default arguments
export const CREDITS_URL = "https://cop.theintelligence.company/data/agent/programs.json";
const CREDIT_MAX = 220;

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
// Without the empty parts: null, [], {} and false flags say nothing a reader needs in a list.
const lean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) =>
  v !== null && v !== undefined && v !== false && !(typeof v === "object" && !Object.keys(v).length)));

// A long credit line becomes the program's name and the address of the whole line, never a line cut short.
export function credits(lines) {
  return (lines || []).map((s) => {
    if (s.length <= CREDIT_MAX) return s;
    const name = s.slice(0, s.indexOf(",") > 0 ? s.indexOf(",") : 40);
    return `${name}, The Intelligence Company, and its data publishers: full credit and licence lines at ${CREDITS_URL}`;
  });
}

const ROW = ["id", "program", "kind", "tier", "title", "data_as_of", "data_as_of_precision", "level_changed_at", "change", "changed_at", "valid_until", "countries",
  "near_countries", "subdivisions", "point", "link", "link_is", "us_person_data", "stale", "expired", "distance_km", "not_drawn"]; // not_drawn: show_map only
const TAGS = ["pmesii_pt", "ie_aspect", "ascope", "ncf"];
function row(r, tags = []) {
  const o = lean(pick(r, [...ROW, ...tags]));
  if (o.us_person_data === "none") delete o.us_person_data;
  if (o.kind === "observation") delete o.kind;
  return o;
}
const ROW_NOTE = "Rows leave out what is empty: no kind means observation, no us_person_data means none, and no stale or expired means neither.";

const SHOWN = 5;
const NOTABLE_EACH = 3; // country_summary: a program's notable items in the brief form
const some = (list, n, f = (x) => x) => ((list || []).length > n
  ? { total: list.length, shown: n, items: list.slice(0, n).map(f) }
  : (list || []).map(f));
const item = (x) => lean(pick(x, ["id", "title", "data_as_of", "at", "link", "report_type", "incident_at", "km_from_centre"]));

export const BRIEF = {
  suite_status(out) {
    const live = out.programs.filter((p) => p.in_cop);
    const sw = out.space_weather;
    return {
      ...pick(out, ["as_of", "age_hours", "source", "rebuilt_every_hours"]),
      note: "state judges each program's newest data against its own windows: fresh, late or stale. Partly stale means " +
        "the parts in not_current have no current reading though the rest has. page_failed means the program's page " +
        "failed its last check. program with an id gives that program's sources, their usual delay, schedule and licence in full.",
      programs: live.map((p) => lean({
        id: p.id, name: p.name, watches: p.watches, site: p.site, ...pick(p.in_cop, ["state", "not_current", "data_as_of", "items", "anomalies"]),
        from_previous: p.in_cop.from_previous, page_failed: p.page_check ? p.page_check.ok === false : undefined,
        late_layers: ((p.layer_freshness || {}).not_ok || []).map((x) => `${x.name}: ${x.state}, newest ${x.newest}`),
      })),
      not_in_the_snapshot: out.programs.filter((p) => !p.in_cop).map((p) => `${p.name} (${p.status})`),
      space_weather: { ...pick(sw, ["state", "reading", "why", "as_of", "summary"]),
        levels: sw.noaa_scales_now ? Object.fromEntries(Object.entries(sw.noaa_scales_now).map(([k, v]) => [k, v.text || v.not_read || v.level])) : undefined,
        icao_advisories_in_force: sw.icao_advisories && sw.icao_advisories.in_force ? sw.icao_advisories.in_force.length : undefined,
        rule: sw.rule },
    };
  },

  search_items(out, a) {
    const tags = TAGS.filter((t) => a[t] || a.group_by === t);
    const { note, items, closest, newest_expired: last, attribution, ...rest } = out;
    return { ...rest, ...(last ? { newest_expired: row(last, tags) } : {}), note: `${note} ${ROW_NOTE}`,
      how_to_read: howToRead([...items, ...(closest || []), ...(last ? [last] : [])]),
      items: items.map((r) => row(r, tags)), ...(closest ? { closest: closest.map((r) => row(r, tags)) } : {}),
      attribution: credits(attribution) };
  },

  // The first of each program's notable items, so that all of them show; the outages and the board's layers in a line each.
  country_summary(out) {
    const n = {};
    const notable = out.notable.filter((r) => (n[r.program] = (n[r.program] || 0) + 1) <= NOTABLE_EACH).slice(0, 12);
    const layer = (L) => lean({ name: L.name, state: L.state, condition: L.condition, text: L.text || (L.usual ?? L.usual_per_week) === undefined ? L.text : `${L.recent} against a usual ${L.usual ?? L.usual_per_week}`, coverage: L.coverage });
    const t = out.outage_triage;
    const newest = out.programs.map((p) => p.newest).filter(Boolean);
    return { ...pick(out, ["as_of", "age_hours", "source", "country", "name"]), note: `${out.note} ${ROW_NOTE}`,
      how_to_read: howToRead([...notable, ...newest]),
      programs: out.programs.map((p) => ({ ...pick(p, ["program", "state", "data_as_of", "items"]),
        ...lean({ warnings: p.warnings || null, anomalies: p.anomalies || null, near: p.near || null, expired_left_out: p.expired_left_out || null, last_good_copies: p.last_good_copies || null }),
        ...(p.newest ? { newest: pick(row(p.newest), ["id", "title", "data_as_of", "data_as_of_precision", "link", "stale"]) } : {}) })),
      no_item: out.no_item.map((x) => (x.expired ? `${x.program} (${x.expired} expired)` : x.program)),
      no_current_data: out.no_current_data,
      notable_total: out.notable_total, notable_per_program: NOTABLE_EACH, order: out.order, notable: notable.map((r) => ({ ...row(r), ...(r.changed_recently ? { changed_recently: true } : {}) })),
      direction: { ...out.direction, places: out.direction.places.map((x) => ({ ...pick(x, ["area", "name", "word", "reading", "word_note", "since", "was"]), layers: (x.layers || []).map(layer) })) },
      outage_triage: t.records && t.records.length
        ? { count: t.count, note: "A reading sorts public reports. It is not a finding of cause. outage_triage gives each layer and the caveats.",
          records: t.records.slice(0, SHOWN).map((x) => lean({ id: (x.outage || {}).id, title: (x.outage || {}).title, started_at: (x.outage || {}).started_at, reading: x.reading, base_rate: x.base_rate ? x.base_rate.text : null })) }
        : pick(t, ["count", "none"]),
      more: out.more, attribution: credits(out.attribution) };
  },

  get_item(out) {
    const { attribution, same_topic_in_other_layers: t, item: f, note, ...rest } = out;
    const props = Object.fromEntries(Object.entries(f.properties).filter(([k, v]) => !/^cop_/.test(k) && !TAGS.includes(k) && v !== null));
    return { ...rest, note: "properties.sources lists every source with its publisher, licence and grade: cite them.",
      item: { ...f, properties: props },
      ...(rest.space_weather_in_its_hours ? { space_weather_note: note.slice(note.indexOf("space_weather_in_its_hours")) } : {}),
      same_topic_in_other_layers: { ...pick(t, ["ncf", "matched", "by_program"]),
        note: "A count of other programs' items filed under the same topic, not a link between events. search_items with ncf lists them." },
      attribution: credits(attribution) };
  },

  top_picks(out) {
    const reading = (r) => ({ ...row(r), ...pick(r, ["strength"]) });
    return { ...out,
      note: "Each pick is one program's strongest measured anomaly that has a place, one program at a time. Picks are " +
        "measurements, not warnings, and are never compared across programs. Watchfloor and Context both read GDELT, so " +
        "they count as one voice, whose readings of the zone are listed under the pick: one source read twice, never two " +
        "confirmations. A pick in a place COP reads as Rising is listed first. lane_record never changes the order.",
      how_to_read: howToRead(out.picks),
      picks: out.picks.map((p) => ({ rank: p.rank, reason: p.reason, ...row(p),
        ...(p.missing ? { missing: true } : {}),
        ...(p.places ? { places: p.places.map((x) => pick(x, ["name", "word", "up", "down"])), in_rising_place: p.in_rising_place } : {}),
        ...(p.readings && p.readings.length > 1 ? { readings: some(p.readings.filter((r) => r.id !== p.id), 3, reading) } : {}),
        lane_record: p.lane_record ? p.lane_record.text : undefined })),
      attribution: credits(out.attribution) };
  },

  outage_triage(out) {
    const layer = (L) => lean({ showed: L.showed, state: L.state === "fresh" ? null : L.state,
      ids: ["significant", "recent", "raised", "unusual_items"].flatMap((k) => (L[k] || []).map((x) => x.id)).slice(0, SHOWN) });
    const b = out.base_rates;
    const r = out.replay;
    const any = out.records.length > 0;
    const words = out.records.some((x) => x.outage_kind === "power") ? { ...out.readings, ...out.power_readings } : out.readings;
    const readings = pick(words, [...new Set(out.records.map((x) => x.reading))]);
    return {
      ...pick(out, ["named_join", "as_of", "age_hours", "source", "join", "layer_states"]),
      note: "A reading sorts public reports. It is not a warning, not a forecast and not a finding of cause, it carries no " +
        "probability, and no reading says an outage was deliberate. \"Nothing found\", \"No current data\" and \"Not " +
        "covered\" are different answers. Quote a reading with its base_rate and caveats. Where a replay figure is given, " +
        "give both shares, credit Access Now, #KeepItOn STOP, and never say triage detects, finds or predicts shutdowns. " +
        "not_read lists reports triage does not read, so never say a country there has no outage. detail \"full\" adds " +
        "every layer item, the time windows, the replay by country and the drafted questions (drafts, not forecasts).",
      count: out.count,
      ...pick(out, ["none", "not_read"]),
      ...(any ? { readings } : {}),
      records: out.records.map((x) => lean({
        country: x.country, outage_kind: x.outage_kind, us_state: x.us_state,
        outage: lean(pick(x.outage, ["id", "title", "confirmed", "source", "started_at", "ended_at", "network", "stated_cause", "summary", "link"])),
        layers: Object.fromEntries(Object.entries(x.layers).map(([k, L]) => [k, layer(L)])),
        no_current_data: x.no_current_data, ooni_now: x.ooni_now, reading: x.reading, caveats: x.caveats,
        base_rate: x.base_rate ? x.base_rate.text : null, eaglei: x.eaglei,
        replay_rate: x.replay_rate ? { text: x.replay_rate.text, caveats: x.replay_rate.caveats } : null,
        question_drafts: [x.question_draft, x.cause_question_draft].filter(Boolean).length || null,
      })),
      ...(any && b ? { base_rates: { would_read: b.would_read, country_days: b.country_days, archive_from: (b.archive || {}).readings_counted_from, cautions: b.cautions } } : {}),
      ...(any && r ? { replay: { caution: r.caution, caveats: r.caveats } } : {}),
      ...pick(out, ["replay_note", "base_rates_note"]),
      attribution: credits(out.attribution),
    };
  },

  three_signal(out) {
    return {
      ...pick(out, ["named_join", "as_of", "age_hours", "source", "join", "what", "note", "notices_note"]),
      readings: Object.fromEntries(Object.entries(out.readings || {}).filter(([k]) => out.records.some((r) => r.reading === k))),
      windows: pick(out.windows, ["window_hours", "lookback_hours", "rate_days", "provisional"]),
      count: out.count,
      records: out.records.map((r) => ({
        ...pick(r, ["area", "area_name", "layer_states", "no_current_data", "reading"]),
        signals: Object.fromEntries(Object.entries(r.signals).map(([k, s]) => [k, {
          name: s.name, present: s.present, counts: s.counts, items: some(s.items, SHOWN, item), percentile_today: s.percentile_today,
          usual: s.rate ? `present on ${s.rate.days_present} of the last ${(r.base_rates || {}).days ?? "?"} archived days` : undefined }])),
        ...pick(r, ["signals_present", "signals_at_usual_rate", "tightest_span"]),
        frequency: r.frequency ? pick(r.frequency, ["text", "caution"]) : undefined,
        weather: r.weather ? r.weather.text : undefined,
        ukmto: r.context && r.context.ukmto ? { ...pick(r.context.ukmto, ["credit", "note", "counts"]), reports: some(r.context.ukmto.reports, SHOWN, item) } : undefined,
        other_context: Object.fromEntries(Object.entries(r.context || {}).filter(([k, v]) => k !== "ukmto" && Array.isArray(v) && v.length)
          .map(([k, v]) => [k, some(v, 3, item)])),
        caveats: r.caveats,
        base_rate: r.base_rate ? pick(r.base_rate, ["text", "caution"]) : undefined,
      })),
      attribution: credits(out.attribution),
    };
  },

  direction(out, a) {
    const layer = (L) => lean({ ...pick(L, ["layer", "name", "state", "condition", "text", "coverage"]), text: L.text || (L.state === "steady" || L.state === "up" || L.state === "down"
      ? `${L.recent} against a usual ${L.usual ?? L.usual_per_week}` : null),
      ids: [L.id, ...(L.items || []).map((x) => x && x.id)].filter(Boolean).slice(0, SHOWN) });
    const place = (x) => ({ ...pick(x, ["area", "name", "word", "reading", "word_note", "up", "down", "since", "was"]),
      layers: a.area ? (x.layers || []).map(layer) : Object.fromEntries((x.layers || []).map((L) => [L.layer, L.state])) });
    return { ...pick(out, ["as_of", "age_hours", "source", "join", "what", "note", "notices_note", "windows", "summary", "rising", "easing"]),
      ...(a.area ? {} : { layers_note: "layers gives each layer's state only; pass area for its counts, words and item ids." }),
      problems: out.problems.map(place), areas: out.areas.map(place), record: out.record, attribution: credits(out.attribution) };
  },

  list_forecasts(out) {
    const keep = ["id", "title", "status", "overdue", "days_overdue", "probability", "likelihood", "confidence", "event_date",
      "resolve_by", "outcome", "resolved_at", "brier"];
    const open = (f) => ({ ...pick(f, keep), ...pick(f, ["rule", "void_if"]),
      reference: f.reference ? pick(f.reference, ["probability", "basis"]) : undefined,
      sources: (f.sources || []).map((s) => pick(s, ["publisher", "url"])) });
    return { ...out, forecasts: out.forecasts.map((f) => (f.status === "open" ? open(f) : pick(f, [...keep, "evidence"]))) };
  },

  check_forecasts: briefKit,

  upcoming_events(out, a) {
    const limit = a.limit ?? 20;
    const notes = {};
    const keyOf = (e) => `${e.origin} ${e.kind}`;
    const counts = new Map();
    for (const e of out.events) counts.set(`${keyOf(e)}|${e.note}`, (counts.get(`${keyOf(e)}|${e.note}`) || 0) + 1);
    const event = (e) => {
      const shared = e.note && counts.get(`${keyOf(e)}|${e.note}`) > 1;
      if (shared) notes[keyOf(e)] = e.note;
      return lean({ ...pick(e, ["id", "title", "date", "at", "kind", "origin", "verified", "occurred", "forecast_ids", "countries", "link",
        "window_opens", "window_closes", "net_precision", "launch_status", "evidence"]), verified: e.verified ? null : "no",
        note: shared ? null : e.note });
    };
    const events = out.events.slice(0, limit).map(event);
    const byKind = {};
    for (const e of out.events) byKind[keyOf(e)] = (byKind[keyOf(e)] || 0) + 1;
    return { ...pick(out, ["as_of", "age_hours", "stale", "source", "orbit", "launch", "missing", "window", "count"]), by_kind: byKind,
      note: "Dated events, soonest first. verified no means the date comes from secondary reporting. A scheduled launch's time " +
        "is the provider's or the press's and often moves. A reentry-prediction is USSPACECOM's prediction and never an " +
        "observed reentry: give its window. A closure is a launch-site closure with no listed launch, which is not a " +
        "finding that a launch is coming. notes holds the note that every event of a kind shares.",
      ...(out.events.length > events.length ? { returned: events.length, more: `${out.events.length - events.length} later events; raise limit, or narrow with days or origin` } : {}),
      notes, events, attribution: credits(out.attribution) };
  },

  lane_record(out, a) {
    if (a.lane) return out;
    return { ...out, note: `${out.note} lane with an id gives that lane's tests, second source and replay in full.`,
      lanes: out.lanes.map((x) => lean({ ...pick(x, ["id", "name", "horizon_days", "flagged", "since", "text"]), scored: x.scored ?? 0,
        replay: x.replay ? x.replay.text : null, scored_elsewhere: x.scored_elsewhere ? x.scored_elsewhere.record : null })) };
  },

  history(out, a) {
    const one = Boolean(a.program);
    // Every program of a busy place at three readings each can pass the budget, so list fewer until it fits.
    if (!one && a.limit === undefined) {
      for (const n of [3, 2]) {
        const res = BRIEF.history(out, { ...a, limit: n });
        if (JSON.stringify(res).length < BRIEF_MAX - 500) return res;
      }
      return BRIEF.history(out, { ...a, limit: 1 });
    }
    const n = a.limit ?? 20;
    const reading = (r) => lean(pick(r, ["item_id", "from", "to", "tier", "title", "value_text", "note"]));
    const event = (e) => lean(pick(e, ["at", "item_id", "change", "tier", "title", "note"]));
    return { ...pick(out, ["as_of", "age_hours", "place", "from", "to", "days", "before_history"]),
      note: "What each program showed for this place, day by day. days_read counts the days its feed was read: a day read " +
        "with nothing here means it showed nothing, while a day not read says nothing. Measurements, not warnings. Rows " +
        "with a note, or of another method_version, are not comparable with the rest. " +
        (one ? "" : "Only the first readings and changes of each program are listed: program with an id lists more, and limit sets how many."),
      programs: out.programs.map((p) => {
        const changes = {};
        for (const e of p.events) changes[e.change] = (changes[e.change] || 0) + 1;
        return { program: p.program, days_read: p.days_read, subjects: p.subjects, method_versions: p.method_versions,
          ...(p.not_comparable.length ? { not_comparable: p.not_comparable } : {}),
          readings_total: p.readings_total, readings: p.readings.slice(0, n).map(reading),
          events_total: p.events_total, ...(p.events.length ? { events: p.events.slice(0, n).map(event) } : {}) };
      }),
      no_rows_here: out.no_rows_here,
      files: "https://cop.theintelligence.company/data/history/manifest.json",
      attribution: credits(out.attribution) };
  },
};
BRIEF.show_map = BRIEF.search_items; // the page draws from the same rows
BRIEF.named_join = (out, a) => (a.id === "three-signal" ? BRIEF.three_signal : BRIEF.outage_triage)(out, a);
