"""Suite watchdog: say when a program has stopped, read from COP's public snapshot.

    python tools/suite_watch.py [--state watch-state.json] [--open watch-open.json]

Without --state: exit 0 when everything is current, 1 when something is wrong. With it: exit 1 only when a problem
starts, so the failed run's mail goes out once for it (see "One alert a problem").
It checks these things the picture cannot say about itself:
  1. COP's own snapshot is older than --cop-hours (COP's build stopped).
  2. A program's state in the snapshot is not "fresh" (its feed stopped or failed).
  3. A program's data time is in the future by more than --future-minutes (Elements, 12 Nov 2026: a clock that runs
     ahead looks fresh for ever).
  4. COP's health.json (beside the snapshot, or --health) counts a malformed item that the build left out of the
     picture (15 Nov 2026: the build no longer stops on one, so without this nothing would say a program is losing
     items). A health.json that cannot be read is a problem too, never a quiet pass.
  5. The hub's site check (tic-sitecheck, a Worker that opens the hub and every program's page in headless Chrome at
     05:10 and 17:10 UTC) failed a page, or has not finished a run in --sitecheck-hours (18 Nov 2026). It is read
     only when the snapshot is the live one, or when --sitecheck names a file or address, so tests stay offline.
     A site check that cannot be read is a problem, never a quiet pass.
  6. Verdict's daily sync (calendar-sync.yml, which rebuilds and publishes the forecast ledger's site) last succeeded
     more than --verdict-hours ago, 48 h, read from GitHub's public list of its runs (--verdict-sync). A scheduled run
     whose sync job its gate skipped is not a sync. Verdict's scores.json (--verdict) must be readable with a build
     time, but its age is no sign of trouble: that time is the ledger's last change, so a quiet ledger keeps an old one
     (14 Dec 2026). Both are read only when the snapshot is the live one, or when named.
  7. A source a program's feed lists in its own health block was not read (health.json's sources.not_read), on
     UNREAD_RUNS runs in a row by the feed's own failure count, or with no count given (since 24 Nov 2026). One
     failed run is left to the next, so a passing timeout does not mail anyone.
  8. A program's feed has contract lint errors in health.json (since 27 Nov 2026). The items stay in the picture, so
     the program still reads fresh. It waits for a second, newer build (since 28 Dec 2026): on 15 and 17 Dec one
     weather warning, issued a moment after its feed was stamped, failed a run and was gone by the next.
  9. A program reads fresh but health.json counts no items for it (since 27 Nov 2026). A smaller fall in a count is
     warned, not failed, by tools/data_quality.py (rows-low).
  10. Outage triage's triage.json (beside the snapshot, or --triage) cannot be read, or was built from an older
     snapshot than the one read (since 27 Nov 2026). Read only when the snapshot is an address, or when --triage
     names a file or address; so are the next two.
  11. The suite ledger's state.json.gz, an asset of the GitHub release "ledger" (--ledger names the release's API
     document), was last written more than --ledger-hours ago, 6 h, or the release has none (since 27 Nov 2026).
  12. COP's MCP server (--mcp) does not answer an MCP initialize request (since 27 Nov 2026), or its suite_status
     tool returns no result (since 7 Dec 2026).
  13. A program in config/programs.json (--programs) is not in the snapshot at all (since 7 Dec 2026).
  14. A join file the build removes when its join fails (JOIN_FILES, beside the snapshot or in --joins) cannot be
     read, names no build time, or is older than the snapshot read (since 7 Dec 2026).
  15. picks.json (beside the snapshot, or in --joins) holds no picks (since 7 Dec 2026).
  16. The triage log's state.json.gz, an asset of the GitHub release "triage-log" (--triage-log), was last written
     more than --ledger-hours ago, or the release has none: the build only warns when its upload fails (since 7 Dec 2026).
  17. No daily brief for today's UTC day in brief/briefs.json (--briefs) at or after --brief-hour UTC, 14: the brief is
     written by the first build after 12:00 UTC, and the build only warns when it cannot be kept (since 7 Dec 2026).
  13 to 17 are read only when the snapshot is an address, or when --programs, --joins, --triage-log or --briefs names them.
  A source named in config/watch_accepted.json (a reason, a state, a phrase its detail must hold, and an `until` date)
  is not a problem while it reads exactly as documented and the date has not passed: the run says so on its own line
  ("accepted: ...") and passes. Any other state or detail, or a lapsed date, is a problem again (25 Nov 2026).
  An entry may instead name any problem by its id ("problem": "lint:wake", a reason and an until date, and optionally
  a phrase its text must hold), so a standing problem that its program is fixing does not turn every run red; it too
  is printed on an "accepted:" line and lapses at its date.
  18. A feed-time program reads fresh but its newest item (health.json's newest_item) is older than the
     items_max_hours config/programs.json gives it: frozen data behind a moving feed time (since 7 Dec 2026).
  19. A fault a program lists in its own faults file (FAULT_FILES, or --faults PROGRAM=WHERE; first Launch's
     data/faults.json, contract launch-faults/1: {schema, generated_at, faults: [{id, kind, program, opened, deadline,
     subject, detail, link}]}). Each fault is one problem, `fault:<program>:<its id>`, and its row in --open carries
     the program, the deadline (UTC, the time by which it matters, such as the start of a closure read in part) and the
     link, so tic-queue's watch_report.py can file one with a near deadline at once. A faults file that cannot be read
     waits for a second run like the other documents; one of the wrong shape, with no build time, more than
     FAULT_HOURS old, or with entries that have no id, subject or readable deadline is a problem at once (since 15 Dec
     2026). Read only when the snapshot is an address, or when --faults names a file.

  20. COP's space weather reading (health.json's `swx`, written by tools/swx.py from Noisefloor's one file) has state
     "none": the file could not be read, is over its age limit or names another contract. It is most often a late
     run at Noisefloor, so like a source not read it is held, and fails a run only once it has lasted SWX_HOURS, 6 h
     (since 26 Dec 2026). A health.json with no `swx` block is not checked, and neither is an offline build's.
  21. The official MCP registry's latest listing of COP's server (--registry) names an older or different version than
     the live server gives at initialize, or than server.json in this repository (since 29 Dec 2026). A release is
     listed by hand, so it is held, and fails a run only once it has lasted REGISTRY_HOURS, 24 h. A registry that
     cannot be read is held the same way. Read only when the snapshot is an address, or when --registry names a file.

Each problem has a stable id made where it is found (the check, the program, the source where there is one:
`state:vigil`, `dropped:elements`, `unread:blackout:ioda-gatech`, `lint:launch`, `empty:orbit`,
`snapshot-unreadable`, `sitecheck-page:orbit`, `verdict-sync-age`, `triage-stale`, `ledger-age`, `mcp-down`,
`mcp-tools`, `missing:relief`, `join:direction`, `picks-empty`, `fault:launch:read:A6508/26`,
`faults-unreadable:launch`), so its wording and numbers can change between runs without making it a new problem.

Two in a row, with --state (a JSON file kept between runs). Only problems that one bad read can cause wait for a
second run: a program's state that is not fresh, a feed's lint errors, a program with no items or missing, empty picks, a triage.json or
join file older than the snapshot, an MCP server or tool that does not answer, and a document (the snapshot, health.json, the site check, Verdict's scorecard,
triage.json, the ledger release) that could not be read. Seen for the first time, such a problem is printed as a warning and
remembered; the next run fails if it is still there. Everything else fails the run at once: COP's snapshot age, the
site check's failed pages and its age, the age of Verdict's sync, the ledger's age, malformed items, a data time in the future, a listed source not
read (which already waits for its feed's own second failure) and problems with watch_accepted.json.
  - The record must be usable: a missing or unreadable state file, one of another format, or one written more than
    STATE_HOURS ago (runs are dispatched every 3 h) is no record, and every problem fails at once, as without --state.
  - A program's state, its lint errors or its empty count is confirmed only by a newer build. The record keeps the snapshot's generated_at; a run that
    reads the same build neither confirms nor clears that program's problem: it passes with the warning and carries
    the sighting forward. A build that has stopped is still caught at once by the snapshot's age.
  - A run that could not read the snapshot keeps the programs' sightings from the record, so a run that could not
    look never counts as a clear one.
  - --test-failure always fails and is never remembered. Without --state every problem fails at once.

One alert a problem, with --state (14 Dec 2026: 63 of a week's 76 runs had failed, nearly all for problems already
known, so a new one was lost among them). "Fails" above means the problem is confirmed; a confirmed problem then fails
one run:
  - The record keeps each confirmed problem's id, when it started and when it failed a run. While it lasts, later runs
    pass, print it under "still open" and list it in --open and the run's summary.
  - A source not read (`unread:`) is most often its publisher's outage, so it fails a run only once it has lasted
    PUBLISHER_HOURS, 24 h. Until then it is printed and listed as held.
  - A problem that clears is forgotten, so it fails a run again if it returns. A source not read or a lint error
    (QUIET_RETURN) that returns within 24 h of clearing is the same problem and stays quiet.
  - A run that could not read a document neither clears nor repeats the problems found in it (NOT_LOOKED).
  - With no record, or one over OPEN_HOURS old, every confirmed problem fails the run: a lost record can repeat an
    alert, never drop one.
A failed run prints `::error::` for each problem that failed it, and `::warning::` for each first sighting.

If the environment has HC_PING_URL (a Healthchecks.io check address, set as a secret, never written in a file), each
run that finishes pings it, with the problems in the body: its silence means the watchdog itself has stopped. Only a
--test-failure run pings the /fail address. Without it, nothing is sent anywhere.
--test-failure adds one problem that says it is a test, so a hand-started run can prove the alerts arrive
(GitHub's failed-run mail and Healthchecks.io's /fail mail) without anything being wrong.
Standard library only. Run by .github/workflows/watch.yml, apart from the build, because a build that has
stopped cannot report itself. Tests: python tests/test_suite_watch.py
"""
import argparse
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

SNAPSHOT = "https://cop.theintelligence.company/data/today.geojson"
SITECHECK = "https://tic-sitecheck.metacog.workers.dev/"
VERDICT = "https://verdict.theintelligence.company/data/scores.json"
VERDICT_SYNC = ("https://api.github.com/repos/metacog-osint/verdict/actions/workflows/calendar-sync.yml/runs"
                "?status=success&branch=main&per_page=10")
VERDICT_HOURS = 48.0    # the sync is daily at 13:20 UTC; its fallback can start most of a day late
SITECHECK_HOURS = 14.0  # runs 12 h apart, about a minute each; two hours' grace
UNREAD_RUNS = 2         # a listed source not read this many runs in a row (the feed's own count) is a problem
TRIAGE_LATE_MINUTES = 10.0  # triage.json is written by the same build; a read during a deploy can differ
LEDGER = "https://api.github.com/repos/metacog-osint/cop/releases/tags/ledger"
LEDGER_HOURS = 6.0      # written by every build, so the same limit as the snapshot's age
TRIAGE_LOG = "https://api.github.com/repos/metacog-osint/cop/releases/tags/triage-log"
BRIEFS = "https://cop.theintelligence.company/brief/briefs.json"
BRIEF_HOUR = 14         # UTC; the day's brief is written by the first build after 12:00 UTC
MCP = "https://cop.theintelligence.company/mcp"
REGISTRY = ("https://registry.modelcontextprotocol.io/v0.1/servers/"
            "io.github.metacog-osint%2Fcop/versions/latest")
SERVER_JSON = Path(__file__).resolve().parents[1] / "server.json"
JOIN_FILES = ("three-signal", "direction", "lanes", "hormuz-stream")  # site/data/<name>.json
CONFIG = Path(__file__).resolve().parents[1] / "config" / "programs.json"
SAME_BUILD = ("state:", "empty:", "missing:", "picks-empty", "lint:")  # problems of one build: only a newer build confirms them
STATE_FORMAT = "suite-watch-state/3"
STATE_HOURS = 4.0       # a record older than this (a little over one 3-hour dispatch gap) confirms no first sighting
OPEN_FORMAT = "suite-watch-open/1"
OPEN_HOURS = 48.0       # a record older than this no longer says which problems have already failed a run
PUBLISHER_HOURS = 24.0  # a source not read fails a run only once it has lasted this long
RETURN_HOURS = 24.0     # a QUIET_RETURN problem back within this long of clearing is the same problem
PUBLISHER = ("unread:",)
SWX_HOURS = 6.0         # no current space weather reading fails a run only once it has lasted this long
REGISTRY_HOURS = 24.0   # a release is listed by hand, so a listing behind it fails a run only after this long
HOLD_HOURS = {"unread:": PUBLISHER_HOURS, "swx-none": SWX_HOURS, "registry-": REGISTRY_HOURS}  # id prefix: hours a confirmed problem is held
QUIET_RETURN = ("unread:", "lint:")
NOT_LOOKED = {          # the problem that says a document was not read: the ids of the problems found in it
    "snapshot-unreadable": ("state:", "missing:", "future:", "snapshot-age", "snapshot-no-"),
    "health-unreadable": ("dropped:", "lint:", "empty:", "frozen:", "unread:", "swx-none"),
    "health-no-programs": ("dropped:", "lint:", "empty:", "frozen:", "unread:", "swx-none"),
    "sitecheck-unreadable": ("sitecheck-",), "sitecheck-shape": ("sitecheck-",), "sitecheck-no-pages": ("sitecheck-",),
    "verdict-unreadable": ("verdict-no-time",), "verdict-sync-unreadable": ("verdict-sync-",),
    "triage-unreadable": ("triage-stale", "triage-no-time"), "ledger-unreadable": ("ledger-",),
    "triage-log-unreadable": ("triage-log-",), "brief-unreadable": ("brief-late",), "mcp-down": ("mcp-tools",),
    "registry-unreadable": ("registry-behind",)}
FAULT_FILES = {"launch": "https://launch.theintelligence.company/data/faults.json"}  # program: its faults file
FAULT_HOURS = 24.0      # a faults file not rewritten for this long no longer says what is open
NOT_LOOKED.update({f"faults-{why}:{prog}": (f"fault:{prog}:", f"faults-no-time:{prog}", f"faults-age:{prog}",
                                              f"faults-entries:{prog}")
                   for prog in FAULT_FILES for why in ("unreadable", "shape")})
ACCEPTED = Path(__file__).resolve().parents[1] / "config" / "watch_accepted.json"


class Problem(str):
    """A problem's text, with its stable `id` and whether it `waits` for a second run before it fails one. A program's
    fault also carries its `deadline` (UTC, or None), `program`, `opened` and `link`, for the --open document."""

    def __new__(cls, text, pid, waits=False, **fault):
        p = super().__new__(cls, text)
        p.id = pid
        p.waits = waits
        p.fault = fault or None
        return p


def when(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None


def check(snap, now, cop_hours=6.0, future_minutes=30.0):
    problems = []
    gen = when(snap.get("generated_at"))
    if gen is None:
        problems.append(Problem("COP: the snapshot has no build time", "snapshot-no-time"))
    elif now - gen > timedelta(hours=cop_hours):
        problems.append(Problem(f"COP: snapshot is {(now - gen).total_seconds() / 3600:.1f} h old "
                                f"(limit {cop_hours:g} h)", "snapshot-age"))
    for key, prog in sorted((snap.get("cop_programs") or {}).items()):
        name = prog.get("name", key)
        if prog.get("state") != "fresh":
            problems.append(Problem(f"{name}: state is \"{prog.get('state')}\", data of {prog.get('data_as_of')}",
                                    f"state:{key}", waits=True))
        t = when(prog.get("data_as_of"))
        if t is not None and t - now > timedelta(minutes=future_minutes):
            problems.append(Problem(f"{name}: data time {prog.get('data_as_of')} is "
                                    f"{(t - now).total_seconds() / 3600:.1f} h in the future", f"future:{key}"))
    if not snap.get("cop_programs"):
        problems.append(Problem("COP: the snapshot lists no programs", "snapshot-no-programs"))
    return problems


def load_accepted(doc):
    """The documented degraded sources in config/watch_accepted.json, as (entries, problems). An entry needs a program,
    a source, the state it is accepted in, a reason, a phrase its detail holds and an until date; one that lacks any
    is a problem, never accepted."""
    entries = doc.get("accepted") if isinstance(doc, dict) else None
    if not isinstance(entries, list):
        return [], [Problem("COP: watch_accepted.json has no \"accepted\" list, so no degraded source is accepted",
                            "accepted-list")]
    good, problems = [], []
    for i, e in enumerate(entries):
        keys = (("problem", "reason", "until") if isinstance(e, dict) and "problem" in e
                else ("program", "source", "state", "reason", "detail_has", "until"))
        ok = (isinstance(e, dict) and all(isinstance(e.get(k), str) and e.get(k).strip() for k in keys)
              and (e.get("detail_has") is None or isinstance(e.get("detail_has"), str))
              and when(e["until"] + "T00:00:00Z") is not None)
        if ok:
            good.append(e)
        else:
            problems.append(Problem(f"COP: an entry of watch_accepted.json is incomplete ({json.dumps(e)[:120]}), "
                                    "so it accepts nothing", f"accepted-entry:{i}"))
    return good, problems


def accepted_by(entries, prog_id, src, now):
    """The entry that documents this source as it reads now (same program, source and state, its detail holding the
    phrase, `until` not yet over), or None."""
    for e in entries:
        if "problem" in e:
            continue
        end = when(e["until"] + "T00:00:00Z")
        if (e["program"] == prog_id and e["source"] == src.get("id") and e["state"] == src.get("state")
                and e["detail_has"].lower() in str(src.get("detail") or "").lower()
                and now is not None and end is not None and now < end + timedelta(days=1)):
            return e
    return None


def accept_problems(problems, entries, now, notes=None):
    """The problems no "problem" entry accepts. An entry accepts a problem with its id, while `until` is not over
    and the problem's text holds `detail_has` when the entry gives one; each one accepted is added to `notes`."""
    kept = []
    for p in problems:
        doc = next((e for e in entries if e.get("problem") == getattr(p, "id", None)
                    and (not e.get("detail_has") or e["detail_has"].lower() in str(p).lower())
                    and now is not None and now < when(e["until"] + "T00:00:00Z") + timedelta(days=1)), None)
        if doc is None:
            kept.append(p)
        elif notes is not None:
            notes.append(f"accepted: {p} until {doc['until']}: {doc['reason']}")
    return kept


def check_frozen(prog, now):
    """A feed-time program that reads fresh while its newest item is older than its items_max_hours."""
    limit, newest = prog.get("items_max_hours"), prog.get("newest_item")
    if prog.get("state") != "fresh" or not limit or not newest or now is None:
        return []
    age = (now - when(newest)).total_seconds() / 3600
    if age <= limit:
        return []
    pid = prog.get("id") or prog.get("name")
    return [Problem(f"{prog.get('name') or pid}: reads fresh but its newest item is {age / 24:.0f} days old "
                    f"(limit {limit / 24:.0f} days)", f"frozen:{pid}", waits=True)]


def check_swx(swx):
    """The problem of no current space weather reading, from health.json's `swx` block (tools/swx.py health()). An
    offline build reads no space weather (`fetch` is null) and is not a problem; nor is a health.json without the
    block. sort_alerts holds it for SWX_HOURS before it fails a run."""
    if not isinstance(swx, dict) or swx.get("state") != "none" or swx.get("fetch") is None:
        return []
    return [Problem(f"COP: no current space weather reading ({str(swx.get('why') or 'no reason given')[:200]})",
                    "swx-none")]


def hold_hours(pid):
    """How long a confirmed problem with this id is held before it fails a run, or None when it fails at once."""
    return next((hours for prefix, hours in HOLD_HOURS.items() if pid.startswith(prefix)), None)


def check_health(health, accepted=(), now=None, notes=None):
    """Problems from COP's health.json: every program whose feed had items the build left out as malformed.
    A listed source documented in `accepted` and reading as documented is not a problem; it is added to `notes`."""
    progs = health.get("programs") if isinstance(health, dict) else None
    if not isinstance(progs, list) or not progs:
        return [Problem("COP: health.json lists no programs, so malformed items were not checked",
                        "health-no-programs")]
    problems = check_swx(health.get("swx"))
    for prog in progs:
        if not isinstance(prog, dict):
            continue
        pid = prog.get("id") or prog.get("name")
        dropped = prog.get("dropped")
        count = dropped.get("count") if isinstance(dropped, dict) else None
        if isinstance(count, int) and count > 0:
            examples = [e for e in (dropped.get("examples") or []) if isinstance(e, str)]
            problems.append(Problem(f"{prog.get('name') or prog.get('id')}: {count} malformed "
                                    f"item{'' if count == 1 else 's'} left out of the picture"
                                    + (" (" + "; ".join(examples) + ")" if examples else ""), f"dropped:{pid}"))
        lint = prog.get("lint")
        errors = lint.get("errors") if isinstance(lint, dict) else None
        if isinstance(errors, int) and errors > 0:
            examples = [e for e in (lint.get("examples") or []) if isinstance(e, str)]
            problems.append(Problem(f"{prog.get('name') or prog.get('id')}: {errors} contract lint "
                                    f"error{'' if errors == 1 else 's'} in its feed"
                                    + (f" (first: {examples[0][:200]})" if examples else ""), f"lint:{pid}", waits=True))
        if prog.get("state") == "fresh" and prog.get("items") == 0:
            problems.append(Problem(f"{prog.get('name') or prog.get('id')}: reads fresh but has no items",
                                    f"empty:{pid}", waits=True))
        problems += check_frozen(prog, now)
        sources = prog.get("sources")
        for s in (sources.get("not_read") or []) if isinstance(sources, dict) else []:
            if not isinstance(s, dict):
                continue
            runs = s.get("failures")
            if isinstance(runs, int) and not isinstance(runs, bool) and runs < UNREAD_RUNS:
                continue
            doc = accepted_by(accepted, prog.get("id"), s, now)
            if doc is not None:
                if notes is not None:
                    notes.append(f"accepted: {prog.get('name') or prog.get('id')}: source {s.get('id')} "
                                 f"({s.get('state')}, {s.get('detail')}) until {doc['until']}: {doc['reason']}")
                continue
            how = ", ".join(str(x) for x in (s.get("state"), f"{runs} runs in a row" if isinstance(runs, int) else None,
                                              s.get("detail")) if x)
            problems.append(Problem(f"{prog.get('name') or prog.get('id')}: source {s.get('id')} is listed but was "
                                    "not read" + (f" ({how})" if how else ""), f"unread:{pid}:{s.get('id')}"))
    return problems


def check_sitecheck(doc, now, max_hours=SITECHECK_HOURS):
    """Problems from the hub's site check (contract tic-sitecheck/1): each page that failed, or a run too old."""
    if not isinstance(doc, dict) or not str(doc.get("contract", "")).startswith("tic-sitecheck/"):
        return [Problem("Site check: the latest run is not a tic-sitecheck document, so pages were not checked",
                        "sitecheck-shape")]
    problems = []
    done = when(doc.get("finished_at"))
    if done is None:
        problems.append(Problem("Site check: the latest run has no finish time", "sitecheck-no-time"))
    elif now - done > timedelta(hours=max_hours):
        problems.append(Problem(f"Site check: last run finished {(now - done).total_seconds() / 3600:.1f} h ago "
                                f"(limit {max_hours:g} h)", "sitecheck-age"))
    results = doc.get("results")
    if not isinstance(results, list) or not results:
        return problems + [Problem("Site check: the latest run lists no pages", "sitecheck-no-pages")]
    for r in results:
        if isinstance(r, dict) and r.get("ok") is not True:
            why = [p for p in (r.get("problems") or []) if isinstance(p, str)]
            problems.append(Problem(f"Site check: {r.get('id') or r.get('url')} page failed"
                                    + (" (" + "; ".join(why[:3]) + ")" if why else "") + f", {r.get('url')}",
                                    f"sitecheck-page:{r.get('id') or r.get('url')}"))
    return problems


def check_faults(program, doc, now, max_hours=FAULT_HOURS):
    """Problems from a program's own faults file (contract <program>-faults/1, first launch-faults/1): each fault the
    program lists, with its deadline, and a file of the wrong shape, without a build time or too old. A fault's id is
    `fault:<program>:<its own id>`, so it stays one problem while the program keeps listing it."""
    name = program.capitalize()
    if not isinstance(doc, dict) or doc.get("schema") != f"{program}-faults/1" or not isinstance(doc.get("faults"), list):
        return [Problem(f"{name}: faults.json is not a {program}-faults/1 document, so its faults were not read",
                        f"faults-shape:{program}")]
    problems = []
    gen = when(doc.get("generated_at"))
    if gen is None:
        problems.append(Problem(f"{name}: faults.json has no build time", f"faults-no-time:{program}"))
    elif now - gen > timedelta(hours=max_hours):
        problems.append(Problem(f"{name}: faults.json is {(now - gen).total_seconds() / 3600:.1f} h old "
                                f"(limit {max_hours:g} h), so its faults may be out of date", f"faults-age:{program}"))
    bad = 0
    for f in doc["faults"]:
        fid = f.get("id") if isinstance(f, dict) else None
        if not isinstance(fid, str) or not fid.strip() or not isinstance(f.get("subject"), str):
            bad += 1
            continue
        deadline = when(f.get("deadline")) if f.get("deadline") is not None else None
        if f.get("deadline") is not None and deadline is None:
            bad += 1  # listed, but its deadline cannot be read: kept, and said
        detail = f.get("detail") if isinstance(f.get("detail"), str) else ""
        owner = f.get("program") if isinstance(f.get("program"), str) and f.get("program") else program
        text = (f"{name}: {f.get('kind') or 'fault'}: {f['subject']}" + (f" ({detail})" if detail else "")
                + (f", deadline {stamp(deadline)}" if deadline else "") + (f", {f['link']}" if f.get("link") else ""))
        problems.append(Problem(text, f"fault:{program}:{'-'.join(fid.split())}", deadline=deadline, program=owner,
                                opened=f.get("opened") if when(f.get("opened")) else None, link=f.get("link")))
    if bad:
        problems.append(Problem(f"{name}: faults.json has {bad} fault{'s' if bad != 1 else ''} without an id, a "
                                "subject or a readable deadline", f"faults-entries:{program}"))
    return problems


def check_verdict(doc):
    """Problems from Verdict's scores.json: no build time. Its age says only when the ledger last changed."""
    if when(doc.get("generated_at") if isinstance(doc, dict) else None) is None:
        return [Problem("Verdict: scores.json has no build time", "verdict-no-time")]
    return []


def check_verdict_sync(doc, now, read, max_hours=VERDICT_HOURS):
    """Problems from GitHub's list of calendar-sync.yml's successful runs, newest first: none that synced, or the
    newest too old. A scheduled run can succeed with its sync job skipped, so its jobs are read with `read`."""
    runs = doc.get("workflow_runs") if isinstance(doc, dict) else None
    for r in runs if isinstance(runs, list) else []:
        done = when(r.get("updated_at")) if isinstance(r, dict) and r.get("conclusion") == "success" else None
        if done is None:
            continue
        if r.get("event") == "schedule" and now - done <= timedelta(hours=max_hours):
            jobs = read(r.get("jobs_url") or "").get("jobs") or []
            if not any(j.get("name") == "sync" and j.get("conclusion") == "success" for j in jobs):
                continue
        if now - done <= timedelta(hours=max_hours):
            return []
        return [Problem(f"Verdict: the daily sync last succeeded {(now - done).total_seconds() / 3600:.1f} h ago "
                        f"(limit {max_hours:g} h)", "verdict-sync-age")]
    return [Problem("Verdict: GitHub lists no recent successful daily sync", "verdict-sync-none")]


def check_triage(doc, generated_at, late_minutes=TRIAGE_LATE_MINUTES):
    """Problems from triage.json: no snapshot time, or one older than the snapshot this run read."""
    built = when(doc.get("snapshot_generated_at")) if isinstance(doc, dict) else None
    if built is None:
        return [Problem("COP: triage.json names no snapshot, so outage triage may be missing", "triage-no-time",
                        waits=True)]
    gen = when(generated_at)
    if gen is not None and gen - built > timedelta(minutes=late_minutes):
        return [Problem(f"COP: triage.json was built from the snapshot of {doc['snapshot_generated_at']}, older than "
                        f"the one published ({generated_at})", "triage-stale", waits=True)]
    return []


def check_missing(snap, expected):
    """Problems from the program list: each expected program the snapshot does not hold."""
    have = snap.get("cop_programs") if isinstance(snap, dict) else None
    if not have:
        return []  # check() already says the snapshot lists no programs
    return [Problem(f"COP: {pid} is configured but is not in the snapshot", f"missing:{pid}", waits=True)
            for pid in expected if pid not in have]


def check_join(name, doc, generated_at, late_minutes=TRIAGE_LATE_MINUTES):
    """Problems from one join file: no build time, or one older than the snapshot this run read."""
    stamp = (doc.get("snapshot_generated_at") or doc.get("generated_at")) if isinstance(doc, dict) else None
    built = when(stamp)
    if built is None:
        return [Problem(f"COP: {name}.json names no build time", f"join:{name}", waits=True)]
    gen = when(generated_at)
    if gen is not None and gen - built > timedelta(minutes=late_minutes):
        return [Problem(f"COP: {name}.json is from {stamp}, older than the picture published ({generated_at})",
                        f"join:{name}", waits=True)]
    return []


def check_picks(doc):
    picks = doc.get("picks") if isinstance(doc, dict) else None
    if isinstance(picks, list) and picks:
        return []
    return [Problem("COP: picks.json holds no picks", "picks-empty", waits=True)]


def check_ledger(doc, now, max_hours=LEDGER_HOURS, name="suite ledger", key="ledger"):
    """Problems from a log release's API document (the suite ledger, or the triage log with name and key): no
    state.json.gz, or one written too long ago."""
    assets = doc.get("assets") if isinstance(doc, dict) else None
    written = [when(a.get("updated_at")) for a in assets or []
               if isinstance(a, dict) and a.get("name") == "state.json.gz"]
    if not written or written[0] is None:
        return [Problem(f"COP: the {name} release has no state.json.gz with a time, so the {name} was not checked",
                        f"{key}-no-state")]
    if now - written[0] > timedelta(hours=max_hours):
        return [Problem(f"COP: the {name} was last written {(now - written[0]).total_seconds() / 3600:.1f} h "
                        f"ago (limit {max_hours:g} h)", f"{key}-age")]
    return []


def check_brief(doc, now, hour=BRIEF_HOUR):
    """A problem when, at or after hour UTC, briefs.json holds no brief for today's UTC day."""
    if now.hour < hour:
        return []
    briefs = doc.get("briefs") if isinstance(doc, dict) else None
    days = {b.get("day") for b in briefs or [] if isinstance(b, dict)}
    today = f"{now:%Y-%m-%d}"
    if today in days:
        return []
    return [Problem(f"COP: no daily brief for {today} at {now:%H:%M}Z (it is written after 12:00 UTC)",
                    "brief-late", waits=True)]


def ask_mcp(url, method, params):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"User-Agent": "suite-watch/1", "Content-Type": "application/json",
                                          "Accept": "application/json, text/event-stream"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8")


def mcp_message(text):
    """The JSON-RPC message in an MCP answer: a JSON body, or the last "data:" line of an event stream that holds one.
    None when there is none."""
    lines = [text] + [line[5:] for line in reversed(text.splitlines()) if line.startswith("data:")]
    for raw in lines:
        try:
            doc = json.loads(raw)
        except ValueError:
            continue
        if isinstance(doc, dict):
            return doc
    return None


def mcp_result(text):
    """The message's result, or None when the answer is no message, carries an error, or has no result object."""
    doc = mcp_message(text)
    if doc is None or doc.get("error") is not None or not isinstance(doc.get("result"), dict):
        return None
    return doc["result"]


def check_mcp(url):
    """Problems from an MCP initialize request (no answer, or one that names no server), then one suite_status call
    (no result, or an error result). The answers are parsed, so spacing inside them changes nothing."""
    try:
        text = ask_mcp(url, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                           "clientInfo": {"name": "suite-watch", "version": "1"}})
    except Exception as e:
        return [Problem(f"COP: the MCP server did not answer ({type(e).__name__}: {e})", "mcp-down", waits=True)]
    if not isinstance((mcp_result(text) or {}).get("serverInfo"), dict):
        return [Problem(f"COP: the MCP server's answer to initialize names no server ({text[:120]!r})", "mcp-down",
                        waits=True)]
    try:
        text = ask_mcp(url, "tools/call", {"name": "suite_status", "arguments": {}})
    except Exception as e:
        return [Problem(f"COP: the MCP tool suite_status did not answer ({type(e).__name__}: {e})", "mcp-tools",
                        waits=True)]
    result = mcp_result(text)
    if result is None or not isinstance(result.get("content"), list) or result.get("isError"):
        return [Problem(f"COP: the MCP tool suite_status returned no result ({text[:160]!r})", "mcp-tools",
                        waits=True)]
    return []


def live_version(url):
    """The version COP's MCP server gives at initialize, or None (check_mcp reports a server that does not answer)."""
    try:
        text = ask_mcp(url, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                           "clientInfo": {"name": "suite-watch", "version": "1"}})
    except Exception:
        return None
    info = (mcp_result(text) or {}).get("serverInfo")
    return info.get("version") if isinstance(info, dict) else None


def check_registry(doc, live, ours):
    """The registry's latest listing against the live server's version and server.json's. A version not known (None)
    is not compared, and the text says so."""
    server = doc.get("server") if isinstance(doc, dict) else None
    listed = server.get("version") if isinstance(server, dict) else None
    if not listed:
        return [Problem("COP: the MCP registry's answer names no version, so the listing was not checked",
                        "registry-unreadable", waits=True)]
    if all(v in (None, listed) for v in (live, ours)):
        return []
    return [Problem(f"COP: the MCP registry lists version {listed}; the live server is {live or 'not known'} and "
                    f"server.json is {ours or 'not known'}. Publish the listing", "registry-behind")]


def beside(snapshot, name):
    """A file that sits beside today.geojson, on the site and in a local build."""
    if snapshot.startswith("http"):
        return snapshot.rsplit("/", 1)[0] + "/" + name
    return os.path.join(os.path.dirname(os.path.abspath(snapshot)), name)


def read_json(where):
    if where.startswith("http"):
        headers = {"User-Agent": "suite-watch/1"}
        token = os.environ.get("GH_TOKEN")
        if token and where.startswith("https://api.github.com/"):
            headers["Authorization"] = f"Bearer {token}"  # to GitHub's API only, for its higher rate limit
        req = urllib.request.Request(where, headers=headers)
        return json.loads(urllib.request.urlopen(req, timeout=60).read().decode("utf-8"))
    with open(where, encoding="utf-8") as f:
        return json.loads(f.read())


def read_state(path, now):
    """The last run's record as {"seen": set of problem ids, "generated_at": the build it read}, or None when there is
    no usable record: no file, one that cannot be read, of another format, without a time, or written more than
    STATE_HOURS ago (or in the future). None means every problem fails at once. A record with nothing in it is a
    record: the last run saw no problem."""
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.loads(f.read())
    except Exception:
        return None
    if not isinstance(doc, dict) or doc.get("format") != STATE_FORMAT or not isinstance(doc.get("seen"), list):
        return None
    at = when(doc.get("at"))
    if at is None or not timedelta(minutes=-5) <= now - at <= timedelta(hours=STATE_HOURS):
        return None
    gen = doc.get("generated_at")
    return {"seen": {k for k in doc["seen"] if isinstance(k, str)}, "generated_at": gen if isinstance(gen, str) else None}


def read_open(path, now):
    """The record's open problems, {id: {"first", "alerted", "cleared"}}, or None when no usable record says which
    problems have already failed a run (then every confirmed problem fails this one). An entry without a start time
    is left out, so its problem is new again."""
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.loads(f.read())
    except Exception:
        return None
    at = when(doc.get("at")) if isinstance(doc, dict) and doc.get("format") == STATE_FORMAT else None
    if at is None or not timedelta(minutes=-5) <= now - at <= timedelta(hours=OPEN_HOURS):
        return None
    kept = doc.get("open")
    return {k: {"first": v["first"], "alerted": v.get("alerted"), "cleared": v.get("cleared")}
            for k, v in (kept.items() if isinstance(kept, dict) else ())
            if isinstance(v, dict) and when(v.get("first")) is not None}


def write_state(path, seen, generated_at, now, opened=None):
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"format": STATE_FORMAT, "at": stamp(now), "generated_at": generated_at,
                       "seen": sorted(seen), "open": opened or {}}, f)
    except OSError as e:
        print(f"state not written: {e}", file=sys.stderr)


def stamp(t):
    return f"{t:%Y-%m-%dT%H:%M:%SZ}"


def sort_alerts(confirmed, problems, opened, now):
    """Split the confirmed problems into (new, held, still) and give the next run's open record.
    new: fails this run. held: a problem with hold hours (HOLD_HOURS: a source not read, no current space weather
    reading) that has not yet lasted them. still: failed an earlier run.
    `problems` is everything this run found, so a problem that only waits for a newer build is not taken as cleared."""
    new, held, still, record = [], [], [], {}
    for p in confirmed:
        e = (opened or {}).get(p.id)
        if e is None or e["cleared"]:
            e = {"first": stamp(now), "alerted": e["alerted"] if e else None, "cleared": None}
        if e["alerted"]:
            still.append(p)
        elif (opened is not None and hold_hours(p.id) is not None
              and now - when(e["first"]) < timedelta(hours=hold_hours(p.id))):
            held.append(p)
        else:
            e["alerted"] = stamp(now)
            new.append(p)
        record[p.id] = e
    found = {p.id for p in problems}
    unread = tuple(prefix for pid in found for prefix in NOT_LOOKED.get(pid, ()))
    for pid, e in (opened or {}).items():
        if pid in record:
            continue
        if pid in found or (unread and pid.startswith(unread)):
            record[pid] = e  # not confirmed again, or not looked at: neither cleared nor repeated
        elif e["alerted"] and pid.startswith(QUIET_RETURN):
            cleared = e["cleared"] or stamp(now)
            if now - when(cleared) < timedelta(hours=RETURN_HOURS):
                record[pid] = {**e, "cleared": cleared}
    return new, held, still, record


def open_list(groups, record, notes, generated_at, now):
    """The --open document: every problem this run found, its status, and when it started and failed a run."""
    rows = []
    for status, found in groups:
        for p in found:
            e = record.get(p.id) or {}
            row = {"id": p.id, "status": status, "since": e.get("first") or stamp(now),
                   "alerted": e.get("alerted"), "text": str(p)}
            fault = getattr(p, "fault", None)
            if fault:  # a program's own fault: open since the program says, and its deadline
                opened = when(fault.get("opened"))
                if opened is not None and opened < when(row["since"]):
                    row["since"] = stamp(opened)
                deadline = fault.get("deadline")
                row.update(program=fault.get("program"), deadline=stamp(deadline) if deadline else None,
                           link=fault.get("link"))
            rows.append(row)
    return {"format": OPEN_FORMAT, "at": stamp(now), "snapshot_generated_at": generated_at, "problems": rows,
            "accepted": list(notes)}


def summary(doc):
    """The --open document as Markdown, for the run's summary page."""
    if not doc["problems"]:
        return f"No open problems at {doc['at']}.\n"
    cell = lambda t: t.replace("|", "\\|").replace("\n", " ").replace("<", "&lt;")  # noqa: E731
    return ("| Status | Since (UTC) | Problem |\n|---|---|---|\n"
            + "".join(f"| {r['status']} | {r['since']} | {cell(r['text'])} |\n" for r in doc["problems"]))


def confirm(problems, state, generated_at):
    """Split problems into (confirmed, first, same_build).
    confirmed fail the run: every problem that does not wait, and a waiting one the last run saw too (a program's
    state only when this run read a newer build). With no usable record (state None) every problem is confirmed.
    first: waiting problems seen now for the first time. same_build: a program's state seen last run from the build
    this run reads again, which neither confirms nor clears it."""
    confirmed, first, same = [], [], []
    for p in problems:
        if not getattr(p, "waits", False) or state is None:
            confirmed.append(p)
        elif p.id not in state["seen"]:
            first.append(p)
        elif p.id.startswith(SAME_BUILD) and generated_at is not None and generated_at == state["generated_at"]:
            same.append(p)
        else:
            confirmed.append(p)
    return confirmed, first, same


def remembered(problems, state, snapshot_read):
    """The ids the next run will read as seen: every waiting problem of this run, plus the programs' sightings from
    the record when this run could not read the snapshot (a run that could not look is not a clear run)."""
    seen = {p.id for p in problems if getattr(p, "waits", False)}
    if not snapshot_read and state is not None:
        seen |= {k for k in state["seen"] if k.startswith(SAME_BUILD)}
    return seen


def ping(url, body):
    try:
        req = urllib.request.Request(url, data=body.encode("utf-8")[:9000], method="POST",
                                     headers={"User-Agent": "suite-watch/1"})
        urllib.request.urlopen(req, timeout=20).read()
    except Exception as e:  # a failed ping must not hide the result
        print(f"ping failed: {type(e).__name__}", file=sys.stderr)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--snapshot", default=SNAPSHOT)
    ap.add_argument("--cop-hours", type=float, default=6.0)
    ap.add_argument("--future-minutes", type=float, default=30.0)
    ap.add_argument("--health", help="COP's health.json (default: beside the snapshot)")
    ap.add_argument("--sitecheck", help=f"the hub's site check, file or address (default {SITECHECK}, "
                                        "read only when the snapshot is an address)")
    ap.add_argument("--sitecheck-hours", type=float, default=SITECHECK_HOURS)
    ap.add_argument("--verdict", help=f"Verdict's scores.json, file or address (default {VERDICT}, "
                                      "read only when the snapshot is an address)")
    ap.add_argument("--verdict-sync", help="GitHub's list of the runs of Verdict's daily sync, file or address "
                                           f"(default {VERDICT_SYNC}, read only when the snapshot is an address)")
    ap.add_argument("--verdict-hours", type=float, default=VERDICT_HOURS)
    ap.add_argument("--triage", help="COP's triage.json (default: beside the snapshot, read only when the snapshot "
                                     "is an address)")
    ap.add_argument("--ledger", help=f"the ledger release's API document, file or address (default {LEDGER}, "
                                     "read only when the snapshot is an address)")
    ap.add_argument("--ledger-hours", type=float, default=LEDGER_HOURS)
    ap.add_argument("--triage-log", help=f"the triage-log release's API document, file or address (default "
                                         f"{TRIAGE_LOG}, read only when the snapshot is an address)")
    ap.add_argument("--briefs", help=f"COP's briefs.json, file or address (default {BRIEFS}, read only when the "
                                     "snapshot is an address)")
    ap.add_argument("--brief-hour", type=int, default=BRIEF_HOUR)
    ap.add_argument("--mcp", help=f"COP's MCP server (default {MCP}, asked only when the snapshot is an address)")
    ap.add_argument("--registry", help="the MCP registry's latest listing of COP's server, file or address (default "
                                       f"{REGISTRY}, read only when the snapshot is an address)".replace("%", "%%"))
    ap.add_argument("--programs", help="the programs the snapshot must hold (default config/programs.json, checked "
                                       "only when the snapshot is an address)")
    ap.add_argument("--joins", help="the folder or address holding the join files and picks.json (default: beside "
                                    "the snapshot, read only when the snapshot is an address)")
    ap.add_argument("--faults", action="append", default=[], metavar="PROGRAM=WHERE",
                    help="a program's faults file, file or address (default: "
                         + ", ".join(f"{k}={v}" for k, v in FAULT_FILES.items())
                         + ", read only when the snapshot is an address); may be given more than once")
    ap.add_argument("--state", help="a JSON file kept between runs; with it a problem that one bad read can cause "
                                    "fails on its second run in a row, and each problem fails one run")
    ap.add_argument("--open", help="write every problem found, with its status and start time, to this JSON file")
    ap.add_argument("--accepted", default=str(ACCEPTED),
                    help="the documented degraded sources (default config/watch_accepted.json)")
    ap.add_argument("--test-failure", action="store_true",
                    help="fail on purpose, to test that the alerts arrive")
    a = ap.parse_args(argv)
    now = datetime.now(timezone.utc)
    generated_at = None
    try:
        snap = read_json(a.snapshot)
        generated_at = snap.get("generated_at") if isinstance(snap, dict) else None
        problems = check(snap, now, a.cop_hours, a.future_minutes)
    except Exception as e:
        problems = [Problem(f"COP: the snapshot could not be read ({type(e).__name__}: {e})", "snapshot-unreadable",
                            waits=True)]
    snapshot_read = not any(p.id == "snapshot-unreadable" for p in problems)
    live = a.snapshot.startswith("http")
    programs = a.programs or (str(CONFIG) if live else None)
    if programs and snapshot_read:
        problems += check_missing(snap, [p["id"] for p in read_json(programs)["programs"]])
    if a.joins or live:
        def join_file(name):
            if not a.joins:
                return beside(a.snapshot, name)
            return a.joins.rstrip("/") + "/" + name if a.joins.startswith("http") else os.path.join(a.joins, name)
        for name in JOIN_FILES + ("picks",):
            try:
                doc = read_json(join_file(name + ".json"))
            except Exception as e:
                problems.append(Problem(f"COP: {name}.json could not be read ({type(e).__name__}: {e})",
                                        f"join:{name}", waits=True))
                continue
            problems += check_picks(doc) if name == "picks" else check_join(name, doc, generated_at)
    accepted, notes = [], []
    try:
        accepted, bad = load_accepted(read_json(a.accepted))
        problems += bad
    except Exception as e:
        problems.append(Problem(f"COP: watch_accepted.json could not be read ({type(e).__name__}: {e}), "
                                "so no degraded source is accepted", "accepted-unreadable"))
    try:
        problems += check_health(read_json(a.health or beside(a.snapshot, "health.json")), accepted, now, notes)
    except Exception as e:
        problems.append(Problem(f"COP: health.json could not be read ({type(e).__name__}: {e}), "
                                "so malformed items were not checked", "health-unreadable", waits=True))
    sitecheck = a.sitecheck or (SITECHECK if a.snapshot.startswith("http") else None)
    if sitecheck:
        try:
            problems += check_sitecheck(read_json(sitecheck), now, a.sitecheck_hours)
        except Exception as e:
            problems.append(Problem(f"Site check: the latest run could not be read ({type(e).__name__}: {e}), "
                                    "so pages were not checked", "sitecheck-unreadable", waits=True))
    verdict = a.verdict or (VERDICT if a.snapshot.startswith("http") else None)
    if verdict:
        try:
            problems += check_verdict(read_json(verdict))
        except Exception as e:
            problems.append(Problem(f"Verdict: scores.json could not be read ({type(e).__name__}: {e})",
                                    "verdict-unreadable", waits=True))
    sync = a.verdict_sync or (VERDICT_SYNC if live else None)
    if sync:
        try:
            problems += check_verdict_sync(read_json(sync), now, read_json, a.verdict_hours)
        except Exception as e:
            problems.append(Problem(f"Verdict: the daily sync's runs could not be read ({type(e).__name__}: {e}), "
                                    "so its age was not checked", "verdict-sync-unreadable", waits=True))
    triage = a.triage or (beside(a.snapshot, "triage.json") if live else None)
    if triage:
        try:
            problems += check_triage(read_json(triage), generated_at)
        except Exception as e:
            problems.append(Problem(f"COP: triage.json could not be read ({type(e).__name__}: {e}), so outage triage "
                                    "may be missing", "triage-unreadable", waits=True))
    ledger = a.ledger or (LEDGER if live else None)
    if ledger:
        try:
            problems += check_ledger(read_json(ledger), now, a.ledger_hours)
        except Exception as e:
            problems.append(Problem(f"COP: the ledger release could not be read ({type(e).__name__}: {e}), "
                                    "so its age was not checked", "ledger-unreadable", waits=True))
    triage_log = a.triage_log or (TRIAGE_LOG if live else None)
    if triage_log:
        try:
            problems += check_ledger(read_json(triage_log), now, a.ledger_hours, "triage log", "triage-log")
        except Exception as e:
            problems.append(Problem(f"COP: the triage-log release could not be read ({type(e).__name__}: {e}), "
                                    "so its age was not checked", "triage-log-unreadable", waits=True))
    briefs = a.briefs or (BRIEFS if live else None)
    if briefs:
        try:
            problems += check_brief(read_json(briefs), now, a.brief_hour)
        except Exception as e:
            problems.append(Problem(f"COP: briefs.json could not be read ({type(e).__name__}: {e}), "
                                    "so the daily brief was not checked", "brief-unreadable", waits=True))
    mcp = a.mcp or (MCP if live else None)
    if mcp:
        problems += check_mcp(mcp)
    registry = a.registry or (REGISTRY if live else None)
    if registry:
        try:
            listing, ours = read_json(registry), read_json(str(SERVER_JSON)).get("version")
            problems += check_registry(listing, live_version(mcp) if mcp else None, ours)
        except Exception as e:
            problems.append(Problem(f"COP: the MCP registry could not be read ({type(e).__name__}: {e}), so the "
                                    "listing was not checked", "registry-unreadable", waits=True))
    faults = dict(FAULT_FILES) if live else {}
    faults.update(f.split("=", 1) for f in a.faults if "=" in f)
    for program, where in sorted(faults.items()):
        try:
            problems += check_faults(program, read_json(where), now)
        except Exception as e:
            problems.append(Problem(f"{program.capitalize()}: faults.json could not be read ({type(e).__name__}: "
                                    f"{e}), so its faults were not read", f"faults-unreadable:{program}", waits=True))
    problems = accept_problems(problems, accepted, now, notes)
    preface, held, still, record = [], [], [], {}
    if a.state:
        state, opened = read_state(a.state, now), read_open(a.state, now)
        confirmed, first, same = confirm(problems, state, generated_at)
        if state is None and any(getattr(p, "waits", False) for p in problems):
            preface.append(f"no usable record of the last run (missing, unreadable or over {STATE_HOURS:g} h old), "
                           "so no first sighting waits")
        new, held, still, record = sort_alerts(confirmed, problems, opened, now)
        build = generated_at if snapshot_read else (state or {}).get("generated_at")
        write_state(a.state, remembered(problems, state, snapshot_read), build, now, record)
    else:
        new, first, same = list(problems), [], []
    if a.test_failure:
        new.append(Problem("TEST: a failure asked for by hand (--test-failure); nothing is wrong", "test"))

    def since(p):
        return record[p.id]["first"]
    lines = (preface + new + [f"first sighting, fails if still there next run: {p}" for p in first]
             + [f"same build as the last run, waits for a newer one: {p}" for p in same]
             + [f"held since {since(p)}, fails at {hold_hours(p.id):g} h: {p}" for p in held]
             + [f"still open since {since(p)}: {p}" for p in still])
    text = "\n".join(lines) if lines else f"all programs current at {now:%Y-%m-%dT%H:%MZ}"
    if notes:
        text += "\n" + "\n".join(notes)
    print(text)
    for p in new:
        print(f"::error::{p}")
    for p in first:
        print(f"::warning::first sighting (fails if still there next run): {p}")
    for p in same:
        print(f"::warning::same build as the last run (waits for a newer one): {p}")
    if held or still:
        print(f"::notice::{len(still)} still open and {len(held)} held, none new; the run's summary lists them")
    doc = open_list((("new", new), ("first sighting", first), ("same build", same), ("held", held),
                     ("still open", still)), record, notes, generated_at, now)
    if a.open:
        with open(a.open, "w", encoding="utf-8") as f:
            json.dump(doc, f, indent=1, ensure_ascii=False)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(summary(doc))
    url = os.environ.get("HC_PING_URL", "").rstrip("/")
    if url:
        ping(url + ("/fail" if a.test_failure else ""), text)
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
