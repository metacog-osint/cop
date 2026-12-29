// Cloudflare Pages Function for https://cop.theintelligence.company/mcp: COP's MCP server (logic in ../mcp/).
// Only this route runs code; every other COP address is a static file.
import { makeGuard } from "../mcp/limit.js";
import { handle } from "../mcp/server.js";

const guard = makeGuard(); // one per running copy of the server

export function onRequest(context) {
  return guard(context.request, (request) => handle(request, context.env));
}
