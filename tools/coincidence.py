"""Coincidence: which other official notices and measurements sit at the same place and time as a significant one.

Cordon rates each official notice by its cause and, where it has the history, its rarity (measures.significance,
method tic-significance-0.1; tic-doctrine docs/significance.md). This join reads those items from the snapshot,
joins the footprints that are about one place and time into events, and counts the independent lines: one for each
source group, so two notices from one body are one line. The tier it gives is a measured rank of how much an event
stands out. It is never a warning or a prediction.

Two footprints are joined only when their causes agree, their times are within the register's gap, and either their
shapes are within the register's distance or both are in the same state and share a place name. A shared state alone
is listed and never counted: two unrelated notices often fall in one large state in one week. Press stories are not
read yet, so an event's lines are official notices and measurements only.

    python tools/coincidence.py --snapshot site/data/today.geojson [--publish site/data]

The values (distance, gap, caps) are in the join's entry in config/joins.json. Standard-library Python only.
"""

import argparse
import json
import math
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "doctrine" / "kit" / "python"))
import gate  # noqa: E402
import joins  # noqa: E402
from tic_doctrine import contract  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ENTRY = joins.entry("coincidence")
JOIN = joins.join_block("coincidence")
NAME = ENTRY["public_name"]
TIERS = ("routine", "notable", "significant")
HAZARD = "hazard_to_people"
DISASTER = "disaster_response"


def utc(text):
    """An aware UTC datetime from an ISO date or instant, or None."""
    if not text:
        return None
    try:
        t = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def significance(p):
    s = (p.get("measures") or {}).get("significance")
    return s if isinstance(s, dict) else None


def interval(p):
    """(start, end) of a footprint: the event's own times where the item has them, else when it was published, read
    or last updated. valid_until is not used: for some items it says how long to show them, not how long they lasted."""
    m = p.get("measures") or {}
    if p.get("event_start"):
        start = utc(p["event_start"])
        return start, max(start, utc(p.get("event_end")) or start) if start else None
    seen = [t for t in (utc(m.get("published")), utc(p.get("data_as_of")), utc(m.get("page_updated"))) if t]
    return (min(seen), max(seen)) if seen else (None, None)


def near_in_time(a, b, hours):
    (s1, e1), (s2, e2) = interval(a), interval(b)
    if not (s1 and s2):
        return False
    gap = timedelta(hours=hours)
    return s1 <= e2 + gap and s2 <= e1 + gap


def positions(geometry):
    """Every (lon, lat) in a GeoJSON geometry."""
    def walk(node):
        if node and isinstance(node[0], (int, float)):
            yield node[0], node[1]
        else:
            for child in node or []:
                yield from walk(child)
    if not geometry:
        return []
    if geometry.get("type") == "GeometryCollection":
        return [q for g in geometry.get("geometries") or [] for q in positions(g)]
    return list(walk(geometry.get("coordinates")))


def rings(geometry):
    kind = (geometry or {}).get("type")
    if kind == "Polygon":
        return [geometry["coordinates"][0]]
    if kind == "MultiPolygon":
        return [poly[0] for poly in geometry["coordinates"]]
    return []


def inside(point, ring):
    x, y = point
    hit = False
    for (x1, y1), (x2, y2) in zip((q[:2] for q in ring), (q[:2] for q in ring[1:] + ring[:1])):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit


def km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def within(a, b, limit_km):
    """Two shapes overlap or have vertices within limit_km of each other."""
    pa, pb = positions(a), positions(b)
    if not pa or not pb:
        return False
    if any(inside(pa[0], r) for r in rings(b)) or any(inside(pb[0], r) for r in rings(a)):
        return True
    reach = limit_km / 111.0    # degrees of latitude, a cheap first cut before the great-circle distance
    return any(abs(p[1] - q[1]) <= reach and km(p, q) <= limit_km for p in pa for q in pb)


def place_name(p):
    """The town a notice names: EPA's city, the FAA's description, the Coast Guard's place; None without one."""
    m = p.get("measures") or {}
    if m.get("city"):
        name = m["city"]
    elif m.get("description"):
        name = str(m["description"]).split(",")[0]
    elif m.get("place"):
        parts = [s.strip() for s in str(m["place"]).split(",") if s.strip()]
        name = parts[-2] if len(parts) > 1 and re.fullmatch(r"[A-Z]{2}", parts[-1]) else None
    else:
        name = None
    return re.sub(r"\s+", " ", name).strip().lower() if name else None


def groups_of(p):
    """Every independence group the item's sources name, read with the kit's source_groups() so a source that
    carries the list form (`independence_groups`, kit 0.6.40) counts each group and a name with "+" stays whole.
    The program when no source names one."""
    out = []
    for s in p.get("sources") or []:
        if isinstance(s, dict) and (s.get("independence_groups") or s.get("independence_group")):
            out.extend(g for g in contract.source_groups(s) if g not in out)
    return out or [p.get("cop_program")]


def group_of(p):
    """The item's first independence group (its line's name)."""
    return groups_of(p)[0]


def cause_of(p):
    """The cause group a footprint can join on: Cordon's own, a disaster response for Elements' hazards, and a
    hazard to people for a UKMTO incident report. None: the item does not join."""
    sig = significance(p)
    if sig:
        return sig.get("cause_group")
    ident = str(p.get("id") or "")
    if p.get("cop_program") == "elements" and ident.split(":")[1:2] and ident.split(":")[1] in ENTRY["elements_lanes"]:
        return DISASTER
    if p.get("cop_program") == "wake" and ident.startswith("wake:ukmto:"):
        return HAZARD
    return None


def joined(a, b, cfg):
    """How two footprints (features) are one event: "within N km", "same place name", "state only", or None."""
    pa, pb = a["properties"], b["properties"]
    ca, cb = cause_of(pa), cause_of(pb)
    if not ca or not cb or (ca != cb and "unknown" not in (ca, cb)):
        return None
    if not near_in_time(pa, pb, cfg["gap_hours"]):
        return None
    if within(a.get("geometry"), b.get("geometry"), cfg["distance_km"]):
        return f"within {cfg['distance_km']} km"
    states = set(pa.get("subdivisions") or []) & set(pb.get("subdivisions") or [])
    if not states:
        return None
    name = place_name(pa)
    return "same place name" if name and name == place_name(pb) else "state only"


def anchors(features):
    """The footprints an event can start from: Cordon's notices with a hazard or disaster cause, or above routine."""
    out = []
    for f in features:
        p = f["properties"]
        sig = significance(p)
        if not sig or p.get("cop_stale") or p.get("cop_program") != "cordon":
            continue
        if sig.get("cause_group") in (HAZARD, DISASTER) or sig.get("tier") in TIERS[1:]:
            out.append(f)
    return out


def lines_of(members):
    """The independent lines among an event's footprints. Two groups that may share an upstream count as one (the
    register's shared_upstream): a Defense Department release beside an FAA restriction it may have asked for, and a
    UKMTO report beside an NGA warning that may repeat it."""
    groups = sorted({g for f in members for g in groups_of(f["properties"])})
    for first, second in ENTRY["shared_upstream"]:
        if first in groups and second in groups:
            groups.remove(second)
    return groups


def tier_of(members, groups):
    """The event's tier by the published table, never below a member's own."""
    sigs = [s for s in (significance(f["properties"]) for f in members) if s]
    causes = {s.get("cause_group") for s in sigs}
    urgent = bool(causes & {HAZARD, DISASTER})
    rare = any(s.get("rarity") == "rare" for s in sigs)
    n = len(groups)
    if (urgent and (rare or n >= 2)) or n >= 3:
        tier = "significant"
    elif rare or n >= 2 or HAZARD in causes:
        tier = "notable"
    else:
        tier = "routine"
    if causes <= {"scheduled_and_routine", "unknown"} and n < 3:
        tier = min(tier, "notable", key=TIERS.index)
    own = max((s.get("tier", "routine") for s in sigs), key=TIERS.index, default="routine")
    return max(tier, own, key=TIERS.index)


def run(snapshot, now):
    features = [f for f in snapshot.get("features") or [] if not f["properties"].get("cop_stale")]
    cfg = ENTRY
    start = anchors(features)
    pool = [f for f in features if cause_of(f["properties"])]
    parent = {f["properties"]["id"]: f["properties"]["id"] for f in start}
    by_id = {f["properties"]["id"]: f for f in start}
    how, state_only = {}, {}

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a in start:
        aid = a["properties"]["id"]
        for b in pool:
            bid = b["properties"]["id"]
            if aid == bid:
                continue
            link = joined(a, b, cfg)
            if link == "state only":
                if set(groups_of(a["properties"])) != set(groups_of(b["properties"])):
                    state_only.setdefault(aid, set()).add(bid)
            elif link:
                by_id.setdefault(bid, b)
                parent.setdefault(bid, bid)
                how.setdefault(bid, link)
                how.setdefault(aid, link)
                parent[root(bid)] = root(aid)
    events = {}
    for ident in parent:
        events.setdefault(root(ident), []).append(by_id[ident])
    out = []
    for members in events.values():
        members.sort(key=lambda f: (TIERS.index((significance(f["properties"]) or {}).get("tier", "routine")) * -1,
                                    f["properties"]["id"]))
        groups = lines_of(members)
        lead = members[0]["properties"]
        sig = significance(lead) or {}
        ids = {f["properties"]["id"] for f in members}
        tier = tier_of(members, groups)
        basis = [sig.get("basis") or "official notice",
                 f"{len(groups)} independent line{'s' if len(groups) != 1 else ''} ({', '.join(groups)})"]
        out.append({
            "id": lead["id"], "title": lead.get("title"), "tier": tier, "cordon_tier": sig.get("tier"),
            "cause": sig.get("cause"), "cause_group": sig.get("cause_group"),
            "subdivisions": sorted({s for f in members for s in f["properties"].get("subdivisions") or []}),
            "lines": len(groups), "lines_basis": groups, "basis": "; ".join(basis),
            "footprints": [{"id": f["properties"]["id"], "title": f["properties"].get("title"),
                            "line": group_of(f["properties"]), "joined_by": how.get(f["properties"]["id"])}
                           for f in members],
            "same_state_not_counted": [{"id": i} for i in sorted(
                set().union(*(state_only.get(x, set()) for x in ids)) - ids)][:cfg["state_only_listed"]],
        })
    out.sort(key=lambda e: (-TIERS.index(e["tier"]), -e["lines"], e["id"]))
    return {"join": dict(JOIN), "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "method": "tic-significance-0.1", "reading": ENTRY["reading"],
            "counts": {"events": len(out), **{t: sum(e["tier"] == t for e in out) for t in TIERS},
                       "two_or_more_lines": sum(e["lines"] >= 2 for e in out)},
            "events": out}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--snapshot", required=True)
    ap.add_argument("--out", default=str(ROOT / "out" / "coincidence"))
    ap.add_argument("--publish", help="site/data: written only when the join's own published switch is on")
    ap.add_argument("--now", help="read as of this ISO UTC instant (tests)")
    a = ap.parse_args(argv)
    now = utc(a.now) if a.now else datetime.now(timezone.utc).replace(microsecond=0)
    doc = run(json.loads(Path(a.snapshot).read_text(encoding="utf-8")), now)
    v = gate.write(JOIN, doc, a.out, ["latest.json"])
    c = doc["counts"]
    print(f"coincidence: {c['events']} events; {c['significant']} significant, {c['notable']} notable, "
          f"{c['two_or_more_lines']} with two or more lines. ({v['review_class']})")
    if a.publish:
        if JOIN["published"]:
            gate.write(JOIN, doc, a.publish, [NAME])
        else:
            print("coincidence: published is off; nothing written to " + a.publish)
    return 0


if __name__ == "__main__":
    sys.exit(main())
