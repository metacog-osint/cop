// Every page's brand link must have an accessible name that contains its visible text (WCAG 2.5.3, axe label-content-name-mismatch).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../site/", import.meta.url);
const pages = readdirSync(dir).filter((f) => f.endsWith(".html"));

test("each page's brand link name contains its visible text", () => {
  let seen = 0;
  for (const f of pages) {
    const html = readFileSync(new URL(f, dir), "utf-8");
    const m = html.match(/<a class="brand"[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/a>/);
    if (!m) continue;
    seen++;
    const visible = m[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    assert.ok(m[1].toLowerCase().includes(visible), `${f}: "${m[1]}" does not contain "${visible}"`);
  }
  assert.ok(seen >= 8, `expected at least 8 pages with a brand link, found ${seen}`);
});
