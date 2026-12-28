# COP

The Intelligence Company's common operational picture: every program's latest findings on one map, at
https://cop.theintelligence.company.

Copyright © 2026 Thomas Brummer, The Intelligence Company. COP's code is licensed under the GNU Affero General
Public License v3.0 (`LICENSE`). Third-party files keep their own licences, and the data shown on the site keeps its
sources' terms; both are listed in `NOTICE`.

**For AI agents:** COP's MCP server is at https://cop.theintelligence.company/mcp (read-only, public, no sign-in;
MCP protocol 2026-07-28 and 2025-era clients). In Claude Code:
`claude mcp add --transport http cop https://cop.theintelligence.company/mcp`. Thirteen tools: `suite_status`,
`search_items`, `get_item`, `top_picks`, `outage_triage`, `list_forecasts`, `forecast_record`, `upcoming_events`,
`three_signal`, `direction`, `lane_record`, `history`, `named_join` (a named join by its id from `config/joins.json`; `three_signal` and `outage_triage` stay as its aliases).
Every tool result carries `data_gaps`, naming any program that is stale or absent and any COP file that was not built,
so a missing domain is never read as "nothing found". Four prompts (`weekly_gulf_call`, `outage_check`, `place_brief`,
`what_changed_today`) and three resources (the voice rule, a glossary, live source health).

**Access is keyless:** no API key, account, OAuth or sign-in, for the MCP server or the JSON files behind it. Those
files are described in OpenAPI 3.1 at https://cop.theintelligence.company/openapi.json.

## Run your own copy

One command rebuilds the site from the programs' public feeds, with no key or account (Python 3.12+; standard library):

```
python tools/selfhost.py
python tools/serve.py
```

Then open http://127.0.0.1:5071. `selfhost.py` runs the build's own tools in the build's order: the snapshot of every
program's feed, the files for the MCP server, outage triage, the four-signal join, the Red River view, COP's memory and
the direction of concern, the feeds and the place pages, then the join check. The joins that compare today with earlier
days read COP's public release assets (about 50 MB: this month's and last month's daily snapshots, the memory and the
history set). `--feeds-only` downloads none of them and leaves those joins out; their pages then say so. `--dry-run`
lists the steps. The private archive, the release uploads, the hash-chained logs and the deploy stay with the hosted
build.

The MCP server runs under Cloudflare's Pages runtime: `npm ci --ignore-scripts`, then
`npx --yes wrangler@4.151.3 pages dev --port 8788 --ip 127.0.0.1 --compatibility-date 2026-10-26` serves the site and
`/mcp` together on port 8788.

## AI assistance

The Intelligence Company builds and maintains this repository with AI coding agents (Anthropic's Claude Code).
Automated tests run on each pull request.
