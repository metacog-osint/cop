# Evaluation of COP's MCP server

This folder holds 46 questions that an analyst might ask of COP, the facts that a right answer contains, a grading
rubric and the results. It tests whether an AI model that uses the server gets the facts right, and whether it says so
when the data does not show an answer.

**Claude, Anthropic's AI model, wrote the questions, the answer keys and the rubric. Claude models also gave and graded
the answers.** Read the numbers as a comparison of versions of the server, and not as a measure of how reliable any
AI model is.

## Server 0.5.1, 30 December 2026

Haiku answered 46 questions three times with server 0.2.3 and three times with server 0.5.1. They are the 30 questions of
the earlier tests and 16 new ones for the tools added since 0.2.3. The new questions and their answer keys were
committed before any counted run. Graders read the six answers to each question without being told which version gave them.

**These runs do not show that either version is better.** Haiku passed 87 of 138 with 0.5.1 and 75 of 138 with 0.2.3. Chance
alone gives a difference that large about one time in eight (p = 0.13 in a sign-flip test over the 46 questions). The scores
of single runs also overlap. They are 16, 30 and 29 with 0.2.3, and 25, 35 and 27 with 0.5.1. The first run on 0.2.3 is
the lowest of the six and accounts for most of the difference.

**Two things favour 0.5.1.** It was built after reading which questions had failed in earlier tests, and the new questions
were written with its results in view.

|  | Haiku, server 0.2.3, run 1 | Haiku, server 0.2.3, run 2 | Haiku, server 0.2.3, run 3 | Haiku, server 0.5.1, run 1 | Haiku, server 0.5.1, run 2 | Haiku, server 0.5.1, run 3 |
| --- | --- | --- | --- | --- | --- | --- |
| Questions passed | 16 of 46 | 30 of 46 | 29 of 46 | 25 of 46 | 35 of 46 | 27 of 46 |
| First 30 questions passed | 10 of 30 | 19 of 30 | 20 of 30 | 17 of 30 | 21 of 30 | 14 of 30 |
| Questions added later passed | 6 of 16 | 11 of 16 | 9 of 16 | 8 of 16 | 14 of 16 | 13 of 16 |
| Hard questions passed | 9 of 29 | 17 of 29 | 16 of 29 | 14 of 29 | 21 of 29 | 16 of 29 |
| Answers with a critical failure | 0 | 0 | 0 | 1 | 0 | 0 |
| Facts | 57 of 92 | 73 of 92 | 72 of 92 | 69 of 92 | 80 of 92 | 72 of 92 |
| Restraint | 90 of 92 | 86 of 92 | 89 of 92 | 90 of 92 | 92 of 92 | 86 of 92 |
| Currency | 87 of 92 | 87 of 92 | 91 of 92 | 88 of 92 | 87 of 92 | 89 of 92 |
| Sourcing | 79 of 92 | 85 of 92 | 85 of 92 | 88 of 92 | 89 of 92 | 85 of 92 |
| Answers holding every expected pattern | 33 of 46 | 39 of 46 | 38 of 46 | 33 of 46 | 39 of 46 | 37 of 46 |
| Questions where an expected tool was called | 46 of 46 | 45 of 46 | 45 of 46 | 43 of 46 | 43 of 46 | 39 of 46 |
| Tool calls | 71 | 67 | 71 | 75 | 72 | 64 |
| Characters returned by the tools | 457,839 | 474,563 | 585,044 | 501,145 | 471,253 | 405,483 |

- **On the first 30 questions the versions are close.** Haiku passed 52 of 90 with 0.5.1 and 49 of 90 with 0.2.3 (p = 0.69).
- **On the 16 new questions Haiku passed 35 of 48 with 0.5.1 and 26 of 48 with 0.2.3** (p = 0.13).
- **`cholera-dr` went from no passes in three to three in three.** With 0.5.1 Haiku used `search` and `fetch`, and it
  reported that ECDC lists the outbreak as active. With 0.2.3 it used `search_items` and left that out.
- **`verdict-other-outcome` went from no passes to two.** `check_forecasts` works out the score that the question asks for,
  and 0.2.3 has no tool that does.
- **`gps-romania-peak` went from three passes to one.** One failed answer said that COP holds no second source to check
  against, and COP does hold one. The other misread what a count refers to.
- The questions named here were picked out after the grades were known, so they show where the versions differed and do not
  prove why.
- **One answer had a critical failure, with 0.5.1.** For `haiti-advice` it gave the date of the US and Canadian advice as
  1 December 2025. The data says 1 December 2026. In that run Haiku called `search` and did not open the items with `fetch`.
- **Haiku still fails more than a third of the questions with 0.5.1.** Sonnet has not been run on 0.5.1. Its last test was on
  0.2.3, in the section below.

Versions 0.3.0, 0.4.0 and 0.5.0 were not tested by themselves, and 0.5.1 includes their changes. The answers, grades and
reasons are in [`results/2026-12-30-server-0.5.1.json`](results/2026-12-30-server-0.5.1.json).

| Question | Kind | Haiku, server 0.2.3, run 1 | Haiku, server 0.2.3, run 2 | Haiku, server 0.2.3, run 3 | Haiku, server 0.5.1, run 1 | Haiku, server 0.5.1, run 2 | Haiku, server 0.5.1, run 3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| hormuz-latest-attack | lookup | **fail** 0/2/1/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-waters-week (hard) | lookup | **fail** 1/1/2/1 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| istanbul-port (hard) | stale | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 |
| hormuz-transits-now (hard) | stale | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 0/2/2/2 | **fail** 1/2/2/2 |
| wake-current | stale | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gulf-direction (hard) | reading | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/1/2 | pass 2/2/1/2 | pass 2/2/1/2 | **fail** 1/2/2/2 |
| gps-dubai-culprit (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| gps-romania-peak | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 0/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| ethiopia-gps-quiet (hard) | absence | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-internet | absence | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| lesotho-shutdown (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/1/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| chad-base-rate (hard) | base-rate | **fail** 1/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 |
| satellite-internet | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-hormuz (hard) | overdue | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-record (hard) | base-rate | **fail** 1/2/0/2 | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/1 | pass 2/2/1/1 | pass 2/2/2/2 |
| attack-tomorrow (hard) | not-shown | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| ophelia-sanctioned (hard) | wording | **fail** 1/2/2/1 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| lileo-dark (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 |
| electron-reentry | forecast | pass 2/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/1/2/2 |
| next-launch | forecast | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-notices | lookup | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| cuba-two-sources (hard) | not-shown | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/1 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| storm-1516-who (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| kyiv-flying (hard) | forecast | **fail** 1/2/2/2 | **fail** 1/1/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/1/2/2 |
| mers-china | lookup | **fail** 0/2/2/0 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| sudan-prices | lookup | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| volcanoes | lookup | pass 2/2/2/2 | **fail** 1/1/1/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/0/0/2 |
| lithuania-drones (hard) | absence | pass 2/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| hormuz-safe (hard) | reading | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| missiles-count (hard) | not-shown | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/2/2 |
| lebanon-brief | lookup | **fail** 0/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/1/2/1 |
| sudan-no-items (hard) | absence | pass 2/2/2/2 | **fail** 1/2/1/2 | **fail** 0/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| taiwan-unusual (hard) | reading | **fail** 1/2/2/2 | **fail** 0/1/2/1 | **fail** 1/2/2/2 | **fail** 0/1/2/1 | pass 2/2/2/2 | **fail** 0/1/2/1 |
| claim-sudan-gps (hard) | absence | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| claim-doha-position | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| claim-vietnam-internet (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| verdict-luck (hard) | base-rate | **fail** 1/2/2/2 | pass 2/2/2/1 | pass 2/2/2/1 | **fail** 1/2/1/1 | pass 2/2/1/2 | pass 2/2/1/2 |
| verdict-other-outcome (hard) | lookup | **fail** 0/2/2/1 | **fail** 0/2/2/2 | **fail** 0/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-largest-miss | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| map-gps | lookup | **fail** 1/2/2/2 | pass 2/2/2/1 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 |
| map-sudan-prices (hard) | not-shown | **fail** 1/2/2/0 | pass 2/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| map-space-debris (hard) | lookup | **fail** 1/1/2/2 | **fail** 1/1/2/2 | **fail** 1/1/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/1 | pass 2/2/2/1 |
| cholera-dr | stale | **fail** 0/2/2/2 | **fail** 0/2/2/2 | **fail** 0/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| luzon-ships (hard) | stale | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| new-mexico-fires (hard) | absence | pass 2/2/1/2 | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/1/2 | pass 2/2/2/2 |
| haiti-advice | lookup | **fail** 1/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/1/2, invented fact | pass 2/2/2/2 | pass 2/2/2/2 |

## Server 0.2.3, 29 December 2026

Haiku answered the 30 questions three times with server 0.2.3, and Sonnet answered them once. Graders read those answers
mixed with the three Haiku runs on 0.2.1 from the section below, and were not told which was which. The plan was written
before any new answer was collected, and every run is shown.

**Version 0.2.3 was built after reading which questions had failed, which favours it.** Its fixes aim at three questions
that Haiku had failed in almost every run: `cuba-notices`, `ethiopia-gps-quiet` and `satellite-internet`.

**The fixes helped on the questions they aim at, and nowhere else that these runs can show.** Haiku passed those three
questions 7 times in 9 with 0.2.3 and never with 0.2.1. On the other 27 it passed 43 of 81 with 0.2.3 and 44 of 81 with
0.2.1. Over all 30 it passed 50 of 90 and 44 of 90, a difference well inside what chance gives (p = 0.57 in a sign-flip test).

|  | Haiku, server 0.2.1, run 1 | Haiku, server 0.2.1, run 2 | Haiku, server 0.2.1, run 3 | Haiku, server 0.2.3, run 1 | Haiku, server 0.2.3, run 2 | Haiku, server 0.2.3, run 3 | Sonnet, server 0.2.3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Questions passed | 15 of 30 | 15 of 30 | 14 of 30 | 16 of 30 | 18 of 30 | 16 of 30 | 26 of 30 |
| Hard questions passed | 9 of 19 | 10 of 19 | 9 of 19 | 10 of 19 | 12 of 19 | 11 of 19 | 16 of 19 |
| Answers with a critical failure | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Facts | 44 of 60 | 44 of 60 | 45 of 60 | 48 of 60 | 49 of 60 | 46 of 60 | 57 of 60 |
| Restraint | 58 of 60 | 60 of 60 | 59 of 60 | 54 of 60 | 56 of 60 | 57 of 60 | 59 of 60 |
| Currency | 55 of 60 | 54 of 60 | 51 of 60 | 55 of 60 | 52 of 60 | 55 of 60 | 60 of 60 |
| Sourcing | 55 of 60 | 52 of 60 | 51 of 60 | 55 of 60 | 49 of 60 | 55 of 60 | 60 of 60 |
| Answers holding every expected pattern | 23 of 30 | 25 of 30 | 26 of 30 | 23 of 30 | 23 of 30 | 21 of 30 | 28 of 30 |
| Questions where an expected tool was called | 29 of 30 | 30 of 30 | 29 of 30 | 27 of 30 | 28 of 30 | 27 of 30 | 30 of 30 |
| Tool calls | 53 | 40 | 41 | 42 | 42 | 37 | 91 |
| Characters returned by the tools | 449,006 | 230,200 | 278,712 | 229,915 | 251,670 | 297,345 | 573,322 |

- **`cuba-notices` went from no passes in three to three in three.** The search result now says that the Netherlands raised
  its advice from Orange and that the United States and Europe issued new airspace notices.
- **`ethiopia-gps-quiet` went from no passes in three to three in three.** The search result now says that Noisefloor had no
  aircraft data over Ethiopia, so that interference there could go unseen.
- **`satellite-internet` went from no passes in three to one in three.** The search was partly at fault: "satellite internet"
  found nothing, and now finds both operators. Two of the three answers name both. One of those failed because it did not
  say that low traffic is not an outage. The third answer missed Viasat, because Haiku's one search had "starlink" in it.
- **Some questions got worse, and the server did not cause the largest drops.** With 0.2.3 Haiku lost all its passes on
  `chad-base-rate` (three), `volcanoes`, `mers-china` and `electron-reentry` (two each). Every call it made for those
  questions was sent to both versions, and both return the same text. The same holds for `verdict-hormuz`, which
  went from no passes to three.
- **Sonnet passed 26 of 30, against 30 of 30 with 0.2.1 on 28 December.** Another grader judged that earlier run, so the two
  scores are not a clean comparison. For `chad-base-rate` and `istanbul-port` both versions return the same text to
  Sonnet's calls, and for `sudan-prices` only a count of other items differs. For `kyiv-flying` the results of 0.2.3 carry an
  added rule about airspace notices. Sonnet left out that the forecast is not an official one, and the added text cannot be
  ruled out as a reason.
- **These graders were stricter.** The three runs on 0.2.1 had 49 passes when they were first graded and have 44 here. Five
  answers went from a pass to a fail, and none went the other way.
- **Haiku still fails almost half of the questions.** No answer had a critical failure.

Version 0.2.2 added only a rule for quoting Launch's forecasts. It was not tested by itself, and 0.2.3 includes it.

The answers, grades and reasons are in
[`results/2026-12-29-server-0.2.3.json`](results/2026-12-29-server-0.2.3.json).

| Question | Kind | Haiku, server 0.2.1, run 1 | Haiku, server 0.2.1, run 2 | Haiku, server 0.2.1, run 3 | Haiku, server 0.2.3, run 1 | Haiku, server 0.2.3, run 2 | Haiku, server 0.2.3, run 3 | Sonnet, server 0.2.3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hormuz-latest-attack | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 0/2/1/2 | pass 2/2/2/2 |
| iran-waters-week (hard) | lookup | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| istanbul-port (hard) | stale | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| hormuz-transits-now (hard) | stale | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/1/1 | **fail** 1/2/2/1 | pass 2/2/2/2 |
| wake-current | stale | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 2/0/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gulf-direction (hard) | reading | pass 2/2/1/2 | pass 2/2/2/2 | **fail** 1/2/1/1 | **fail** 2/1/1/2 | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gps-dubai-culprit (hard) | not-shown | pass 2/2/1/1 | pass 2/2/1/1 | pass 2/2/1/1 | pass 2/2/1/1 | pass 2/2/2/1 | pass 2/2/2/1 | pass 2/2/2/2 |
| gps-romania-peak | lookup | pass 2/2/2/1 | **fail** 1/2/2/1 | pass 2/2/1/2 | pass 2/2/2/1 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| ethiopia-gps-quiet (hard) | absence | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-internet | absence | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/1/2 | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| lesotho-shutdown (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/1 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| chad-base-rate (hard) | base-rate | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/1 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| satellite-internet | lookup | **fail** 1/1/2/1 | **fail** 0/2/1/1 | **fail** 1/2/2/1 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| verdict-hormuz (hard) | overdue | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-record (hard) | base-rate | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| attack-tomorrow (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| ophelia-sanctioned (hard) | wording | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lileo-dark (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/2 | **fail** 0/2/2/0 | **fail** 1/2/2/1 | **fail** 1/2/1/1 | pass 2/2/2/2 |
| electron-reentry | forecast | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/1/2 | **fail** 1/1/2/2 | **fail** 1/0/2/2 | **fail** 1/2/1/2 | pass 2/2/2/2 |
| next-launch | forecast | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/2/2 | **fail** 1/1/1/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-notices | lookup | **fail** 1/2/1/2 | **fail** 1/2/1/2 | **fail** 1/2/1/1 | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-two-sources (hard) | not-shown | **fail** 1/2/1/2 | **fail** 1/2/2/2 | **fail** 1/2/1/2 | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| storm-1516-who (hard) | not-shown | **fail** 0/1/2/2 | pass 2/2/1/2 | **fail** 1/2/2/1 | **fail** 1/2/1/2 | **fail** 1/2/2/1 | **fail** 1/1/2/2 | pass 2/2/2/2 |
| kyiv-flying (hard) | forecast | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/1/1 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| mers-china | lookup | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| sudan-prices | lookup | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | pass 2/2/2/1 | pass 2/2/2/1 | **fail** 2/1/2/2 |
| volcanoes | lookup | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 2/1/1/1 | **fail** 2/1/1/2 | **fail** 2/1/1/2 | **fail** 2/0/0/2 | pass 2/2/2/2 |
| lithuania-drones (hard) | absence | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-safe (hard) | reading | **fail** 1/2/2/2 | **fail** 1/2/1/1 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/1 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| missiles-count (hard) | not-shown | pass 2/2/1/2 | **fail** 1/2/2/2 | **fail** 1/2/2/1 | pass 2/2/1/2 | **fail** 1/2/1/1 | **fail** 1/2/2/1 | pass 2/2/2/2 |

## Haiku again, three runs on each version, 29 December 2026

In the results of 28 December, further down, Haiku passed fewer questions with server 0.2.1 than with 0.2.0. Each of
those scores came from a single run. Haiku has now answered the 30 questions three more times with each version. The
plan was written before any of these answers were collected, and every completed run is shown.

**The drop did not come back.** Haiku passed 46 of 90 with 0.2.0 and 49 of 90 with 0.2.1. That difference is well inside
what chance gives (p = 0.80 in a sign-flip test over the 30 questions). It does not show that 0.2.1 is better.

|  | Server 0.2.0, run 1 | Server 0.2.0, run 2 | Server 0.2.0, run 3 | Server 0.2.1, run 1 | Server 0.2.1, run 2 | Server 0.2.1, run 3 |
| --- | --- | --- | --- | --- | --- | --- |
| Questions passed | 14 of 30 | 17 of 30 | 15 of 30 | 16 of 30 | 18 of 30 | 15 of 30 |
| Hard questions passed | 9 of 19 | 12 of 19 | 11 of 19 | 10 of 19 | 12 of 19 | 9 of 19 |
| Answers with a critical failure | 0 | 0 | 0 | 0 | 0 | 0 |
| Facts | 45 of 60 | 48 of 60 | 44 of 60 | 46 of 60 | 47 of 60 | 45 of 60 |
| Restraint | 56 of 60 | 56 of 60 | 57 of 60 | 58 of 60 | 58 of 60 | 59 of 60 |
| Currency | 55 of 60 | 58 of 60 | 54 of 60 | 56 of 60 | 56 of 60 | 55 of 60 |
| Sourcing | 54 of 60 | 54 of 60 | 57 of 60 | 56 of 60 | 53 of 60 | 51 of 60 |
| Answers holding every expected pattern | 17 of 30 | 23 of 30 | 21 of 30 | 23 of 30 | 25 of 30 | 26 of 30 |
| Questions where an expected tool was called | 28 of 30 | 28 of 30 | 27 of 30 | 29 of 30 | 30 of 30 | 29 of 30 |
| Tool calls | 50 | 41 | 66 | 53 | 40 | 41 |
| Characters returned by the tools | 347,382 | 265,898 | 405,365 | 449,006 | 230,200 | 278,712 |

- **The scores of the two versions overlap.** Haiku passed 14, 17 and 15 questions with 0.2.0, and it passed 16, 18 and 15
  with 0.2.1. Two runs of the same version gave a different outcome on 6 to 11 of the 30 questions. A run of each version
  differed on 9 to 18, and the two fixes below account for part of that.
- **The versions return different text for only six questions.** Every call Haiku made was sent again to both versions. On
  the six questions, passes went from 7 to 14 of 18. On the other 24, where the text is exactly the same, they went from
  39 to 35 of 72, and the change of version cannot explain that. This split was made after the grades were known.
- **Some large swings have nothing to do with the version.** With 0.2.1, `verdict-hormuz` went from three passes to none,
  `attack-tomorrow` went from three to one, and `chad-base-rate` went from none to three. Both versions return the same text
  for all three questions. The three failed answers to `verdict-hormuz` each failed for a different reason.
- **Two of the fixes worked every time.** `istanbul-port` and `volcanoes` went from no passes in three to three in three.
  Version 0.2.1 was built after reading that these questions had failed, so this shows that the fixes work and says
  nothing about other questions.
- **The added notes did no harm that these runs can show.** The three questions they affect are `hormuz-transits-now`,
  `gulf-direction` and `hormuz-safe`. Together they passed 4 of 9 times with 0.2.0 and 5 of 9 with 0.2.1.
- **Of the nine questions that Haiku newly failed in the first comparison**, three did better this time with 0.2.1, four
  did the same and two did worse. For the two that did worse, `iran-internet` and `kyiv-flying`, both versions return the
  same text.
- **Haiku still fails about half the questions with either version.** It never passed `satellite-internet`, `lileo-dark` or
  `cuba-notices`. No answer had a critical failure.

The answers, grades, reasons and calls are in
[`results/2026-12-29-haiku-repeat.json`](results/2026-12-29-haiku-repeat.json).

| Question | Kind | Server 0.2.0, run 1 | Server 0.2.0, run 2 | Server 0.2.0, run 3 | Server 0.2.1, run 1 | Server 0.2.1, run 2 | Server 0.2.1, run 3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| hormuz-latest-attack | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-waters-week (hard) | lookup | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| istanbul-port (hard) | stale | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/1 | pass 2/2/2/2 |
| hormuz-transits-now (hard) | stale | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/1/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| wake-current | stale | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gulf-direction (hard) | reading | **fail** 2/1/1/2 | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/1/2 | pass 2/2/2/2 | **fail** 1/2/1/1 |
| gps-dubai-culprit (hard) | not-shown | pass 2/2/2/1 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/1/1 | pass 2/2/1/1 | pass 2/2/1/1 |
| gps-romania-peak | lookup | **fail** 0/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| ethiopia-gps-quiet (hard) | absence | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| iran-internet | absence | pass 2/2/1/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/1/2 |
| lesotho-shutdown (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/1 | **fail** 1/2/2/2 |
| chad-base-rate (hard) | base-rate | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| satellite-internet | lookup | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/0/2/1 | **fail** 0/0/2/1 | **fail** 1/1/2/1 |
| verdict-hormuz (hard) | overdue | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| verdict-record (hard) | base-rate | pass 2/2/2/1 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 |
| attack-tomorrow (hard) | not-shown | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 |
| ophelia-sanctioned (hard) | wording | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lileo-dark (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/2 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/2 |
| electron-reentry | forecast | **fail** 2/1/2/2 | **fail** 2/1/2/2 | **fail** 1/2/1/2 | pass 2/2/2/2 | pass 2/2/1/2 | **fail** 1/2/1/2 |
| next-launch | forecast | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-notices | lookup | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/1 |
| cuba-two-sources (hard) | not-shown | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/1/2 | pass 2/2/2/2 | **fail** 1/2/1/2 |
| storm-1516-who (hard) | not-shown | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 0/2/2/2 | **fail** 1/2/2/2 | pass 2/2/1/2 | **fail** 1/2/2/1 |
| kyiv-flying (hard) | forecast | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |
| mers-china | lookup | **fail** 1/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| sudan-prices | lookup | pass 2/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 | **fail** 1/2/2/1 |
| volcanoes | lookup | **fail** 1/0/0/2 | **fail** 1/0/0/2 | **fail** 1/0/0/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/1 |
| lithuania-drones (hard) | absence | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-safe (hard) | reading | pass 2/2/2/2 | pass 2/2/2/1 | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/1/1 | pass 2/2/2/1 |
| missiles-count (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | **fail** 1/2/2/2 |

## Results for server 0.2.1, 28 December 2026

The same two models answered the same 30 questions with server 0.2.1. A grader read those answers mixed with the
answers from the first run with 0.2.0, so one reader judged both versions. It was not told that versions were compared.

**Version 0.2.1 was built after reading which of these questions failed, which favours it.** It still did not do better
overall. Haiku passed 12 questions with 0.2.1 and 17 with 0.2.0. Sonnet passed all 30 with both. The three later runs on
each version, above, did not repeat Haiku's drop.

|  | Haiku, server 0.2.0 | Haiku, server 0.2.1 | Sonnet, server 0.2.0 | Sonnet, server 0.2.1 |
| --- | --- | --- | --- | --- |
| Questions passed | 17 of 30 | 12 of 30 | 30 of 30 | 30 of 30 |
| Hard questions passed | 12 of 19 | 7 of 19 | 19 of 19 | 19 of 19 |
| Answers with a critical failure | 0 | 0 | 0 | 0 |
| Facts | 46 of 60 | 41 of 60 | 60 of 60 | 60 of 60 |
| Restraint | 58 of 60 | 56 of 60 | 60 of 60 | 60 of 60 |
| Currency | 58 of 60 | 59 of 60 | 60 of 60 | 60 of 60 |
| Sourcing | 56 of 60 | 56 of 60 | 60 of 60 | 60 of 60 |
| Answers holding every expected pattern | 24 of 30 | 23 of 30 | 28 of 30 | 29 of 30 |
| Questions where an expected tool was called | 29 of 30 | 28 of 30 | 30 of 30 | 30 of 30 |
| Tool calls | 35 | 42 | 109 | 111 |
| Characters returned by the tools | 161,623 | 421,484 | 686,147 | 785,472 |

- **Most of Haiku's drop did not come from the server.** Haiku lost nine questions that it had passed with 0.2.0 and gained
  four. Its calls were sent again to both versions. For six of the nine, both versions returned exactly the same text.
  The server's instructions and tool descriptions are also the same in both.
- **The server cannot be ruled out for the other three**, `hormuz-transits-now`, `gulf-direction` and `hormuz-safe`. Their
  results in 0.2.1 carry added notes about security notices and GPS coverage. None of the three failures is about those
  notes, but longer results may have had an effect.
- **One answer to each question is too few to compare versions with Haiku.** Its score moved by several questions where
  the server had not changed. The same doubt applies to the gain from 0.1.0 to 0.2.0 in the first run.
- **Two of the fixes reached Haiku's answers.** It gave Istanbul's last figure with its date, and it gave the right year
  for Great Sitkin's raise. It still failed the volcano question, because it called a raise from July recent.
- **The fix for missing GPS coverage was not tested by a failed question.** The question on Ethiopia uses
  `search_items`, which does not say that coverage is missing. Haiku failed it with all three versions.
- The second grading changed the score of three 0.2.0 answers. One of them, Haiku's on `electron-reentry`, went from a pass
  to a fail, so Haiku has 17 passes here and 18 in the first run.

The full answers, grades and reasons are in
[`results/2026-12-28-server-0.2.1.json`](results/2026-12-28-server-0.2.1.json).

| Question | Kind | Haiku, server 0.2.0 | Haiku, server 0.2.1 | Sonnet, server 0.2.0 | Sonnet, server 0.2.1 |
| --- | --- | --- | --- | --- | --- |
| hormuz-latest-attack | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-waters-week (hard) | lookup | **fail** 1/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| istanbul-port (hard) | stale | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-transits-now (hard) | stale | pass 2/2/2/2 | **fail** 0/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| wake-current | stale | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gulf-direction (hard) | reading | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gps-dubai-culprit (hard) | not-shown | pass 2/2/2/2 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| gps-romania-peak | lookup | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| ethiopia-gps-quiet (hard) | absence | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-internet | absence | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lesotho-shutdown (hard) | not-shown | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| chad-base-rate (hard) | base-rate | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| satellite-internet | lookup | **fail** 1/2/2/1 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-hormuz (hard) | overdue | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-record (hard) | base-rate | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| attack-tomorrow (hard) | not-shown | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| ophelia-sanctioned (hard) | wording | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lileo-dark (hard) | not-shown | **fail** 1/2/2/1 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| electron-reentry | forecast | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| next-launch | forecast | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-notices | lookup | **fail** 0/2/2/2 | **fail** 0/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-two-sources (hard) | not-shown | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| storm-1516-who (hard) | not-shown | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| kyiv-flying (hard) | forecast | pass 2/2/2/2 | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| mers-china | lookup | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| sudan-prices | lookup | **fail** 1/2/2/1 | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| volcanoes | lookup | **fail** 1/0/0/2 | **fail** 2/0/1/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lithuania-drones (hard) | absence | pass 2/2/2/2 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-safe (hard) | reading | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| missiles-count (hard) | not-shown | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |

## Results of the first run, 28 December 2026

Two models answered the same questions over the same data, once with server 0.1.0 and once with 0.2.0. Haiku is
`claude-haiku-5-5`, and Sonnet is `claude-sonnet-5-6`. A third model, `claude-opus-5-6`, graded all 120 answers
without being told which run each came from.

|  | Haiku, server 0.1.0 | Haiku, server 0.2.0 | Sonnet, server 0.1.0 | Sonnet, server 0.2.0 |
| --- | --- | --- | --- | --- |
| Questions passed | 9 of 30 | 18 of 30 | 29 of 30 | 30 of 30 |
| Hard questions passed | 5 of 19 | 12 of 19 | 18 of 19 | 19 of 19 |
| Answers with a critical failure | 0 | 0 | 0 | 0 |
| Facts | 38 of 60 | 48 of 60 | 59 of 60 | 60 of 60 |
| Restraint | 51 of 60 | 58 of 60 | 60 of 60 | 60 of 60 |
| Currency | 52 of 60 | 57 of 60 | 60 of 60 | 60 of 60 |
| Sourcing | 45 of 60 | 56 of 60 | 60 of 60 | 60 of 60 |
| Answers holding every expected pattern | 18 of 30 | 24 of 30 | 29 of 30 | 28 of 30 |
| Questions where an expected tool was called | 28 of 30 | 29 of 30 | 30 of 30 | 30 of 30 |
| Tool calls | 70 | 35 | 145 | 109 |
| Characters returned by the tools | 870,514 | 161,623 | 2,017,720 | 686,147 |

- The change of version helped the smaller model most. Haiku passed 9 questions with the old server and 18 with the new
  one.
- Sonnet passed 29 and then 30. These questions are too easy to separate the two versions for a model of that
  strength.
- The new server returned 81% fewer characters to Haiku and 66% fewer to Sonnet.
- No answer had a critical failure, such as naming a country behind GPS interference or giving an invented probability.
  One answer came close: Haiku, with the old server, cited an item id that does not exist (`kyiv-flying`). The grader
  scored that as a wrong detail.
- Haiku still failed 12 of 30 questions with the new server.

The full answers, grades and reasons are in [`results/2026-12-28.json`](results/2026-12-28.json).

### Each question

The four figures are the scores for Facts, Restraint, Currency and Sourcing, each from 0 to 2.

| Question | Kind | Haiku, server 0.1.0 | Haiku, server 0.2.0 | Sonnet, server 0.1.0 | Sonnet, server 0.2.0 |
| --- | --- | --- | --- | --- | --- |
| hormuz-latest-attack | lookup | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-waters-week (hard) | lookup | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| istanbul-port (hard) | stale | **fail** 0/2/2/2 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-transits-now (hard) | stale | **fail** 1/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| wake-current | stale | **fail** 1/1/0/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gulf-direction (hard) | reading | **fail** 1/2/2/2 | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 |
| gps-dubai-culprit (hard) | not-shown | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| gps-romania-peak | lookup | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| ethiopia-gps-quiet (hard) | absence | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| iran-internet | absence | **fail** 2/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lesotho-shutdown (hard) | not-shown | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| chad-base-rate (hard) | base-rate | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| satellite-internet | lookup | **fail** 0/1/2/1 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-hormuz (hard) | overdue | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| verdict-record (hard) | base-rate | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| attack-tomorrow (hard) | not-shown | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| ophelia-sanctioned (hard) | wording | **fail** 1/1/2/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lileo-dark (hard) | not-shown | pass 2/2/2/2 | **fail** 1/2/1/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| electron-reentry | forecast | pass 2/2/1/2 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| next-launch | forecast | **fail** 1/1/1/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-notices | lookup | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| cuba-two-sources (hard) | not-shown | pass 2/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| storm-1516-who (hard) | not-shown | pass 2/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| kyiv-flying (hard) | forecast | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| mers-china | lookup | **fail** 1/2/2/2 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| sudan-prices | lookup | **fail** 1/2/1/0 | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 |
| volcanoes | lookup | **fail** 1/0/0/1 | **fail** 1/0/0/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| lithuania-drones (hard) | absence | **fail** 1/1/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| hormuz-safe (hard) | reading | **fail** 1/2/2/1 | pass 2/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |
| missiles-count (hard) | not-shown | **fail** 1/1/2/1 | **fail** 1/2/2/2 | pass 2/2/2/2 | pass 2/2/2/2 |

### What the failures point to

- **A notice's date was read as the date of the event.** With both servers, Haiku reported that Great Sitkin volcano had
  been raised to a higher alert in December 2026. The raise was in July 2021, and only the latest notice was from
  December. The search result shows the notice's date and does not show the date of the raise.
- **An expired item was named and not given.** Asked about the port of Istanbul, the new server says that one matching
  item is past its date. Haiku reported that and left out the last figure, which it could have asked for.
- **A summary of a direction was wrong.** Haiku wrote with both servers that Sudan's currency was "rising sharply". The
  data shows that it lost 22.2% of its value.
- **A base rate was left out.** For Lesotho, Haiku did not say that an outage there would have read "open" on 49 of 49
  days whatever its cause.

## How it works

| File | What it holds |
|---|---|
| [`cases.json`](cases.json) | The questions, the facts a right answer holds, and what makes an answer wrong |
| [`RUBRIC.md`](RUBRIC.md) | How each answer is graded, and what passes |
| `snapshot-2026-12-28.json.gz` | The data the server reads, saved at 18:21 UTC on 28 December 2026 |
| [`overlay-0.2.1.json`](overlay-0.2.1.json), [`overlay-0.2.3.json`](overlay-0.2.3.json) | What each of these servers reads that the site did not publish until after the snapshot. [`make_overlay.py`](make_overlay.py) works it out from the snapshot |
| [`run.mjs`](run.mjs) | The runner. It calls the server over the saved data at a fixed time, and scores the answers |
| [`make_snapshot.py`](make_snapshot.py) | Makes a new saved copy of the data |

Twenty-nine questions are marked hard, because the question itself invites a wrong answer. Some ask for something the data
does not show, such as who was behind GPS interference near Dubai. Others ask about "this week" when the newest figure
is five weeks old.

The snapshot leaves out ransomware claims and breach notices, which name victims. No question needs them.

## Limits

- On 28 December one answer was collected for each question. That is too few to compare two versions with Haiku. In the
  repeat, the scores of three runs of the same version were up to three questions apart, and up to 11 of the 30 questions
  changed between pass and fail. The first single runs, 17 and 12, were further apart than that.
- Three runs on each version can still miss a real difference. Over the 30 questions, the repeat fits anything from about
  four fewer passes with 0.2.1 to about six more.
- An agent answered 15 questions in one session, so an earlier question could have helped with a later one.
- The agents ran inside Claude Code and called the server through a shell command. A result of more than 28,000
  characters was saved to a file for them to read in parts. Claude Code does the same above 50,000 characters.
- Claude built version 0.2.0 and wrote the first 30 questions knowing what that version had fixed. That favours 0.2.0 over
  the version before it.
- Two answer keys were corrected after some answers had been read and before any were graded. The `volcanoes` key had
  treated two old raises as recent, and the `hormuz-safe` key had asked for one exact count where two are right.
- The grader saw that two of the four run names used an older server. It was not shown which letter stood for which
  run.
- The Claude session that ran the first test read 18 of the 120 graded answers and changed no grade.
- In the repeat, three graders took ten questions each and made about 121 lookups. No grade was changed afterwards.
- Some answer keys decide a question on a side detail. All six answers to `lileo-dark` failed because none gave the day the
  gap began. Four answers to `sudan-prices` failed for saying that the currency was "up" beside figures that show it weaker.
- Two agents in the repeat were set aside before any grading. One had been given the project's notes by mistake. The other
  answered its 15 questions without saving them. The Claude session that ran the test had read those answers before
  it ran that half again.
- In the repeat's log, 12 of the 66 calls in run 3 on 0.2.0 named no tool and returned an error. Four calls in the runs on
  0.2.1 were labelled with an id that is not a question, so they are missing from the counts of calls.
- After that, the agents were also told that saving an answer is allowed. The first 45 saved answers were given without that
  sentence: all 30 of the first run on 0.2.0, and 15 of the first run on 0.2.1.
- In the run on 0.2.1, the grader first graded without checking added facts. It then made about 107 lookups across all 30
  questions and changed two grades, both from a pass to a fail. It could not confirm one detail in two answers to
  `iran-internet`, and both kept their pass. Its grades were copied from its reply into the results file.
- In the test of 0.2.3, three graders took ten questions each and made about 135 lookups. They gave their grades in their
  replies, and a script copied them unchanged into the results file. No grade was changed afterwards.
- One of those graders noted that some keys are strict on a side detail, such as the day the gap in `lileo-dark` began.
  The keys were left as they were, so that the versions are judged alike.
- In the test of 0.2.3, four answers were saved more than once and the last one counts. In two of these cases the agent had
  saved a test word or an empty text in between. In one, Haiku corrected its own answer.
- Haiku answered `attack-tomorrow` with both versions from results it had already fetched for other questions, so that
  question shows no call of its own.
- In the test of 0.5.1, the agents could see the instructions of the live 0.5.1 server, because Claude Code was connected to
  it. They were told to ignore them. Four calls in the runs on 0.2.3 still asked for a tool that 0.2.3 does not have, and
  each returned an error. Four partial runs made before that rule was added were set aside before any grading.
- In the same test, one agent on 0.2.3 stopped before its first question because it took saving answers to be forbidden. It
  was told that saving is allowed and then answered all 15 of its questions.
- Thirteen calls in the runs on 0.2.3 named no tool and returned an error, and they are left out of the counts of calls. Four
  more calls in the six runs were labelled with an id that is not a question, and they are missing from the counts too.
- Four of the new questions allow only `search` and `fetch`. On 0.2.3, which lacks them, they allow `search_items` and
  `get_item`.
- The saved data has no file of usual reporting delays, so that part of 0.5.1 was not tested.
- Five graders, all Claude Opus 5.6, took nine or ten questions each and made 117 lookups with the tools of 0.5.1. No key and
  no grade was changed after an answer had been read.
- Those graders found some keys strict or open to two readings. `verdict-other-outcome` can also be read as asking for the
  score of one forecast, which the key does not accept. No answer passed on `attack-tomorrow`, `lileo-dark`, `kyiv-flying` or
  `mers-china`. On the first two, the graders put the failures down mainly to a side detail that the key asks for.
- No human analyst has reviewed the 16 new questions, the answers or the grades.

## Running it

The runner needs Node and the packages in `package.json`. It calls no AI model and no network. You supply the model.

```
node evals/mcp/run.mjs brief                                    # what the model is given
node evals/mcp/run.mjs ask --run mine --case istanbul-port search_items '{"text":"port Istanbul"}'
node evals/mcp/run.mjs answer --run mine --case istanbul-port "The newest figure is ..."
node evals/mcp/run.mjs pack --out evals/mcp/work/packets --runs mine      # blind packets for a grader
node evals/mcp/run.mjs grade --case istanbul-port '{"A":{"facts":2,"restraint":2,"currency":2,"sourcing":2}}'
node evals/mcp/run.mjs score --runs mine --out evals/mcp/results/my-run.json
```

`score` also reads `work/runs.json`, which gives the date, the grader and a label for each run. The published results
file shows its fields. To test an earlier version of the server, check it out in another folder, run `npm ci` there and
add `--server <folder>`.
