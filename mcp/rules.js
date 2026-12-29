// How to read each kind of item, given beside the items themselves.
//
// The server's instructions are cut by some clients (Claude Code keeps the first 4,096 characters), so a rule about one
// program's items travels with those items: get_item gives the whole rule, and a list gives one line for each kind it
// holds (`how_to_read`). The resource cop://guide/program-rules holds them all. mcp/size.test.js holds the lengths.
//
// The first rule whose program and prefix fit an id is its rule, so a prefix comes before its program's catch-all.

export const PROGRAM_RULES = [
  {
    key: "elements:volcano", program: "elements", prefixes: ["elements:usgs-volcano:"],
    short: "data_as_of is the date of USGS's latest notice. level_changed_at is when USGS raised or lowered the alert, often long before: give that date for the change.",
    full: "This is USGS's current alert level for one volcano. The title says which level it was raised or lowered from for as long as the level holds. data_as_of is the date of USGS's latest notice, and measures.changed_at (level_changed_at in a list) is when the level changed, which can be years earlier. Give the date of the change for the change, and the date of the notice for the notice. A volcano is not newly raised because its notice is new.",
  },
  {
    key: "noisefloor", program: "noisefloor",
    short: "Measured interference with satellite navigation, or military aircraft seen by role (a lower bound, never an alert). No item says who caused it, and COP does not name anyone.",
    full: "Noisefloor measures where aircraft or ships show interference with satellite navigation, and which military aircraft are seen on ADS-B by role against their own usual level (always a lower bound, never an alert). No item says who or what caused the interference. If asked who is behind it, say that this data does not show it. A place with few aircraft can hide interference, so no event there is not proof of none.",
  },
  {
    key: "vis", program: "vis",
    short: "A forecast (kind forecast), not a measurement and not an official forecast: quote the probability, its likelihood term and its confidence exactly.",
    full: "Vis's items are forecasts (kind forecast): a probability with its ICD 203 likelihood term and a separate confidence, at indicative thresholds. Tier warning marks Vis's Amber or Red. Quote them exactly, call them forecasts, and never present them as official forecasts or as fit for flight planning.",
  },
  {
    key: "launch:call", program: "launch", prefixes: ["launch:call:"],
    short: "Launch's own forecast about a closure that no launch schedule explains, never an alert: quote the probability, its likelihood term and its confidence exactly, and say it is Launch's.",
    full: "This is Launch's own forecast (kind forecast) about a closure near a launch site for which no schedule Launch reads lists a launch. It is not an official forecast and never an alert, and its tier is always routine. An id with no-launch gives the chance that no launch flies from there in the closure's windows. That chance is how often earlier notices of the same window length held no launch, so it says nothing about this closure's own areas. An id with vehicle names the likeliest vehicle if a launch does fly, so its probability is never the chance of a launch. Quote the probability, its ICD 203 likelihood term and its confidence exactly, and say that the forecast is Launch's. resolution holds the rule that settles it and the date it is settled by.",
  },
  {
    key: "cordon:notice", program: "cordon",
    prefixes: ["cordon:advisory:", "cordon:fcdo:", "cordon:canada:", "cordon:safetravel:", "cordon:japan:", "cordon:netherlands:",
      "cordon:cdc:", "cordon:faaprn:", "cordon:czib:"],
    short: "change says how the notice moved (new, or raised or lowered from which level) and changed_at when Cordon recorded it. No change given means none on record in the last 30 days. An FAA rule's data_as_of is only when its page was last read.",
    full: "This is a government's or an aviation authority's own notice. In a list, change says how it moved: new, raised or lowered from the level before, a rule added or removed, or its text updated. changed_at is when Cordon recorded that. No change given means that Cordon has none on record in the last 30 days, and the notice stands as it was. data_as_of is the date of the publisher's latest text, except for an FAA rule, where it is only when Cordon last read the page. measures.from_advice, from_level, from_colour or added holds the earlier state. The item's last_change can read new for advice that has stood for years, so rest on change. A notice does not say why it was issued unless its text does.",
  },
  {
    key: "blackout:satcom", program: "blackout", prefixes: ["blackout:satcom:"],
    short: "One satellite operator's own traffic as Cloudflare Radar sees it, against its normal for that weekday. It is not an outage and no cause is assessed. Each operator has its own item, so one says nothing of the others.",
    full: "This is the traffic Cloudflare Radar receives from one satellite operator's network, worldwide or in one country, as a share of its normal for the same weekday and hours. It measures the network's traffic and not its users. A level under 100% can be a holiday, an event or a routing change, so it is not an outage and no cause is assessed. Each operator that is well under its normal has its own item, so one item says nothing of the others.",
  },
  {
    key: "blackout:public", program: "blackout", prefixes: ["blackout:public:"],
    short: "A count of what the public or the press report about a company. It is not an outage Blackout measured, and the company has not confirmed it.",
    full: "This item counts what the public and the press report (Bluesky posts or GDELT headlines about watched US companies). It is not an outage Blackout measured and the company has not confirmed it, so call it reported and name the count it comes from.",
  },
  {
    key: "blackout:provider-status", program: "blackout", prefixes: ["blackout:provider-status:"],
    short: "The provider's own status report, not an outside measurement.",
    full: "This item is the provider's own status report, not an outside measurement. Say that the provider reports it.",
  },
  {
    key: "blackout", program: "blackout",
    short: "A measured drop is not a shutdown: say what was measured, and never give a cause or a likelihood. outage_triage has the base rates.",
    full: "Blackout's country outages are measurements with no probability. Direction supports with hypothesis BO-H-1A means OONI measured blocking rising in the outage's own hours, which supports a shutdown; neutral means the drop alone does not tell a shutdown from a power or physical fault. Say which, in Blackout's words, and never call an outage a shutdown or give it a likelihood. The one kind of judgment is a cable-corridor outage (kind assessment, tier warning), when drops coincide along a submarine cable corridor: quote its probability, likelihood term and confidence exactly as Blackout's judgment. outage_triage sets an outage beside hazards, notices and press attention with base rates.",
  },
  {
    key: "undertow:watch", program: "undertow", prefixes: ["UT-WATCH-"],
    short: "One reporter's description of activity, entered after review. No platform disclosure has been matched to it unless closed_into names one.",
    full: "This is a watch-register item: a report entered by hand after review, giving a reporter's description of activity. It may name tracked operations (named_operations) or none. No platform disclosure has been matched to it unless its activity block's closed_into names one. activity_period, when given, is when the activity ran, not the report date. A reporter's \"state-aligned\" or \"Kremlin-aligned\" is recorded as alignment, never as an origin.",
  },
  {
    key: "undertow:reported", program: "undertow",
    prefixes: ["UT-DFRLAB-", "UT-CHECKFIRST-", "UT-CORRECTIV-"],
    short: "A report about an operation Undertow tracks, by a researcher or the G7 Rapid Response Mechanism. The countries are the ones the report names, never an origin, and quiet never means the operation ended.",
    full: "A reported-activity item (it carries an activity block) says that an independent reporter (DFRLab, CheckFirst, CORRECTIV or the G7 Rapid Response Mechanism) wrote about an operation Undertow tracks: give the reporter, its grade (B2 or B3, below a platform's own report), the first and last report, and the state. Active means the reporter's last report is within 180 days and quiet means none since; quiet never means the operation ended. A report says that the reporter wrote about the operation, not that it found the operation running. Its countries are the ones named in the reports, which can include where the operators are said to be. They are not an origin, and only those that a platform's or the EEAS's disclosure records as targets are marked on the map. The item adds no origin and no confidence unless its own summary says a checked register entry does. A reporter's \"state-aligned\" or \"Kremlin-aligned\" is alignment, never an origin.",
  },
  {
    key: "undertow", program: "undertow",
    short: "A publisher's report of an influence operation it disrupted or named. An origin is the publisher's statement of where the operators were, never a finding of who directed them.",
    full: "A disclosure is a publisher's own report of an influence operation it disrupted or named (@PUBLISHERS@), at operation level. Its countries list the operation's origin beside its targets (Google and OpenAI name no target, so theirs list the countries their description names), and only stated targets are marked on the map. The origin is where the publisher says the operators were, never a finding of who directed them, and Undertow's confidence (Low or Moderate, never High) is about origin only. \"Aligned with\" a country is not an origin. While disarm_rules_status reads proposed, call the DISARM techniques provisional.",
  },
  {
    key: "wake:portwatch", program: "wake", prefixes: ["wake:chokepoint:", "wake:port:"],
    short: "IMF PortWatch's weekly count of ships seen on AIS, often weeks old: give the week it covers. Ships with no transponder on are not counted.",
    full: "Chokepoint and port items are IMF PortWatch's counts of transits or port calls seen on AIS, as 7-day means that Wake compares with the 90 days before and the same weeks a year earlier. An anomaly means the week is unusual against those baselines; it is not a warning or a finding of cause. PortWatch is weekly and Wake reads it by hand, so always give the week the item covers, and check expired and data_gaps. A ship with its transponder off is not counted, and a port's tonnage is the IMF's estimate from draughts, not customs figures.",
  },
  {
    key: "wake:ukmto", program: "wake", prefixes: ["wake:ukmto:"],
    short: "A report as the Royal Navy's UKMTO published it, not verified by Wake. It names no one responsible: credit UKMTO and use its report type.",
    full: "This is a report as the Royal Navy's UKMTO published it (number, type, alert level, place, incident time). It is always tier routine whatever happened, Wake has not verified it, and it names no one responsible. Give UKMTO as the source, its report type in UKMTO's words (\"Attack\" is UKMTO's type, not COP's finding), and its own page (sources[0].url) for the report itself.",
  },
  {
    key: "wake:listed", program: "wake", prefixes: ["wake:ais-listed:", "wake:gfw-encounter:"],
    short: "Say the vessel \"broadcasts an IMO number listed on\" the named list, never that it is a sanctioned vessel: an IMO number in AIS is a claim.",
    full: "Say the vessel \"broadcasts an IMO number listed on\" the named sanctions list, never \"sanctioned vessel\". An IMO number in AIS is a claim, not an identity, and the item says nothing about owner, operator or purpose. An encounter says two vessels were close together at sea and gives no reason. An item with no geometry had a position that failed Wake's checks.",
  },
  {
    key: "wake:ais", program: "wake", prefixes: ["wake:ais-gap:", "wake:ais-slow:", "wake:gfw-gap:"],
    short: "A gap or slow spell in one vessel's AIS record. Lost reception, a fault and a switched-off transponder look the same, so never say it went dark on purpose.",
    full: "This is what one vessel's AIS record shows. A receiver outage, a transponder fault and a vessel switching off look the same, so never say the vessel went dark on purpose or caused damage, and a slow spell is not a reason. Where a gap is given between a lower and an upper bound, give both. An IMO number on a sanctions list is a claim the vessel broadcasts, so never write \"sanctioned vessel\".",
  },
  {
    key: "relief", program: "relief",
    short: "The publisher's own record (an IFRC appeal, a WHO notice), not a warning. Give a WHO notice's title, date, country and link, and never quote its text.",
    full: "Relief's items are the publishers' own records: an IFRC emergency appeal or DREF allocation (hazard, Swiss francs, people targeted, dates) or a WHO Disease Outbreak News notice. An anomaly means unusual against that place's own record; it is not a warning or a prediction. An IFRC appeal shows where the Red Cross and Red Crescent asked for money, not every place in need. appeal.anticipatory marks money allocated ahead of a forecast hazard. place_context's tail_probability measures how often a count like the last 90 days' has occurred against the country's own ten-year rate, and is no forecast. A WHO notice usually comes weeks after the first report: give its title, date, country and link only, and never quote its text.",
  },
  {
    key: "orbit:reentry", program: "orbit", prefixes: ["orbit:reentry-forecast:"],
    short: "USSPACECOM's prediction, never an observed reentry: give the window, not only the time.",
    full: "This is USSPACECOM's own prediction of when an object comes down, as Space-Track.org issues it and not checked by The Intelligence Company. It is never an observed reentry. The true time can fall anywhere in the window or outside it, and no place is given.",
  },
  {
    key: "vigil:claim", program: "vigil", prefixes: ["vigil:claim:"],
    short: "A ransomware group's own claim on its leak site. Neither Vigil nor the named organization has confirmed it.",
    full: "This is a ransomware group's own claim on its leak site, as RansomLook records it. Neither Vigil nor the named organization has confirmed it, so say that the group claims it. The item can name a US organization (us_person_data says so): apply your own rules for handling US-person information.",
  },
  {
    key: "gdelt", program: ["watchfloor", "context"],
    short: "A measure of press coverage, not of events. Watchfloor and Context both read GDELT, so they are one source, never two confirmations.",
    full: "This measures press coverage (how much, or in what tone), not events. A rise can come from one story widely repeated. Watchfloor and Context both read GDELT, so their agreement is one source read twice, never two independent confirmations.",
  },
];

// direction and three_signal both count Cordon's notices, over different windows and by slightly different tests, so
// both use one name for them and each says what it counts.
export const NOTICES_NAME = "Security notices";
const NOTICES_BOTH = "Security notices are Cordon's navigation warnings that name military activity, and embassy security alerts. ";
const NOTICES_DIFFER = " direction and three_signal can therefore give different counts: give each with its own window.";
export const NOTICES_NOTE = {
  direction: `${NOTICES_BOTH}direction counts each one dated in the last 7 days, and also counts warnings of a security ` +
    `incident and embassy demonstration alerts.${NOTICES_DIFFER}`,
  three_signal: `${NOTICES_BOTH}three_signal counts only those new in the last 96 hours, from US embassies only, and also ` +
    "counts new airspace bulletins and a surge in UKMTO's Attack reports. Notices that were already standing are in " +
    `notices_standing.${NOTICES_DIFFER}`,
};

// The ordinary name of a kind of item, by the start of its id, for the kinds whose titles do not say it: a title gives
// the network, the country or the fire and leaves out what sort of thing it is. search_items looks for its words here
// too, and shows none of this. A word that every title of the kind already holds is left out.
export const KIND_NAMES = {
  "blackout:satcom:": "satellite internet operator",
  "blackout:access-net:": "internet provider outage",
  "blackout:outage:": "internet outage",
  "blackout:region-outage:": "internet outage",
  "blackout:radar-anomaly:": "internet outage",
  "blackout:ooni:": "internet censorship",
  "blackout:bgp-leak:": "internet routing",
  "blackout:provider-status:": "cloud provider status",
  "cordon:advisory:": "US State Department travel advice advisory",
  "cordon:fcdo:": "travel advice advisory",
  "cordon:canada:": "travel advice advisory",
  "cordon:safetravel:": "travel advice advisory",
  "cordon:japan:": "travel advice advisory",
  "cordon:netherlands:": "travel advice advisory",
  "cordon:cdc:": "travel health notice",
  "cordon:alert:": "embassy alert",
  "cordon:japannotice:": "embassy notice",
  "cordon:faaprn:": "airspace notice restriction",
  "cordon:czib:": "conflict zone airspace notice",
  "cordon:tfr:": "temporary flight restriction airspace",
  "cordon:navwarn:": "navigational warning",
  "elements:firms:": "wildfire",
  "elements:nifc:": "wildfire",
  "elements:nws:": "weather warning",
  "elements:meteoalarm:": "weather warning",
  "headwind:fx:": "currency exchange rate",
  "headwind:fxofficial:": "currency",
  "headwind:fxmarket:": "currency",
  "headwind:food:": "food prices",
  "headwind:pinksheet:": "commodity price",
  "noisefloor-event-": "GNSS",
  "noisefloor-standing-": "GNSS",
  "noisefloor-first-seen-": "GNSS",
  "noisefloor-below-": "GNSS",
  "noisefloor-rise-": "GNSS interference",
  "noisefloor-spoof-": "GPS GNSS spoofing interference",
  "noisefloor-sea-": "GPS interference spoofing",
  "RL-WHO-": "disease outbreak notice",
  "UT-": "influence operation",
  "wake:port:": "shipping",
  "wake:chokepoint:": "shipping",
};
const KIND_PREFIXES = Object.keys(KIND_NAMES);
export function kindWords(id) {
  const p = KIND_PREFIXES.find((k) => String(id).startsWith(k));
  return p ? KIND_NAMES[p] : "";
}

export const ruleFor = (program, id) =>
  PROGRAM_RULES.find((r) => [].concat(r.program).includes(program) &&
    (!r.prefixes || r.prefixes.some((p) => String(id).startsWith(p)))) || null;

// {rule key: its one line}, for each kind of item in a list.
export function howToRead(items) {
  const out = {};
  for (const x of items) {
    const r = x && ruleFor(x.program, x.id);
    if (r) out[r.key] = r.short;
  }
  return out;
}

export const UNDERTOW_PUBLISHERS = "Meta, Google, OpenAI, Anthropic, TikTok, the EEAS";
for (const r of PROGRAM_RULES) r.full = r.full.replace("@PUBLISHERS@", UNDERTOW_PUBLISHERS);

// What each program watches, in a line, for suite_status.
export const WATCHES = {
  watchfloor: "How much the world's press reports on 16 conflict zones and on countries, against their usual level (GDELT)",
  context: "How the press frames the same 16 zones: volume and tone (GDELT)",
  vigil: "Ransomware groups' leak-site claims, breach disclosures and exploited vulnerabilities (RansomLook, CISA)",
  noisefloor: "Interference with satellite navigation seen from aircraft, ships and satellites; military aircraft on ADS-B by role; space weather",
  elements: "Natural hazards: earthquakes, storms, floods, fires, volcanoes",
  cordon: "Official notices: travel advisories, embassy alerts, airspace bulletins and restrictions, navigational warnings",
  vis: "Forecasts of operational weather and night light in the conflict zones",
  blackout: "Internet outages, measured censorship, and cloud and satellite providers' own status reports",
  headwind: "Currencies, energy and food prices against their usual range; tariffs, sanctions and screening lists",
  orbit: "Launches, reentries, satellite catalogue changes and the geostationary belt",
  launch: "Scheduled and flown launches, and closures at launch sites and missile test areas",
  undertow: `Influence operations disclosed by ${UNDERTOW_PUBLISHERS}, and researchers' reports on them`,
  wake: "Ship counts at 28 chokepoints and 59 ports (weekly), AIS gaps, vessels broadcasting IMO numbers on sanctions lists, and UKMTO's incident reports (hourly)",
  relief: "IFRC emergency appeals, WHO disease outbreak notices and other humanitarian records",
};

export const RULES_TEXT =
  "# How to read each program's items\n\nget_item gives the rule for the item it returns; these are all of them.\n\n" +
  PROGRAM_RULES.map((r) => `- **${r.key}** (${[].concat(r.prefixes || r.program).join(", ")}): ${r.full}`).join("\n") + "\n";
