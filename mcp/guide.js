// COP's MCP prompts, resources and data_gaps.
//
// Prompts are named research recipes: which tools to call, in which order, and how to report what they return.
// Resources are reference texts an agent can read once (the glossary, the voice rule) and the live source health.
// data_gaps is added to every tool result: the domains that result could not read in full, so a missing domain is
// named instead of read as "nothing found".

import * as z from "zod";
import { partGaps, spaceWeather } from "./tools.js";
import { RULES_TEXT } from "./rules.js";

// How space weather is reported; the voice rule carries this paragraph, and suite_status its short form.
export const SPACE_WEATHER_RULE =
  "Space weather is collected once for the suite by Noisefloor from NOAA SWPC, the ICAO space weather centres and " +
  "ESA; COP reads that one file (suite_status gives it as space_weather). A level on NOAA's G, R or S scale is " +
  "NOAA's classification: quote it as NOAA's. A forecast is called a forecast. The reading beside an item " +
  "(get_item's space_weather_in_its_hours) is what was measured in that item's own hours: never present it as the " +
  "item's cause. \"No current reading\" (state none, basis none or a part marked not_read) means space weather " +
  "was not read or the reading is too old: never report it as quiet.";

export const VOICE_RULE = `# COP's voice rule

COP reports measurements, not conclusions.

1. Each layer's measurement is shown side by side with its base rate and a descriptive reading. COP never states the
   inference in its own voice: no "strike window", no "attack likely", no intent or timing of any force.
2. "Anomaly" means unusual against that program's own baseline for that place. It is not a warning and not a
   prediction.
3. COP gives no probability of its own. One appears only on a question registered in Verdict (the public forecast
   ledger), on a forecast by Vis or Launch, or on Blackout's cable-corridor assessment. Quote it exactly with its ICD
   203 likelihood term, keep its confidence separate, and say whose it is.
4. Direction words (Rising, Easing, Mixed, Edging up, Edging down, Steady) count layers that moved against their own
   recent normal. They never add measurements together, and they are not a warning, a forecast or a finding of cause.
5. Joins (outage triage, the four-signal join) put layers side by side for one place and time. A reading is not a
   finding of cause.
6. Every claim cites the item's id and link and names the source publisher. Every result is dated: give as_of, and
   say when anything is stale or named in data_gaps.
7. Absence is not evidence. A program that is stale or absent (data_gaps) has no current data: say so, and never
   read it as "nothing happened".
8. ${SPACE_WEATHER_RULE}
`;

export const GLOSSARY = `# COP glossary

- **Item**: one record from one program's feed (contract tic-feed/2), with an id, a title, times, places, sources and,
  for measurements, the values and baseline.
- **kind**: observation (a measurement or a report), assessment (a program's judgment with a probability; so far only
  Blackout's cable-corridor outages) or forecast (Vis's weather and night-light forecasts, and Launch's calls on closures that
  no launch schedule explains).
- **tier**: routine (within the program's own normal), anomaly (unusual against that program's own baseline for that
  place; not a warning) or warning (a judged item: Vis's Amber or Red, Blackout's cable-corridor assessment).
- **Fresh, late, stale**: a program's newest data against its own fresh and stale windows. Late is past the fresh
  window; stale is past the stale window or not read at all, and its items are a last good copy.
- **Partly stale** (suite_status): the program's newest items are current, but the parts named in not_current are not:
  every item in them is out of date. A figure from such a part needs its date.
- **Usual delay** (suite_status with program, get_item): the hours from an item's own date to the first COP build that
  carried it, as a median and as the time nine items in ten were within, measured from COP's ledger. No figure is given
  under 20 items, or where the item's date is only the time its program read it.
- **Expired**: an item past its own valid_until. Its program still lists it, but what it reports no longer holds.
- **Pick**: each program's strongest placed anomaly by its own rules, at most five a day, one program at a time.
  Picks are never compared across programs.
- **Direction of concern**: for each warning problem and conflict zone, whether each layer moved in the last 7 days
  against the 14 before, and a word that counts the layers moving: Rising (two or more up, more up than down),
  Easing (two or more down, more down than up), Mixed (both ways), Edging up or Edging down (one layer), Steady (none), or Building a baseline (too few
  days of data to compare). A new word is published once two days in a row read it, so on the first day the word can
  lag the layers: reading then holds today's word.
- **Join**: COP's own reading across layers for one place and time, with base rates: outage triage and the
  four-signal join (tools three_signal, outage_triage, named_join).
- **Lane**: one kind of item from one program, logged before its outcome so Verdict can score it. No rate is shown
  before 30 scored items.
- **Verdict**: The Intelligence Company's public forecast ledger. Its probabilities carry an ICD 203 likelihood term
  with confidence kept separate.
- **ICD 203**: the US Intelligence Community's analytic standards, whose likelihood terms (almost no chance through
  almost certain) Verdict uses.
- **near_countries**: on an item that names no country, the countries with land within 200 km of it. A distance only.
- **Overdue** (a Verdict forecast): still marked open past its resolve_by date, with no outcome recorded.
- **data_gaps**: on every tool result, the domains that result could not read in full: a program that is stale or not
  in the snapshot, a part of a program that is out of date (wake:port), or a COP file that was not built. An empty list means none.
- **US-person label** (us_person_data): whether an item names US organizations or individuals.
- **Space weather reading**: NOAA's levels on its G (geomagnetic storm), R (radio blackout) and S (solar radiation
  storm) scales, NOAA's 3-day forecast and the ICAO space weather advisories in force, as Noisefloor collects them.
  Beside an item it is what was measured in that item's own hours (planetary Kp, the G level NOAA gives it), never
  the item's cause. No current reading means not read, never quiet.
`;

// --- data_gaps ------------------------------------------------------------------------------------------------------

const FILE_LABELS = {
  triage: "Outage triage (triage.json)",
  threeSignal: "The four-signal join (three-signal.json)",
  direction: "Direction of concern (direction.json)",
  lanes: "Lane records (lanes.json)",
  delays: "Each source's usual delay (history/delays.json)",
  events: "The programs' dated events (events.json)",
  history: "The history set (history/manifest.json)",
};

// need: { programs: string[] | null (null: every program in the snapshot) | undefined (none), files: string[],
// parts: true, or the part ids to check (see tools.js partGaps), for a program that is fresh with one part weeks old,
// verdict: string[] (parts of verdict.json), spaceWeather: true when the result carries the space weather status }.
export async function dataGaps(data, need, now = Date.now()) {
  const gaps = [];
  if (need.spaceWeather) {
    const programs = await data.programs().catch(() => null);
    const sw = spaceWeather(programs && programs.space_weather, now);
    if (sw.state !== "current") {
      gaps.push({ domain: "space_weather", state: sw.as_of ? "stale" : "absent", data_as_of: sw.as_of,
        note: `No current space weather reading: ${sw.why}. That is no reading at all, never a reading of quiet.` });
    }
  }
  if (need.programs !== undefined) {
    const index = await data.index();
    const progs = index.programs || {};
    const ids = need.programs === null ? Object.keys(progs) : need.programs;
    for (const id of [...new Set(ids)].sort()) {
      const p = progs[id];
      if (!p) {
        gaps.push({ domain: id, state: "absent", data_as_of: null,
          note: `${id} is not in this snapshot: no item from it means no data, not nothing found.` });
      } else if (p.state === "stale") {
        gaps.push({ domain: id, state: "stale", data_as_of: p.data_as_of ?? null,
          note: `${p.name || id} was not read fresh at COP's last build: its items are a last good copy, and anything ` +
            "newer is not in this result." });
      }
    }
    if (need.parts) gaps.push(...partGaps(index, now, need.programs, need.parts === true ? null : need.parts));
  }
  for (const f of need.files || []) {
    const read = typeof data[f] === "function" ? data[f] : null;
    const doc = read ? await read().catch(() => null) : null;
    if (doc == null) {
      gaps.push({ domain: f, state: "absent", data_as_of: null,
        note: `${FILE_LABELS[f] || f} was not built in this deployment, so this result cannot show what it would.` });
    }
  }
  if (need.verdict && need.verdict.length) {
    const v = await data.verdict().catch(() => null);
    for (const part of need.verdict) {
      const p = v ? v[part] : null;
      if (!p) {
        gaps.push({ domain: `verdict:${part}`, state: "absent", data_as_of: null,
          note: `Verdict's ${part} could not be read at COP's last build and no earlier copy is kept.` });
      } else if (p.stale) {
        gaps.push({ domain: `verdict:${part}`, state: "stale", data_as_of: p.fetched_at ?? null,
          note: `Verdict's ${part} is a last good copy: the read at COP's last build failed.` });
      }
    }
  }
  return gaps;
}

// --- prompts --------------------------------------------------------------------------------------------------------

const REPORT =
  "Report under the voice rule (resource cop://guide/voice-rule): each layer's measurement side by side with its " +
  "base rate, a descriptive reading, never an inference in COP's voice. Cite every item by id and link and name its " +
  "source publisher. Give as_of for every result, and name every entry in data_gaps as a gap, never as 'nothing " +
  "found'. COP gives no probability of its own: quote one exactly, only where Verdict or an item gives it, and say " +
  "whose it is.";

const say = (text) => ({ messages: [{ role: "user", content: { type: "text", text } }] });

const Country = z.string().regex(/^[A-Za-z]{2}$/).describe("ISO 3166-1 alpha-2 country code, e.g. \"IR\".");
const Place = z
  .string()
  .regex(/^([A-Za-z]{2}|[a-z0-9-]{3,40})$/)
  .describe("A two-letter ISO country code (IR, UA) or an area key from the direction board (gulf, ukraine).");

export const PROMPTS = [
  {
    name: "weekly_gulf_call",
    title: "Weekly Gulf call",
    description:
      "The week in the Strait of Hormuz and the Gulf: direction of concern, the four-signal join, each layer's week " +
      "and the open Verdict questions, reported as measurements side by side.",
    run: () =>
      say(
        "Prepare this week's reading of the Strait of Hormuz and the Gulf from COP.\n" +
          "1. suite_status: note any program that is late or stale.\n" +
          "2. direction with area \"gulf\": the word, and which layers moved up or down against the 14 days before.\n" +
          "3. three_signal with area \"hormuz\": which signals fell within 48 hours of each other, each against its " +
          "own rate there.\n" +
          "4. history with place \"gulf\" and days 7: what each layer showed day by day, and what was new or ended.\n" +
          "5. list_forecasts with status \"open\": any Verdict question about the area, quoted exactly.\n" +
          "Write one short paragraph per layer, then one line for the direction word and one for open questions.\n" +
          REPORT,
      ),
  },
  {
    name: "outage_check",
    title: "Outage check",
    description:
      "For one country: Blackout's outages and COP's triage reading of them (hazards, notices, press attention), " +
      "with base rates and the week's history.",
    args: z.object({ country: Country }),
    run: ({ country }) => {
      const cc = String(country).toUpperCase();
      return say(
        `Check internet outages in ${cc} with COP.\n` +
          `1. outage_triage with country "${cc}": for each outage, what hazards, notices and press attention show ` +
          "around that hour, with base rates and the reading.\n" +
          `2. search_items with program ["blackout"] and country "${cc}": the outages, censorship measurements and ` +
          "provider status reports behind it.\n" +
          `3. history with place "${cc}" and days 7: whether this is new or continuing.\n` +
          "Give Blackout's own reading of each outage (direction supports or neutral) in Blackout's words; never " +
          "call an outage a shutdown or give it a likelihood.\n" +
          REPORT,
      );
    },
  },
  {
    name: "place_brief",
    title: "Place brief",
    description:
      "What every layer shows for one country or area this week: direction where the board reads it, current items " +
      "and the week's history.",
    args: z.object({ place: Place }),
    run: ({ place }) => {
      const isCountry = /^[A-Za-z]{2}$/.test(place);
      const key = isCountry ? String(place).toUpperCase() : String(place);
      return say(
        `Brief ${key} from COP.\n` +
          (isCountry
            ? `1. country_summary with country "${key}": every program's count, what changed, and what could not be read. ` +
              "search_items with the same country lists the routine items it only counts.\n"
            : `1. direction with area "${key}": the word and each layer's movement.\n`) +
          `2. history with place "${key}" and days 7: each layer's week and what was new, changed or ended.\n` +
          "3. get_item for each anomaly you cite: its sources, measurements and baseline.\n" +
          "4. top_picks: whether any of today's picks falls here.\n" +
          REPORT,
      );
    },
  },
  {
    name: "what_changed_today",
    title: "What changed today",
    description: "Today's picks, the direction board and each program's freshness, as a short morning read.",
    run: () =>
      say(
        "Give a short read of what changed in COP's picture today.\n" +
          "1. suite_status: which programs are fresh, late or stale.\n" +
          "2. top_picks: each pick and the reason it was picked. Picks are never compared across programs.\n" +
          "3. direction: the places reading Rising or Easing, and which layers moved.\n" +
          "4. upcoming_events with days 7: dated events ahead.\n" +
          REPORT,
      ),
  },
];

export const RESOURCES = [
  { name: "voice_rule", uri: "cop://guide/voice-rule", title: "COP's voice rule", mimeType: "text/markdown",
    description: "How to report COP's results: measurements side by side, never an inference in COP's voice.",
    text: () => VOICE_RULE },
  { name: "glossary", uri: "cop://guide/glossary", title: "COP glossary", mimeType: "text/markdown",
    description: "The terms COP's results use: kind, tier, fresh, late, stale, pick, direction words, joins, lanes.",
    text: () => GLOSSARY },
  { name: "program_rules", uri: "cop://guide/program-rules", title: "How to read each program's items", mimeType: "text/markdown",
    description: "What each kind of item measures and what it never shows: the rules get_item gives one at a time.",
    text: () => RULES_TEXT },
];
