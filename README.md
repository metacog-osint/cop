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

## AI assistance

This repository is built with AI coding assistance (Anthropic's Claude Code). The Intelligence Company is responsible for everything published here.
