"""Build the small files COP's MCP server reads (site/data/agent/).

The server at /mcp (functions/mcp.js) is a Pages Function. Until 17 Nov 2026 the account was on Cloudflare's free
plan, about 10 ms of CPU per request; on Workers Paid it is 30 s. Parsing the 1.5 MB today.geojson on every request
would still be slow, so this step, run right after snapshot.py, writes small files the server reads instead:

    index.json      one compact row per bus item, naming the shard that holds the full item
    items/NN.json   the full contract-v2 items, in SHARDS files, keyed by id
    programs.json   every program in the suite registry (live and planned), with COP's health for each live one
                    and the hub's last site check of its page (page_check); and the space weather status of the
                    same build (space_weather, from site/data/swx.json)
    verdict.json    Verdict's forecasts, scores and event calendar; a part that fails to fetch keeps its last
                    published copy, marked stale
    events.json     dated events from the programs' own feeds, beside Verdict's calendar: Orbit's scheduled launches

    python tools/agent_index.py                                   # after snapshot.py; fetches Verdict
    python tools/agent_index.py --verdict tests/fixtures/verdict  # read Verdict's files from a folder (tests)

Standard-library Python only. Nothing here is private: every field is already public on COP or Verdict.
config/sources.json (with its commercial_ok notes) is never read; licences reach agents per item, from each item's
own sources[].licence.
"""

import argparse
import functools
import importlib.util
import json
import math
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("snapshot", ROOT / "tools" / "snapshot.py")
snap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(snap)  # also puts the vendored kit on sys.path

CONTRACT = "tic-agent/1"
SHARDS = 32
INDEX_WARN_BYTES = 2 * 1024 * 1024
VERDICT = "https://metacog-osint.github.io/verdict/data/"
# The hub's site check (Worker tic-sitecheck, 05:10 and 17:10 UTC): does each program's page load and draw in headless
# Chrome. suite_status carries its last run per program as page_check (18 Nov 2026).
SITECHECK = "https://tic-sitecheck.metacog.workers.dev/"
# Noisefloor's board: its `freshness_layers` say, layer by layer, which of its own feeds are late. COP judges the
# program by its feed (state_for) and leaves that verdict alone; suite_status only names the layers not ok.
BOARD = "https://noisefloor.theintelligence.company/data/board.json"
VERDICT_FILES = {"forecasts": "forecasts.json", "scores": "scores.json", "calendar": "calendar.geojson"}
PREVIOUS = "https://cop.theintelligence.company/data/agent/verdict.json"
BUS_URL = "https://cop.theintelligence.company/data/today.geojson"


def fetch_json(url, timeout=30):
    """(any JSON document or None, fetch report). snapshot.fetch only accepts FeatureCollections."""
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": snap.UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
        return json.loads(body), {"ok": True, "seconds": round(time.time() - t0, 2), "bytes": len(body)}
    except Exception as e:  # noqa: BLE001 - any failure is a failed fetch, reported, never fatal
        return None, {"ok": False, "seconds": round(time.time() - t0, 2), "error": f"{type(e).__name__}: {e}"[:200]}


def read_json(path):
    p = Path(path)
    if not p.exists():
        return None, {"ok": False, "seconds": 0, "error": f"missing {p.name}"}
    return json.loads(p.read_text(encoding="utf-8")), {"ok": True, "seconds": 0, "bytes": p.stat().st_size}


def _positions(coords):
    """Every [lon, lat] in a GeoJSON coordinates array, at any depth."""
    if isinstance(coords, (list, tuple)) and len(coords) >= 2 and all(isinstance(c, (int, float)) for c in coords[:2]):
        yield coords[0], coords[1]
    elif isinstance(coords, (list, tuple)):
        for c in coords:
            yield from _positions(c)


def place(geometry):
    """(point, bbox) for a geometry: a Point is its own point; anything larger gets the centre of its bounding box.
    Rounded to 3 decimals (about 100 m), which is finer than any item's own precision class."""
    if not isinstance(geometry, dict):
        return None, None
    pos = []
    if geometry.get("type") == "GeometryCollection":
        for g in geometry.get("geometries") or []:
            pos.extend(_positions(g.get("coordinates")))
    else:
        pos = list(_positions(geometry.get("coordinates")))
    if not pos:
        return None, None
    lons, lats = [p[0] for p in pos], [p[1] for p in pos]
    bbox = [round(min(lons), 3), round(min(lats), 3), round(max(lons), 3), round(max(lats), 3)]
    if geometry.get("type") == "Point":
        point = [round(pos[0][0], 3), round(pos[0][1], 3)]
    else:
        point = [round((bbox[0] + bbox[2]) / 2, 3), round((bbox[1] + bbox[3]) / 2, 3)]
    return point, bbox


FIELDS = ("id", "program", "kind", "tier", "status_class", "title", "data_as_of", "data_as_of_precision",
          "level_changed_at", "change", "changed_at", "published_at", "valid_until", "countries", "near_countries", "subdivisions", "point", "bbox", "link", "us_person_data",
          "stale", "pmesii_pt", "ie_aspect", "ascope", "ncf", "prominence", "shard")

# The kit's framework tags (vocab/frameworks.json: PMESII-PT, the information environment's aspects, ASCOPE) and its
# topic key (vocab/infrastructure.json: CISA's National Critical Functions, `ncf`), each a list on the item. A list
# is coded like the columns below: there are a few dozen distinct lists in a snapshot of about 2,000 items.
TAGS = ("pmesii_pt", "ie_aspect", "ascope", "ncf")

# Columns with a handful of repeated values, stored in each row as a number into the index's `codes` list for that
# column (15 Nov 2026, when the index passed 600 KB): about 90 KB less, and the server decodes only the rows it
# returns. Tool output is unchanged. data_as_of_precision ("day", "month" or null; kit 0.5.6) was added coded on
# 16 Nov 2026: about 4 KB, one small number a row.
CODED = ("program", "kind", "tier", "status_class", "data_as_of_precision", "level_changed_at", "change", "changed_at", "us_person_data", "stale", "prominence") + TAGS


def tag_vocab():
    """{tag: [allowed value, ...]} from the vendored kit, so the server can tell a misspelt value from one no item
    carries today. A tag whose vocabulary file is missing is left out (the server then accepts any value)."""
    out = {}
    kit = ROOT / "doctrine" / "kit" / "vocab"
    try:
        fw = json.loads((kit / "frameworks.json").read_text(encoding="utf-8"))
        for k in ("pmesii_pt", "ie_aspect", "ascope"):
            if isinstance((fw.get(k) or {}).get("values"), dict):
                out[k] = sorted(fw[k]["values"])
    except (OSError, ValueError):
        pass
    try:
        inf = json.loads((kit / "infrastructure.json").read_text(encoding="utf-8"))
        if isinstance(inf.get("ncf"), dict):
            out["ncf"] = sorted(inf["ncf"])
    except (OSError, ValueError):
        pass
    return out


# Items that name no country (28 Dec 2026): a report at sea, such as each of UKMTO's, has a place and no country, so a
# search by country left it out without a word. Such an item gets `near_countries`, the countries whose land lies
# within NEAR_COUNTRY_KM of its point, and the server says which matches are there by nearness. It is a distance from
# the kit's outlines (rounded to about 5 km) and says nothing about whose waters they are or who did what.
NEAR_COUNTRY_KM = 200
NEAR_MAX_SPAN_DEG = 10  # the centre of a box wider than this is no place to measure from
COUNTRIES = ROOT / "doctrine" / "kit" / "geo" / "countries.json"
_shapes = None


def country_shapes():
    """[(cc, ring, ring's box)] from the kit's country outlines, read once."""
    global _shapes
    if _shapes is None:
        doc = json.loads(COUNTRIES.read_text(encoding="utf-8"))
        _shapes = [(c["cc"], ring, (min(p[0] for p in ring), min(p[1] for p in ring),
                                    max(p[0] for p in ring), max(p[1] for p in ring)))
                   for c in doc["countries"] for ring in c["rings"] if ring]
    return _shapes


AT_SEA = ("wake:",)      # these items happen at sea, so a position well inland is an error at the source
INLAND_KM = 25


def ring_distance_km(lon, lat, ring):
    """(kilometres from a point to a ring's nearest edge, is the point inside it): each edge is measured on a plane
    centred on the point, good to about 1% at the few hundred kilometres it is used for."""
    kx, ky = 111.32 * math.cos(math.radians(lat)), 110.57
    best, inside = math.inf, False
    x0, y0 = (ring[-1][0] - lon) * kx, (ring[-1][1] - lat) * ky
    for q in ring:
        x1, y1 = (q[0] - lon) * kx, (q[1] - lat) * ky
        if (y0 > 0) != (y1 > 0) and 0 < (x1 - x0) * (0 - y0) / (y1 - y0) + x0:
            inside = not inside
        dx, dy = x1 - x0, y1 - y0
        d2 = dx * dx + dy * dy
        t = 0 if d2 == 0 else max(0.0, min(1.0, -(x0 * dx + y0 * dy) / d2))
        best = min(best, math.hypot(x0 + t * dx, y0 + t * dy))
        x0, y0 = x1, y1
    return best, inside


def near_countries(point, bbox, km=NEAR_COUNTRY_KM, at_sea=False):
    """Country codes with land within km of a point, in alphabetical order; none for a box too wide to have a centre,
    and none for an item at sea whose position is over INLAND_KM inland (UKMTO report 248 of Dec 2026, "Northern
    Arabian Gulf", is placed in Algeria)."""
    if not point or (bbox and max(bbox[2] - bbox[0], bbox[3] - bbox[1]) > NEAR_MAX_SPAN_DEG):
        return []
    return list(_near(point[0], point[1], km, at_sea))


@functools.lru_cache(maxsize=4096)
def _near(lon, lat, km, at_sea):
    pad_y = km / 110.57
    pad_x = km / (111.32 * max(0.05, math.cos(math.radians(lat))))
    out = set()
    for cc, ring, (w, s, e, n) in country_shapes():
        if cc in out or not (w - pad_x <= lon <= e + pad_x and s - pad_y <= lat <= n + pad_y):
            continue
        gap, inside = ring_distance_km(lon, lat, ring)
        if at_sea and inside and gap > INLAND_KM:
            return ()
        if inside or gap <= km:
            out.add(cc)
    return tuple(sorted(out))


def item_link(p):
    """The item's own link or visual. A Cordon notice without one links to its source's page, which lists the notice
    (NGA's navigational warnings, EASA's bulletins)."""
    link = p.get("link") or (p["visual"].get("url") if isinstance(p.get("visual"), dict) else None)
    if link or p.get("program") != "cordon":
        return link
    srcs = p.get("sources") or []
    return srcs[0].get("url") if srcs and isinstance(srcs[0], dict) else None


def level_changed_at(p):
    """When the alert level of a USGS volcano item last changed. Its title says "raised from Advisory" for as long as the
    level holds, and its data_as_of is the date of the latest notice, which can be years later (Great Sitkin: raised in
    July 2021, noticed again in December 2026). None for every other kind of item."""
    m = p.get("measures")
    if not str(p.get("id")).startswith("elements:usgs-volcano:") or not isinstance(m, dict):
        return None
    return m.get("changed_at") if snap.utc(m.get("changed_at")) else None


# Cordon's advice for a whole country, which stands for years and moves on its own ladder.
ADVICE = {"advisory", "fcdo", "canada", "safetravel", "japan", "netherlands"}


def notice_change(p):
    """(what changed, when) for a travel or airspace notice of Cordon's, or (None, None).

    It is read from the fields that hold the notice's state before (from_advice, from_level, added, alert_reason). The
    item's own last_change is not enough: it reads "new" for most advice that has stood for years, because "new" is
    also its value for a notice whose earlier state Cordon never saw. Cordon keeps a change for 30 days."""
    m, part = p.get("measures"), (str(p.get("id")).split(":") + [""])[1]
    if p.get("program") != "cordon" or not isinstance(m, dict):
        return None, None
    what, at = None, m.get("changed_at")
    moved = p.get("last_change") if p.get("last_change") in ("raised", "lowered") else "changed"
    before = m.get("from_advice") or (f"Level {m['from_level']}" if m.get("from_level") is not None else None)
    if part in ADVICE | {"cdc"} and before:
        what = f"{moved} from {before}"
    elif part == "cdc" and m.get("change") == "new":
        what = "new notice"
    elif part in ADVICE and m.get("regional_changed_at"):
        what, at = "advice for parts of the country changed", m["regional_changed_at"]
    elif part in ADVICE and m.get("new"):  # new: the publisher edited the page in the last 72 hours
        what, at = "text updated, no change of level on record", p.get("data_as_of")
        if p.get("tier") == "anomaly":  # the publisher itself says that a level moved (Canada's and Japan's labels)
            what = "updated"
    elif part == "faaprn" and (m.get("added") or m.get("removed")):
        what = "; ".join(f"{verb} {', '.join(m[k])}" for verb, k in (("added", "added"), ("removed", "removed")) if m.get(k))
    elif part == "czib" and (m.get("alert_reason") or p.get("last_change") == "changed"):
        what, at = {"new": "new notice"}.get(m.get("alert_reason"), m.get("alert_reason")) or "revised", p.get("last_change_at")
    elif part in ("alert", "japannotice") or (part == "tfr" and m.get("new") and not m.get("reissue_of")):
        what, at = "new notice", p.get("data_as_of")
    elif part == "tfr" and m.get("reissue_of"):
        what, at = f"re-issue of {m['reissue_of']}{', enlarged' if m.get('enlarged') else ''}", p.get("data_as_of")
    return (what, at) if what and snap.utc(at) else (None, None)


def gps_coverage(feats):
    """Where Noisefloor could not see interference on its newest day: {day, not_covered, thin}, two lists of country
    codes from its daily summary. A search that finds no interference over one of them says so. None without a summary."""
    found = [p["coverage"] for p in ((f.get("properties") or {}) for f in feats)
             if str(p.get("id")).startswith("noisefloor-summary-") and (p.get("coverage") or {}).get("day")]
    if not found:
        return None
    c = max(found, key=lambda x: x["day"])
    return {"day": c["day"], "not_covered": c.get("not_covered_countries") or [], "thin": c.get("thin_countries") or []}


def row(feature, shard):
    p = feature.get("properties") or {}
    point, bbox = place(feature.get("geometry"))
    change, changed_at = notice_change(p)
    if bbox and bbox[0] == bbox[2] and bbox[1] == bbox[3]:
        bbox = None  # a single point: the point says it all
    return {
        "id": p.get("id"),
        "program": p.get("cop_program") or p.get("program"),
        "kind": p.get("kind"),
        "tier": p.get("tier"),
        "status_class": p.get("status_class"),
        "title": p.get("title"),
        "data_as_of": p.get("data_as_of"),
        "data_as_of_precision": p.get("data_as_of_precision"),
        "level_changed_at": level_changed_at(p),
        "change": change,
        "changed_at": changed_at,
        "published_at": p.get("published_at"),
        "valid_until": p.get("valid_until"),
        "countries": p.get("countries") or [],
        "near_countries": [] if p.get("countries") else near_countries(
            point, bbox, at_sea=str(p.get("id")).startswith(AT_SEA)),
        "subdivisions": p.get("subdivisions") or [],  # kit 0.5.7: ISO 3166-2 states (US-HI); none for whole-country items
        "point": point,
        "bbox": bbox,
        "link": item_link(p),
        "us_person_data": p.get("us_person_data"),
        "stale": bool(p.get("cop_stale")),
        "prominence": p.get("prominence"),  # Orbit (orbit-2.89): lead, standard or background; null where a program sets none
        **{k: [v for v in p.get(k) or [] if isinstance(v, str)] for k in TAGS},
        "shard": shard,
    }


def build_index(today, now):
    """(index document, list of shard documents) from COP's merged snapshot. The index is columnar (`fields` names
    the columns of each row in `rows`), which keeps it about a third smaller than one object per item. A CODED
    column holds a number into `codes[column]`, the column's values in the order first seen."""
    feats = [f for f in today.get("features") or [] if (f.get("properties") or {}).get("id")]
    shards = [{"contract": CONTRACT, "shard": i, "items": {}} for i in range(SHARDS)]
    rows = []
    for n, f in enumerate(feats):
        s = n % SHARDS
        shards[s]["items"][f["properties"]["id"]] = f
        rows.append(row(f, s))
    programs = {}
    sites = {p.get("id"): p.get("site") for p in snap.kittips.registry().get("programs") or []}
    for pid, cp in (today.get("cop_programs") or {}).items():
        programs[pid] = {k: cp.get(k) for k in ("name", "state", "data_as_of", "attribution", "licence")}
        programs[pid]["site"] = sites.get(pid)  # where the server points for an item with no page of its own
    index = {
        "contract": CONTRACT,
        "generated_at": snap.iso(now),
        "bus_generated_at": today.get("generated_at"),
        "bus_url": BUS_URL,
        "language_key": today.get("language_key"),
        "shards": SHARDS,
        "programs": programs,
        "tag_vocab": tag_vocab(),
        "gps_coverage": gps_coverage(feats),
        "fields": list(FIELDS),
        "codes": {},
        "rows": [],
    }
    lookup = {k: {} for k in CODED}
    for r in rows:
        out = []
        for k in FIELDS:
            v = r[k]
            if k in lookup:
                key = json.dumps(v)  # keeps True, 1 and "1" apart
                if key not in lookup[k]:
                    lookup[k][key] = len(lookup[k])
                    index["codes"].setdefault(k, []).append(v)
                v = lookup[k][key]
            out.append(v)
        index["rows"].append(out)
    for k in CODED:
        index["codes"].setdefault(k, [])
    return index, shards


def decoded(index):
    """The index's rows as objects with every value spelled out (tests and other readers)."""
    codes = index.get("codes") or {}
    return [{k: (codes[k][v] if k in codes else v) for k, v in zip(index["fields"], r)} for r in index["rows"]]


def page_checks(doc):
    """(summary, {program id: its page's result}) from a tic-sitecheck/1 run; (None, {}) when it is not one."""
    if not isinstance(doc, dict) or not str(doc.get("contract", "")).startswith("tic-sitecheck/"):
        return None, {}
    results = [r for r in doc.get("results") or [] if isinstance(r, dict) and isinstance(r.get("id"), str)]
    summary = {"source": SITECHECK, "finished_at": doc.get("finished_at"), "pages": len(results),
               "passed": sum(1 for r in results if r.get("ok") is True),
               "failed": [r["id"] for r in results if r.get("ok") is not True]}
    by_id = {r["id"]: {"ok": r.get("ok") is True, "checked_at": doc.get("finished_at"), "url": r.get("url"),
                       "problems": [p for p in r.get("problems") or [] if isinstance(p, str)]} for r in results}
    return summary, by_id


# --- space weather: the status snapshot.py wrote (site/data/swx.json, tools/swx.py), carried for suite_status --------
SWX_NOT_BUILT = "this build wrote no space weather status"
SWX_KEEP = ("state", "why", "as_of", "age_hours", "summary", "voice", "collected_by", "source", "page")


def build_swx(status):
    """The `space_weather` block of programs.json, from the status document tools/swx.py makes. Each NOAA scale
    gains its name and the level in words (so level 0 reads "below G1", never as a bare zero); the effect lines and
    the credits are carried exactly as stored. A build with no status (older data, or a file that is not a status)
    gives state "none" with the reason: the server then says space weather was not read, never that it is quiet."""
    X = snap.swx_tool
    if not isinstance(status, dict) or status.get("state") not in ("current", "none"):
        return {"state": "none", "why": SWX_NOT_BUILT, "as_of": None, "age_hours": None,
                "summary": f"No current space weather reading: {SWX_NOT_BUILT}."}
    out = {k: status.get(k) for k in SWX_KEEP} | {"max_age_hours": X.CONFIG["max_age_hours"]}
    if status["state"] != "current":
        return out
    scales = {}
    for s in "GRS":
        b = (status.get("scales") or {}).get(s)
        level = b.get("now") if isinstance(b, dict) else None
        if isinstance(level, bool) or not isinstance(level, int) or not 0 <= level <= 5:
            why = b.get("unread") if isinstance(b, dict) else None
            scales[s] = {"unread": why if isinstance(why, str) else "the status does not carry it"}
        else:
            scales[s] = {"scale": X.SCALE_NAMES[s], **b, "text": X.level_words(s, level)}
    adv = status.get("advisories")
    if isinstance(adv, dict) and isinstance(adv.get("in_force"), list):
        late = adv.get("no_later") if isinstance(adv.get("no_later"), list) else []
        # no_later: the next advisory was due and is not on file, so neither in force nor ended
        adv = {"in_force": [a for a in adv["in_force"] if isinstance(a, dict)],
               "no_later": [a for a in late if isinstance(a, dict)]}
    else:
        why = adv.get("unread") if isinstance(adv, dict) else None
        adv = {"unread": why if isinstance(why, str) else "the status does not carry them"}
    effects = status.get("effects")
    return out | {
        "scales": scales,
        "advisories": adv,
        "effects": {k: v for k, v in effects.items() if isinstance(v, str)} if isinstance(effects, dict) else {},
        "credits": [c for c in status.get("credits") or [] if isinstance(c, dict)],
        "stale_sources": [s for s in status.get("stale_sources") or [] if isinstance(s, str)],
    }


LAYER_KEEP = ("key", "name", "state", "newest", "unit", "allowed", "age")
LAYER_NOTE = ("Noisefloor's own per-layer freshness (board.json freshness_layers). Layers whose state is not ok, each "
              "with its newest day or time and the window it is allowed. It does not change the program's state, "
              "which COP judges from the feed.")


def build_layers(board):
    """The `layer_freshness` block for Noisefloor in programs.json: the layers whose state is not ok. A board that
    was not read, or has no freshness_layers, says so; it is never read as every layer being fine."""
    rows = board.get("freshness_layers") if isinstance(board, dict) else None
    if not isinstance(rows, list):
        return {"read": False, "why": "Noisefloor's board was not read, or carries no freshness_layers",
                "not_ok": [], "note": LAYER_NOTE}
    rows = [r for r in rows if isinstance(r, dict) and isinstance(r.get("key"), str)]
    bad = [{k: r.get(k) for k in LAYER_KEEP} for r in rows if r.get("state") != "ok"]
    return {"read": True, "layers": len(rows), "not_ok": bad, "note": LAYER_NOTE}


def build_programs(registry, health, today, now, sitecheck=None, swx=None, board=None):
    """Every program in the suite registry, in registry order, with COP's health for the ones COP carries, and the
    hub's last site check of its page (page_check, null when the check does not open that program's page). `swx` is
    the space weather status of the same build (site/data/swx.json), carried as `space_weather` (build_swx)."""
    checked, pages = page_checks(sitecheck)
    by_id = {h["id"]: h for h in (health or {}).get("programs") or []}
    keep = ("id", "name", "status", "status_note", "family", "site", "feed", "terms", "fresh_hours", "stale_hours",
            "owns")
    out = []
    for p in registry.get("programs") or []:
        entry = {k: p[k] for k in keep if k in p}
        h = by_id.get(p["id"])
        entry["cop"] = None if h is None else {
            k: h.get(k) for k in ("state", "data_as_of", "age_hours", "items", "anomalies", "placed", "from_previous",
                                  "attribution", "licence")}
        if h is not None and h.get("refresh"):   # its schedule and last update, without the per-source rows
            entry["cop"]["refresh"] = {k: v for k, v in h["refresh"].items() if k != "lanes"}
        entry["page_check"] = pages.get(p["id"])
        if p["id"] == "noisefloor":
            entry["layer_freshness"] = build_layers(board)
        out.append(entry)
    return {
        "contract": CONTRACT,
        "generated_at": snap.iso(now),
        "bus_generated_at": (today or {}).get("generated_at"),
        "bus_url": BUS_URL,
        "bus_refresh_hours": (registry.get("bus") or {}).get("refresh_hours"),
        "page_check": checked,
        "space_weather": build_swx(swx),
        "programs": out,
    }


# Who set or resolved a number is Verdict's own record; COP carries the forecast without it. The fields are left out,
# and a bracketed note that credits a person ("(chosen by A. Name, 20 Nov 2026)") keeps only its date.
PERSON_FIELDS = ("approved_by", "resolved_by", "approved", "approval_note")
_DATE = r"\d{1,2} [A-Z][a-z]{2} \d{4}"
_PERSON = r"[A-Z][\w.'-]*(?: [A-Z][\w.'-]*){0,2}"
CREDIT = re.compile(rf"\((?:chosen|set|approved|accepted|confirmed|decided|agreed) by {_PERSON}(?:, ({_DATE}))?\)")
RULE_CREDIT = re.compile(rf"\({_PERSON}, ({_DATE})\)")   # in a rule's own text only: elsewhere it may cite a source
RULE_TEXT = ("rule", "void_if")


def without_people(value, key=None):
    """A copy of a forecast (or any part of one) with PERSON_FIELDS left out and credits cut to their dates."""
    if isinstance(value, dict):
        return {k: without_people(v, k) for k, v in value.items() if k not in PERSON_FIELDS}
    if isinstance(value, list):
        return [without_people(v, key) for v in value]
    if isinstance(value, str):
        value = CREDIT.sub(lambda m: f"({m[1]})" if m[1] else "", value)
        if key in RULE_TEXT:
            value = RULE_CREDIT.sub(r"(\1)", value)
    return value


def _forecasts(doc):
    return {"as_of": doc.get("as_of"), "items": without_people(doc.get("forecasts") or [])}


def _calendar(doc):
    events = []
    for f in doc.get("features") or []:
        p = f.get("properties") or {}
        ev = p.get("event") or {}
        events.append({
            "id": p.get("id"),
            "title": p.get("title"),
            "date": ev.get("date"),
            "at": ev.get("at"),
            "kind": ev.get("kind"),
            "verified": ev.get("verified"),
            "occurred": ev.get("occurred"),
            "origin": ev.get("origin"),
            "ref": ev.get("ref"),
            "forecast_ids": ev.get("forecast_ids") or [],
            "note": ev.get("note"),
            "countries": p.get("countries") or [],
            "link": (p.get("visual") or {}).get("url"),
        })
    events.sort(key=lambda e: (e["date"] or "9999", e["id"] or ""))
    return {"generated_at": doc.get("generated_at"), "events": events}


SHAPERS = {"forecasts": _forecasts, "scores": lambda d: d, "calendar": _calendar}


def build_verdict(docs, reports, previous, now):
    """verdict.json. docs: part -> parsed document or None. A missing part reuses the previous copy, marked stale;
    with no previous copy it is null and listed under `missing`."""
    out = {
        "contract": CONTRACT,
        "generated_at": snap.iso(now),
        "source": VERDICT.rsplit("data/", 1)[0],
        "attribution": "Verdict, The Intelligence Company",
        "licence": "Verdict ledger (public); each forecast's sources as cited",
        "missing": [],
    }
    for part, shaper in SHAPERS.items():
        doc = docs.get(part)
        if doc is not None:
            out[part] = {"stale": False, "fetched_at": snap.iso(now), "data": shaper(doc)}
        elif previous and isinstance(previous.get(part), dict):
            out[part] = {**without_people(previous[part]), "stale": True,
                         "error": (reports.get(part) or {}).get("error")}
        else:
            out[part] = None
            out["missing"].append(part)
    return out


def unreadable_parts(docs, reports):
    """A Verdict file that came but cannot be read (the wrong shape) counts as a failed fetch: its part becomes None
    here, so build_verdict keeps the last published copy, marked stale, as it does for a fetch that failed. Without
    this one malformed Verdict file stopped this step, and with it the build (15 Nov 2026). Returns the parts."""
    bad = []
    for part, shaper in SHAPERS.items():
        if docs.get(part) is None:
            continue
        try:
            shaper(docs[part])
        except Exception as e:  # noqa: BLE001
            docs[part] = None
            reports[part] = {"ok": False, "seconds": 0, "error": f"could not be read ({type(e).__name__}: {e})"[:200]}
            bad.append(part)
    return bad


# --- events.json: the programs' own dated events, for upcoming_events beside Verdict's calendar ---------------------
# Orbit's scheduled launches carry their time only in the title and summary ("..., 2026-11-14 17:32 UTC", "status Go
# for Launch; NET precision Minute"); the feed contract had no field for an event's time until revision 2.1 (kit
# 0.6.0, 18 Nov 2026). The item's own event_start and event_time_precision come first when it states them; then an
# `event` object in Verdict's calendar shape; then the text.
# Launch's upcoming launches (Ascent move step 3, 25 Nov 2026): launch:upcoming:ll2:<LL2 id> for a listed
# launch, launch:upcoming:closure:<notice key> for a closure with no listed launch (measures.evidence says which).
# While Orbit still lists its own (until Ascent step 4), an Orbit launch Launch also lists is left out, counted in
# `skipped`, so one launch is one event.
# Orbit's predicted reentries (orbit-2.85, 17 Dec 2026): orbit:reentry-forecast:<norad>, USSPACECOM's TIP predictions.
# The event is the predicted time (measures.predicted_at) inside the window the message gives; it is a prediction,
# never an observed reentry (measures.observed is false).
REENTRY_PREFIX = "orbit:reentry-forecast:"
EVENT_PREFIXES = ("orbit:upcoming:", "launch:upcoming:", REENTRY_PREFIX)
EVENT_ORIGINS = {"orbit:upcoming:": "orbit", "launch:upcoming:": "launch", REENTRY_PREFIX: "orbit"}
REENTRY_NOTE = ("Predicted by USSPACECOM (TIP), as Space-Track.org issues it, and not checked by The Intelligence "
                "Company: a prediction, not an observed reentry. The time is the message's own and moves as new "
                "messages arrive; the true reentry can fall anywhere in the window, or outside it. No place is "
                "given. Not for operational use.")
CLOSURE_EVIDENCE = "closure with no listing"
WHEN = re.compile(r"(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}) UTC")
NET_PRECISION = re.compile(r"NET precision ([^;]+?)\)(?:\s|$|[.,;])")
LAUNCH_STATUS = re.compile(r"\(status ([^;()]+);")
TIMED = {"Second", "Minute", "Hour"}  # Launch Library 2 precisions where the time of day means something
DATED = ("Day", "Morning", "Afternoon", "Night")  # the day is known, the time is not
LAUNCH_NOTE = ("A scheduled time is the provider's or press's, as Launch Library 2 lists it, not Orbit's, and often "
               "moves.")
LAUNCH_NOTES = {
    "orbit": LAUNCH_NOTE,
    "launch": "A scheduled time is the provider's or press's, as Launch Library 2 lists it, not Launch's, and often "
              "moves.",
}
CLOSURE_NOTE = ("A launch-site closure with no listed launch: the time is the closure window's opening, not a launch "
                "time. Closures are also issued for tests and other activity, and some are cancelled, so this is not "
                "a finding that a launch is coming.")


def _origin(item_id):
    return next((o for pre, o in EVENT_ORIGINS.items() if str(item_id or "").startswith(pre)), None)


def _ll2_ids(p):
    """The Launch Library 2 ids a Launch item stands for: its own and any it has joined (measures.aliases)."""
    m = p.get("measures") if isinstance(p.get("measures"), dict) else {}
    ids = [str(p.get("id") or "")] + [f"launch:{a}" for a in m.get("aliases") or [] if isinstance(a, str)]
    return {i.split("launch:upcoming:ll2:", 1)[1] for i in ids if i.startswith("launch:upcoming:ll2:")}


def reentry_event(p):
    """(event, None) for one Orbit predicted reentry, or (None, reason) when it carries no predicted time. The date and
    time are the prediction's; the window it gives is kept beside them."""
    m = p.get("measures") if isinstance(p.get("measures"), dict) else {}
    when = snap.contract.parse_utc(m.get("predicted_at"))
    if when is None:
        return None, "reentry prediction without a predicted time"
    srcs = p.get("sources") or []
    return {
        "id": p.get("id"),
        "title": p.get("title"),
        "date": when.strftime("%Y-%m-%d"),
        "at": snap.iso(when),
        "kind": "reentry-prediction",
        "verified": False,
        "occurred": False,
        "origin": "orbit",
        "ref": None,
        "forecast_ids": [],
        "note": REENTRY_NOTE,
        "predicted_by": "USSPACECOM (TIP)",
        "predicted_at": snap.iso(when),
        "window_min": m.get("window_min"),
        "window_opens": m.get("window_opens") or p.get("event_start"),
        "window_closes": m.get("window_closes") or p.get("event_end"),
        "norad": m.get("norad"),
        "object_name": m.get("object_name"),
        "data_as_of": p.get("data_as_of"),
        "stale": bool(p.get("cop_stale")),
        "countries": p.get("countries") or [],
        "link": p.get("link") or (p["visual"].get("url") if isinstance(p.get("visual"), dict) else None),
        "source_url": srcs[0].get("url") if srcs else None,
    }, None


def orbit_event(p):
    """(event, None) for one Orbit or Launch scheduled launch (or Launch closure with no listing), in Verdict's calendar shape plus the launch fields; or
    (None, reason) when its date cannot be read or is coarser than a day (a week, a month: a placeholder date)."""
    # Text that is not text reads as empty, so one odd item is skipped and counted, never a failed build (15 Nov 2026).
    if str(p.get("id") or "").startswith(REENTRY_PREFIX):
        return reentry_event(p)
    title, summary = (v if isinstance(v, str) else "" for v in (p.get("title"), p.get("summary")))
    text = f"{title}\n{summary}"
    own = p.get("event") if isinstance(p.get("event"), dict) else {}
    m = WHEN.search(title) or WHEN.search(summary)
    pm = NET_PRECISION.search(text)
    precision = pm.group(1).strip() if pm else None
    sm = LAUNCH_STATUS.search(text)
    start = snap.contract.parse_utc(p.get("event_start"))
    if start is not None:
        tp = p.get("event_time_precision")
        if tp == "month":
            return None, "event_time_precision month"
        date = start.strftime("%Y-%m-%d")
        at = None if tp == "day" else snap.iso(start)
    elif isinstance(own.get("date"), str) and own["date"]:
        date, at = own["date"], own.get("at") if isinstance(own.get("at"), str) else None
    elif not m:
        return None, "no time in the title or summary"
    elif precision in TIMED:
        date, at = m.group(1), f"{m.group(1)}T{m.group(2)}:{m.group(3)}:00Z"
    elif precision is None or precision.startswith(DATED):
        date, at = m.group(1), None
    else:
        return None, f"NET precision {precision}"
    srcs = p.get("sources") or []
    origin = _origin(p.get("id")) or "orbit"
    measures = p.get("measures") if isinstance(p.get("measures"), dict) else {}
    evidence = [e for e in measures.get("evidence") or [] if isinstance(e, str)]
    closure = origin == "launch" and CLOSURE_EVIDENCE in evidence and "listed" not in evidence
    if closure:
        precision = "closure window"
    return {
        "id": p.get("id"),
        "title": p.get("title"),
        "date": date,
        "at": at,
        "kind": own.get("kind") or ("closure" if closure else "launch"),
        "verified": False,  # Launch Library 2 aggregates providers' and press reports
        "occurred": False,
        "origin": origin,
        "ref": None,
        "forecast_ids": [],
        "note": CLOSURE_NOTE if closure else LAUNCH_NOTES[origin],
        **({"evidence": evidence} if origin == "launch" else {}),
        "net_precision": precision,
        "launch_status": sm.group(1).strip() if sm else None,
        "data_as_of": p.get("data_as_of"),
        "stale": bool(p.get("cop_stale")),
        "countries": p.get("countries") or [],
        "link": p.get("link") or (p["visual"].get("url") if isinstance(p.get("visual"), dict) else None),
        "source_url": srcs[0].get("url") if srcs else None,
    }, None


def build_events(today, now):
    """events.json from COP's merged snapshot. `skipped` counts items left out and why, so a change in Orbit's
    wording shows up as a number rather than as silence."""
    events, skipped = [], {}
    props = [f.get("properties") or {} for f in today.get("features") or [] if isinstance(f, dict)]
    props = [p for p in props if isinstance(p, dict) and str(p.get("id") or "").startswith(EVENT_PREFIXES)]
    in_launch = set().union(*(_ll2_ids(p) for p in props if _origin(p.get("id")) == "launch"))
    for p in props:
        if str(p.get("id")).startswith("orbit:upcoming:") and str(p["id"]).split("orbit:upcoming:", 1)[1] in in_launch:
            skipped["also in Launch's feed"] = skipped.get("also in Launch's feed", 0) + 1
            continue
        ev, why = orbit_event(p)
        if ev:
            events.append(ev)
        else:
            skipped[why] = skipped.get(why, 0) + 1
    events.sort(key=lambda e: (e["date"], e["at"] or "", e["id"] or ""))
    cps = today.get("cop_programs") or {}
    keys = ("name", "state", "data_as_of", "attribution", "licence")
    return {
        "contract": CONTRACT,
        "generated_at": snap.iso(now),
        "bus_generated_at": today.get("generated_at"),
        "bus_url": BUS_URL,
        "programs": {o: {k: cps[o].get(k) for k in keys} for o in ("orbit", "launch") if isinstance(cps.get(o), dict)},
        "skipped": skipped,
        "events": events,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", default=str(ROOT / "site" / "data"), help="where snapshot.py wrote today.geojson")
    ap.add_argument("--verdict", help="read Verdict's files from this folder instead of fetching")
    ap.add_argument("--previous", default=None, help=f"last published verdict.json, URL or file (default {PREVIOUS})")
    ap.add_argument("--now", help="pretend the time is this ISO UTC instant (tests)")
    ap.add_argument("--sitecheck", help=f"the hub's site check, URL or file (default {SITECHECK}; "
                                        "with --verdict, read only when given)")
    ap.add_argument("--board", help=f"Noisefloor's board.json, URL or file (default {BOARD}; "
                                    "with --verdict, read only when given)")
    a = ap.parse_args(argv)

    now = snap.utc(a.now) if a.now else datetime.now(timezone.utc).replace(microsecond=0)
    data = Path(a.data)
    today = json.loads((data / "today.geojson").read_text(encoding="utf-8"))
    health = json.loads((data / "health.json").read_text(encoding="utf-8"))
    registry = snap.kittips.registry()

    docs, reports = {}, {}
    for part, name in VERDICT_FILES.items():
        docs[part], reports[part] = read_json(Path(a.verdict) / name) if a.verdict else fetch_json(VERDICT + name)
    unreadable_parts(docs, reports)
    previous = None
    if any(d is None for d in docs.values()):
        where = a.previous if a.previous is not None else (None if a.verdict else PREVIOUS)
        if where:
            previous = (fetch_json(where)[0] if str(where).startswith("http") else read_json(where)[0])

    index, shards = build_index(today, now)
    out = data / "agent"
    snap.write_json(out / "index.json", index)
    for s in shards:
        snap.write_json(out / "items" / f"{s['shard']:02d}.json", s)
    where = a.sitecheck or (None if a.verdict else SITECHECK)
    sitecheck = None
    if where:
        sitecheck, report = fetch_json(where) if where.startswith("http") else read_json(where)
        if not report["ok"]:  # never fatal: suite_status then says the page check is unavailable
            print(f"::warning::site check not read ({report.get('error')}); suite_status carries no page_check")
    try:  # the status of this same build; a build that wrote none (or wrote something unreadable) says so
        swx = read_json(data / "swx.json")[0]
    except ValueError:
        swx = None
    board = None
    where = a.board or (None if a.verdict else BOARD)
    if where:
        board, report = fetch_json(where) if where.startswith("http") else read_json(where)
        if not report["ok"]:  # never fatal: suite_status then says the layers were not read
            print(f"::warning::Noisefloor's board not read ({report.get('error')}); suite_status names no late layers")
    programs = build_programs(registry, health, today, now, sitecheck, swx, board)
    snap.write_json(out / "programs.json", programs)
    verdict = build_verdict(docs, reports, previous, now)
    snap.write_json(out / "verdict.json", verdict)
    events = build_events(today, now)
    snap.write_json(out / "events.json", events)

    size = (out / "index.json").stat().st_size
    # Measured 6 Nov 2026: a 278 KB index cost 2.1 ms on a cold request (parse plus two searches). The free plan's
    # 10 ms CPU cap set a 600 KB warning until 17 Nov 2026; on Workers Paid the cap is 30 s, so the warning now guards
    # answer time, not a hard limit: 2 MB is roughly 15 ms cold. The CODED columns (15 Nov 2026) took the live index
    # from 632 KB to 536 KB.
    if size > INDEX_WARN_BYTES:  # an annotation on the Actions run, never a failure
        print(f"::warning::agent index.json is {size // 1024} KB, over {INDEX_WARN_BYTES // 1024} KB; "
              "the MCP server's cold requests are getting slow: slim the rows")
    print(f"agent index: {len(index['rows'])} items, {size // 1024} KB, {SHARDS} shards; "
          f"verdict: {', '.join(p + ('' if verdict[p] and not verdict[p].get('stale') else ' (stale)' if verdict[p] else ' (missing)') for p in VERDICT_FILES)}; "
          f"program events: {len(events['events'])}"
          + (f", skipped {events['skipped']}" if events["skipped"] else "")
          + f"; space weather: {programs['space_weather']['state']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
