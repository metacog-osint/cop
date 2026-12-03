"""COP's shared matcher and the co-occurrence diagnostic: which layers departed from their own normal at the same place
in the same window, with independent source groups counted once, and how often that happens anyway.

The matcher (`meet`) takes a snapshot's items, a place key and a window, and returns, per place, each layer's departing
items side by side. It adds nothing up: it lists the layers and counts the independent source groups behind them.

Departure, one rule for every layer, in order:

  1. An item with a rarity figure (COP's `cop_rarity`, otherwise the program's own `signal.exceedance`) departs when
     the figure is 1 in 20 or rarer (exceedance <= 0.05) and its event time overlaps the window.
  2. An item with no figure departs on a change (feed contract 2.1): `last_change` "new" or "raised", tier "anomaly"
     or "warning", with `last_change_at` inside the window. A standing condition ("none", "changed", "lowered") never
     departs.
  3. Never: a forecast (`kind` "forecast", Vis), a Wake transit or port count (a condition: PortWatch lags), a stale
     copy, or an item its program says has ended.

Place keys: `country` (`countries`, leaving out items whose `place_basis` is "named": a place named in passing is not
where the thing happened), `cell` (`cop_cells`, H3 resolution 2, location items only) and `sea` (`sea_areas`). One
subject (`subject_id`) gives one item per place. Independence is the kit's coverage rule (tic-coverage/1): the groups
are the sources' independence groups; two layers on one group count once; the suite's own readings and state media
are listed apart and never counted.

The diagnostic runs the matcher over every place on this snapshot and on each archived daily snapshot of the 30 UTC
days before it, and writes, per place, how many of those days had as many independent groups or more, and,
suite-wide, how many places reach each count on a typical day. Beside them it states the count expected if every
layer departed at the place independently of the others, at its own rate over the same days. It is a diagnostic: it
is written to out/ and kept in the release "cooccurrence", never to site/, functions/ or mcp/ (tools/gate.py refuses
it there while its publish switch is off). It states no cause and no likelihood.

    python tools/meet.py --snapshot site/data/today.geojson --archive out/rates-archive --out out/cooccurrence

Standard-library Python.
"""

import argparse
import json
import statistics
import sys
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "doctrine" / "kit" / "python"))
import gate  # noqa: E402
import snapshot as snap  # noqa: E402
import triage as tri  # noqa: E402
from tic_doctrine import contract, ladder  # noqa: E402

FORMAT = "cop-cooccurrence/1"
JOIN = {"id": "cooccurrence", "version": "0.1", "published": False, "inputs": []}  # inputs: every program, in build()
KEYS = ("country", "cell", "sea")
WINDOW_HOURS = 72          # the window and the change rule's hold
RARE_AT = 0.05             # a rarity figure departs at 1 in 20 or rarer
RATE_DAYS = 30             # archived UTC days before this snapshot's day
DEPART_CHANGES = ("new", "raised")
DEPART_TIERS = ("anomaly", "warning")
CONDITION_PREFIXES = ("wake:chokepoint:", "wake:port:")   # PortWatch counts: a condition, never a departure
WRITE_NAME = "latest.json"


def program_of(p):
    return p.get("cop_program") or p.get("program") or gate.layer_of(p.get("id"))[0]


def figure(p):
    """The item's rarity figure (exceedance, 0-1): COP's own, else the program's, else None."""
    r = p.get("cop_rarity")
    if isinstance(r, dict) and isinstance(r.get("exceedance"), (int, float)) and not isinstance(r["exceedance"], bool):
        return float(r["exceedance"])
    s = p.get("signal")
    own = s.get("exceedance") if isinstance(s, dict) else None
    if isinstance(own, (int, float)) and not isinstance(own, bool) and 0 < own <= 1:
        return float(own)
    return None


def interval(p):
    """(start, end) of what the item describes: the kit's event_interval, else its data_as_of alone."""
    iv = contract.event_interval(p)
    if iv:
        start, end = iv
        return (start or end), end
    at = contract.parse_utc(p.get("data_as_of"))
    return (at, at) if at else None


def departs(p, now, hours=WINDOW_HOURS):
    """Why the item departs ("rarity" or "change"), or None. now: an aware datetime (the snapshot's time)."""
    if p.get("kind") == "forecast" or str(p.get("id") or "").startswith(CONDITION_PREFIXES):
        return None
    if p.get("cop_stale") or snap.no_longer_current(p, now):
        return None
    lo = now - timedelta(hours=hours)
    ex = figure(p)
    if ex is not None:
        iv = interval(p)
        if ex <= RARE_AT and iv and iv[0] <= now and iv[1] >= lo:
            return "rarity"
        return None
    if p.get("last_change") not in DEPART_CHANGES or p.get("tier") not in DEPART_TIERS:
        return None
    at = contract.parse_utc(p.get("last_change_at"))
    return "change" if at and lo <= at <= now + timedelta(hours=1) else None


def places_of(p, key):
    """The places an item stands at under a key."""
    if key == "country":
        if p.get("place_basis") == "named":
            return []
        return sorted({c for c in p.get("countries") or [] if isinstance(c, str) and len(c) == 2})
    if key == "cell":
        return sorted({c for c in p.get("cop_cells") or [] if isinstance(c, str)})
    if key == "sea":
        return sorted({s for s in p.get("sea_areas") or [] if isinstance(s, str)})
    raise ValueError(f"unknown place key {key!r}")


def _row(p, why):
    return {"id": p.get("id"), "title": p.get("title"), "tier": p.get("tier"), "why": why,
            "last_change": p.get("last_change"), "at": p.get("last_change_at") or p.get("data_as_of"),
            "exceedance": figure(p)}


def meet(features, now, key, hours=WINDOW_HOURS):
    """Per place: each layer's departing items and the independent groups behind them. {place: record}"""
    held = {}
    for f in features:
        p = f.get("properties") if f.get("type") == "Feature" else f
        p = p or {}
        why = departs(p, now, hours)
        if not why:
            continue
        subject = p.get("subject_id") or p.get("id")
        for place in places_of(p, key):
            held.setdefault(place, {}).setdefault(subject, (p, why))
    out = {}
    for place, by_subject in held.items():
        items = [p for p, _ in by_subject.values()]
        cov = ladder.coverage_place(place, place, items)
        layers = {}
        for p, why in sorted(by_subject.values(), key=lambda t: str(t[0].get("id"))):
            layers.setdefault(program_of(p), []).append(_row(p, why))
        out[place] = {"place": place, "key": key, "programs": sorted(layers), "independent": cov["independent"],
                      "groups": [g["id"] for g in cov["groups"]],
                      "set_aside": [g["id"] for g in cov["set_aside"]],
                      "not_counted": [g["id"] for g in cov["not_counted"]],
                      "layers": {k: layers[k] for k in sorted(layers)}}
    return out


def snapshot_time(doc):
    return contract.parse_utc(doc.get("generated_at"))


def has_change_fields(doc):
    """True when the snapshot's items carry contract 2.1's change fields. Archived days before them could depart by
    rule 1 only, so their counts are low by construction and the base rates leave them out."""
    return any(((f.get("properties") or {}).get("last_change") is not None) for f in doc.get("features") or [])


def day_counts(doc, keys=KEYS, hours=WINDOW_HOURS):
    """One archived day, as the base rates need it: per key and place, the independent count and the departing
    programs."""
    now = snapshot_time(doc)
    feats = doc.get("features") or []
    return {k: {pl: {"independent": r["independent"], "programs": r["programs"]}
                for pl, r in meet(feats, now, k, hours).items()} for k in keys}


def _independence_expected(programs, rates, n_days):
    """Days expected with at least len(programs) of the place's layers departing together, if each layer departed
    at its own daily rate, independently. rates: {program: share of days it departed at the place}."""
    m = len(programs)
    ps = list(rates.values())
    dist = [1.0]                       # Poisson-binomial: probability of j layers departing on a day
    for q in ps:
        dist = [a * (1 - q) + (dist[j - 1] * q if j else 0) for j, a in enumerate(dist)] + [dist[-1] * q]
    p_at_least = sum(dist[m:]) if m < len(dist) else 0.0
    return round(p_at_least * n_days, 2)


def base_rates(today, past, key):
    """Fill each of today's places under key with its base rate, and return the suite-wide figures for the key."""
    n = len(past)
    for place, rec in today.items():
        hist = [d[key].get(place) for _, d in past]
        days_as_many = sum(1 for h in hist if h and h["independent"] >= rec["independent"])
        days_layers = sum(1 for h in hist if h and len(h["programs"]) >= len(rec["programs"]))
        rates = {pr: (sum(1 for h in hist if h and pr in h["programs"]) / n if n else 0.0)
                 for pr in rec["programs"]}
        rec["base_rate"] = {"days": n, "days_with_as_many_groups": days_as_many,
                            "days_with_as_many_layers": days_layers,
                            "layer_days": {pr: sum(1 for h in hist if h and pr in h["programs"]) for pr in rec["programs"]},
                            "independence_expected_days": _independence_expected(rec["programs"], rates, n) if n else None}
    top = max([r["independent"] for r in today.values()] + [1])
    suite = []
    for k in range(1, top + 1):
        now_count = sum(1 for r in today.values() if r["independent"] >= k)
        per_day = [sum(1 for h in d[key].values() if h["independent"] >= k) for _, d in past]
        suite.append({"groups_at_least": k, "places_now": now_count,
                      "median_a_day": statistics.median(per_day) if per_day else None,
                      "max_a_day": max(per_day) if per_day else None,
                      "days_with_as_many_places": sum(1 for c in per_day if c >= now_count) if per_day else None})
    return suite


def pick_past(archive_docs, today_day):
    """[(day, doc)] for the RATE_DAYS UTC days before today_day, one snapshot a day (the latest of the day)."""
    by_day = {}
    for doc in archive_docs:
        t = snapshot_time(doc)
        if not t:
            continue
        d = t.date().isoformat()
        if d < today_day and (d not in by_day or snapshot_time(by_day[d]) < t):
            by_day[d] = doc
    return [(d, by_day[d]) for d in sorted(by_day)[-RATE_DAYS:]]


RULE_TEXT = ("A layer departs at a place when one of its items there is 1 in 20 or rarer against its own history "
             f"(COP's figure, else the program's), or, with no figure, when it is new or raised to anomaly or warning "
             f"within the last {WINDOW_HOURS} hours. Forecasts, PortWatch transit and port counts, stale copies and "
             "ended items never depart. Independent source groups are counted once by the kit's coverage rule; the "
             "suite's own readings and state media are listed apart and not counted. Counts are a lower bound: a source "
             "with nothing to report at a place is missed.")


def build(snapshot, archive_docs=()):
    now = snapshot_time(snapshot)
    if now is None:
        raise SystemExit("the snapshot has no generated_at")
    join = dict(JOIN, inputs=sorted(gate.programs() - gate.READ_NOT_DRAWN))
    read = pick_past(archive_docs, now.date().isoformat())
    past_docs = [(d, doc) for d, doc in read if has_change_fields(doc)]
    past = [(d, day_counts(doc)) for d, doc in past_docs]
    feats = snapshot.get("features") or []
    keys = {}
    for key in KEYS:
        today = meet(feats, now, key)
        suite = base_rates(today, past, key)
        places = sorted(today.values(), key=lambda r: (-r["independent"], -len(r["programs"]), r["place"]))
        keys[key] = {"places_with_departures": len(places), "suite": suite, "places": places}
    caveats = []
    if len(read) > len(past):
        caveats.append(f"{len(read) - len(past)} archived days predate the feeds' change fields (contract 2.1) and "
                       "are left out of the base rates: almost nothing could depart on them.")
    if len(past) < RATE_DAYS:
        caveats.append(f"The base rates read {len(past)} archived days, short of the {RATE_DAYS} they are meant to "
                       "read, so they are rough.")
    return {"format": FORMAT, "join": join, "snapshot_generated_at": snapshot.get("generated_at"),
            "window_hours": WINDOW_HOURS, "rare_at": RARE_AT, "rule": RULE_TEXT,
            "archive": {"days": len(past), "from": past[0][0] if past else None, "to": past[-1][0] if past else None,
                        "days_read": len(read), "days_left_out": len(read) - len(past)},
            "keys": keys, "caveats": caveats,
            "note": "A diagnostic of how often layers depart together anyway. It is not a warning, a forecast or a "
                    "finding of cause, and it is not published on the site."}


def safe_out(path):
    out = Path(path).resolve()
    for d in gate.DEPLOYED:
        folder = (gate.ROOT / d).resolve()
        if out == folder or folder in out.parents:
            raise SystemExit("meet.py does not write inside " + d + "/")
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--snapshot", default=tri.PUBLISHED, help="snapshot URL, .geojson file or .geojson.gz archive copy")
    ap.add_argument("--archive", default=None, help="folder of YYYY-MM-DD.geojson.gz daily copies for the base rates")
    ap.add_argument("--out", default=str(gate.ROOT / "out" / "cooccurrence"))
    a = ap.parse_args(argv)
    docs = [tri.load(f) for f in sorted(Path(a.archive).glob("????-??-??.geojson.gz"))] if a.archive else []
    doc = build(tri.load(a.snapshot), docs)
    day = (doc["snapshot_generated_at"] or "unknown")[:10]
    out = safe_out(a.out)
    verdict = gate.write(JOIN | {"inputs": doc["join"]["inputs"]}, doc, out, (f"{day}.json", WRITE_NAME))
    print(f"snapshot {doc['snapshot_generated_at']}  gate: {verdict['review_class']}  archive days "
          f"{doc['archive']['days']} ({doc['archive']['days_left_out']} left out)")
    for key, k in doc["keys"].items():
        print(f"{key}: {k['places_with_departures']} places with a departing layer")
        for s in k["suite"]:
            print(f"    {s['groups_at_least']}+ groups: {s['places_now']} places now; median a day "
                  f"{s['median_a_day']}, max {s['max_a_day']}")
        for r in k["places"][:8]:
            if r["independent"] < 2:
                break
            b = r["base_rate"]
            print(f"    {r['place']}: {', '.join(r['programs'])}; {r['independent']} groups "
                  f"({', '.join(r['groups'])}); as many on {b['days_with_as_many_groups']} of {b['days']} days; "
                  f"independence expects {b['independence_expected_days']} days with as many layers, seen "
                  f"{b['days_with_as_many_layers']}")
    for c in doc["caveats"]:
        print("caveat: " + c)
    print(f"wrote {out / WRITE_NAME}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
