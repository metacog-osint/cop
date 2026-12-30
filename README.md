# COP

COP puts the latest findings of The Intelligence Company's public monitoring programs on one map, from GPS interference
and internet outages to conflict news, shipping and natural hazards, and lets an AI assistant query them.

[![Today's card from COP: a map with numbered picks and a list of what each one found](https://cop.theintelligence.company/data/card.png)](https://cop.theintelligence.company/)

**See it live:** https://cop.theintelligence.company/

**Connect Claude Code to it:**

```
claude mcp add --transport http cop https://cop.theintelligence.company/mcp
```

No API key, account or sign-in is needed, for the map, the MCP server or the JSON files behind them.

## What you can ask

- What is the most recent reported attack on a ship in the Strait of Hormuz, and who reported it?
- Which countries have an internet outage now, and what else was going on there at that hour?
- Is Wake's shipping data up to date?
- How have Verdict's forecasts scored so far?

Every answer can be traced: each item has an id, a link, a date and its publishers. The tools also say what they do not
know. A result names any program whose data is old or missing, and it gives no cause or culprit that the source does not
give.

## The MCP server

The server is at https://cop.theintelligence.company/mcp. It is read-only, it calls no AI model, and it works with
clients of MCP protocol 2026-07-28 and of the 2025 versions. Results are brief by default, and `detail: "full"` gives
every field. Every tool publishes the shape of its result as an `outputSchema`.

| Tool | What it gives |
|---|---|
| `search_items`, `get_item` | Items by word, country, program or date, and one item in full with its sources |
| `show_map` | The same search drawn on a world map inside the chat, in assistants that support MCP Apps |
| `country_summary` | One country in one call: how many items each program has, what changed first, and what could not be read |
| `search`, `fetch` | The same items as documents to cite, in the shape that OpenAI's guide asks of a server for ChatGPT |
| `top_picks` | The day's strongest measured anomalies, at most five |
| `suite_status` | How fresh each program's data is, which parts are old and, for one program, how late each source usually is |
| `direction` | Where each layer moved in the last 7 days against the 14 before |
| `outage_triage` | What hazards, notices and press attention show around each internet outage |
| `three_signal` | GPS interference, notices, outages and press reports side by side for the Gulf |
| `named_join` | Any of COP's published joins, by its id in `config/joins.json` |
| `history` | What every layer showed for one place over a range of days |
| `claim_evidence` | The items that bear on a claim, and what each layer could see, with no verdict |
| `list_forecasts`, `forecast_record` | Verdict's public forecasts and their scores |
| `check_forecasts` | Every settled forecast, the score worked out again, and your score if you disagree |
| `upcoming_events` | Dated events ahead, such as launches, predicted reentries and rule dates |
| `lane_record` | How each kind of item has behaved since its logging began |

There are also four prompts (`weekly_gulf_call`, `outage_check`, `place_brief` and `what_changed_today`) and four
resources (the voice rule, a glossary, the rules for each program's items, and live source health). A fifth resource,
`ui://cop/map.html`, is the page that `show_map` draws. It holds its own script, style and land outline and loads nothing
from outside. Its source is [`mcp/map-view.html`](mcp/map-view.html), and `python tools/map_view.py --write` builds it.

[`mcp/CHANGELOG.md`](mcp/CHANGELOG.md) lists what changed in each version. [`evals/mcp`](evals/mcp/README.md) holds
the questions the server is tested on, the grading rubric and the results, failures included. The JSON files are
described in OpenAPI 3.1 at https://cop.theintelligence.company/openapi.json.

## How the findings are checked

- **Outage check.** COP replayed its outage check on internet shutdowns that Access Now documented in 2025. In the run
  with all three layers, 25 of 157 shutdowns (15.9%) read "natural", against 5.8% of ordinary days in the same countries.
  India has 23 of those 25. Without India the figures are 2.1% and 1.7%. Most shutdowns read "open", so the check does
  not detect shutdowns. [Method and full table](https://cop.theintelligence.company/scoring#triage).
- **GPS interference.** These items come from Noisefloor, which compares itself with [GPSJam](https://gpsjam.org/), a map
  made from other receiver networks. From 1 October 2025 to 27 December 2026 it found 72% of the area-days that GPSJam
  shows at jamming scale, where it had enough aircraft to judge. Its hit rate has been under its 70% pass mark in every
  month since August 2026. GPSJam did not show 16.5% of the area-days that Noisefloor reported. These figures were read
  on 29 December 2026. [Latest figures](https://noisefloor.theintelligence.company/validation#agreement).
- **Direction of concern.** [Verdict](https://verdict.theintelligence.company/) scores the words that say an area moved,
  and COP repeats its counts on the [scoring page](https://cop.theintelligence.company/scoring#lanes).
- **Faults and corrections.** The [status page](https://theintelligence.company/status/) shows how fresh each program is,
  and the [corrections page](https://theintelligence.company/corrections/) lists published statements that were wrong.

The `freshness alarm` workflow fails when data anywhere in the suite is late or missing. Its red runs are alerts about
data, and the `tests` workflow reports on the code.

## Run your own copy

One command rebuilds the site from the programs' public feeds, with no key or account (Python 3.12+; standard library):

```
python tools/selfhost.py
python tools/serve.py
```

Then open http://127.0.0.1:5071. `selfhost.py` runs the build's own tools in the build's order: the snapshot of every
program's feed, the files for the MCP server, outage triage, the four-signal join, COP's memory and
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

## Licence

Copyright © 2026 Thomas Brummer, The Intelligence Company. COP's code is licensed under the GNU Affero General
Public License v3.0 (`LICENSE`). Third-party files keep their own licences, and the data shown on the site keeps its
sources' terms; both are listed in `NOTICE`.
