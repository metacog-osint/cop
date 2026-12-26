"""Space weather on the picture: read Noisefloor's file, write COP's status, put the reading beside the items it bears on.

Noisefloor collects space weather once for the suite and publishes it as contract nf-swx/1 (config/swx.json has the
address). COP reads that one file in each build and never the sources behind it. From it this module makes:

- site/data/swx.json: the status for the page and the MCP server. NOAA's G (geomagnetic storm), R (radio blackout) and
  S (solar radiation storm) levels now and NOAA's forecast for the next 3 UTC days, the ICAO space weather advisories
  in force, the effect lines exactly as the file gives them, and each source's name and credit.
- `cop_swx` on each item whose kind config/swx.json lists: the space weather measured in the item's own hours (the
  highest planetary Kp of the 3-hour windows that meet them, NOAA's G level for it, NOAA's R and S levels for the
  same windows, the ICAO advisories that covered them). For an item still ahead, NOAA's forecast for its UTC day,
  labelled a forecast.

Three rules hold everywhere here. The reading is a fact beside the item: never its cause, and it never changes a tier,
a strength or a pick. A level is NOAA's classification, quoted as NOAA's. And no reading is never "quiet": a file that
cannot be read, that names another contract, whose `generated` is over 3 hours old, or whose source for a block is
stale gives "no current reading", with the reason.

    python tools/swx.py --snapshot site/data/today.geojson            # fetch, print the status (writes nothing)
    python tools/swx.py --file tests/fixtures/swx/current.json --now 2026-12-10T20:30:00Z

Standard library only. Readers tolerate missing keys: a block that is absent is left out, never guessed.
"""

import argparse
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "config" / "swx.json").read_text(encoding="utf-8"))
UA = "tic-cop/0.1 (+https://cop.theintelligence.company)"
FIELD = "cop_swx"
# NOAA's names for levels 1 to 5 of each of its three scales (NOAA Space Weather Scales).
LEVEL_NAMES = {1: "minor", 2: "moderate", 3: "strong", 4: "severe", 5: "extreme"}
SCALE_NAMES = {"G": "geomagnetic storm", "R": "radio blackout", "S": "solar radiation storm"}
KP_WINDOW = timedelta(hours=3)
FUTURE_SKEW = timedelta(hours=2)
EFFECT_KEYS = ("gnss", "hf", "satcom", "spacecraft", "power")
NOT_CAUSE = "Measured in the same hours; COP does not give it as the cause of this item."


def utc(s):
    """ISO 8601 UTC string to an aware datetime, or None. A bare date is midnight UTC."""
    if not isinstance(s, str):
        return None
    try:
        dt = datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None


def _level(v):
    """A scale level 0 to 5 as an int, or None."""
    v = _num(v)
    return int(v) if v is not None and 0 <= v <= 5 and int(v) == v else None


def g_from_kp(kp):
    """NOAA's G level for a planetary Kp value, by NOAA's own thresholds: Kp 5 is G1, 6 is G2, 7 is G3, 8 (and 9-)
    is G4, 9 is G5; under 5 is no storm level (0)."""
    kp = _num(kp)
    if kp is None:
        return None
    return max(0, min(5, int(kp) - 4))


def level_words(scale, level):
    """"G2 (moderate) on NOAA's geomagnetic storm scale", or the words for no level."""
    if not level:
        return f"below {scale}1, the lowest level of NOAA's {SCALE_NAMES[scale]} scale"
    return f"{scale}{level} ({LEVEL_NAMES[level]}) on NOAA's {SCALE_NAMES[scale]} scale"


# --- reading the file -----------------------------------------------------------------------------------------------

def fetch(url, timeout=30):
    """(document or None, fetch report). Any failure is a failed read, reported, never fatal."""
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body, status = r.read(), r.status
        doc = json.loads(body)
        if not isinstance(doc, dict):
            raise ValueError("not a JSON object")
        return doc, {"ok": True, "status": status, "seconds": round(time.time() - t0, 2), "bytes": len(body)}
    except Exception as e:  # noqa: BLE001
        return None, {"ok": False, "status": getattr(e, "code", None), "seconds": round(time.time() - t0, 2),
                      "error": f"{type(e).__name__}: {e}"[:200]}


def read_local(path):
    p = Path(path)
    if not p.exists():
        return None, {"ok": False, "status": None, "seconds": 0, "error": f"missing {p.name}"}
    body = p.read_bytes()
    try:
        doc = json.loads(body)
        if not isinstance(doc, dict):
            raise ValueError("not a JSON object")
        return doc, {"ok": True, "status": 200, "seconds": 0, "bytes": len(body)}
    except ValueError as e:
        return None, {"ok": False, "status": 200, "seconds": 0, "error": f"{type(e).__name__}: {e}"[:200]}


def _dict(v):
    return v if isinstance(v, dict) else {}


def _list(v):
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def stale_sources(doc):
    """Ids of the sources the file itself marks stale."""
    return sorted(str(s.get("id")) for s in _list(doc.get("sources")) if s.get("stale") is True and s.get("id"))


def block_unread(block, stale, part="scales"):
    """Why a block (one scale, the advisories) gives no current reading, or None. A block may mark itself stale or
    name the sources it rests on (`sources` or `source`); one that names none rests on the sources config/swx.json
    lists for its part of the file (`block_sources`)."""
    if not isinstance(block, dict):
        return "the file does not carry it"
    if block.get("stale") is True:
        return "the file marks it stale"
    named = block.get("sources") if isinstance(block.get("sources"), list) else \
        ([block["source"]] if isinstance(block.get("source"), str) else [])
    if named:
        hit = sorted(set(map(str, named)) & set(stale))
        return f"its source is stale ({', '.join(hit)})" if hit else None
    # No source named: the block rests on the sources config/swx.json lists for its part of the file.
    hit = sorted(set(CONFIG["block_sources"][part]) & set(stale))
    return f"its source is stale ({', '.join(hit)})" if hit else None


def unreadable(doc, rep, now):
    """Why the whole file gives no current reading, or None."""
    if rep is None:
        return "space weather is not read in an offline build"
    if doc is None:
        return f"Noisefloor's space weather file could not be read ({rep.get('error') or 'no detail'})"
    if doc.get("contract") != CONFIG["contract"]:
        return f"the file names contract {doc.get('contract')!r}, not {CONFIG['contract']}"
    made = utc(doc.get("generated"))
    if made is None:
        return "the file does not say when it was made"
    if made > now + FUTURE_SKEW:
        return "the file is dated in the future"
    age = (now - made).total_seconds() / 3600
    if age > CONFIG["max_age_hours"]:
        return (f"the file was last made {age:.1f} hours ago; over {CONFIG['max_age_hours']} hours reads as no "
                "current reading, never as quiet")
    return None


# --- the status -----------------------------------------------------------------------------------------------------

def _forecast(rows, keys):
    out = []
    for r in _list(rows)[:3]:
        day = r.get("day") or r.get("date")
        if not isinstance(day, str) or utc(day) is None:
            continue
        out.append({"day": day[:10]} | {k: _num(r.get(k)) for k in keys if _num(r.get(k)) is not None})
    return out


def scale_block(doc, scale, stale):
    """One NOAA scale for the status: {"now", "max_24h", "forecast", ...} or {"unread": why}."""
    block = _dict(doc.get("scales")).get(scale)
    why = block_unread(block, stale)
    if why:
        return {"unread": why}
    extra = {"G": ("kp", "kp_window_end"), "R": ("flare", "flare_peak"), "S": ("pfu_10mev",)}[scale]
    fkeys = {"G": ("max", "kp_max"), "R": ("p_r1_r2", "p_r3_plus"), "S": ("p_s1_plus",)}[scale]
    now_level = _level(block.get("now"))
    if now_level is None:
        return {"unread": "the file gives no level for now"}
    out = {"now": now_level, "name": LEVEL_NAMES.get(now_level), "max_24h": _level(block.get("max_24h")),
           "forecast": _forecast(block.get("forecast"), fkeys)}
    for k in extra:
        if block.get(k) is not None and isinstance(block[k], (str, int, float)) and not isinstance(block[k], bool):
            out[k] = block[k]
    return out


NO_LATER = "no later advisory on file"
ADVISORY_WORDS = ("id", "centre_name", "effect_name", "level_name", "forecast_level", "text")


def advisory(a):
    """One ICAO advisory series as COP carries it, or None when it has no effect or no start. The file's own words
    for the centre, the effect, the level and the whole series (`centre_name`, `effect_name`, `level_name`, `text`)
    are kept as given; COP writes none of its own. `level` is a level the centre observed; `forecast_level` is one it
    forecast and did not observe."""
    start, end = utc(a.get("valid_from")), utc(a.get("valid_to"))
    if not isinstance(a.get("effect"), str) or start is None:
        return None
    out = {"centre": a.get("centre"), "effect": a["effect"].strip().upper(), "level": a.get("level"),
           "status": a.get("status"), "area": a.get("area"), "valid_from": iso(start),
           "valid_to": iso(end) if end else None}
    out |= {k: a[k] for k in ADVISORY_WORDS if isinstance(a.get(k), str)}
    if utc(a.get("updated")):
        out["updated"] = iso(utc(a["updated"]))
    if isinstance(a.get("observed"), bool):
        out["observed"] = a["observed"]
    return {k: v for k, v in out.items() if v is None or isinstance(v, (str, int, float))}


def _said(a):
    return str(a.get("status") or "").strip().lower()


def is_forecast(a):
    """True for an advisory the centre issued as a forecast, with no level observed."""
    return _said(a) == "forecast" or a.get("observed") is False


def covers_to(a):
    """Where an advisory's period ends: its own end; for a series with no later advisory on file, the time of its
    newest advisory; None while it is in force."""
    end = utc(a.get("valid_to"))
    if end is None and _said(a) == NO_LATER:
        end = utc(a.get("updated"))
    return end


def _short(a):
    """ "GNSS MOD (PECASUS)": the advisory's own codes. The level is the observed one, else the forecast one."""
    level = a.get("level") or a.get("forecast_level") or ""
    return f"{a['effect']} {level}".strip() + (f" ({a['centre']})" if a.get("centre") else "")


def advisories(doc):
    return [x for x in (advisory(a) for a in _list(doc.get("advisories"))) if x]


def in_force(adv, now):
    """Advisories whose own period holds now and that the centre has not ended. A forecast one is kept, labelled. A
    series with no later advisory on file is not counted here: `no_later` lists those."""
    out = []
    for a in adv:
        start, end = utc(a["valid_from"]), utc(a.get("valid_to"))
        if _said(a) in ("ended", NO_LATER) or start > now or (end and end < now):
            continue
        out.append(a)
    return out


def no_later(adv):
    """Series whose next advisory was due and is not on file. The centre has not ended them and nothing newer says
    they still hold, so they are shown as that: never as in force and never as ended."""
    return [a for a in adv if _said(a) == NO_LATER]


def credits(doc):
    """Each source's publisher, credit, licence and link, as the file states them: COP shows these names on the line.
    The file lists a source for every part of it; the line names the ones its own content rests on (config
    `credit_sources`), or every source when the file carries none of those ids."""
    rows = [s for s in _list(doc.get("sources")) if isinstance(s.get("publisher"), str)]
    out = []
    for s in [s for s in rows if s.get("id") in CONFIG["credit_sources"]] or rows:
        out.append({k: s[k] for k in ("id", "publisher", "credit", "licence", "url", "fetched") if isinstance(s.get(k), str)}
                   | {"stale": s.get("stale") is True})
    return out


def summary_line(st):
    """The status as one plain sentence (the MCP server and the page's fallback read it)."""
    if st["state"] != "current":
        return f"No current space weather reading: {st['why']}."
    parts = []
    for scale in "GRS":
        b = st["scales"][scale]
        parts.append(f"{scale} not read" if "unread" in b else f"{scale}{b['now']}" + (f" ({b['name']})" if b["name"] else ""))
    line = "NOAA space weather scales now: " + ", ".join(parts) + "."
    fc = [f"{r['day']} G{int(r['max'])}" for r in st["scales"]["G"].get("forecast", []) if r.get("max") is not None]
    if fc:
        line += " NOAA's forecast of the highest G level by UTC day: " + ", ".join(fc) + "."
    if "unread" in st["advisories"]:
        line += " ICAO space weather advisories were not read."
    elif st["advisories"]["in_force"]:
        line += " ICAO space weather advisories in force: " + "; ".join(
            _short(a) + (", a forecast" if is_forecast(a) else "") for a in st["advisories"]["in_force"]) + "."
    else:
        line += " No ICAO space weather advisory is in force."
    late = st["advisories"].get("no_later") or []
    if late:
        line += (" With no later advisory on file, so not known to be in force or ended: "
                 + "; ".join(_short(a) for a in late) + ".")
    return line


def status(doc, rep, now):
    """COP's status document (site/data/swx.json)."""
    why = unreadable(doc, rep, now)
    base = {"generated_at": iso(now), "contract": CONFIG["contract"], "source": CONFIG["url"], "page": CONFIG["page"],
            "collected_by": "Noisefloor, The Intelligence Company",
            "voice": "Space weather is shown as measured: NOAA's levels are NOAA's classification, forecasts are "
                     "labelled forecasts, and a reading beside an item is never given as the item's cause.",
            "fetch": rep, "max_age_hours": CONFIG["max_age_hours"]}
    if why:
        st = base | {"state": "none", "why": why, "as_of": None, "age_hours": None}
        return st | {"summary": summary_line(st)}
    made, stale = utc(doc["generated"]), stale_sources(doc)
    # The advisories are a list, so the file names their sources beside it (`advisory_sources`) when it names any.
    # While the file carries `advisories_state` (for example "not collected yet"), its list says nothing about what
    # is in force: an empty list is then "not read", never "no advisory".
    named = doc.get("advisory_sources")
    if isinstance(doc.get("advisories_state"), str) and doc["advisories_state"].strip():
        adv_why = f"the file says of the ICAO advisories: {doc['advisories_state'].strip()}"
    else:
        adv_why = block_unread(({"sources": named} if isinstance(named, list) else {})
                               if isinstance(doc.get("advisories"), list) else None, stale, "advisories")
    adv = advisories(doc)
    # The effect lines: each is {text, level, rules} in the file (a bare string is read too). `effects.stale` means
    # the rule could not be applied to current levels, so no line is shown.
    raw = _dict(doc.get("effects"))
    effects = {}
    for k in EFFECT_KEYS:
        text = raw.get(k) if isinstance(raw.get(k), str) else _dict(raw.get(k)).get("text")
        if isinstance(text, str) and text.strip() and raw.get("stale") is not True:
            effects[k] = text.strip()
    st = base | {
        "state": "current", "why": None, "as_of": iso(min(made, now)),
        "age_hours": round(max(0.0, (now - made).total_seconds()) / 3600, 1),
        "scales": {s: scale_block(doc, s, stale) for s in "GRS"},
        "advisories": {"unread": adv_why} if adv_why else {"in_force": in_force(adv, now), "no_later": no_later(adv)},
        # Quoted as the file gives them: written by Noisefloor's rule from NOAA's and ICAO's own words.
        "effects": effects,
        "effects_method": raw.get("method") if isinstance(raw.get("method"), str) else None,
        "effects_reference": raw.get("reference") if isinstance(raw.get("reference"), str) else None,
        "stale_sources": stale, "credits": credits(doc),
    }
    return st | {"summary": summary_line(st)}


def health(st):
    """The few lines health.json keeps: state, age and what was not read."""
    out = {"state": st["state"], "why": st["why"], "as_of": st["as_of"], "age_hours": st["age_hours"],
           "source": st["source"], "fetch": st["fetch"], "max_age_hours": CONFIG["max_age_hours"]}
    if st["state"] == "current":
        out["not_read"] = sorted([s for s in "GRS" if "unread" in st["scales"][s]]
                                 + (["advisories"] if "unread" in st["advisories"] else []))
        out["stale_sources"] = st["stale_sources"]
    return out


# --- the reading beside an item --------------------------------------------------------------------------------------

def rule_for(props):
    """The first rule of config/swx.json that covers this item, or None."""
    pid, iid, title = props.get("cop_program"), str(props.get("id") or ""), str(props.get("title") or "")
    for rule in CONFIG["context"]:
        if rule["program"] != pid or not iid.startswith(tuple(rule["id_prefix"])):
            continue
        if "title_match" in rule and not re.search(rule["title_match"], title, re.I):
            continue
        return rule
    return None


def item_window(props, instant=False):
    """(start, end) of the item's own hours: its event_start to its event_end, or to its data time while it has no
    end (an outage still open). A whole-day item covers its whole UTC day. `instant` (a rule's own switch, for a
    launch) keeps the window at the event's start: its data time is only when the schedule was last read. None when
    the item gives no usable time."""
    asof = utc(props.get("data_as_of"))
    start = utc(props.get("event_start")) or asof
    if start is None:
        return None
    end = start if instant else (utc(props.get("event_end")) or asof or start)
    if end < start:
        end = start
    if props.get("data_as_of_precision") == "day":
        end = end.replace(hour=0, minute=0, second=0) + timedelta(days=1) - timedelta(seconds=1)
    return start, end


def kp_windows(doc):
    """[(start, end, kp, g, status)] from indices.kp_3h, oldest first. `g` is the file's own level when it gives one,
    else NOAA's threshold for the Kp value."""
    out = []
    for e in _list(_dict(doc.get("indices")).get("kp_3h")):
        start = utc(e.get("start") or e.get("time") or e.get("time_tag"))
        kp = _num(e.get("kp"))
        if start is None or kp is None:
            continue
        end = utc(e.get("end")) or start + KP_WINDOW
        g = _level(e.get("g"))
        said = e.get("kind") if e.get("kind") is not None else e.get("status")     # `kind` in the published contract
        status_ = said if said in ("observed", "estimated") else \
            ("observed" if e.get("observed") is True else "estimated")
        out.append((start, end, kp, g if g is not None else g_from_kp(kp), status_))
    return sorted(out, key=lambda w: w[0])


def level_windows(doc, key, value_key):
    """[(start, end, level, value, note)] from indices.r_3h or indices.s_3h, oldest first: NOAA's R or S level in each
    3-hour window, as the file gives it (`max`), with the measurement behind it (`value_key`: the highest X-ray flux
    or proton flux) and, for R, the class of the strongest flare. A window with no level is left out, never guessed."""
    out = []
    for e in _list(_dict(doc.get("indices")).get(key)):
        start, level = utc(e.get("start")), _level(e.get("max"))
        if start is None or level is None:
            continue
        note = e.get("class_max") if isinstance(e.get("class_max"), str) and e["class_max"].strip() else None
        out.append((start, utc(e.get("end")) or start + KP_WINDOW, level, _num(e.get(value_key)), note))
    return sorted(out, key=lambda w: w[0])


def _top(windows, start, seen_to):
    """The window with the highest level (then the highest measurement) among those that meet the hours, or None."""
    hit = [w for w in windows if w[0] <= seen_to and w[1] > start]
    return max(hit, key=lambda w: (w[2], w[3] if w[3] is not None else -1.0)) if hit else None


def _overlapping(adv, start, end, effects):
    out = []
    for a in adv:
        a0, a1 = utc(a["valid_from"]), covers_to(a)
        # one advisory can name two effects ("HF COM AND GNSS")
        if set(a["effect"].split(" AND ")) & effects and a0 <= end and (a1 is None or a1 >= start):
            out.append(a)
    return out


def _advisory_words(found):
    if not found:
        return ""
    return " ICAO space weather advisories that covered these hours: " + "; ".join(
        _short(a) + (", issued as a forecast" if is_forecast(a) else "") for a in found) + "."


def none_reading(rule, why):
    return {"effect": rule["effect"], "basis": "none", "text": f"No space weather reading for this item's hours: {why}."}


def reading(props, rule, doc, st, now, windows=None, adv=None, rs=None):
    """The `cop_swx` block for one item a rule covers."""
    if st["state"] != "current":
        return none_reading(rule, st["why"])
    span = item_window(props, bool(rule.get("instant")))
    if span is None:
        return none_reading(rule, "the item gives no time")
    start, end = span
    out = {"effect": rule["effect"], "from": iso(start), "to": iso(end)}
    g_block = st["scales"]["G"]
    if start > now:     # still ahead: NOAA's forecast for the item's UTC day, labelled a forecast
        row = next((r for r in g_block.get("forecast", []) if r["day"] == f"{start:%Y-%m-%d}" and r.get("max") is not None), None)
        if "unread" in g_block or row is None:
            return out | {"basis": "none", "text": "No space weather reading for this item's hours: they are ahead, "
                                                   "and NOAA's 3-day forecast in the file does not cover that day."}
        g = int(row["max"])
        return out | {"basis": "forecast", "g": g, "kp_max": row.get("kp_max"), "day": row["day"],
                      "text": f"NOAA's forecast for {row['day']} (UTC), the day of this item: geomagnetic activity "
                              f"{'up to ' if g else ''}{level_words('G', g)}. A forecast, not an observation."}
    windows = kp_windows(doc) if windows is None else windows
    if "unread" in g_block or not windows:
        return out | {"basis": "none", "text": "No space weather reading for this item's hours: the planetary Kp "
                                               "record was not read."}
    seen_to = min(end, now)
    hit = [w for w in windows if w[0] <= seen_to and w[1] > start]
    if not hit:
        return out | {"basis": "none", "text": "No space weather reading for this item's hours: they fall outside "
                                               "the 7-day planetary Kp record in the file."}
    top = max(hit, key=lambda w: w[2])
    estimated = any(w[4] != "observed" for w in hit)
    partial = hit[0][0] > start + KP_WINDOW or end > now
    found = [] if "unread" in st["advisories"] else _overlapping(advisories(doc) if adv is None else adv,
                                                                 start, seen_to, set(rule.get("advisories") or []))
    # NOAA's R and S levels for the same windows, each only when its scale was read and the file's record meets
    # these hours. A scale left out here is not read for them; it is never shown as below its lowest level.
    rs = {"R": level_windows(doc, "r_3h", "flux_max"), "S": level_windows(doc, "s_3h", "pfu_max")} if rs is None else rs
    r_top = None if "unread" in st["scales"]["R"] else _top(rs["R"], start, seen_to)
    s_top = None if "unread" in st["scales"]["S"] else _top(rs["S"], start, seen_to)
    more = {}
    more_text = ""
    if r_top:
        more |= {"r": r_top[2], "r_name": LEVEL_NAMES.get(r_top[2]), "r_at": iso(r_top[0])}
        if r_top[4]:
            more["flare_max"] = r_top[4]
        more_text += (f" Solar flares in the same windows: {level_words('R', r_top[2])}"
                      + (f"; the strongest flare was class {r_top[4]}" if r_top[4] else "") + ".")
    if s_top:
        more |= {"s": s_top[2], "s_name": LEVEL_NAMES.get(s_top[2]), "s_at": iso(s_top[0])}
        if s_top[3] is not None:
            more["pfu_max"] = s_top[3]
        more_text += f" Solar protons in the same windows: {level_words('S', s_top[2])}."
    text = (f"NOAA's planetary Kp index reached {top[2]:g} in "
            + ("the part of this item's period that the 7-day record covers" if partial else "this item's hours")
            + f": {level_words('G', top[3])}."
            + (" Some of these values are NOAA's estimates, not yet final." if estimated else "")
            + more_text + _advisory_words(found) + " " + NOT_CAUSE)
    out |= {"basis": "estimated" if estimated else "observed", "kp_max": top[2], "g": top[3],
            "g_name": LEVEL_NAMES.get(top[3]), "kp_at": iso(top[0]), "windows": len(hit), "partial": partial,
            "advisories": found, "text": text} | more
    # NOAA's own words for what that level does, when the file carries them by level (scale_words.G.<level>.<effect>).
    words = _dict(_dict(_dict(doc.get("scale_words")).get("G")).get(str(top[3]))).get(rule["effect"])
    if isinstance(words, str) and words.strip():
        out["noaa_says"] = words.strip()
    return out


def add(features, doc, st, now):
    """Put `cop_swx` on every item a rule covers. Returns {basis: count}. Nothing else on the item is touched: not
    its tier, its strength, its staleness or whether it is a pick."""
    counts = {}
    if st["fetch"] is None:      # an offline build reads no space weather and marks nothing
        return counts
    windows = kp_windows(doc) if doc else []
    adv = advisories(doc) if doc else []
    rs = {"R": level_windows(doc or {}, "r_3h", "flux_max"), "S": level_windows(doc or {}, "s_3h", "pfu_max")}
    for f in features:
        p = f.get("properties") or {}
        p.pop(FIELD, None)       # never carried over from a kept copy
        rule = rule_for(p)
        if rule is None:
            continue
        p[FIELD] = reading(p, rule, doc or {}, st, now, windows, adv, rs)
        counts[p[FIELD]["basis"]] = counts.get(p[FIELD]["basis"], 0) + 1
    return counts


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--file", help="read this copy of current.json instead of fetching")
    ap.add_argument("--snapshot", help="also count the items of this snapshot that would carry a reading")
    ap.add_argument("--now", help="pretend the time is this ISO UTC instant (tests)")
    a = ap.parse_args(argv)
    now = utc(a.now) if a.now else datetime.now(timezone.utc).replace(microsecond=0)
    doc, rep = read_local(a.file) if a.file else fetch(CONFIG["url"])
    st = status(doc, rep, now)
    print(st["summary"])
    if a.snapshot:
        feats = json.loads(Path(a.snapshot).read_text(encoding="utf-8")).get("features") or []
        print("items with a reading beside them:", add(feats, doc, st, now))
    return 0


if __name__ == "__main__":
    sys.exit(main())
