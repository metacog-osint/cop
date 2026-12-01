// How far an item is checked, in plain words, from the fields the item already carries: its kind (forecast,
// assessment), its place on the event ladder (corroboration), its status_class (claimed, reported, assessed) and its
// sources' source_type. It never adds a confirmation the item does not carry: a reported item is "Reported by" its
// publisher, never "Confirmed". The contract's own word goes in `title`, so the analyst term stays on hover.
// Returns { short, text, title }: `short` for a list row, `text` for the item's card, or null when nothing says.

const STATUS_WORD = {
  assessed: "Assessed: reached by the program's own method",
  reported: "Reported: by an independent outlet or agency",
  claimed: "Claimed: one party or one source (drawn hollow)",
};
// Source types the kit's coverage table does not count as a report about a place (vocab/event_ladder.json).
const NOT_A_REPORT = ["suite_program", "derived", "model", "machine summary"];

const typeOf = (s) => (s && typeof s.source_type === "string" ? s.source_type.trim().toLowerCase() : "");

function publisherText(sources) {
  const pubs = [...new Set(sources.map((s) => s && s.publisher).filter((x) => typeof x === "string" && x))];
  if (!pubs.length) return null;
  return pubs.length === 1 ? pubs[0] : `${pubs[0]} and others`;
}

export function reliability(p, es, programName) {
  if (!p || typeof p !== "object") return null;
  if (p.kind === "forecast") {
    return { short: "Forecast", text: `Forecast by ${programName}`, title: "Forecast: a judgment of what will happen, with a likelihood" };
  }
  if (p.kind === "assessment") {
    return { short: "Judgment", text: `Judgment by ${programName}`, title: "Assessment: a judgment of what is happening, with a likelihood" };
  }
  const status = STATUS_WORD[p.status_class];
  // A claim stays a claim, whatever else the item carries.
  if (p.status_class === "claimed") return { short: "Unverified claim", text: "Unverified claim", title: status };
  // An event report: its own ladder step decides (lead, confirmed, verified).
  if (es) {
    const step = `Event report: ${es.label}`;
    if (es.claim) return { short: "Unverified claim", text: `Unverified claim (${es.claim_label.toLowerCase()})`, title: `${step}; ${es.claim_label}` };
    if (es.state === "verified") {
      return { short: "Verified", text: es.basis_label ? `Verified by ${es.basis_label}` : "Verified", title: step };
    }
    if (es.state === "confirmed") return { short: "Checked, one source", text: "Checked by a reviewer, one source", title: step };
    if (es.state === "lead") return { short: "Unverified report", text: "Unverified report from one source", title: step };
  }
  if (p.status_class === "assessed") return { short: "Measured", text: `Measured by ${programName}`, title: status };
  if (p.status_class !== "reported") return null;

  const sources = Array.isArray(p.sources) ? p.sources.filter((s) => s && typeof s === "object") : [];
  const reports = sources.filter((s) => !NOT_A_REPORT.includes(typeOf(s)));
  const main = reports[0];
  const kind = typeOf(main);
  const title = kind ? `${status} (source type: ${main.source_type})` : status;
  if (!main) {
    // Only a model or a derived figure stands behind it.
    return sources.some((s) => typeOf(s) === "model") ? { short: "Model output", text: "Model output", title } : null;
  }
  const by = publisherText(reports);
  if (kind.startsWith("official measurement")) {
    return { short: "Measured", text: by ? `Measured by ${by}` : "Official measurement", title };
  }
  // "official <something>" only: a bare "official", or official or market data, does not say whose record it is.
  if (/^official\s+\S/.test(kind) && !kind.includes("market")) {
    return { short: "Official record", text: by ? `Official record: ${by}` : "Official record", title };
  }
  if (kind === "dataset") return { short: "From a dataset", text: by ? `From data by ${by}` : "From a dataset", title };
  return { short: "Reported", text: by ? `Reported by ${by}` : "Reported", title };
}
