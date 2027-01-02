// Protocol tests for COP's MCP server: the official v2 client (protocol 2026-07-28), hand-written 2025-era requests,
// and the Cloudflare wrapper (CORS, the help page). Run with `node --test mcp/` from COP's root. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { makeHandler, handle, INSTRUCTIONS, VERSION } from "./server.js";
import { makeData } from "./data.js";
import { NOW, diskAssets, fakeEnv, fixtureData, legacyCall } from "./testkit.js";

const dir = fixtureData();
const clock = () => NOW;
const handler = makeHandler(makeData(diskAssets(dir)), clock);
const ORDER = [
  "suite_status",
  "search_items",
  "get_item",
  "top_picks",
  "outage_triage",
  "list_forecasts",
  "forecast_record",
  "upcoming_events",
  "three_signal",
  "direction",
  "lane_record",
  "history",
  "named_join",
  "country_summary",
  "search",
  "fetch",
  "claim_evidence",
  "check_forecasts",
  "show_map",
];
const DOCUMENT_TOOLS = ["search", "fetch"]; // their keys are fixed by OpenAI's guide, so their gaps are in the documents

async function client() {
  const transport = new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const c = new Client({ name: "cop-test", version: "0" });
  await c.connect(transport);
  return c;
}

const body = (r) => r.structuredContent ?? JSON.parse(r.content[0].text);

test("a 2026-07-28 client lists the nineteen tools in a fixed order, all read-only", async () => {
  const c = await client();
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name), ORDER);
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.ok(t.description.length > 40, t.name);
    assert.equal(t.inputSchema.type, "object", t.name);
  }
  const again = await c.listTools();
  assert.deepEqual(again.tools.map((t) => t.name), ORDER);
  await c.close();
});

test("the server names itself and gives its instructions", async () => {
  const c = await client();
  const info = c.getServerVersion();
  assert.equal(info.name, "cop");
  assert.equal(info.version, VERSION);
  assert.equal(c.getInstructions(), INSTRUCTIONS);
  await c.close();
});

test("every tool answers through the client", async () => {
  const c = await client();
  const status = body(await c.callTool({ name: "suite_status", arguments: {} }));
  assert.ok(status.not_in_the_snapshot.some((p) => /planned/.test(p)));
  const whole = body(await c.callTool({ name: "suite_status", arguments: { detail: "full" } }));
  assert.ok(whole.programs.some((p) => p.status === "planned"));
  const one_program = body(await c.callTool({ name: "suite_status", arguments: { program: "wake" } }));
  assert.deepEqual(one_program.programs.map((p) => p.id), ["wake"]);
  assert.ok(one_program.programs[0].in_cop.attribution.length > 60, "one program gives its credit line in full");
  assert.equal((await c.callTool({ name: "suite_status", arguments: { program: "nope" } })).isError, true);

  const search = body(await c.callTool({ name: "search_items", arguments: { program: ["cordon"], limit: 3 } }));
  assert.equal(search.returned, 3);
  assert.ok(search.items.every((r) => r.program === "cordon"));

  const item = body(await c.callTool({ name: "get_item", arguments: { id: search.items[0].id } }));
  assert.equal(item.item.properties.id, search.items[0].id);

  const picks = body(await c.callTool({ name: "top_picks", arguments: {} }));
  assert.ok(picks.picks.length > 0);

  const triage = body(await c.callTool({ name: "outage_triage", arguments: {} }));
  assert.equal(triage.join, "outage-triage");
  assert.equal(triage.count, 2);
  assert.match(triage.note, /not a warning, not a forecast/);
  const one = body(await c.callTool({ name: "outage_triage", arguments: { country: "tn" } }));
  assert.deepEqual(one.records.map((r) => r.country), ["TN"]);

  const ts = body(await c.callTool({ name: "three_signal", arguments: {} }));
  assert.equal(ts.join, "three-signal");
  assert.deepEqual(ts.records.map((r) => r.area), ["hormuz"]);
  assert.match(ts.note, /not a warning, a forecast or a finding of cause/);

  const dir_ = body(await c.callTool({ name: "direction", arguments: { area: "gulf" } }));
  assert.equal(dir_.join, "direction");
  assert.equal(dir_.problems[0].word, "Rising");
  assert.ok(picks.picks[0].in_rising_place, "top_picks reads direction.json");

  const lanes = body(await c.callTool({ name: "lane_record", arguments: {} }));
  assert.equal(lanes.min_scored_for_rate, 30);
  assert.match(lanes.note, /not a warning and gives no likelihood/);
  const tri = lanes.lanes.find((x) => x.id === "blackout-outage-triage");
  assert.ok(tri.flagged > 0, "the fixtures' outages are logged");
  assert.equal(tri.scored, 0);
  assert.match(tri.replay, /^Replay, not live/);
  assert.equal(lanes.lanes.find((x) => x.id === "elements").flagged, undefined, "an unlogged lane gives no count");
  for (const p of picks.picks) assert.ok(p.lane_record.length > 20, `pick ${p.id} carries its lane's line`);
  const one_ = body(await c.callTool({ name: "lane_record", arguments: { lane: "cop-direction" } }));
  assert.deepEqual(one_.lanes.map((x) => x.id), ["cop-direction"]);
  const bad = await c.callTool({ name: "lane_record", arguments: { lane: "no-such-lane" } });
  assert.equal(bad.isError, true);

  const forecasts = body(await c.callTool({ name: "list_forecasts", arguments: { status: "open" } }));
  assert.equal(forecasts.count, 8);

  const record = body(await c.callTool({ name: "forecast_record", arguments: {} }));
  assert.equal(record.scores.resolved, 0);

  const events = body(await c.callTool({ name: "upcoming_events", arguments: { days: 60 } }));
  assert.ok(events.count > 0);
  const launches = body(await c.callTool({ name: "upcoming_events", arguments: { origin: "orbit" } }));
  assert.ok(launches.count > 0 && launches.events.every((e) => e.origin === "orbit"));
  await c.close();
});

test("a miss or a bad filter comes back as a tool error, not a crash", async () => {
  const c = await client();
  const miss = await c.callTool({ name: "get_item", arguments: { id: "nope:1" } });
  assert.equal(miss.isError, true);
  assert.match(miss.content[0].text, /No item "nope:1"/);
  const unknown = await c.callTool({ name: "search_items", arguments: { program: ["tempo"] } });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /Unknown program/);
  const tooMany = await c.callTool({ name: "search_items", arguments: { limit: 500 } }).catch((e) => ({ thrown: e }));
  assert.ok(tooMany.thrown || tooMany.isError, "a limit over 50 is refused");
  await c.close();
});

test("a 2025-era client is served statelessly from the same tools", async () => {
  const f = (req) => handler.fetch(req);
  const init = await legacyCall(f, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "old-client", version: "1" } },
  });
  assert.equal(init.status, 200);
  assert.equal(init.message.result.protocolVersion, "2025-11-25");
  assert.equal(init.message.result.serverInfo.name, "cop");
  assert.deepEqual(init.message.result.serverInfo.icons.map((i) => i.sizes), [["any"], ["512x512"]]);
  assert.equal(init.message.result.instructions, INSTRUCTIONS);
  assert.equal(init.headers.get("mcp-session-id"), null, "stateless: no session");

  const list = await legacyCall(f, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.message.result.tools.map((t) => t.name), ORDER);

  const call = await legacyCall(f, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "search_items", arguments: { tier: "anomaly", limit: 2 } },
  });
  const res = call.message.result;
  assert.notEqual(res.isError, true);
  assert.ok(body(res).items.every((r) => r.tier === "anomaly"));
});

test("the Cloudflare wrapper adds CORS, answers preflight and shows people a help page", async () => {
  const env = fakeEnv(dir);
  const pre = await handle(new Request("https://cop.test/mcp", { method: "OPTIONS" }), env, clock);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "*");

  const page = await handle(new Request("https://cop.test/mcp", { headers: { Accept: "text/html" } }), env, clock);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /claude mcp add --transport http cop https:\/\/cop\.theintelligence\.company\/mcp/);

  const res = await handle(
    new Request("https://cop.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "x", version: "1" } },
      }),
    }),
    env,
    clock,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
});

test("named_join serves the published joins by id, as their own tools do, and refuses the rest", async () => {
  const c = await client();
  const ts = body(await c.callTool({ name: "three_signal", arguments: {} }));
  const viaId = body(await c.callTool({ name: "named_join", arguments: { id: "three-signal" } }));
  assert.equal(viaId.named_join, "three-signal");
  const { named_join: _n, ...rest } = viaId;
  assert.deepEqual(rest, ts);
  const tri = body(await c.callTool({ name: "outage_triage", arguments: { country: "tn" } }));
  const triId = body(await c.callTool({ name: "named_join", arguments: { id: "outage-triage", place: "tn" } }));
  const { named_join: _m, ...triRest } = triId;
  assert.deepEqual(triRest, tri);
  const off = await c.callTool({ name: "named_join", arguments: { id: "undertow-sanctions" } });
  assert.equal(off.isError, true);
  assert.match(off.content[0].text, /not published/);
  await c.close();
});

test("named_join's list of joins matches config/joins.json", async () => {
  const { readFileSync } = await import("node:fs");
  const reg = JSON.parse(readFileSync(new URL("../config/joins.json", import.meta.url), "utf8"));
  const { NAMED_JOINS } = await import("./tools.js");
  assert.deepEqual(Object.keys(NAMED_JOINS).sort(), reg.joins.map((j) => j.id).sort());
  for (const j of reg.joins) {
    assert.equal(NAMED_JOINS[j.id].published, j.published, j.id);
    if (j.published) {
      assert.equal(NAMED_JOINS[j.id].place_arg, j.mcp.place_arg, j.id);
      assert.equal(NAMED_JOINS[j.id].alias, j.mcp.tool, j.id);
    }
  }
});

test("every tool result names its data gaps, and an empty list means none", async () => {
  const c = await client();
  for (const name of ORDER.filter((x) => !DOCUMENT_TOOLS.includes(x))) {
    const args = name === "get_item"
      ? { id: body(await c.callTool({ name: "search_items", arguments: { limit: 1 } })).items[0].id }
      : name === "history" ? { place: "IR" } : name === "named_join" ? { id: "three-signal" } : name === "country_summary" ? { country: "TN" } : {};
    const res = await c.callTool({ name, arguments: args });
    if (res.isError) continue; // a refusal says why in its own words (history: no history set beside the fixtures)
    const r = body(res);
    assert.ok(Array.isArray(r.data_gaps), `${name} has data_gaps`);
    for (const g of r.data_gaps) {
      assert.ok(g.domain && ["stale", "absent"].includes(g.state) && g.note, `${name}: ${JSON.stringify(g)}`);
    }
  }
  await c.close();
});

test("data_gaps names a stale program and a file that was not built, and leaves out what the tool does not read", async () => {
  const base = makeData(diskAssets(dir));
  const index = await base.index();
  const stale = { ...index, programs: { ...index.programs, noisefloor: { ...index.programs.noisefloor, state: "stale" } } };
  const connect = async (data) => {
    const h = makeHandler(data, clock);
    const transport = new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), {
      fetch: (url, init) => h.fetch(new Request(url, init)),
    });
    const c = new Client({ name: "cop-test", version: "0" });
    await c.connect(transport);
    return c;
  };
  const c = await connect({ ...base, index: async () => stale });
  const d = body(await c.callTool({ name: "direction", arguments: {} }));
  assert.deepEqual(d.data_gaps.map((g) => [g.domain, g.state]), [["noisefloor", "stale"]]);
  assert.match(d.data_gaps[0].note, /last good copy/);
  const tri = body(await c.callTool({ name: "outage_triage", arguments: {} }));
  assert.ok(!tri.data_gaps.some((g) => g.domain === "noisefloor"), "triage does not read Noisefloor");
  const cordon = body(await c.callTool({ name: "search_items", arguments: { program: ["cordon"], limit: 1 } }));
  assert.deepEqual(cordon.data_gaps, []);
  await c.close();
  const c2 = await connect({ ...base, direction: async () => null });
  const picks = body(await c2.callTool({ name: "top_picks", arguments: {} }));
  assert.ok(picks.data_gaps.some((g) => g.domain === "direction" && g.state === "absent"), "top_picks names direction.json");
  await c2.close();
});

test("the prompts are research recipes, listed in a fixed order, that follow the voice rule", async () => {
  const c = await client();
  const { prompts } = await c.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ["weekly_gulf_call", "outage_check", "place_brief", "what_changed_today"]);
  const gulf = await c.getPrompt({ name: "weekly_gulf_call" });
  const text = gulf.messages[0].content.text;
  assert.match(text, /direction with area "gulf"/);
  assert.match(text, /voice rule/);
  assert.match(text, /data_gaps/);
  const outage = await c.getPrompt({ name: "outage_check", arguments: { country: "ir" } });
  assert.match(outage.messages[0].content.text, /outage_triage with country "IR"/);
  assert.match(outage.messages[0].content.text, /never call an outage a shutdown/);
  const place = await c.getPrompt({ name: "place_brief", arguments: { place: "ukraine" } });
  assert.match(place.messages[0].content.text, /direction with area "ukraine"/);
  // Every tool a prompt names exists.
  for (const p of prompts) {
    const args = p.name === "outage_check" ? { country: "IR" } : p.name === "place_brief" ? { place: "IR" } : undefined;
    const t = (await c.getPrompt({ name: p.name, ...(args ? { arguments: args } : {}) })).messages[0].content.text;
    for (const m of t.matchAll(/^\d\. ([a-z_]+)/gm)) assert.ok(ORDER.includes(m[1]), `${p.name} names ${m[1]}`);
  }
  await c.close();
});

test("the resources give the voice rule, the glossary and the live source health", async () => {
  const c = await client();
  const { resources } = await c.listResources();
  assert.deepEqual(resources.map((r) => r.uri).sort(),
    ["cop://guide/glossary", "cop://guide/program-rules", "cop://guide/voice-rule", "cop://status/source-health", "ui://cop/map.html"]);
  const voice = await c.readResource({ uri: "cop://guide/voice-rule" });
  assert.match(voice.contents[0].text, /never states the\s+inference in its own voice/);
  const glossary = await c.readResource({ uri: "cop://guide/glossary" });
  assert.match(glossary.contents[0].text, /Building a baseline/);
  const health = JSON.parse((await c.readResource({ uri: "cop://status/source-health" })).contents[0].text);
  assert.ok(health.programs.length > 0 && health.as_of);
  await c.close();
});

test("the help page and the instructions say access is keyless and point to the OpenAPI file", async () => {
  const res = await handle(new Request("https://cop.test/mcp", { headers: { Accept: "text/html" } }), fakeEnv(dir), clock);
  const help = await res.text();
  assert.match(help, /Access is keyless: no API key, account, OAuth or sign-in/);
  assert.match(help, /openapi\.json/);
  assert.match(INSTRUCTIONS, /Access is keyless/);
  assert.match(INSTRUCTIONS, /data_gaps/);
});

test("space weather: suite_status gives the reading, get_item what was measured in an item's hours, and the rule is stated", async () => {
  const c = await client();
  const status = body(await c.callTool({ name: "suite_status", arguments: {} }));
  assert.equal(status.space_weather.state, "current");
  assert.equal(status.space_weather.icao_advisories_in_force, 1);
  const full = body(await c.callTool({ name: "suite_status", arguments: { detail: "full" } }));
  assert.equal(full.space_weather.noaa_scales_now.R.level, 1);
  assert.equal(full.space_weather.icao_advisories.in_force[0].centre, "ACFJ");
  assert.ok(!status.data_gaps.some((g) => g.domain === "space_weather"), "a current reading is no gap");
  const item = body(await c.callTool({ name: "get_item", arguments: { id: "blackout:outage:tn:2026-10-30T20" } }));
  assert.equal(item.space_weather_in_its_hours.basis, "observed");
  const whole = body(await c.callTool({ name: "get_item", arguments: { id: "blackout:outage:tn:2026-10-30T20", detail: "full" } }));
  assert.deepEqual(item.space_weather_in_its_hours, whole.item.properties.cop_swx);
  const other = body(await c.callTool({ name: "search_items", arguments: { program: ["vigil"], limit: 1 } })).items[0];
  assert.equal(body(await c.callTool({ name: "get_item", arguments: { id: other.id } })).space_weather_in_its_hours, null);
  const health = JSON.parse((await c.readResource({ uri: "cop://status/source-health" })).contents[0].text);
  assert.equal(health.space_weather.state, "current");

  const { tools } = await c.listTools();
  const described = Object.fromEntries(tools.map((t) => [t.name, t.description]));
  assert.match(described.suite_status, /space_weather.*a forecast.*no current reading/);
  assert.match(described.get_item, /space_weather_in_its_hours.*never its cause/);
  assert.match(status.space_weather.rule, /never given as the item's cause/);
  for (const text of [(await c.readResource({ uri: "cop://guide/voice-rule" })).contents[0].text]) {
    assert.match(text, /collected once for the suite by Noisefloor from NOAA SWPC, the ICAO space weather centres and ESA/);
    assert.match(text, /NOAA's classification: quote it as NOAA's/);
    assert.match(text, /A forecast is called a forecast/);
    assert.match(text, /never present it as the item's cause/);
    assert.match(text, /never report it as quiet/);
  }
  await c.close();
});

test("a snapshot with no space weather status answers \"no current reading\", not an error and not quiet", async () => {
  const base = makeData(diskAssets(dir));
  const { space_weather: _dropped, ...older } = await base.programs();
  const h = makeHandler({ ...base, programs: async () => older }, clock);
  const transport = new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), {
    fetch: (url, init) => h.fetch(new Request(url, init)),
  });
  const c = new Client({ name: "cop-test", version: "0" });
  await c.connect(transport);
  const status = body(await c.callTool({ name: "suite_status", arguments: {} }));
  assert.deepEqual([status.space_weather.state, status.space_weather.reading], ["none", "no current reading"]);
  assert.match(status.space_weather.why, /carries no space weather status/);
  assert.equal(status.space_weather.noaa_scales_now, undefined);
  assert.ok(status.programs.length > 0, "the rest of the status stands");
  const gap = status.data_gaps.find((g) => g.domain === "space_weather");
  assert.equal(gap.state, "absent");
  assert.match(gap.note, /never a reading of quiet/);
  const search = body(await c.callTool({ name: "search_items", arguments: { limit: 1 } }));
  assert.ok(!search.data_gaps.some((g) => g.domain === "space_weather"), "only the tool that carries it names the gap");
  await c.close();
  // The same reading asked for four hours later is too old to give as current: a stale gap, with its time.
  const late = makeHandler(base, () => NOW + 4 * 3600 * 1000);
  const c2 = new Client({ name: "cop-test", version: "0" });
  await c2.connect(new StreamableHTTPClientTransport(new URL("https://cop.test/mcp"), {
    fetch: (url, init) => late.fetch(new Request(url, init)),
  }));
  const aged = body(await c2.callTool({ name: "suite_status", arguments: {} }));
  assert.equal(aged.space_weather.state, "none");
  assert.deepEqual(aged.data_gaps.filter((g) => g.domain === "space_weather").map((g) => [g.state, g.data_as_of]),
    [["stale", "2026-10-31T20:10:00Z"]]);
  await c2.close();
});
