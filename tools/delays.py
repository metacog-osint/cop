"""How long each source's items usually take to reach COP, measured from COP's own ledger. Standard library only.

    python tools/delays.py --ledger out/history-in/ledger --publish out/history-new [--before 2026-12-29]

The ledger (tools/ledger.py) logs an item once when COP's build first sees it, with the whole item, so the time from
the item's own date to that first line is a delay that can be measured. It is COP's delay: the publisher's, plus the
program's schedule, plus COP's (a build about every two hours). Two dates are used, each on its own:

    event   the item's event_start, when what it describes began
    dated   the date the publisher put on it: the first source's published_at, else the item's data_as_of

What is left out of the figures, and counted beside them:
    found_late      the item's date is before COP's first line from that source, so it was there before COP began to
                    read the source, and its delay says when the reading began and nothing of the source
    ahead           the date is after the first sight: a scheduled closure, a forecast, a launch
    no_time         the item gives no such date, or gives only a month
Id churn (an item ended and logged as new in the same build) and an id the ledger has already logged count for nothing.

build_time_only: for most items of the source, data_as_of is within BUILD_MINUTES of the program's own build, so it is
the time of the reading and not of the publication, and no `dated` figure is given. day_precision: most of the dates give
only the day, so the delay is counted from 00:00 UTC of that day and can be up to 24 hours too long. A source with
fewer than MIN_ROWS rows gets no figure. A delay longer than the time COP has read the source cannot show (from_day).

A source here is one kind of item from one publisher: the start of the id and the item's first source. mcp/tools.js
finds an item's row by the same two (kind_of there is kindOf; tests on both sides hold the same examples).
"""
import argparse
import json
import re
import sys
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate  # noqa: E402
import history  # noqa: E402

FORMAT = "cop-delays/1"
JOIN = {"id": "delays", "version": "0.1", "published": True, "inputs": []}   # inputs: every program, set in build()
WINDOW_DAYS = 30
MIN_ROWS = 20
BUILD_MINUTES = 10
MOST = 0.8
NOTE = ("Hours from an item's own date to the first COP build that carried it, over the window: the publisher's delay, the "
        "program's schedule and COP's own build every two hours together. median_hours is the usual delay, and slow_hours is the "
        "one that nine items in ten were within. event counts from when what the item describes began, and dated from the date "
        "its publisher gave it. day_precision true means most dates give only the day, so the delay is counted from 00:00 UTC and "
        "can be up to 24 hours too long. build_time_only true means the item's date is only the time the program read it, so when "
        "it was published is not known. found_late items were there before COP began to read the source (from_day) and are "
        "left out, as are items dated ahead of the day they were seen. too_few means under min_rows items, so no figure. "
        "A usual delay describes the past and does not promise when the next item will come.")
WORDY = re.compile(r"[A-Za-z][A-Za-z0-9-]*")


def kind_of(item_id):
    """The kind of item an id names: "wake:ukmto", "watchfloor:country" (its date left out), "noisefloor-event"."""
    s = str(item_id or "")
    if ":" not in s:
        return "-".join(s.split("-")[:2])
    head, *rest = s.split(":")
    word = next((x for x in rest[:-1] if WORDY.fullmatch(x)), None)
    return f"{head}:{word}" if word else head


def instant(s):
    """(aware datetime, only the day is known) or (None, False)."""
    s = str(s or "")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        s += "T00:00:00Z"
    try:
        t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None, False
    t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    return t, (t.hour, t.minute, t.second) == (0, 0, 0)


def first_lines(folder, before=None):
    """The ledger's first line of each item id, in order: (at, program, id, properties). Churn is left out."""
    seen = set()
    for day, f in sorted(history.log_files(folder)):
        if before and day >= before:
            continue
        lines = []
        with history._open(f) as fh:
            for text in fh:
                try:
                    lines.append(json.loads(text))
                except ValueError:
                    continue
        key = lambda x: (x.get("at"), x.get("subject_id") or x.get("id"))  # noqa: E731
        ended = {key(x) for x in lines if x.get("change") == "ended"}
        for x in lines:
            i = x.get("id")
            if x.get("change") != "new" or not i or i in seen:
                continue
            seen.add(i)
            at, _ = instant(x.get("at"))
            p = (x.get("item") or {}).get("properties") or {}
            if at:
                yield at, x.get("program") or p.get("program"), i, p, key(x) in ended


def figure(delays, days, min_rows):
    n = len(delays)
    if not n:
        return None
    if n < min_rows:
        return {"n": n, "too_few": True}
    v = sorted(delays)
    at = lambda q: round(v[min(n - 1, max(0, -(-n * q // 100) - 1))], 1)  # noqa: E731  nearest rank
    out = {"n": n, "median_hours": at(50), "slow_hours": at(90)}
    if days >= MOST * n:
        out["day_precision"] = True
    return out


def measure(lines, last_day, window=WINDOW_DAYS, min_rows=MIN_ROWS):
    start = datetime.combine(last_day - timedelta(days=window - 1), datetime.min.time(), timezone.utc)
    end = datetime.combine(last_day + timedelta(days=1), datetime.min.time(), timezone.utc)
    first, groups = {}, {}
    for at, program, item_id, p, churn in lines:
        src = (p.get("sources") or [{}])[0] or {}
        k = (program, kind_of(item_id), src.get("id") or "")
        first.setdefault(k, at)
        if churn or not start <= at < end:
            continue
        g = groups.setdefault(k, {"rows": 0, "publisher": None, "stamped": 0, "own": 0, "event": [], "dated": []})
        g["rows"] += 1
        g["publisher"] = src.get("publisher") or g["publisher"]
        g["event"].append((at, p.get("event_start"), p.get("event_time_precision")))
        if src.get("published_at"):
            g["own"] += 1
            g["dated"].append((at, src["published_at"], None))
        else:
            made, _ = instant(p.get("published_at"))
            data, _ = instant(p.get("data_as_of"))
            if made and data and abs((made - data).total_seconds()) <= BUILD_MINUTES * 60:
                g["stamped"] += 1
            g["dated"].append((at, p.get("data_as_of"), p.get("data_as_of_precision")))
    out = []
    for k in sorted(groups, key=lambda k: (str(k[0]), k[1], k[2])):
        g = groups[k]
        row = {"program": k[0], "kind": k[1], "source": k[2] or None, "publisher": g["publisher"],
               "from_day": first[k].strftime("%Y-%m-%d"), "rows": g["rows"]}
        build_only = g["stamped"] >= MOST * g["rows"]
        left = defaultdict(int)
        for basis in ("event", "dated"):
            if basis == "dated" and build_only:
                continue
            delays, days, skipped = [], 0, defaultdict(int)
            for at, said, precision in g[basis]:
                t, midnight = instant(said)
                if t is None or precision in ("month", "year"):
                    skipped["no_time"] += 1
                elif t > at:
                    skipped["ahead"] += 1
                elif t < first[k]:
                    skipped["found_late"] += 1
                else:
                    delays.append((at - t).total_seconds() / 3600)
                    days += midnight or precision == "day"
            fig = figure(delays, days, min_rows)
            if fig or skipped:
                row[basis] = {**(fig or {"n": 0}), **skipped}
        if build_only:
            row["build_time_only"] = True
        out.append(row)
    return out


def build(ledger, publish, before=None, now=None, window=WINDOW_DAYS):
    days = [d for d, _ in history.log_files(ledger) if not before or d < before]
    if not days:
        raise SystemExit("delays: the ledger has no closed day")
    last = date.fromisoformat(max(days))
    sources = measure(first_lines(ledger, before), last, window)
    JOIN["inputs"] = sorted({s["program"] for s in sources})
    doc = {"format": FORMAT, "built_at": now or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "join": dict(JOIN),
           "note": NOTE, "window": {"from": str(max(last - timedelta(days=window - 1), date.fromisoformat(min(days)))), "to": str(last), "days": window},
           "min_rows": MIN_ROWS, "ledger_from": min(days), "sources": sources}
    gate.write(JOIN, doc, Path(publish), ("delays.json",))
    return doc


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--ledger", required=True, help="folder of the ledger's day files (<day>.jsonl.gz)")
    ap.add_argument("--publish", required=True, help="folder for delays.json")
    ap.add_argument("--before", help="leave out this UTC day and later (the build passes today: closed days only)")
    ap.add_argument("--now", help="build time to stamp (tests)")
    a = ap.parse_args(argv)
    doc = build(a.ledger, a.publish, a.before, a.now)
    given = sum(1 for s in doc["sources"] if any("median_hours" in s.get(b, {}) for b in ("event", "dated")))
    print(f"delays: {doc['window']['from']}..{doc['window']['to']}, {len(doc['sources'])} sources, {given} with a figure")
    return 0


if __name__ == "__main__":
    sys.exit(main())
