// How much of the map's right side stays clear when the map fits the picks or centres on an item (desktop layout).
// The map key sits at the right edge and is open by default: left out of the fit, it covered three of five picks at
// 1366 px. keyLeft is the key's left edge in the window, width the window's width, panel what the panel takes on the
// left. A folded key, or a window too narrow to keep both the panel and the key clear, gets the plain margin.
export const PLAIN_MARGIN = 40;
export const KEY_GAP = 24;
export const MIN_CLEAR_W = 240;
export function keyClearance(keyLeft, open, width, panel) {
  const right = open && keyLeft > 0 && keyLeft < width ? Math.round(width - keyLeft) + KEY_GAP : PLAIN_MARGIN;
  return width - panel - right >= MIN_CLEAR_W ? right : PLAIN_MARGIN;
}

// The widest spread of longitudes the map can show in clearWidth pixels. The map never zooms out past the point where
// the world is as tall as the map itself, so a tall, narrow map (a phone) shows well under the whole world: at
// 375 x 756 px with 30 px margins, about 140 degrees. A little is held back so a pick does not sit on the edge.
export function widestSpan(clearWidth, mapHeight) {
  if (!(clearWidth > 0) || !(mapHeight > 0)) return 360;
  return Math.min(360, (clearWidth / mapHeight) * 360 * 0.95);
}
// The picks the opening view holds, as [lng, lat] points in pick order: a pick is left out when adding it would spread
// the view wider than maxSpan degrees. Fitting all five when they cannot fit showed the ocean between them and put
// every pick off the edge of a phone. The first pick is always kept.
export function picksThatFit(points, maxSpan) {
  const kept = [];
  let lo = Infinity, hi = -Infinity;
  for (const pt of points) {
    const a = Math.min(lo, pt[0]), b = Math.max(hi, pt[0]);
    if (kept.length && b - a > maxSpan) continue;
    kept.push(pt);
    lo = a; hi = b;
  }
  return kept;
}
