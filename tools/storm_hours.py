"""The storm-hours join: GPS interference and outage items whose own hours met NOAA G3 or higher geomagnetic storm
hours, or the period of an ICAO space weather advisory for GNSS.

It reads COP's snapshot (Noisefloor's interference items and Blackout's outage items) and Noisefloor's space weather
file (contract nf-swx/1, read with tools/swx.py), and lists the two side by side. The rule, stated in
config/joins.json and carried in every output:

  - An item is "in storm hours" when its own hours (swx.item_window) meet a 3-hour planetary Kp window that NOAA's
    thresholds put at G3 or higher (Kp 7 or more), or meet the valid period of an ICAO advisory whose effect is GNSS
    and in which the centre observed a level. An advisory issued as a forecast is listed and marked forecast, not counted.
  - An item is "not in storm hours" only when the 7-day record covers all of its hours and they met neither.
  - An item is "not read" when the file cannot be read or is over the age config/swx.json allows, when a block of it
    is not current, or when the record does not cover all of the item's hours and the part it covers met no storm
    hours. "Not read" is never counted as "not in storm hours".
  - Noisefloor items: the id prefixes of the `gnss` rule for Noisefloor in config/swx.json. Blackout items: the id
    prefixes the register entry lists (outages, radar outages, US power outages).
  - The base rate comes before any reading. From the file: the share of the record's 3-hour windows at G3 or higher,
    the share of its hours under a counted GNSS advisory and the share that were storm hours, with the number of
    items timing alone would put there beside the number seen, and the day each compared item began (a snapshot
    holds mostly the latest days' items, so they are not spread evenly over the record). From NOAA: the average
    frequency of G3, G4 and G5 in NOAA's Space Weather Scales table, copied into the register entry with its address
    and the date read. From a per-day index (rows `day`, `g_max`, `icao_gnss`, `complete`), when one is given or the
    base address offers one: the share of complete days on record that had either.
  - The join lists what was measured in the same hours. It never gives space weather as the cause of an item, puts
    no number on any single item, and changes no tier, strength or pick.
  - Declared inputs: noisefloor and blackout. `published` is off: the join writes only where --out says.

    python tools/storm_hours.py --snapshot site/data/today.geojson [--swx current.json] [--days index.json] \
        [--out out] [--publish site/data] [--now 2026-12-10T20:30:00Z]

Standard-library Python only.
"""

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import joins  # noqa: E402
import swx  # noqa: E402

JOIN = joins.join_block("storm-hours")  # stated in config/joins.json
ENTRY = joins.entry("storm-hours")
NAME = ENTRY["public_name"]
G_MIN = ENTRY["storm"]["g_min"]
EFFECT = ENTRY["storm"]["advisory_effect"]
COUNTED = frozenset(ENTRY["storm"]["advisory_status_counted"])
RECORD = timedelta(days=ENTRY["base_rate_days"])
IN, OUT, NOT_READ = "in storm hours", "not in storm hours", "not read"
DAYS_URL = swx.CONFIG["url"].rsplit("/", 1)[0] + "/index.json"
NOTE = ("This join lists what was measured in the same hours: an item's own hours beside NOAA's planetary Kp index "
        "and the ICAO space weather advisories for GNSS. Timing alone puts some items in storm hours, so the base "
        "rate is stated first and says how many. The join never gives space weather as the cause of an item, puts no "
        "number on any single item, and changes no tier, strength or pick. An item that is not read is never counted "
        "as not in storm hours.")
CAVEAT = ("Both of those counts place an item anywhere in the record with equal weight. A snapshot holds mostly the "
          "latest days' items (items_by_day gives the day each compared item began), so when storm hours fall on those "
          "days most items meet them by timing alone.")


def prefixes():
    """{program: id prefixes} of the items this join reads. Noisefloor's come from config/swx.json (its `gnss` rule),
    Blackout's from the register entry."""
    nf = next(r for r in swx.CONFIG["context"] if r["program"] == "noisefloor" and r["effect"] == "gnss")
    return {"noisefloor": tuple(nf["id_prefix"]), "blackout": tuple(ENTRY["items"]["blackout"]["id_prefix"])}


def subjects(snapshot):
    """The snapshot's item properties this join reads, in snapshot order."""
    want = prefixes()
    out = []
    for f in (snapshot.get("features") if isinstance(snapshot, dict) else snapshot) or []:
        p = f.get("properties") or {}
        program = p.get("cop_program") or p.get("program")
        if program in want and str(p.get("id") or "").startswith(want[program]):
            out.append(p)
    return out


# --- spans of time ---------------------------------------------------------------------------------------------------

def _merge(spans):
    out = []
    for a, b in sorted(s for s in spans if s[1] > s[0]):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def _clip(spans, lo, hi):
    return [(max(a, lo), min(b, hi)) for a, b in spans if min(b, hi) > max(a, lo)]


def _hours(spans):
    return sum((b - a).total_seconds() for a, b in spans) / 3600


def _pct(part, whole):
    return round(100 * part / whole, 1) if whole else None


def _n(x):
    """A count of hours or items without a trailing .0."""
    return f"{x:g}"


def placement_share(length, storm, r0, r1):
    """The share of the places an item of this length could sit inside the record at which it would meet storm hours.
    For an item of no length this is the share of the record's hours that were storm hours."""
    room = (r1 - r0) - length
    if room <= timedelta(0):
        return 1.0 if storm else 0.0
    hit = _merge(_clip([(a - length, b) for a, b in storm], r0, r1 - length))
    return min(1.0, sum((b - a).total_seconds() for a, b in hit) / room.total_seconds())


# --- the space weather record ----------------------------------------------------------------------------------------

def advisory_row(a):
    """One ICAO advisory as the join lists it. Its id sits under `advisory`: the gate reads every `id` as an item."""
    return {"advisory": a.get("id"), "centre": a.get("centre"), "effect": a["effect"],
            "level": a.get("level") or a.get("forecast_level"),
            "status": a.get("status"), "area": a.get("area"), "valid_from": a["valid_from"],
            "valid_to": a.get("valid_to"), "counted": counted(a), "forecast": swx.is_forecast(a)}


def counted(a):
    """True for an advisory that counts: the centre observed a level (a forecast alone never counts) and its status
    is one the register lists."""
    return str(a.get("status") or "").strip().lower() in COUNTED and not swx.is_forecast(a)


def record(doc, rep, now):
    """What the file gives this join: its state, the Kp windows of the last 7 days it carries and the GNSS
    advisories, each side marked unread with the reason when it is not current."""
    st = swx.status(doc, rep, now)
    out = {"state": st["state"], "why": st["why"], "as_of": st["as_of"], "age_hours": st["age_hours"],
           "windows": [], "gnss": [], "kp_unread": st["why"], "advisories_unread": st["why"], "credits": []}
    if st["state"] != "current":
        return out
    windows = [] if "unread" in st["scales"]["G"] else [w for w in swx.kp_windows(doc) if w[0] <= now]
    if windows:
        windows = [w for w in windows if w[1] > windows[-1][1] - RECORD]
    out["windows"] = windows
    out["kp_unread"] = st["scales"]["G"].get("unread") or (None if windows else "the file carries no planetary Kp record")
    out["advisories_unread"] = st["advisories"].get("unread")
    if not out["advisories_unread"]:
        # one advisory can name two effects ("HF COM AND GNSS")
        out["gnss"] = [a for a in swx.advisories(doc) if EFFECT in a["effect"].split(" AND ")]
    # Named as the file names them, without the file's own source ids (the gate reads every `id` as an item).
    out["credits"] = [{k: v for k, v in c.items() if k != "id"} for c in st["credits"]]
    return out


def _counted_spans(rec, now):
    """The valid periods of the GNSS advisories that count: one in force runs to now, one with no later advisory on
    file to its newest advisory."""
    return [(swx.utc(a["valid_from"]), swx.covers_to(a) or now) for a in rec["gnss"] if counted(a)]


def storm_spans(rec, now):
    """(record start, record end, G3+ window spans, counted advisory spans, storm spans), the last three merged and
    kept inside the record. None when either side of the record was not read."""
    if rec["kp_unread"] or rec["advisories_unread"]:
        return None
    r0, r1 = rec["windows"][0][0], rec["windows"][-1][1]
    kp = _merge([(w[0], w[1]) for w in rec["windows"] if w[3] is not None and w[3] >= G_MIN])
    adv = _merge(_clip(_counted_spans(rec, now), r0, r1))
    return r0, r1, kp, adv, _merge(kp + adv)


# --- one item --------------------------------------------------------------------------------------------------------

def _covered(hit, start, seen_to):
    """True when the windows that meet the item's hours cover all of them, with no gap."""
    return bool(hit) and hit[0][0] <= start and hit[-1][1] >= seen_to and \
        all(b[0] <= a[1] for a, b in zip(hit, hit[1:]))


def _advisory_words(rows):
    if not rows:
        return ""
    return " ICAO GNSS advisories whose period met these hours: " + "; ".join(
        " ".join(str(x) for x in (r["centre"], r["level"]) if x)
        + (", issued as a forecast, not counted" if r["forecast"] else f", {r['status']}" if r["counted"]
           else ", not counted") for r in rows) + "."


def read_item(p, rec, now):
    """One item row: its hours, the highest Kp and G in them, the GNSS advisories whose period met them, and a
    reading."""
    program = p.get("cop_program") or p.get("program")
    row = {"id": p["id"], "program": program, "title": p.get("title")}
    url = (p.get("visual") or {}).get("url") if isinstance(p.get("visual"), dict) else None
    if isinstance(url, str):
        row["url"] = url

    def not_read(why):
        return row | {"reading": NOT_READ, "why": why, "text": f"Not read: {why}."}

    if rec["state"] != "current":
        return not_read(rec["why"])
    span = swx.item_window(p)
    if span is None:
        return not_read("the item gives no time")
    start, end = span
    row |= {"from": swx.iso(start), "to": swx.iso(end)}
    if start > now:
        return not_read("the item's hours are still ahead")
    seen_to = min(end, now)
    hit = [w for w in rec["windows"] if w[0] <= seen_to and w[1] > start]
    found = [advisory_row(a) for a in rec["gnss"]
             if swx.utc(a["valid_from"]) <= seen_to and (swx.covers_to(a) is None or swx.covers_to(a) >= start)]
    if not rec["kp_unread"]:
        if not hit:
            return not_read("its hours fall outside the 7-day planetary Kp record in the file")
        top = max(hit, key=lambda w: w[2])
        row |= {"kp_max": top[2], "g": max(w[3] for w in hit), "kp_at": swx.iso(top[0]),
                "kp_basis": "estimated" if any(w[4] != "observed" for w in hit) else "observed"}
    covered = not rec["kp_unread"] and _covered(hit, start, seen_to)
    row |= {"advisories": found, "partial": not covered}
    met = (["kp"] if row.get("g", 0) >= G_MIN else []) + (["advisory"] if any(r["counted"] for r in found) else [])
    measured = ""
    if "kp_max" in row:
        measured = (f"NOAA's planetary Kp index reached {row['kp_max']:g} in "
                    + ("this item's hours" if covered else "the part of this item's hours that the record covers")
                    + f": {swx.level_words('G', row['g'])}."
                    + (" Some of these values are NOAA's estimates, not yet final." if row["kp_basis"] == "estimated" else ""))
    measured += _advisory_words(found)
    if met:
        return row | {"reading": IN, "met": met, "text": (measured + " " + swx.NOT_CAUSE).strip()}
    if rec["kp_unread"] or rec["advisories_unread"]:
        return not_read("part of the space weather file is not current ("
                        + (rec["kp_unread"] or rec["advisories_unread"]) + ")")
    if not covered:
        return not_read("the 7-day record does not cover all of its hours, and the part it covers met no storm hours")
    return row | {"reading": OUT, "met": [], "text": measured.strip()}


# --- the base rate ---------------------------------------------------------------------------------------------------

def from_file(rec, rows, now):
    """The base rate the file itself gives, and the count timing alone would put in storm hours beside the count
    seen. Only items whose hours lie wholly inside the record are compared."""
    spans = storm_spans(rec, now)
    if spans is None:
        why = rec["kp_unread"] or rec["advisories_unread"]
        return {"read": False, "why": why,
                "sentence": f"No base rate from the space weather file: {why}. No item is counted as not in storm hours."}
    r0, r1, kp, adv, storm = spans
    windows = rec["windows"]
    g3 = sum(1 for w in windows if w[3] is not None and w[3] >= G_MIN)
    hours = _hours(_merge([(w[0], w[1]) for w in windows]))
    share = _hours(storm) / hours if hours else 0.0
    compared = [r for r in rows if r["reading"] in (IN, OUT) and not r["partial"]]
    seen = sum(1 for r in compared if r["reading"] == IN)
    by_length = sum(placement_share(min(swx.utc(r["to"]), now) - swx.utc(r["from"]), storm, r0, r1) for r in compared)
    out = {"read": True, "record_from": swx.iso(r0), "record_to": swx.iso(r1), "windows": len(windows),
           "windows_g3_or_higher": g3, "windows_share_pct": _pct(g3, len(windows)),
           "record_hours": round(hours, 1), "gnss_advisory_hours": round(_hours(adv), 1),
           "gnss_advisory_share_pct": _pct(_hours(adv), hours),
           "storm_hours": round(_hours(storm), 1), "storm_share_pct": _pct(_hours(storm), hours),
           "items_compared": len(compared), "seen_in_storm_hours": seen,
           "expected_by_hours_share": round(len(compared) * share, 1), "expected_by_own_length": round(by_length, 1),
           "items_by_day": {}, "caveat": CAVEAT}
    for r in sorted(compared, key=lambda r: r["from"]):
        out["items_by_day"][r["from"][:10]] = out["items_by_day"].get(r["from"][:10], 0) + 1
    out["sentence"] = (
        f"In the record from {out['record_from']} to {out['record_to']}, {g3} of {len(windows)} 3-hour windows "
        f"{'was' if g3 == 1 else 'were'} at G{G_MIN} or higher ({out['windows_share_pct']}%), and {_n(out['gnss_advisory_hours'])} of "
        f"{_n(out['record_hours'])} hours were under a counted ICAO GNSS advisory ({out['gnss_advisory_share_pct']}%); "
        f"{_n(out['storm_hours'])} hours were storm hours by this join's rule ({out['storm_share_pct']}%). "
        f"Of {len(compared)} item{'s' if len(compared) != 1 else ''} whose hours lie wholly inside the record, "
        f"{seen} met storm hours. Timing alone would put about {_n(out['expected_by_hours_share'])} of them there "
        f"if each item were a single moment, and about {_n(out['expected_by_own_length'])} counting each item's own length. "
        + CAVEAT)
    return out


def noaa_long_run():
    """NOAA's own average frequency for each level from G3 up, as the register entry copies it from NOAA's table."""
    src = ENTRY["noaa_scales"]
    days_in_cycle = src["cycle_years"] * 365.25
    levels = [dict(row, share_of_days_pct=round(100 * row["days_per_cycle"] / days_in_cycle, 1)) for row in src["G"]]
    return {"source": src["source"], "url": src["url"], "read_on": src["read_on"], "cycle_years": src["cycle_years"],
            "levels": levels,
            "sentence": ("NOAA's Space Weather Scales table gives the average frequency of each geomagnetic storm level "
                         f"over one solar cycle ({src['cycle_years']} years): "
                         + "; ".join(f"{r['level']} ({r['name']}, {r['kp']}) {r['events_per_cycle']} per cycle "
                                     f"({r['days_per_cycle']} days per cycle)" for r in levels)
                         + ". The share of days is COP's arithmetic from those figures: "
                         + ", ".join(f"{r['level']} about {r['share_of_days_pct']}%" for r in levels) + ".")}


def read_days(src):
    """(rows, None) from a per-day index, or (None, why). The index may not exist yet, so any failure is a reason,
    never an error."""
    if str(src).startswith("https://"):
        doc, rep = swx.fetch(src)
        if doc is None:
            return None, f"no per-day index was read ({rep.get('error') or 'no detail'})"
    else:
        try:
            doc = json.loads(Path(src).read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            return None, f"no per-day index was read ({type(e).__name__}: {Path(src).name})"
    rows = doc if isinstance(doc, list) else (doc.get("days") or doc.get("rows")) if isinstance(doc, dict) else None
    if not isinstance(rows, list):
        return None, "the per-day index carries no rows"
    return [r for r in rows if isinstance(r, dict)], None


def from_days(days):
    """The longer record, by day: of the complete days in the index, how many reached G3 or higher and how many had
    an ICAO GNSS advisory."""
    rows, why = days if days else (None, "no per-day index was given")
    if rows is None:
        return {"read": False, "why": why}
    done = [r for r in rows if r.get("complete") is True and swx.utc(r.get("day")) is not None
            and isinstance(r.get("g_max"), (int, float)) and not isinstance(r.get("g_max"), bool)]
    if not done:
        return {"read": False, "why": "the per-day index has no complete day"}
    g3 = [r for r in done if r["g_max"] >= G_MIN]
    adv = [r for r in done if r.get("icao_gnss") is True or
           (isinstance(r.get("icao_gnss"), (int, float)) and not isinstance(r.get("icao_gnss"), bool) and r["icao_gnss"] > 0)]
    either = {r["day"] for r in g3} | {r["day"] for r in adv}
    first, last = min(r["day"] for r in done)[:10], max(r["day"] for r in done)[:10]
    return {"read": True, "complete_days": len(done), "first": first, "last": last, "g3_or_higher_days": len(g3),
            "gnss_advisory_days": len(adv), "storm_days": len(either), "storm_days_share_pct": _pct(len(either), len(done)),
            "sentence": (f"Of {len(done)} complete days on record from {first} to {last}, {len(g3)} reached G{G_MIN} or "
                         f"higher and {len(adv)} had an ICAO GNSS advisory; {len(either)} had either "
                         f"({_pct(len(either), len(done))}%).")}


# --- the document ----------------------------------------------------------------------------------------------------

def run(snapshot, doc, rep, now, days=None):
    """The join's document. `doc` and `rep` are the space weather file and its read report (swx.read_local or
    swx.fetch); `days` is read_days' result, or None when no per-day index was looked for."""
    rec = record(doc, rep, now)
    rows = [read_item(p, rec, now) for p in subjects(snapshot)]
    counts = {"items": len(rows)} | {k: sum(1 for r in rows if r["reading"] == k) for k in (IN, OUT, NOT_READ)}
    counts["by_program"] = {
        prog: {"items": sum(1 for r in rows if r["program"] == prog)}
        | {k: sum(1 for r in rows if r["program"] == prog and r["reading"] == k) for k in (IN, OUT, NOT_READ)}
        for prog in prefixes()}
    weather = {"state": rec["state"], "why": rec["why"], "as_of": rec["as_of"], "age_hours": rec["age_hours"],
               "contract": swx.CONFIG["contract"], "source": swx.CONFIG["url"],
               "max_age_hours": swx.CONFIG["max_age_hours"], "credits": rec["credits"]}
    if rec["state"] == "current":
        weather["kp"] = {"unread": rec["kp_unread"]} if rec["kp_unread"] else {
            "windows": len(rec["windows"]), "from": swx.iso(rec["windows"][0][0]), "to": swx.iso(rec["windows"][-1][1])}
        weather["gnss_advisories"] = {"unread": rec["advisories_unread"]} if rec["advisories_unread"] else \
            [advisory_row(a) for a in rec["gnss"]]
    return {"join": dict(JOIN), "generated_at": swx.iso(now),
            "snapshot_generated_at": snapshot.get("generated_at") if isinstance(snapshot, dict) else None,
            "note": NOTE, "readings": dict(ENTRY["reading"]), "space_weather": weather,
            "base_rate": {"from_file": from_file(rec, rows, now), "noaa_long_run": noaa_long_run(),
                          "by_day": from_days(days)},
            "counts": counts, "items": rows}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--snapshot", required=True)
    ap.add_argument("--swx", help="a local copy of the space weather file (contract nf-swx/1) instead of fetching it")
    ap.add_argument("--days", help="a per-day index (rows day, g_max, icao_gnss, complete), a path or an https URL; "
                                   "without --swx the base address is tried, and its absence is tolerated")
    ap.add_argument("--out", default=str(ROOT / "out"))
    ap.add_argument("--publish", help="site/data: written only when the join's own published switch is on")
    ap.add_argument("--now", help="read as of this ISO UTC instant (tests)")
    a = ap.parse_args(argv)
    now = swx.utc(a.now) if a.now else datetime.now(timezone.utc).replace(microsecond=0)
    snapshot = json.loads(Path(a.snapshot).read_text(encoding="utf-8"))
    doc, rep = swx.read_local(a.swx) if a.swx else swx.fetch(swx.CONFIG["url"])
    days = read_days(a.days) if a.days else (None if a.swx else read_days(DAYS_URL))
    out = run(snapshot, doc, rep, now, days)
    v = gate.write(JOIN, out, a.out, [NAME])
    c = out["counts"]
    print(f"storm-hours: {out['base_rate']['from_file']['sentence']} Items: {c['items']}; {c[IN]} {IN}, "
          f"{c[OUT]} {OUT}, {c[NOT_READ]} {NOT_READ}. ({v['review_class']})")
    if a.publish:
        if JOIN["published"]:
            gate.write(JOIN, out, a.publish, [NAME])
        else:
            print("storm-hours: published is off; nothing written to " + a.publish)
    return 0


if __name__ == "__main__":
    sys.exit(main())
