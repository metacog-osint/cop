// The class shown for a place's coverage row (place.js). The kit's class for no source is "Not monitored". Where the
// place's own programs were read on time and hold no item there now, that label reads as nobody watching, beside a
// front page that counts the week's items, so the row says what is the case instead. A place none of whose programs
// was read on time keeps the kit's label, and every other class is the kit's own.
import { coverageClass } from "./vendor/tic-doctrine.js";

export const HELD_NONE = "Nothing held now";
const readOnTime = (r) => Object.values((r && r.layers) || {}).some((l) => l && (l.state === "fresh" || l.state === "late"));
export function placeClass(r) {
  const c = coverageClass(r);
  return c.id === "none" && readOnTime(r) ? { id: c.id, label: HELD_NONE } : c;
}
