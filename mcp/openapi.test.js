// site/openapi.json against the files COP's build writes: every path is a real file (or is marked optional), every
// file the MCP server reads is described, and each schema's required keys are in the file built from the fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PATHS } from "./data.js";
import { ROOT, fixtureData } from "./testkit.js";

const read = (...parts) => readFileSync(path.join(ROOT, ...parts), "utf8").replace(/\r\n/g, "\n");

const spec = JSON.parse(readFileSync(path.join(ROOT, "site", "openapi.json"), "utf8"));
const dir = fixtureData();

const schemaOf = (op) => {
  const content = op.get.responses["200"].content;
  const first = Object.values(content)[0].schema;
  return first.$ref ? spec.components.schemas[first.$ref.split("/").pop()] : first;
};

test("the description is OpenAPI 3.1, keyless, and served from COP's own address", () => {
  assert.match(spec.openapi, /^3\.1\./);
  assert.deepEqual(spec.security, []);
  assert.equal(spec.components.securitySchemes, undefined);
  assert.equal(spec.servers[0].url, "https://cop.theintelligence.company");
  assert.match(spec.info.description, /No key, account or sign-in/);
});

test("every file the MCP server reads is described", () => {
  for (const p of Object.values(PATHS)) assert.ok(spec.paths[p], `${p} is missing from site/openapi.json`);
  assert.ok(spec.paths["/data/agent/items/{shard}.json"]);
  assert.ok(spec.paths["/data/history/place/{place}/{week}.json"]);
});

test("each described file is built, or marked optional, and carries the schema's required keys", () => {
  for (const [p, op] of Object.entries(spec.paths)) {
    const concrete = p.replace("{shard}", "00");
    if (concrete.includes("{")) continue; // history weeks: not built from the fixtures
    const file = path.join(dir, concrete.replace(/^\/data\//, ""));
    if (!existsSync(file)) {
      assert.equal(op["x-cop-optional"], true, `${p} is not built from the fixtures and not marked optional`);
      continue;
    }
    const doc = JSON.parse(readFileSync(file, "utf8"));
    for (const key of schemaOf(op).required || []) assert.ok(key in doc, `${p}: required key ${key} is not in the file`);
  }
});

test("the enums match the code that writes them", () => {
  const dirPy = read("tools", "direction.py");
  const block = dirPy.match(/^WORDS = \{([\s\S]*?)\}/m)[1];
  const words = [...block.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...spec.components.schemas.DirectionPlace.properties.word.enum].sort(), words);
  const snapPy = read("tools", "snapshot.py");
  const fn = snapPy.match(/def state_for[\s\S]*?\n\n/)[0];
  const states = [...new Set([...fn.matchAll(/return "([a-z]+)"/g)].map((m) => m[1]))].sort();
  assert.deepEqual([...spec.components.schemas.Health.properties.programs.items.properties.state.enum].sort(), states);
});

test("the files are readable from other origins", () => {
  const headers = read("site", "_headers");
  for (const block of ["/data/*", "/openapi.json"]) {
    const at = headers.indexOf(`\n${block}\n`);
    assert.ok(at >= 0, block);
    const rest = headers.slice(at + block.length + 2);
    const body = rest.slice(0, rest.search(/\n\S|$/));
    assert.match(body, /Access-Control-Allow-Origin: \*/, block);
  }
  // Pages joins a header set twice with a comma ("*, *"), which browsers refuse: one rule per path.
  assert.equal((headers.match(/^\/data\/history\/\*$/m) || []).length, 0);
});
