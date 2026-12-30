// COP's MCP server: nineteen read-only tools over COP's merged snapshot (the bus) and Verdict's ledger, four research
// prompts, four resources (mcp/guide.js) and the page show_map draws (mcp/map.js), served by
// functions/mcp.js at https://cop.theintelligence.company/mcp.
//
// Built on the official MCP TypeScript SDK v2 (@modelcontextprotocol/server). Its createMcpHandler serves
// 2026-07-28 clients and, statelessly, 2025-era clients from the same tool definitions, with no Durable Objects.
// Nothing here calls an AI model: the server only serves public data; the agent's own model does the reasoning.

import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import * as z from "zod";
import * as T from "./tools.js";
import { makeData } from "./data.js";
import { PROMPTS, RESOURCES, dataGaps } from "./guide.js";
import { BRIEF } from "./brief.js";
import { OUTPUT } from "./schemas.js";
import { countrySummary } from "./summary.js";
import { claimEvidence, withPublishers } from "./claim.js";
import { recordKit } from "./record.js";
import { MAP_LIMIT, MAP_MAX, MAP_TOOL_META, MAP_URI, mapResource, showMap } from "./map.js";
import { STATUS_ID, countryDocument, countryOf, itemDoc, searchDocs, statusDocument } from "./docs.js";

export const VERSION = "0.5.1"; // each version's changes are in mcp/CHANGELOG.md
export const SITE = "https://cop.theintelligence.company";
export const ICONS = [ // the same two files as in server.json
  { src: `${SITE}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
  { src: `${SITE}/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] },
];

// What an agent reads once, before any tool. Claude Code keeps the first 4,096 characters of a server's instructions and
// drops the rest without a word (code.claude.com/docs/en/mcp, "For MCP server authors"), so these stay under that and
// mcp/size.test.js checks it. A rule about one program's items travels with the items (mcp/rules.js), and a rule about
// one tool's result is in that result's note.
export const INSTRUCTIONS_MAX = 4096;
export const INSTRUCTIONS = `COP is The Intelligence Company's common operational picture: the latest public findings of its monitoring programs in one snapshot, rebuilt about every two hours. It covers conflict attention and press framing, GPS interference, natural hazards, official notices and travel advisories, internet outages and censorship, vulnerabilities and ransomware claims, currencies, prices and sanctions, space launches and reentries, influence operations, shipping and maritime incidents, humanitarian emergencies, and weather in conflict zones. Verdict is its public forecast ledger. Access is keyless and read-only. Site: ${SITE}

Which tool:
- One country, every layer at once: country_summary.
- Anything about a topic or a place: search_items (country, near, program or text), then get_item for the sources.
- When the person asks for a map: show_map, with search_items's filters.
- A claim to check: claim_evidence, which gives what bears on it and never a verdict.
- What is changing in a place: direction, then history for the days before.
- An internet or US power outage: outage_triage. The Strait of Hormuz: three_signal, and search_items for UKMTO's reports.
- Forecasts and their record: list_forecasts, forecast_record, check_forecasts. Dated events ahead: upcoming_events.
- What each program covers and how fresh it is: suite_status, which with program also gives how late each source usually is.
- search and fetch give the same items in the plain shape some assistants need. Prefer the tools above when you have them.
Results are brief. detail "full" adds what was left out.

How to report what you find:
1. Report measurements, not conclusions. Give each layer's own figure beside its base rate where there is one. COP never says who did something, why, or what will happen next, and neither its items nor its joins support that. If the question asks for it, say that this data does not show it, then say what it does show.
2. "Anomaly" means unusual against that program's own baseline. It is not a warning or a prediction. A reading or a direction word is not a finding of cause and carries no probability.
3. A probability comes only from Verdict, Vis, Launch's calls on unexplained closures or Blackout's cable-corridor assessment. Quote it exactly, with its likelihood term and its confidence as separate things, and say whose it is. A forecast marked overdue has passed its date with no outcome recorded: it is not a view of the future.
4. Never turn missing data into quiet. data_gaps names what a result could not read, and "no current data", "not covered" and "nothing found" are different answers. A search that matched nothing found no title with those words, which is not evidence that nothing happened.
5. Date everything. Give as_of, and the item's own data_as_of when it is older. Anything marked stale, expired or partly stale is not current. An item with data_as_of_precision day or month has no time of day, so never convert it to another time zone.
6. Cite each claim with the item's id and link, and name the source publisher (get_item's cite block has them).
7. how_to_read, in the results, holds the rule for each kind of item there. Follow it: for example a vessel "broadcasts an IMO number listed on" a sanctions list and is never called a sanctioned vessel, and a UKMTO "Attack" is UKMTO's report type.
8. us_person_data marks items that name US organizations or individuals: apply your own rules to them. Each item keeps its program's licence, so carry the attribution lines.

The resources hold the voice rule, a glossary and every program's rule in full. The prompts are ready research recipes.`;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const HOUR_MS = 3600 * 1000;

function ok(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj) }], structuredContent: obj };
}

function refuse(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

const Detail = z.enum(["brief", "full"]).optional()
  .describe("brief (default) keeps the reading, base rates, caveats and ids; full adds every field and licence line.");
const NoInput = z.object({ detail: Detail });
const StatusInput = z.object({
  program: z.string().regex(/^[a-z][a-z-]{1,30}$/).optional()
    .describe("One program's id (wake): its sources and their usual delay, schedule, licence and credits in full. Default: every program in brief."),
  detail: Detail,
});

const SearchInput = z.object({
  program: z
    .array(z.string())
    .max(12)
    .optional()
    .describe("Program ids to include, e.g. [\"cordon\", \"elements\"] (suite_status lists them). Default: all."),
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe("ISO 3166-1 alpha-2 country code, e.g. \"SD\" for Sudan. Also matches an item that names no country (a report at " +
      "sea) when it lies within 200 km of that country; the result counts those apart."),
  state: z
    .string()
    .regex(/^[A-Za-z]{2}-[A-Za-z0-9]{1,3}$/)
    .optional()
    .describe("ISO 3166-2 state code, e.g. \"US-ND\" for North Dakota. Matches items their program placed in that " +
      "state (so far Cordon's FAA items and Elements' US hazards); an item for the whole country does not match."),
  kind: z.enum(T.KINDS).optional().describe("observation, assessment or forecast."),
  tier: z.enum(T.TIERS).optional().describe("routine or anomaly (measured), warning (judged)."),
  text: z.string().min(2).max(100).optional().describe("Words to find in the item's title, its id or the name of its kind (\"travel advice\", \"earthquake\"). Every word must be there, in any order; case, accents and plurals don't matter. " +
    "When nothing has them all, the result says which words were found and lists the closest items."),
  since: z.string().optional().describe("ISO 8601 UTC time; only items whose data is this new or newer."),
  near: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      km: z.number().positive().max(5000),
    })
    .optional()
    .describe("Only items within km of this point (items with an area count when the point is inside or near it)."),
  include_expired: z
    .boolean()
    .optional()
    .describe("Also list items past their own valid_until (default false: they are left out and counted). Every " +
      "row says expired true or false."),
  pmesii_pt: z
    .array(z.string().max(40))
    .max(8)
    .optional()
    .describe("PMESII-PT operational variables (political, military, economic, social, information, " +
      "infrastructure, physical_environment, time): items filed under any of them."),
  ie_aspect: z
    .array(z.string().max(40))
    .max(3)
    .optional()
    .describe("Aspects of the information environment (informational, physical, human): items filed under any of them."),
  ascope: z
    .array(z.string().max(40))
    .max(6)
    .optional()
    .describe("ASCOPE civil considerations (areas, structures, capabilities, organizations, people, events): items " +
      "filed under any of them."),
  ncf: z
    .array(z.string().max(60))
    .max(12)
    .optional()
    .describe("Topic keys: CISA National Critical Functions, e.g. [\"transport_by_vessel\"], [\"provide_pnt\"]. " +
      "Items that carry any of them, in any program's layer."),
  group_by: z
    .enum(T.TAGS)
    .optional()
    .describe("Also count every match by the values of one tag (pmesii_pt, ie_aspect, ascope or ncf)."),
  limit: z.number().int().min(1).max(T.LIMIT_MAX).optional().describe(`Items to return, default ${T.LIMIT_DEFAULT}.`),
  offset: z
    .number()
    .int()
    .min(0)
    .max(100000)
    .optional()
    .describe("Skip this many matches, for the next page: pass the next_offset a previous result gave."),
  detail: Detail,
});

const { group_by: _groupBy, ...MapFilters } = SearchInput.shape;
const MapInput = z.object({ ...MapFilters,
  limit: z.number().int().min(1).max(MAP_MAX).optional().describe(`Items to put on the map or list under it, default ${MAP_LIMIT}.`) });

const GetItemInput = z.object({ id: z.string().min(1).max(200).describe("An item id from search_items or top_picks."), detail: Detail });

const CountryInput = z.object({
  country: z.string().regex(/^[A-Za-z]{2}$/).describe("ISO 3166-1 alpha-2 country code, e.g. \"SD\" for Sudan."),
  detail: Detail,
});

const SearchDocsInput = z.object({ query: z.string().min(2).max(300).describe("What to look for, in plain words: a topic, a place or both (\"GPS interference Finland\").") });
const FetchInput = z.object({ id: z.string().min(1).max(200).describe("An id from search's results.") });

const TriageInput = z.object({
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe("ISO 3166-1 alpha-2 country code. Default: every outage in the snapshot."),
  detail: Detail,
});

const ThreeSignalInput = z.object({
  area: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().describe("An area key (hormuz). Default: every area."),
  detail: Detail,
});

const NamedJoinInput = z.object({
  id: z
    .enum(Object.keys(T.NAMED_JOINS))
    .describe("A join's id: three-signal or outage-triage (the Undertow joins are not published)."),
  place: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,40}$/)
    .optional()
    .describe("An area key (hormuz) for three-signal, an ISO country code for outage-triage. Default: every place."),
  detail: Detail,
});

const DirectionInput = z.object({
  area: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().describe("A place key (gulf, ukraine, taiwan): each layer's counts, words and item ids. Default: " +
    "every place, with each layer's state only."),
  detail: Detail,
});

const HistoryInput = z.object({
  place: z
    .string()
    .regex(/^([A-Za-z]{2}|[a-z0-9-]{3,40})$/)
    .describe("A two-letter ISO country code (IR, UA, US) or an area key from the direction board (gulf, ukraine)."),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First UTC day, YYYY-MM-DD. Default: days before today."),
  days: z.number().int().min(1).max(T.HISTORY_DAYS_MAX).optional().describe("How many days, default 7 (a week)."),
  program: z.string().regex(/^[a-z]{2,20}$/).optional().describe("Only this program's layer."),
  include_churn: z.boolean().optional().describe("Also list ledger lines that are only id churn. Default false."),
  limit: z.number().int().min(1).max(100).optional().describe("Readings and changes listed per program. Default: up to 3, or 20 with program."),
  detail: Detail,
});

const LaneInput = z.object({
  lane: z.string().regex(/^[a-z0-9-]{1,60}$/).optional().describe("A lane id (blackout-outage-triage). Default: every lane."),
  detail: Detail,
});

const ForecastInput = z.object({
  status: z.enum(T.FORECAST_STATUSES).optional().describe("open, resolved or all (default all)."),
  detail: Detail,
});

const CheckInput = z.object({
  outcomes: z.record(z.string().max(200), z.union([z.literal(0), z.literal(1), z.literal("void")])).optional()
    .describe("Your own reading of settled questions, by forecast id: 1 yes, 0 no, \"void\" to leave it out. Gives your score beside Verdict's."),
  detail: Detail,
});

const day = z.string().max(40).optional();
const ClaimInput = z.object({
  claim: z.string().min(4).max(500).describe("The claim as a sentence (\"GPS was jammed near Finland\")."),
  country: z.string().regex(/^[A-Za-z]{2}$/).optional().describe("ISO 3166-1 alpha-2 country code, used in place of any country the claim names."),
  since: day.describe("First day or ISO 8601 UTC time the claim is about. Dates in the claim's words are not read."),
  until: day.describe("Last day or time."),
  detail: Detail,
});

const EventsInput = z.object({
  days: z.number().int().min(1).max(366).optional().describe("How many days ahead to look, default 30."),
  origin: z.enum(T.EVENT_ORIGINS).optional().describe("Only events found by this program."),
  limit: z.number().int().min(1).max(200).optional().describe("Events to list, soonest first, default 20."),
  detail: Detail,
});

// data: { index(), programs(), picks(), triage(), threeSignal(), direction(), lanes(), verdict(), events(), shard(n) },
// each a promise of the parsed file (see data.js; triage(), threeSignal(), direction(), lanes() and events() resolve to
// null when the file is absent).
// Older test doubles of `data` have no lanes(); the server then reads as if lanes.json were absent.
// What each tool reads, for data_gaps (mcp/guide.js): programs (null: every program in the snapshot), optional COP
// files, Verdict parts. named_join reads as the alias it serves, so both give the same gaps.
const JOIN_NEEDS = {
  "three-signal": () => ({ programs: T.THREE_SIGNAL_PROGRAMS, files: ["threeSignal"] }),
  "outage-triage": () => ({ programs: T.TRIAGE_PROGRAMS, files: ["triage"] }),
};
export const NEEDS = {
  suite_status: (a) => ({ programs: null, spaceWeather: true, parts: true, files: a.program ? ["delays"] : [] }),
  search_items: (a) => ({ programs: a.program ? [].concat(a.program) : null }),
  get_item: () => ({ programs: null }),
  country_summary: () => ({ programs: null, files: ["direction", "triage"] }),
  search: () => ({ programs: null }),
  fetch: () => ({ programs: null }),
  top_picks: () => ({ programs: null, files: ["direction"] }),
  outage_triage: JOIN_NEEDS["outage-triage"],
  list_forecasts: () => ({ verdict: ["forecasts"] }),
  forecast_record: () => ({ verdict: ["forecasts", "scores"] }),
  check_forecasts: () => ({ verdict: ["forecasts", "scores"] }),
  claim_evidence: () => ({ programs: null }),
  show_map: (a) => NEEDS.search_items(a),
  upcoming_events: (a) => ({ programs: a.origin ? [a.origin] : ["orbit", "launch"], files: ["events"],
    verdict: ["calendar"] }),
  three_signal: JOIN_NEEDS["three-signal"],
  direction: () => ({ programs: T.DIRECTION_PROGRAMS, files: ["direction"], parts: ["wake:chokepoint"] }),
  lane_record: () => ({ files: ["lanes"] }),
  history: (a) => ({ programs: a.program ? [a.program] : null, files: ["history"], parts: true }),
  named_join: (a) => (JOIN_NEEDS[a.id] ? JOIN_NEEDS[a.id]() : {}),
};

// OpenAI's guide fixes the keys of these two results, so nothing is added to them.
const EXACT = new Set(["search", "fetch"]);

// Test doubles of `data` made before 0.3.0 have no delays().
const delaysOf = (data) => (typeof data.delays === "function" ? data.delays() : Promise.resolve(null));
const lanesOf = (data) => (typeof data.lanes === "function" ? data.lanes() : Promise.resolve(null));

export function buildServer(data, clock = Date.now) {
  const server = new McpServer(
    { name: "cop", title: "COP, The Intelligence Company", version: VERSION, websiteUrl: SITE, icons: ICONS },
    {
      instructions: INSTRUCTIONS,
      capabilities: { tools: {}, prompts: {}, resources: {} },
      cacheHints: {
        "tools/list": { ttlMs: HOUR_MS, cacheScope: "public" },
        "server/discover": { ttlMs: HOUR_MS, cacheScope: "public" },
        "prompts/list": { ttlMs: HOUR_MS, cacheScope: "public" },
        "resources/list": { ttlMs: HOUR_MS, cacheScope: "public" },
      },
    },
  );

  const tool = (name, title, description, inputSchema, run, meta) =>
    server.registerTool(
      name,
      { title, description, inputSchema, outputSchema: OUTPUT[name], annotations: { title, ...READ_ONLY }, ...(meta ? { _meta: meta } : {}) },
      async (args) => {
        try {
          const a = args || {};
          const now = clock();
          const out = await run(a, now);
          if (EXACT.has(name)) return ok(out); // a shape with no room for data_gaps: docs.js puts them in the documents
          // A tool may name gaps of its own (a part of a program behind the items it left out); the rest are read here.
          const gaps = [...(out.data_gaps || []), ...(await dataGaps(data, NEEDS[name](a), now))];
          const res = a.detail === "full" || !BRIEF[name] || out.one_program ? out : BRIEF[name](out, a);
          res.data_gaps = gaps;
          return ok(res);
        } catch (e) {
          if (e instanceof T.ToolError) return refuse(e.message);
          throw e;
        }
      },
    );

  // Registered in a fixed order (the spec asks for a deterministic tools/list).
  tool(
    "suite_status",
    "Suite status",
    "Every program in The Intelligence Company's suite (live and planned): what it watches, its site and feed, its " +
      "licence, for live programs how fresh its data is in COP's snapshot, and whether its page passed the hub's " +
      "last site check. A program whose newest items are current while one part is weeks old reads partly stale, and " +
      "not_current names the part. With program, also usual_delay: how many hours each of its sources usually takes to " +
      "reach COP, and in slow cases, measured over the last 30 days. Also space_weather, the space weather status Noisefloor collects for the suite: NOAA's G, " +
      "R and S scale levels now, NOAA's 3-day forecast (a forecast), the ICAO space weather advisories in force, " +
      "the effect lines and the source credits, or \"no current reading\" with the reason (never quiet).",
    StatusInput,
    async (a, now) => T.oneProgram(T.suiteStatus(await data.programs(), now, await data.index()), a.program, a.program ? await delaysOf(data) : null),
  );
  tool(
    "search_items",
    "Search the picture",
    "Find items in COP's current snapshot by program, country, kind, tier, words in the title, time, distance from " +
      "a point, the doctrine framework tags (PMESII-PT, information-environment aspect, ASCOPE) or the topic key " +
      "(ncf, CISA National Critical Functions), and optionally count the matches by one tag. Returns compact rows " +
      "(id, program, title, times, countries, point, link, US-person label), warnings first, then anomalies, then " +
      "routine items, so a routine item can matter more to your question than the first row: UKMTO's attack reports are " +
      "always routine. Use get_item for an item's sources and measurements.",
    SearchInput,
    async (a, now) => T.searchItems(await data.index(), a, now),
  );
  tool(
    "get_item",
    "Get one item",
    "One item in full (feed contract tic-feed/2): every source with publisher, licence and grade, its measurements, " +
      "baseline, place and links, a cite block (id, link, publishers), the rule for reading that kind of item, plus a count of the same topic in other layers: other programs' items that share one of its " +
      "ncf topic keys (a shared filing, not a link between events). For the kinds of item space weather can bear " +
      "on (GPS interference, AIS gaps, satellite providers' status, outages, orbit changes, launches), " +
      "space_weather_in_its_hours gives what was measured in the item's own hours (NOAA's planetary Kp and G " +
      "level, ICAO advisories), or NOAA's forecast for an item still ahead: a fact beside the item, never its cause.",
    GetItemInput,
    async (a, now) => {
      const index = await data.index();
      const row = T.findRow(index, a.id);
      return T.getItem(index, row ? await data.shard(row.shard) : null, a.id, now, await lanesOf(data), await delaysOf(data));
    },
  );
  tool(
    "top_picks",
    "Today's picks",
    "COP's picks for today: each program's strongest measured anomaly that has a place, at most five, with the " +
      "reason each was picked. Watchfloor and Context both read GDELT and count as one voice: one pick per zone, " +
      "carrying both programs' readings. A pick in a place COP's direction board reads as Rising comes first and " +
      "says so.",
    NoInput,
    async (_a, now) =>
      T.topPicks(await data.index(), await data.picks(), now, await data.direction(), await lanesOf(data)),
  );
  tool(
    "outage_triage",
    "Outage triage",
    "COP's reading of each internet outage Blackout reports: what natural hazards (Elements), travel and embassy " +
      "notices (Cordon) and press attention (Watchfloor) show for that country around that hour, including " +
      "\"nothing found\" and \"no current data\", with the base rate and caveats; and of each US state where ODIN's " +
      "reporting utilities show more than 50,000 meters without power, against hazards in or near that state. A " +
      "reading is not a warning, a forecast or a finding of cause.",
    TriageInput,
    async (a, now) => T.outageTriage(await data.index(), await data.triage(), a, now),
  );
  tool(
    "list_forecasts",
    "Verdict forecasts",
    "Verdict's public forecasts: each question, its probability and ICD 203 likelihood term, confidence, the rule " +
      "that settles it, when the answer becomes knowable, and the outcome once resolved. An open forecast past its " +
      "resolve_by date is marked overdue: its window has closed and no outcome is recorded.",
    ForecastInput,
    async (a, now) => T.listForecasts(await data.verdict(), a, now),
  );
  tool(
    "forecast_record",
    "Verdict track record",
    "Verdict's scores: how many forecasts are registered and resolved, and the Brier score with its decomposition " +
      "once any have resolved.",
    NoInput,
    async (_a, now) => T.forecastRecord(await data.verdict(), now),
  );
  tool(
    "upcoming_events",
    "Upcoming events",
    "Dated, resolvable events in the next days (data releases, rule dates, bulletin expiries, travel advisory " +
      "changes, scheduled orbital launches and launch-site closures with no listed launch, and USSPACECOM's predicted reentries, which are predictions and never observed reentries), with the forecasts that " +
      "name them.",
    EventsInput,
    async (a, now) => T.upcomingEvents(await data.verdict().catch(() => null), await data.events(), a, now),
  );
  tool(
    "three_signal",
    "Three-signal join",
    "COP's reading of the Strait of Hormuz and the Gulf: whether GPS interference (Noisefloor), a new notice " +
      "(Cordon), a confirmed internet outage (Blackout) and unusual press reporting of violence (Watchfloor) fall in " +
      "the area within 48 hours of each other, each against its own rate there, with each layer's items, Vis's " +
      "weather forecast as context and how often each signal fires anyway. A reading is not a warning, a forecast " +
      "or a finding of cause.",
    ThreeSignalInput,
    async (a, now) => T.threeSignal(await data.index(), await data.threeSignal(), a, now),
  );
  tool(
    "direction",
    "Direction of concern",
    "What is getting more or less concerning, place by place: for each warning problem and conflict zone, whether " +
      "GPS interference, security notices, internet outages, press reports of violence and UKMTO's attack reports " +
      "moved in the last 7 days against the 14 before, each on its own, and a word counting the layers moving " +
      "(Rising, Easing, Mixed, Edging up, Edging down, Steady). A new word is published after two days in a row read " +
      "it, so a word can stay Steady on the first day a layer moves; reading then holds today's. Not a warning, a forecast or a finding of cause.",
    DirectionInput,
    async (a, now) => T.direction(await data.index(), await data.direction(), a, now),
  );
  tool(
    "lane_record",
    "Lane records",
    "How each kind of item has behaved: for each lane (one kind of item from one program), how many it flagged " +
      "since its logging began, how many Verdict has scored, which tests it has (live outcome, replay, background) " +
      "and its named second source. Counts only, no rate before 30 scored items. Not a warning and no likelihood.",
    LaneInput,
    async (a, now) => T.laneRecord(await lanesOf(data), a, now),
  );
  tool(
    "history",
    "History of a place",
    "What every layer showed for one place over a range of days (a week by default): each program's readings day by " +
      "day from COP's daily snapshots, and what was new, changed or ended, with method versions and the periods " +
      "that cannot be compared marked. For comparing the present with the past. Measurements, not warnings.",
    HistoryInput,
    async (a, now) => {
      const place = T.historyPlaceKey(a.place);
      const { from, to } = T.historyRange(a, now);
      const manifest = typeof data.history === "function" ? await data.history() : null;
      const docs = manifest
        ? await Promise.all(T.historyWeeks(from, to).map((w) => data.historyPlace(place, w)))
        : [];
      return T.history(await data.index(), manifest, docs, a, now);
    },
  );
  tool(
    "named_join",
    "Named join",
    "One of COP's named joins by its id (three-signal: the Strait of Hormuz and the Gulf; outage-triage: each " +
      "internet or US power outage Blackout reports), for every place or one: each layer's measurement side by " +
      "side with base rates and a descriptive reading. The same documents as three_signal and outage_triage. A " +
      "reading is not a warning, a forecast or a finding of cause.",
    NamedJoinInput,
    async (a, now) => {
      const id = a.id;
      const docs = {
        threeSignal: id === "three-signal" ? await data.threeSignal() : null,
        triage: id === "outage-triage" ? await data.triage() : null,
      };
      return T.namedJoin(await data.index(), docs, a, now);
    },
  );
  tool(
    "country_summary",
    "Country summary",
    "One country in one call: how many current items each program has for it, the notable ones (what changed in the " +
      "last days first, then warnings and anomalies), how each layer moved against its own normal where the direction " +
      "board covers the country, COP's reading of any internet or power outage there, which programs have nothing, and " +
      "what could not be read or seen. Counts and measurements side by side with links: no score, no narrative and no cause.",
    CountryInput,
    async (a, now) => countrySummary(await data.index(), { direction: await data.direction(), triage: await data.triage() }, a, now),
  );
  tool(
    "search",
    "Search (document form)",
    "Search COP's current items in plain words and get back documents to cite: id, title and url, at most ten. Each title " +
      "ends with the program, the date of its data, and whether it is stale or expired. A country or US state named in the query " +
      "limits the search to it, and a country's summary comes first. When nothing matches every word, the last result says so: that is no finding that " +
      "nothing happened. Use fetch to read a result. search_items does the same with filters.",
    SearchDocsInput,
    async (a, now) => searchDocs(await data.index(), a.query, await dataGaps(data, NEEDS.search(), now), now),
  );
  tool(
    "fetch",
    "Fetch (document form)",
    "The full text of one result of search: what the item says, how to read that kind of item, its date, whether it is " +
      "stale or expired, its sources with publisher and licence, and its measurements. get_item gives the same as fields.",
    FetchInput,
    async (a, now) => {
      const index = await data.index();
      const gaps = await dataGaps(data, NEEDS.fetch(), now);
      if (a.id === STATUS_ID) return statusDocument(T.suiteStatus(await data.programs(), now, index), gaps);
      const country = countryOf(a.id);
      if (country) return countryDocument(index, { direction: await data.direction(), triage: await data.triage() }, country, gaps, now);
      const row = T.findRow(index, a.id);
      return itemDoc(index, row ? await data.shard(row.shard) : null, a.id, gaps, now, await delaysOf(data));
    },
  );
  tool(
    "claim_evidence",
    "Evidence for a claim",
    "What COP holds that bears on a claim: the current items that share its words, place or subject, each with what it " +
      "measures, its date, publishers and link and why it is listed, then each layer that watches the subject, with how " +
      "many items it has there and whether it found nothing, is stale or could not see the place. No verdict, score or " +
      "probability: sharing words with a claim is not support for it, and an item can count against it.",
    ClaimInput,
    async (a, now) => {
      const index = await data.index();
      return withPublishers(index, claimEvidence(index, a, now), (n) => data.shard(n));
    },
  );
  tool(
    "check_forecasts",
    "Check the forecast record",
    "Check Verdict's record yourself: every resolved forecast with its probability, outcome, evidence and weight, the " +
      "Brier score worked out again from those rows beside the one Verdict publishes, the steps to do it by hand, and " +
      "the score under your own outcomes if you disagree with any. detail \"full\" adds each settling rule. Also a " +
      "test of whether the record could be luck, withheld until 30 independent forecasts have resolved.",
    CheckInput,
    async (a, now) => recordKit(await data.verdict(), a, now),
  );
  tool(
    "show_map",
    "Show on a map",
    "Draws COP's current items on a world map inside the chat, in an assistant that supports MCP Apps. Use it when the " +
      "person asks to see something on a map; search_items finds the same items without one and takes the same filters. " +
      "Each mark shows its program by shape and colour, and opens to the item's date, stale or expired mark and link. " +
      "Items at one point share a mark with a count, and items with no place are listed under the map. The result " +
      "lists every item drawn, so it also answers in an assistant that shows no map.",
    MapInput,
    async (a, now) => showMap(await data.index(), a, now),
    MAP_TOOL_META,
  );

  // Prompts: named research recipes (mcp/guide.js), listed in a fixed order.
  for (const p of PROMPTS) {
    const config = { title: p.title, description: p.description, ...(p.args ? { argsSchema: p.args } : {}) };
    server.registerPrompt(p.name, config, p.args ? (args) => p.run(args) : () => p.run());
  }
  // Resources: the voice rule and the glossary (fixed texts), and the live source health.
  for (const r of RESOURCES) {
    server.registerResource(r.name, r.uri, { title: r.title, description: r.description, mimeType: r.mimeType },
      async (uri) => ({ contents: [{ uri: uri.href, mimeType: r.mimeType, text: r.text() }] }));
  }
  // The page show_map draws, for hosts of MCP Apps. The same for every call: it holds no data.
  server.registerResource("map_view", MAP_URI, mapResource.config, async (uri) => mapResource.read(uri.href));
  server.registerResource(
    "source_health",
    "cop://status/source-health",
    {
      title: "Source health",
      description: "Each program's freshness in COP's latest snapshot (fresh, late or stale), its last data time and " +
        "its page check: the same document suite_status returns.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json",
        text: JSON.stringify(T.suiteStatus(await data.programs(), clock(), await data.index())) }],
    }),
  );
  return server;
}

export function makeHandler(data, clock = Date.now) {
  return createMcpHandler(() => buildServer(data, clock));
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "*",
  "Access-Control-Max-Age": "86400",
};

const HELP = `This is COP's MCP server, for AI agents (Model Context Protocol, Streamable HTTP; protocol 2026-07-28 and 2025-era clients).

Add it to an MCP client with this address: ${SITE}/mcp
Claude Code: claude mcp add --transport http cop ${SITE}/mcp

Nineteen read-only tools (version ${VERSION}) over COP's current snapshot, its history and Verdict's forecast ledger, four research prompts and four reference resources. Public information only.
Access is keyless: no API key, account, OAuth or sign-in, for the MCP server and for the JSON files behind it.
The JSON files are described for other clients in OpenAPI: ${SITE}/openapi.json
How to connect, example questions and the evaluation: ${SITE}/assistant.html
The map itself is at ${SITE}/
`;

function withCors(res) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  out.headers.set("X-Robots-Tag", "noindex");
  return out;
}

// One handler per isolate; `env.ASSETS` is the same for every request an isolate serves.
let shared = null;

export async function handle(request, env, clock = Date.now) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const accept = request.headers.get("accept") || "";
  if (request.method === "GET" && accept.includes("text/html")) {
    return withCors(new Response(HELP, { headers: { "Content-Type": "text/plain; charset=utf-8" } }));
  }
  if (!shared) {
    shared = makeHandler(makeData((path) => env.ASSETS.fetch(new URL(path, request.url))), clock);
  }
  return withCors(await shared.fetch(request));
}
