# Changes to COP's MCP server

The version is `VERSION` in `mcp/server.js`, which the server gives in `initialize`. A version goes up when a tool's
input, its result or the instructions change. The data behind the tools is rebuilt about every two hours and has its
own time, `as_of`, in every result.

## 0.2.0, 28 December 2026

Fixes, from using the server with a model:

- **Search matches words.** `search_items` looked for `text` as one unbroken string, so "Strait of Hormuz attack" found
  nothing beside "Attack, Strait of Hormuz". Every word must now be present, in any order, without regard to case,
  accents or a plural s. When nothing has them all, the result says which words were found and lists the closest items.
- **A country search sees reports at sea.** Reports such as UKMTO's name no country, so a search by country left them
  out without a word. An item with a place and no country now carries `near_countries`, the countries with land within
  200 km. A country search includes it, counts it apart and says that nearness is only a distance.
- **An old part of a fresh program is named.** A program is judged by its newest item, so weekly port counts five weeks
  old sat behind "fresh". `suite_status` now reads "partly stale" with the parts and their dates, and `data_gaps` names
  a part when a result rests on it.
- **`direction` explains a word that lags its layers.** A new word is published once two days in a row read it, so a
  place could read Steady beside a layer marked up. `word_note` now says what today reads and why the word has not
  changed.
- **A forecast past its date is marked overdue** in `list_forecasts`, with the days since, and so is the next check in
  `direction`.

Size:

- **Results are brief by default.** `detail: "full"` gives everything the tools gave before. On the snapshot of 28
  December, a week of the Gulf's history went from 97,741 characters to 12,791, all outages from 48,134 to 9,375 and
  `suite_status` from 45,987 to 6,202. A test holds default results under 16,000 characters.
- **The instructions are under 4,096 characters**, the length Claude Code keeps, down from 17,686. A rule about one kind
  of item now travels with it as `how_to_read`, and the resource `cop://guide/program-rules` holds them all.
- Long credit lines become the program's name and the address of the full line. `suite_status` with a `program` gives
  that program's credits, sources and schedule in full.

Undertow's publishers now include Anthropic, whose threat reports it reads.

Added: `get_item` returns a `cite` block (id, link, date, publishers), `upcoming_events` takes `limit`, and an item with
no page of its own gives its program's site as `link`.

## 0.1.0, November and December 2026

The first public version: thirteen read-only tools, four prompts and three resources.
