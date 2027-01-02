// show_map: search_items's results, drawn on a world map inside the chat by assistants that support MCP Apps
// (protocol 2026-01-26, github.com/modelcontextprotocol/ext-apps). The tool names a page by its ui:// address, the
// assistant reads the page once and hands it each result. mcp/map-view.html is the page's source.

import { MAP_HTML } from "./map-view.js";
import { distanceKm, searchItems } from "./tools.js";

export const MAP_URI = "ui://cop/map.html";
export const MAP_MIME = "text/html;profile=mcp-app";
export const MAP_LIMIT = 25;
export const MAP_MAX = 100;
export const MAP_TOOL_META = { ui: { resourceUri: MAP_URI } };

// The page asks for no address outside itself, so every list is empty and the assistant can refuse them all.
const PAGE_META = { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, prefersBorder: true } };

export const mapResource = {
  config: {
    title: "COP map",
    description: "The page that show_map draws in a chat: a world map and a list of the items found. It loads nothing from outside.",
    mimeType: MAP_MIME,
    _meta: PAGE_META,
  },
  read: (uri) => ({ contents: [{ uri, mimeType: MAP_MIME, text: MAP_HTML, _meta: PAGE_META }] }),
};

// A search matches an item by its whole area, while a mark is one point: the middle of that area. For a wide area the
// middle is often a place the item has nothing to do with (a notice for the whole world comes out off West Africa), so
// such an item is listed and not drawn. On 30 Dec 2026, 52 of 2,826 items with a point were wider than this.
export const WIDE_DEGREES = 20; // of latitude or longitude

export const MAP_NOTE =
  "Only an assistant that supports MCP Apps shows the map, and this result does not say whether it did, so give the " +
  "main items in words as well. point is [longitude, latitude]. For an item about a whole country or an area it is a " +
  "point in the middle, not where something happened. Listed under the map and not drawn are items without a point and " +
  `those with not_drawn: wide_area (the area is more than ${WIDE_DEGREES} degrees across) or outside_search (its area ` +
  "reaches into the circle searched, but its point lies outside it).";

// Why an item that has a point is not drawn, or null when it is.
export function notDrawn(r, near) {
  const b = r.bbox;
  if (b && Math.max(b[2] - b[0], b[3] - b[1]) > WIDE_DEGREES) return "wide_area";
  if (near && distanceKm({ point: r.point }, near.lat, near.lon) > near.km) return "outside_search";
  return null;
}

export function showMap(index, a, now) {
  const out = searchItems(index, a, now, { limit: MAP_LIMIT, max: MAP_MAX, countPlaced: true });
  const items = out.items.map((r) => {
    const why = r.point ? notDrawn(r, a.near) : null;
    return why ? { ...r, not_drawn: why } : r;
  });
  const placed = items.filter((r) => r.point).length;
  const off = items.filter((r) => r.not_drawn).length;
  return { ...out, ...(a.near ? { near: a.near } : {}), on_map: placed - off, not_drawn: off, no_place: items.length - placed,
    note: `${MAP_NOTE} ${out.note}`, items };
}
