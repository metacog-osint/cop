// show_map: the same matches as search_items, a page that hosts of MCP Apps can read, and what that page does with a
// result. The page's own script runs here in a small stand-in for a browser, so no browser is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { makeHandler } from "./server.js";
import { MAP_HTML } from "./map-view.js";
import { MAP_LIMIT, MAP_MAX, MAP_URI, showMap } from "./map.js";
import { makeData } from "./data.js";
import * as T from "./tools.js";
import { NOW, diskAssets, fixtureData, readJson } from "./testkit.js";

const dir = fixtureData();
const index = readJson(dir, "agent/index.json");
const handler = makeHandler(makeData(diskAssets(dir)), () => NOW);
async function client() {
  const c = new Client({ name: "cop-map-test", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), { fetch: (u, i) => handler.fetch(new Request(u, i)) }));
  return c;
}

test("the tool names its page, and the page is served as MCP Apps asks", async () => {
  const c = await client();
  const { tools } = await c.listTools();
  assert.equal(tools.find((t) => t.name === "show_map")._meta.ui.resourceUri, MAP_URI);
  assert.deepEqual(tools.filter((t) => t._meta && t._meta.ui).map((t) => t.name), ["show_map"], "no other tool draws anything");
  const listed = (await c.listResources()).resources.find((r) => r.uri === MAP_URI);
  const [page] = (await c.readResource({ uri: MAP_URI })).contents;
  for (const x of [listed, page]) {
    assert.equal(x.mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(Object.values(x._meta.ui.csp).flat(), [], "no domain is asked for");
    assert.equal(x._meta.ui.domain, undefined);
  }
  assert.equal(page.uri, MAP_URI);
  assert.equal(page.text, MAP_HTML);
  assert.match(page.text, /^<!doctype html>/);
  await c.close();
});

test("show_map finds what search_items finds, and counts what has no place", async () => {
  const filters = [{}, { country: "US" }, { program: ["vigil"] }, { program: ["cordon", "elements"], tier: "routine" }, { text: "outage" },
    { near: { lat: 26.5, lon: 56.2, km: 800 } }, { include_expired: true, kind: "forecast" }];
  for (const f of filters) {
    const [m, s] = [showMap(index, { ...f, limit: 50 }, NOW), T.searchItems(index, { ...f, limit: 50 }, NOW)];
    assert.deepEqual(m.items, s.items, JSON.stringify(f));
    assert.equal(m.matched, s.matched);
    assert.equal(m.on_map + m.no_place, m.returned);
    assert.equal(m.on_map, m.items.filter((r) => r.point).length);
    assert.ok(m.matched_with_place >= m.on_map && m.matched_with_place <= m.matched);
    assert.ok(!("matched_with_place" in s) && !("on_map" in s), "search_items is as it was");
  }
  assert.equal(showMap(index, {}, NOW).returned, MAP_LIMIT);
  assert.equal(showMap(index, { limit: 500 }, NOW).returned, MAP_MAX);
  assert.equal(T.searchItems(index, { limit: 500 }, NOW).returned, T.LIMIT_MAX);
});

test("an assistant with no map still gets the items in words", async () => {
  const c = await client();
  const r = await c.callTool({ name: "show_map", arguments: { country: "US", limit: 5 } });
  const d = JSON.parse(r.content[0].text);
  assert.equal(d.items.length, 5);
  for (const x of d.items) assert.ok(x.id && x.title && x.link && x.program);
  assert.match(d.note, /does not say whether it did/);
  assert.match(d.note, /not where something happened/);
  assert.equal((await c.callTool({ name: "show_map", arguments: { program: ["nope"] } })).isError, true);
  await c.close();
});

// --- the page --------------------------------------------------------------------------------------------------------

class Node_ {
  constructor(tag) { Object.assign(this, { tag, attrs: {}, children: [], on: {}, own: "", hidden: false }); }
  set textContent(t) { this.own = String(t); this.children = []; }
  get textContent() { return this.own + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  append(...n) { this.children.push(...n); }
  replaceChildren(...n) { this.own = ""; this.children = n; }
  addEventListener(k, f) { this.on[k] = f; }
  getBoundingClientRect() { return { width: 690, height: 500 }; }
  focus() {}
  find(f) { return this.children.flatMap((c) => (typeof c === "string" ? [] : [...(f(c) ? [c] : []), ...c.find(f)])); }
}

// The page, started as a host starts it. out holds every message it posts; host() sends it one.
async function open(hostContext = { theme: "dark", timeZone: "UTC", locale: "en-GB" }, hostCapabilities = { openLinks: {} }) {
  const script = MAP_HTML.match(/<script>([\s\S]*)<\/script>/)[1];
  const ids = Object.fromEntries([...MAP_HTML.matchAll(/ id="([\w-]+)"/g)].map((m) => [m[1], new Node_(m[1])]));
  const [out, listeners, parent] = [[], {}, {}];
  parent.postMessage = (m) => out.push(JSON.parse(JSON.stringify(m)));
  const root = new Node_("html");
  const window = { parent, innerWidth: 700, addEventListener: (k, f) => { listeners[k] = f; }, matchMedia: () => ({ matches: false }) };
  const document = { getElementById: (id) => { assert.ok(ids[id], `#${id} is in the page`); return ids[id]; }, createElement: (t) => new Node_(t),
    createElementNS: (_, t) => new Node_(t), documentElement: root, body: new Node_("body"), activeElement: null };
  class ResizeObserver { constructor(f) { this.f = f; } observe() { this.f(); } }
  const context = vm.createContext({ window, document, ResizeObserver, URL, Intl, console });
  vm.runInContext(script, context);
  const host = async (data, source = parent) => { listeners.message({ source, data: { jsonrpc: "2.0", ...data } }); await new Promise((r) => setImmediate(r)); };
  const hello = out.find((m) => m.method === "ui/initialize");
  await host({ id: hello.id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "t", version: "0" }, hostCapabilities, hostContext } });
  return { ids, out, host, root, context, run: (code) => vm.runInContext(code, context) };
}
const item = (id, more = {}) => ({ id, program: "cordon", tier: "routine", title: `Title of ${id}`, data_as_of: "2026-10-31T14:05:00Z",
  point: [10, 20], link: "https://example.org/x", ...more });
const result = (items, more = {}) => ({ method: "ui/notifications/tool-result", params: { content: [], structuredContent: {
  as_of: "2026-10-31T20:00:00Z", matched: items.length, items, attribution: ["COP credit"], data_gaps: [], ...more } } });
const marks = (p) => p.ids.pts.children;
const plain = (x) => JSON.parse(JSON.stringify(x));

test("the page opens as the protocol asks and answers the host", async () => {
  const p = await open();
  const hello = p.out.find((m) => m.method === "ui/initialize");
  assert.equal(hello.params.protocolVersion, "2026-01-26");
  assert.equal(hello.params.appInfo.name, "cop-map");
  assert.ok(hello.params.appCapabilities);
  const order = p.out.map((m) => m.method);
  assert.ok(order.indexOf("ui/notifications/initialized") > order.indexOf("ui/initialize"));
  assert.ok(p.out.some((m) => m.method === "ui/notifications/size-changed" && m.params.width === 700 && m.params.height > 0));
  assert.equal(p.root.attrs["data-theme"], "dark");
  await p.host({ method: "ui/notifications/host-context-changed", params: { theme: "light" } });
  assert.equal(p.root.attrs["data-theme"], "light");
  await p.host({ id: 91, method: "ui/resource-teardown", params: {} });
  assert.deepEqual(p.out.at(-1), { jsonrpc: "2.0", id: 91, result: {} });
  await p.host({ id: 92, method: "no/such", params: {} });
  assert.equal(p.out.at(-1).error.code, -32601);
});

test("only the host is listened to", async () => {
  const p = await open();
  await p.host(result([item("a")]), { postMessage() {} });
  assert.equal(marks(p).length, 0);
  assert.equal(p.ids.say.textContent, "", "the page still says what its own markup says");
});

test("items at one point share a mark with a count, and items with no place are listed and counted", async () => {
  const p = await open();
  await p.host(result([item("a"), item("b", { program: "elements" }), item("c", { point: [30, 40] }), item("d", { point: undefined }),
    item("e", { point: null, stale: true })], { matched: 9, offset: 0 }));
  assert.equal(marks(p).length, 2);
  const shared = marks(p).find((g) => /2 items/.test(g.attrs["aria-label"]));
  assert.match(shared.attrs["aria-label"], /Cordon, Elements/);
  assert.equal(shared.find((n) => n.tag === "text")[0].textContent, "2");
  assert.match(shared.attrs.transform, /^translate\(20 -40\) scale\(/);
  assert.match(p.ids.say.textContent, /^Items 1 to 5 of 9 that match are here, .* 3 of 5 items are on the map\. 2 have no place and are listed below it\./);
  assert.equal(p.ids["noplace-h"].textContent, "2 items with no place");
  assert.equal(p.ids.noplace.children.length, 2);
  assert.match(p.ids.noplace.textContent, /Title of e.*stale/);
  assert.equal(p.ids.placed.children.length, 3);
  shared.on.click();
  assert.match(p.ids.picked.textContent, /2 items at this point.*Title of a.*Title of b/);
});

test("each item shows its program, date, marks and link", async () => {
  const p = await open();
  await p.host(result([item("a", { stale: true, expired: true, kind: "forecast" }), item("b", { data_as_of: "2026-10-30T00:00:00Z", data_as_of_precision: "day" })]));
  const [a, b] = p.ids.placed.children.map((x) => x.textContent);
  assert.match(a, /Cordon · forecast · routine · data of 31 Oct 2026, 14:05 UTC · stale · expired/);
  assert.match(b, /data of 30 Oct 2026$/);
  await p.host({ method: "ui/notifications/host-context-changed", params: { timeZone: "America/Chicago", locale: "en-US" } });
  assert.match(p.ids.placed.children[0].textContent, /9:05\sAM CDT/);
  assert.match(p.ids.placed.children[1].textContent, /Oct 30, 2026$/, "a date with no time of day does not move");
  p.ids.zone.on.click();
  assert.match(p.ids.placed.children[0].textContent, /2:05\sPM UTC/);
});

test("a link goes through the host, and only http and https are links", async () => {
  const p = await open();
  await p.host(result([item("a"), item("b", { link: "javascript:alert(1)", title: "<img src=x onerror=alert(1)>" }), item("c", { link: "data:text/html,x" })]));
  const links = p.ids.placed.find((n) => n.tag === "a");
  assert.deepEqual(links.map((a) => a.attrs.href), ["https://example.org/x"]);
  assert.ok(p.ids.placed.textContent.includes("<img src=x onerror=alert(1)>"), "markup in a title is shown as text");
  assert.equal(p.ids.placed.find((n) => n.tag === "img").length, 0);
  let stopped = false;
  links[0].on.click({ preventDefault: () => { stopped = true; } });
  assert.ok(stopped);
  const ask = p.out.at(-1);
  assert.deepEqual([ask.method, ask.params], ["ui/open-link", { url: "https://example.org/x" }]);
  await p.host({ id: ask.id, result: { isError: true } });
  assert.match(p.ids.placed.textContent, /its address is https:\/\/example\.org\/x/);
});

test("nothing found, a refusal, a stopped search and a text-only result all say so", async () => {
  const p = await open();
  await p.host(result([], { expired_left_out: 2, newest_expired: item("z", { expired: true }), gps_note: "A note on GPS." }));
  assert.match(p.ids.say.textContent, /^No current item matches this search\. That is not a finding that nothing happened\./);
  assert.match(p.ids.other.textContent, /Title of z.*expired/);
  assert.match(p.ids.notes.textContent, /2 matching items have expired and are left out\..*A note on GPS/);
  await p.host({ method: "ui/notifications/tool-result", params: { isError: true, content: [{ type: "text", text: "Unknown program" }] } });
  assert.equal(p.ids.say.textContent, "Unknown program");
  assert.equal(p.ids.all.hidden, true);
  await p.host({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: JSON.stringify(result([item("t")]).params.structuredContent) }] } });
  assert.equal(marks(p).length, 1, "the text holds the same result");
  await p.host({ method: "ui/notifications/tool-cancelled", params: {} });
  assert.match(p.ids.say.textContent, /stopped/);
});

test("a search whose items have no place says that the map is empty", async () => {
  const p = await open();
  await p.host(result([item("a", { point: null }), item("b", { point: null })]));
  assert.match(p.ids.say.textContent, /^None of the 2 items has a place, so nothing is on the map and they are listed below it\./);
  await p.host(result([item("a", { point: null })]));
  assert.match(p.ids.say.textContent, /^The item has no place, so nothing is on the map and it is listed below it\./);
  assert.equal(p.ids.about.hidden, true);
});

test("a wrong point is listed and never drawn, and an unknown program still shows", async () => {
  const p = await open();
  await p.host(result([item("a", { point: [200, 95] }), item("b", { point: ["1", "2"] }), item("c", { program: "newone" })]));
  assert.equal(marks(p).length, 1);
  assert.equal(p.ids.noplace.children.length, 2);
  assert.match(p.ids.key.textContent, /newone \(1\)/);
});

test("the view fits the items and keeps the frame's shape", async () => {
  const p = await open();
  const v = plain(p.run("fitView([[30, 50], [36, 46]], 2)"));
  assert.ok(v.w < 200 && Math.abs(v.w / v.h - 2) < 1e-9);
  assert.ok(v.x <= 60 && v.x + v.w >= 72 && v.y <= -100 && v.y + v.h >= -92);
  const world = plain(p.run("worldView(2.3)"));
  assert.deepEqual(plain(p.run("fitView([[-170, 0], [170, 10]], 2.3)")), world);
  assert.deepEqual(plain(p.run("fitView([], 2.3)")), world);
  assert.ok(world.x <= -360 && world.x + world.w >= 360 && world.y <= -168 && world.y + world.h >= 110);
});

test("every item of the real results draws or is listed", async () => {
  const p = await open();
  const c = await client();
  for (const args of [{ limit: 100 }, { program: ["vigil"] }, { country: "US", detail: "full" }, { text: "zebra" }]) {
    const params = await c.callTool({ name: "show_map", arguments: args });
    await p.host({ method: "ui/notifications/tool-input", params: { arguments: args } });
    await p.host({ method: "ui/notifications/tool-result", params });
    const d = params.structuredContent;
    assert.equal(p.ids.placed.children.length, d.on_map, JSON.stringify(args));
    assert.equal(p.ids.noplace.children.length, d.no_place);
    assert.equal(marks(p).length, new Set(d.items.filter((r) => r.point).map((r) => r.point.join())).size);
    assert.ok(p.ids.credit.children.length >= 1);
  }
  await c.close();
});
