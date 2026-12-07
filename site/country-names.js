// Country names in place of the bare ISO 3166-1 alpha-2 codes that program-written text carries in parentheses
// ("Elpro GmbH (DE)", "US embassy (MX)", "USA 123 (US)"), so a reader new to the codes can read every card.
// Only a code the item itself lists in its `countries` is named, so an acronym that looks like a code
// ("antidumping duty (AD)", "general license (GL)") stays as written, and a code already beside its name
// ("Iran (IR)", "Turkey (TR)") is left alone. The names are the doctrine kit's (Natural Earth), the ones the
// programs write and the daily brief shows (tools/country_names.py writes country-names-data.js); a code with no
// name there stays as the program wrote it. Only shown text changes: ids, links and the data files are never touched.
import { NAMES } from "./country-names-data.js";

const CODE = /^[A-Z]{2}$/;

/** The English name of an ISO alpha-2 code, or null when the list has none. */
export function countryName(cc) {
  if (typeof cc !== "string" || !CODE.test(cc) || !Object.prototype.hasOwnProperty.call(NAMES, cc)) return null;
  return NAMES[cc] || null;
}

/** `text` with each "(XX)" whose code is in `countries` read as "(Name)". */
export function withCountryNames(text, countries) {
  if (typeof text !== "string" || !Array.isArray(countries) || !countries.length) return text;
  const listed = new Set(countries.filter((c) => typeof c === "string" && CODE.test(c)));
  if (!listed.size) return text;
  return text.replace(/\(([A-Z]{2})\)/g, (whole, cc, at) => {
    if (!listed.has(cc)) return whole;
    const name = countryName(cc);
    if (!name || text.slice(0, at).trimEnd().endsWith(name)) return whole;
    return `(${name})`;
  });
}

// V-Dem's own spellings where they differ from the list above, so a link to the fragility page finds the row
// (fragility.html filters by a piece of the country's name; V-Dem has "Burma/Myanmar", "Türkiye", "Cape Verde").
const FRAGILITY_TERM = { MM: "Burma", TR: "rkiye", CV: "Cape Verde", GM: "Gambia", PS: "Palestine" };

/** The link to a country's row on the structural-fragility page, or null when the list has no name for the code. */
export function fragilityHref(cc) {
  const name = countryName(cc);
  if (!name) return null;
  return `fragility.html?c=${encodeURIComponent(FRAGILITY_TERM[cc] || name)}`;
}
