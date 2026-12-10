// Theatres: a box on the map and the countries inside it (config/programs.json "theatres"). A theatre narrows the
// lists to what lies in it; it never changes what an item says. An item with a place counts when that place is in
// the box; an item at country level, or with no place, counts when it names one of the theatre's countries.

// `at` is the item's [lng, lat] (null when it has none). Longitudes past +-180 are wrapped back first.
export function inTheatre(theatre, props, at) {
  if (!theatre) return true;
  if ((props.countries || []).some((cc) => theatre.countries.includes(cc))) return true;
  if (props.precision_class === "country" || !at) return false;
  const [w, s, e, n] = theatre.bounds;
  const lng = ((((at[0] + 180) % 360) + 360) % 360) - 180;
  return lng >= w && lng <= e && at[1] >= s && at[1] <= n;
}
