# Changes to COP's MCP server

The version is `VERSION` in `mcp/server.js`, which the server gives in `initialize`. A version goes up when a tool's
input, its result or the instructions change. The data behind the tools is rebuilt about every two hours and has its
own time, `as_of`, in every result.

## 0.5.1, 30 December 2026

- **`claim_evidence` says when it left matches out.** When every matching item was outside the dates, a forecast or expired,
  the result said that no current item shares the claim's words, place or subject. It now gives the number of matching items
  it left out and the reason for each group. The note of each layer does the same, and the layer's `result` is then
  `matches left out`. `left_out` counted these items correctly before and has not changed.

## 0.5.0, 30 December 2026

- **`show_map` draws a search on a map inside the chat.** It takes the filters of `search_items` and lists 25 items by
  default and 100 at most. An assistant that supports MCP Apps shows them on a world map, with a shape and a colour for
  each program. A mark opens to the item's date, its stale or expired mark and its link. Items at one point share a mark
  with a count, and items with no place are listed under the map and counted. `matched_with_place` counts the matches that
  have a point, whether or not they are listed. `search_items` gives what it gave before and draws nothing.
- **A mark is left out where it would mislead.** An item over an area more than 20 degrees across has its point in the
  middle, which can be a place that the item is not about. A search around a point also finds items whose area reaches
  into the circle from a point outside it. Both are listed under the map, counted in `not_drawn`, and carry the reason. For
  a search around a point, the map opens on the circle searched.
- **The same call answers in an assistant that shows no map.** The result holds every item listed, in the same rows as
  `search_items`, and its note says that a map may not have been shown.
- **The page loads nothing from outside.** It is the resource `ui://cop/map.html`, one document with its own script, style
  and land outline, and its content policy names no domain. It shows an item's words only as text and opens only `http` and
  `https` links, through the assistant.
- The instructions name `show_map` for a person who asks for a map.

## 0.4.0, 29 December 2026

- **`claim_evidence` gives what bears on a claim.** It takes a claim as a sentence, with an optional country and dates. It
  lists the current items that share the claim's words, place or subject, each with its date, publishers, link and the
  reason it is listed. Then it names each layer that watches the subject, and says whether the layer found nothing, is
  stale or could not see the place. It gives no verdict, score or probability, and it says that sharing words with a claim
  is not support for it.
- **`check_forecasts` lets a reader check Verdict's record.** It gives every resolved forecast with its probability,
  outcome, evidence and weight, works out the Brier score again beside the published one, and scores the reader's own
  outcomes. It also holds a test of whether the record could be luck: the probabilities are shuffled over the questions
  2,000 times. The method was fixed on this date with 8 independent forecasts resolved, and it was run on made-up records
  only. The result is withheld until 30 have resolved.
- **`search` reads Russia, France and the United Kingdom again.** It took their names for retired or reserved country
  codes (SU, FX, UK) and found nothing for them. Timor-Leste had the same fault. `country_summary`
  now refuses such a code.
- **The first `search` of a new copy of the server is faster.** It built the list of country names one at a time.

## 0.3.0, 29 December 2026

- **One call sums up a country.** `country_summary` gives how many current items each program has for the country and
  lists the notable ones, starting with those whose own record says they changed in the last 7 days. It adds how each
  layer moved where the direction board covers the country, COP's reading of any outage there, the programs that have
  nothing, and what could not be read or seen. It gives no score and no cause. The prompt `place_brief` now starts with
  it for a country.
- **`search` and `fetch` give the same items as documents.** They have the names, inputs and results that OpenAI's guide
  asks of a server for ChatGPT's deep research and company knowledge. That shape has no room for notes, so each title
  carries the program, the date of the data and any stale or expired mark. The text of a document starts with its date and
  the rule for reading it. A search in which no item has every word ends with a result that says so. A country or a US state named in the
  query limits the search to it, a sea or region such as the Gulf of Guinea is looked for by its whole name, and a bare
  "Georgia" is searched as the country and as the state, with each title saying which.
- **`suite_status` with a program says how late each source usually is.** `usual_delay` gives the median delay and the one
  that nine items in ten were within, measured from COP's ledger over the last 30 closed days. Items that were there before
  COP began to read a source are counted apart. A source with fewer than 20 items has no figure, and the result says so when
  an item's date is only the time that its program read it. `get_item` gives the line for the item's own source. The figures
  are in `/data/history/delays.json`, which is rebuilt once a day.
- **Every tool publishes an `outputSchema`**, which its brief and full results both satisfy. A schema names only the keys
  that are always there. Together the schemas add about 9,000 characters to the list of tools.

## 0.2.3, 29 December 2026

- **A travel or airspace notice says what changed.** `search_items` gave the notice's text and date, so a level that was
  raised that day looked the same as one that has stood for years. The row now carries `change` (new, raised or lowered
  from which level, a rule added or removed, or only the text updated) and `changed_at`. A notice with no change on
  record in the last 30 days carries neither, and `how_to_read` says so.
- **A search that finds no GPS interference says why that proves little.** Noisefloor sees interference only through the
  aircraft it hears. `gps_note` says so, and names the country when Noisefloor had no aircraft data, or little, over it.
  Until now only `direction` did.
- **A search finds a kind of item by its ordinary name.** The title of a satellite operator's item gives the operator
  and its traffic and never says "satellite", so "satellite internet" found nothing. `text` now also looks in the name
  of the item's kind, such as travel advice, wildfire or internet outage.
- **Satellite operators' traffic has a rule of its own** in `how_to_read`: it is not an outage, and one operator's item
  says nothing of the others.
- **The server limits how fast requests may come**, from one caller and from all callers together. A request over the
  limit gets HTTP 429 with a retry time and a message that nothing was looked up, so it is never an answer of "no data".
  A batch counts every call in it, and a body over 64 KB is refused. The limits are approximate, because each running
  copy of the server keeps its own count. Network addresses are held in memory only.

## 0.2.2, 29 December 2026

- **Launch's calls have a rule.** Launch now publishes its own forecasts about closures that no launch schedule explains:
  the chance that no launch flies, and the likeliest vehicle if one does. `how_to_read` says how to quote them, and the
  instructions name Launch among the sources of a probability.
- **The glossary's entry for `kind` lists Launch's calls** beside Vis's forecasts.

## 0.2.1, 28 December 2026

- **A volcano alert gives the date its level changed.** The title of a USGS volcano item says "raised from Advisory" for
  as long as the level holds, and its date is the date of the latest notice, which can be years later. The row now
  carries `level_changed_at`, and `how_to_read` says which date is which.
- **A search that matches only expired items gives the newest one.** `search_items` counted them and gave none.
  `newest_expired` now holds the last reading with its date, marked expired.
- **`direction` says where GPS coverage is missing.** The GPS layer read "None" for a place with no aircraft data.
  It now reads `blind` when Noisefloor had no aircraft data there, and `partly_blind` when it had none, or little, over
  part of the place. A layer with events keeps its reading and names the gap in `coverage`. The place's word does not
  change.
- **`direction` and `three_signal` use one name for notices**, "Security notices", and `notices_note` says what each
  of them counts and over which days.
- **The server has an icon** in its server information and in `server.json`, and the page
  [Use COP with an AI assistant](https://cop.theintelligence.company/assistant.html) says how to connect.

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
