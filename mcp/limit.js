// Keeps one busy caller, or many at once, from using up COP's MCP server for everyone. functions/mcp.js runs every
// request through here before the server (mcp/server.js) sees it.
//
// Each caller has an allowance that refills steadily, and so does each running copy of the server as a whole. One
// assistant working through a long question stays well inside both. A request over either is answered with HTTP 429, a
// Retry-After time and a JSON-RPC error which says that nothing was looked up, so that nobody reads it as "no data".
//
// What it keeps: a caller's network address and how much of the allowance is left, in memory only. Nothing is written,
// logged or sent anywhere, no question is kept, and an address is dropped once its allowance is full again. The counts
// belong to one running copy of the server, and Cloudflare runs several, so the limits are approximate.

export const LIMITS = {
  caller: { burst: 240, perSecond: 0.5 },
  all: { burst: 600, perSecond: 1 },
  callers: 5000, // addresses held at once; the one idle longest goes first
  bodyBytes: 65536, // a tool call is a few hundred bytes
  minWait: 10, // seconds: a refused caller waits long enough to make several calls, not one
};

// An IPv6 customer is usually given a whole /64, so the last four groups do not tell callers apart.
export function callerKey(address) {
  const a = (address || "unknown").trim().toLowerCase();
  if (!a.includes(":") || a.includes(".")) return a;
  const [head, tail] = a.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(":") : [];
    while (groups.length + after.length < 8) groups.push("0");
    groups.push(...after);
  }
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

const refill = (bucket, rule, now) => {
  // A clock that steps back must not take allowance away.
  bucket.left = Math.min(rule.burst, bucket.left + (Math.max(0, now - bucket.at) / 1000) * rule.perSecond);
  bucket.at = now;
};
const wait = (bucket, rule, cost) => (bucket.left >= cost ? 0 : Math.ceil((cost - bucket.left) / rule.perSecond));

// take(key, count) uses `count` of the allowance and returns 0, or returns the seconds to wait and uses nothing.
export function makeLimiter(limits = LIMITS, clock = Date.now) {
  const { caller, all } = limits;
  const total = { left: all.burst, at: clock() };
  const callers = new Map(); // in order of last use, the longest idle first
  const fullAfter = (caller.burst / caller.perSecond) * 1000;
  return {
    size: () => callers.size,
    take(key, count = 1) {
      const now = clock();
      for (const [k, b] of callers) {
        if (now - b.at < fullAfter) break;
        callers.delete(k);
      }
      const mine = callers.get(key) || { left: caller.burst, at: now };
      callers.delete(key);
      callers.set(key, mine);
      if (callers.size > limits.callers) callers.delete(callers.keys().next().value);
      refill(mine, caller, now);
      refill(total, all, now);
      const cost = Math.min(Math.max(1, count), caller.burst, all.burst);
      const seconds = Math.max(wait(mine, caller, cost), wait(total, all, cost));
      if (seconds) return seconds;
      mine.left -= cost;
      total.left -= cost;
      return 0;
    },
  };
}

function refuse(status, code, message, id, data, headers = {}) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message, data } }), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "*",
      ...headers,
    },
  });
}

export function busy(seconds, id = null) {
  const message = `COP's MCP server is busy and did not run this request. Try again in ${seconds} seconds. ` +
    "This is not a result: nothing was looked up, so it does not mean that COP has no data or that nothing happened.";
  return refuse(429, -32000, message, id, { reason: "busy", retry_after_seconds: seconds }, { "Retry-After": String(seconds) });
}

function tooLarge(limit) {
  const message = `The request is larger than ${limit} bytes, so COP's MCP server did not run it. ` +
    "This is not a result: nothing was looked up.";
  return refuse(413, -32000, message, null, { reason: "request too large" });
}

// The body as text, or null once it passes `limit` bytes. A declared length over the limit is refused unread.
async function readBody(request, limit) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

// guard(request, next): next(request) when the request is within the limits, otherwise the refusal.
export function makeGuard(limits = LIMITS, clock = Date.now) {
  const limiter = makeLimiter(limits, clock);
  return async function guard(request, next) {
    if (request.method === "OPTIONS") return next(request);
    let forward = request;
    let count = 1;
    let id = null;
    if (request.method === "POST") {
      const text = await readBody(request, limits.bodyBytes);
      if (text === null) return tooLarge(limits.bodyBytes);
      try {
        const message = JSON.parse(text);
        if (Array.isArray(message)) count = message.length; // a batch counts each call in it
        else if (["string", "number"].includes(typeof message?.id)) id = message.id;
      } catch {
        // Not JSON: the server gives its own parse error.
      }
      forward = new Request(request, { body: text });
    }
    const seconds = limiter.take(callerKey(request.headers.get("cf-connecting-ip")), count);
    return seconds ? busy(Math.max(seconds, limits.minWait), id) : next(forward);
  };
}
