// show_map: search_items's results, drawn on a world map inside the chat by assistants that support MCP Apps
// (protocol 2026-01-26, github.com/modelcontextprotocol/ext-apps). The tool names a page by its ui:// address, the
// assistant reads the page once and hands it each result. mcp/map-view.html is the page's source.

import { MAP_HTML } from "./map-view.js";
import { searchItems } from "./tools.js";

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

export const MAP_NOTE =
  "Only an assistant that supports MCP Apps shows the map, and this result does not say whether it did, so give the " +
  "main items in words as well. point is [longitude, latitude]. For an item about a whole country or a wide area it is " +
  "a point in the middle, not where something happened. Items without a point are listed under the map.";

export function showMap(index, a, now) {
  const out = searchItems(index, a, now, { limit: MAP_LIMIT, max: MAP_MAX, countPlaced: true });
  const placed = out.items.filter((r) => r.point).length;
  return { ...out, on_map: placed, no_place: out.items.length - placed, note: `${MAP_NOTE} ${out.note}` };
}
