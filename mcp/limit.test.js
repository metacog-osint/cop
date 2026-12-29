// Tests for the MCP server's limits (mcp/limit.js) and the Cloudflare function that applies them. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { LIMITS, callerKey, makeGuard, makeLimiter } from "./limit.js";
import { onRequest } from "../functions/mcp.js";
import { fakeEnv, fixtureData, legacyCall } from "./testkit.js";

const T0 = Date.parse("2026-12-29T12:00:00Z");
const post = (body, address = "192.0.2.1", headers = {}) => new Request("https://cop.test/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json", "CF-Connecting-IP": address, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const call = (id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "top_picks", arguments: {} } });
const ok = async () => new Response("ran");

test("a caller may burst, then is told how long to wait, then may go on", () => {
  let now = T0;
  const l = makeLimiter({ ...LIMITS, caller: { burst: 3, perSecond: 0.5 }, all: { burst: 100, perSecond: 1 } }, () => now);
  assert.deepEqual([l.take("a"), l.take("a"), l.take("a")], [0, 0, 0]);
  assert.equal(l.take("a"), 2);
  assert.equal(l.take("a"), 2, "a refused call uses nothing");
  assert.equal(l.take("b"), 0, "another caller is not affected");
  now += 2000;
  assert.equal(l.take("a"), 0);
  assert.equal(l.take("a"), 2);
});

test("the server as a whole has a limit, and a caller over their own does not use it up", () => {
  const l = makeLimiter({ ...LIMITS, caller: { burst: 2, perSecond: 1 }, all: { burst: 5, perSecond: 1 } }, () => T0);
  for (let i = 0; i < 50; i++) l.take("greedy");
  assert.deepEqual(["b", "c", "d"].map((k) => l.take(k)), [0, 0, 0]);
  assert.equal(l.take("e"), 1);
});

test("a clock that steps back takes nothing away", () => {
  let now = T0;
  const l = makeLimiter({ ...LIMITS, caller: { burst: 2, perSecond: 1 } }, () => now);
  assert.equal(l.take("a"), 0);
  now -= 60000;
  assert.equal(l.take("a"), 0);
});

test("addresses are dropped once their allowance is full again, and never pile up", () => {
  let now = T0;
  const l = makeLimiter({ ...LIMITS, callers: 10, all: { burst: 1000, perSecond: 1 } }, () => now);
  for (let i = 0; i < 40; i++) l.take(`k${i}`);
  assert.equal(l.size(), 10);
  now += (LIMITS.caller.burst / LIMITS.caller.perSecond) * 1000;
  l.take("later");
  assert.equal(l.size(), 1);
});

test("an IPv6 network counts as one caller", () => {
  assert.equal(callerKey("192.0.2.1"), "192.0.2.1");
  assert.equal(callerKey("2001:db8:1:2:aaaa::1"), callerKey("2001:0DB8:0001:0002:bbbb:cccc:dddd:eeee"));
  assert.notEqual(callerKey("2001:db8:1:2::1"), callerKey("2001:db8:1:3::1"));
  assert.equal(callerKey("2001:db8::1"), "2001:db8:0:0");
  assert.equal(callerKey("::1"), "0:0:0:0");
  assert.equal(callerKey(null), "unknown");
});

test("a refusal is HTTP 429 with a retry time, the request's id and words that rule out 'no data'", async () => {
  const guard = makeGuard({ ...LIMITS, caller: { burst: 1, perSecond: 0.1 } }, () => T0);
  assert.equal(await (await guard(post(call(1)), ok)).text(), "ran");
  let ran = false;
  const res = await guard(post(call("q-2")), async () => { ran = true; });
  assert.equal(ran, false);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "10");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const { jsonrpc, id, error } = await res.json();
  assert.equal(jsonrpc, "2.0");
  assert.equal(id, "q-2");
  assert.match(error.message, /busy and did not run this request\. Try again in 10 seconds/);
  assert.match(error.message, /not a result.*does not mean that COP has no data/);
  assert.deepEqual(error.data, { reason: "busy", retry_after_seconds: 10 });
});

test("the wait is never too short to be of use", async () => {
  const guard = makeGuard({ ...LIMITS, caller: { burst: 1, perSecond: 1 } }, () => T0);
  await guard(post(call(1)), ok);
  assert.equal((await guard(post(call(2)), ok)).headers.get("retry-after"), String(LIMITS.minWait));
});

test("a batch counts every call in it", async () => {
  const guard = makeGuard({ ...LIMITS, caller: { burst: 10, perSecond: 1 } }, () => T0);
  const batch = (n) => post(Array.from({ length: n }, (_, i) => call(i)));
  assert.equal((await guard(batch(8), ok)).status, 200);
  assert.equal((await guard(batch(8), ok)).status, 429);
  assert.equal((await guard(post(call(1)), ok)).status, 200);
});

test("an oversized body is refused, whether or not its length is declared", async () => {
  const guard = makeGuard(LIMITS, () => T0);
  const big = JSON.stringify({ ...call(1), pad: "x".repeat(LIMITS.bodyBytes) });
  const never = () => assert.fail("it ran");
  assert.equal((await guard(post(big, "192.0.2.1", { "Content-Length": String(big.length) }), never)).status, 413);
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  const res = await guard(new Request("https://cop.test/mcp", { method: "POST", body: stream, duplex: "half" }), never);
  assert.equal(res.status, 413);
  assert.match((await res.json()).error.message, /not a result/);
});

test("the request that goes on is unchanged, and preflight requests are never refused", async () => {
  const guard = makeGuard({ ...LIMITS, caller: { burst: 1, perSecond: 0.1 } }, () => T0);
  const text = '{"jsonrpc":"2.0","id":1,"method":"ping","note":"Åland – 海"}';
  await guard(post(text, "192.0.2.1", { "MCP-Protocol-Version": "2025-11-25" }), async (r) => {
    assert.equal(r.method, "POST");
    assert.equal(r.url, "https://cop.test/mcp");
    assert.equal(r.headers.get("mcp-protocol-version"), "2025-11-25");
    assert.equal(await r.text(), text);
    return ok();
  });
  assert.equal((await guard(post("{not json", "192.0.2.2"), async (r) => new Response(await r.text()))).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await guard(new Request("https://cop.test/mcp", { method: "OPTIONS" }), ok)).status, 200);
});

// Through the function itself, with COP's fixtures and the limits as they are deployed.
const env = fakeEnv(fixtureData());
const fetcher = (address) => (request) => {
  const headers = new Headers(request.headers);
  headers.set("CF-Connecting-IP", address);
  return onRequest({ request: new Request(request, { headers }), env });
};

test("one assistant's burst of 60 calls passes, with the handshake and tool list before each", async () => {
  const ask = fetcher("198.51.100.7");
  for (let i = 0; i < 60; i++) {
    const init = await legacyCall(ask, { jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    assert.equal(init.status, 200);
    assert.equal((await legacyCall(ask, { jsonrpc: "2.0", id: 2, method: "tools/list" })).status, 200);
    const r = await legacyCall(ask, { ...call(3) });
    assert.equal(r.status, 200, `call ${i + 1}`);
    assert.ok(r.message.result.content[0].text.length > 0);
  }
});

test("the official client gets the words of a refusal", async () => {
  const guard = makeGuard({ ...LIMITS, caller: { burst: 6, perSecond: 0.1 } });
  const c = new Client({ name: "cop-limit", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), {
    fetch: (u, i) => guard(new Request(u, i), (request) => onRequest({ request, env })),
  }));
  let error;
  for (let i = 0; i < 10 && !error; i++) await c.callTool({ name: "suite_status", arguments: {} }).catch((e) => { error = e; });
  assert.ok(error, "a refusal reaches the caller as an error, never as an empty result");
  assert.match(error.message, /busy and did not run this request/);
  await c.close().catch(() => {});
});
