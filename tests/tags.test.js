// The page's framework tags (site/tags.js): plain words for each tag, the "Same topic in another layer" join under
// the MCP server's rules, its wording (a shared filing, never a link, cause or prediction) and the one-tag filter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tagLines, tagString, hasTag, tagChoices, sameTopic, SAME_TOPIC_MAX, SAME_TOPIC_NOTE, TAG_NOTE, TAG_LABEL }
  from "../site/tags.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../site/vendor/vocab/${f}`, import.meta.url), "utf-8"));
const VOCAB = { frameworks: read("frameworks.json"), infrastructure: read("infrastructure.json") };
const item = (id, program, tier, at, ncf, extra = {}) => ({ properties: { id, cop_program: program, tier, data_as_of: at,
  ncf, pmesii_pt: ["economic"], ie_aspect: ["physical"], ascope: ["areas"], cop_expired: false, ...extra } });

test("the card names each tag in plain words from the kit's vocab", () => {
  const lines = tagLines({ pmesii_pt: ["physical_environment", "political"], ie_aspect: ["informational"],
    ascope: ["people"], ncf: ["transport_by_vessel"] }, VOCAB);
  assert.deepEqual(lines.map((l) => l.name), ["Operational variables", "Information environment", "Civil considerations", "Topic"]);
  assert.deepEqual(lines[0].values.map((v) => v.name), ["Physical environment", "Political"]);
  assert.equal(lines[1].values[0].name, "Informational");
  assert.match(lines[1].values[0].note, /^Information itself/);
  assert.match(lines[2].values[0].name, /never individuals/);
  assert.equal(lines[3].values[0].name, VOCAB.infrastructure.ncf.transport_by_vessel.name);
  for (const l of lines) assert.ok(l.explain.length > 40, `${l.tag} is explained in place`);
  assert.match(TAG_NOTE, /not how serious it is/);
});

test("without the vocab the card still reads, from each tag's own key", () => {
  assert.equal(tagLines({ ncf: ["provide_pnt"] }, null)[0].values[0].name, "Provide pnt");
  assert.deepEqual(tagLines({ pmesii_pt: [] }, VOCAB), []);
});

test("same topic: other programs only, expired left out, warnings then anomalies then routine, newest first", () => {
  const me = item("me", "wake", "anomaly", "2026-12-02T00:00:00Z", ["transport_by_vessel"]).properties;
  const fs = [
    item("same-program", "wake", "warning", "2026-12-02T00:00:00Z", ["transport_by_vessel"]),
    item("expired", "cordon", "warning", "2026-12-02T00:00:00Z", ["transport_by_vessel"], { cop_expired: true }),
    item("other-topic", "cordon", "warning", "2026-12-02T00:00:00Z", ["provide_pnt"]),
    item("routine-new", "cordon", "routine", "2026-12-02T05:00:00Z", ["transport_by_vessel"]),
    item("anomaly-old", "noisefloor", "anomaly", "2026-11-30T00:00:00Z", ["transport_by_vessel", "provide_pnt"]),
    item("anomaly-new", "headwind", "anomaly", "2026-12-01T00:00:00Z", ["transport_by_vessel"]),
    item("warning", "vis", "warning", "2026-11-01T00:00:00Z", ["transport_by_vessel"]),
  ];
  const st = sameTopic(fs, me);
  assert.equal(st.matched, 4);
  assert.deepEqual(st.items.map((x) => x.f.properties.id), ["warning", "anomaly-new", "anomaly-old", "routine-new"]);
  assert.deepEqual(st.items[2].shared, ["transport_by_vessel"]);
  assert.equal(st.more, 0);
  assert.equal(sameTopic(fs, { ...me, ncf: [] }).matched, 0);
});

test("same topic lists at most ten and counts the rest", () => {
  const me = item("me", "wake", "anomaly", "2026-12-02T00:00:00Z", ["provide_pnt"]).properties;
  const fs = Array.from({ length: 13 }, (_, i) => item(`n${String(i).padStart(2, "0")}`, "noisefloor", "anomaly",
    `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`, ["provide_pnt"]));
  const st = sameTopic(fs, me);
  assert.equal(st.items.length, SAME_TOPIC_MAX);
  assert.equal(st.more, 3);
  assert.equal(st.items[0].f.properties.id, "n12");
});

test("same-topic wording is a shared filing, never a link, cause or prediction", () => {
  assert.match(SAME_TOPIC_NOTE, /does not mean the events are linked, that one caused the other, or that anything will follow/);
  const js = readFileSync(new URL("../site/cop.js", import.meta.url), "utf-8");
  assert.match(js, /Same topic in another layer/);
  for (const bad of [/[Rr]elated (items|findings)/, /[Ll]inked (items|findings)/, /[Cc]aused by/]) assert.doesNotMatch(js, bad);
  assert.equal(TAG_LABEL.ncf.name, "Topic");
});

test("one tag narrows the view, on the page and on the map's flat copy", () => {
  const p = item("x", "wake", "anomaly", "2026-12-02T00:00:00Z", ["provide_pnt"]).properties;
  p.cop_tags = tagString(p);
  assert.equal(p.cop_tags, ",pmesii_pt:economic,ie_aspect:physical,ascope:areas,ncf:provide_pnt,");
  assert.ok(hasTag(p, null));
  assert.ok(hasTag(p, "ncf:provide_pnt"));
  assert.ok(!hasTag(p, "ncf:provide"));        // whole keys only
  assert.ok(!hasTag(p, "pmesii_pt:political"));
  const js = readFileSync(new URL("../site/cop.js", import.meta.url), "utf-8");
  assert.match(js, /\["in", `,\$\{state\.tag\},`, \["coalesce", \["get", "cop_tags"\], ""\]\]/);
  assert.match(js, /"cop_expired", "cop_tags"\]/);
});

test("filter choices follow the vocab's order and count each item once", () => {
  const fs = [item("a", "wake", "routine", "", ["transport_by_vessel"], { pmesii_pt: ["political", "economic", "economic"] }),
    item("b", "cordon", "routine", "", [], { pmesii_pt: ["economic"] })];
  const g = tagChoices(fs, VOCAB);
  assert.deepEqual(g.map((x) => x.tag), ["pmesii_pt", "ie_aspect", "ascope", "ncf"]);
  assert.deepEqual(g[0].values.map((v) => [v.value, v.count]), [["political", 1], ["economic", 2]]);
});

test("the page keeps its CSP: no inline style or script in what this adds", () => {
  const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf-8");
  assert.match(html, /<select id="tag-filter"><\/select>/);
  const js = readFileSync(new URL("../site/tags.js", import.meta.url), "utf-8");
  assert.doesNotMatch(js, /innerHTML|\.style\b|document\./);
});
