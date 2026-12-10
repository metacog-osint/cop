"""COP's subscribable feeds: Atom and JSON Feed files under site/feeds/, written with the doctrine kit's builder
(kit 0.6.36, `tic.py feeds`). Standard library only.

    python tools/feeds.py --snapshot site/data/today.geojson --direction site/data/direction.json --out site/feeds

Two kinds of entry go in:

- every anomaly on the suite's picture (today.geojson), as its own program published it: one entry per item and
  tier, so a new anomaly is a new entry;
- each watched area's direction of concern (direction.json): one entry per area and direction word, so a reader sees
  an area move from steady to edging up and back. The entry carries the area's layer readings and COP's own note
  that a direction is not a warning.

Files: feeds/feed.xml and .json (both kinds), feeds/direction.xml and .json (directions only), feeds/area/<area>.xml
and .json (one area's direction), feeds/program/<program>.xml and .json (one program's anomalies), and
feeds/index.json. A missing direction.json leaves directions out; it never fails the build."""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "doctrine" / "kit" / "python"))

from tic_doctrine import feeds as tic_feeds  # noqa: E402

SITE = "https://cop.theintelligence.company"
DIRECTION_URL = SITE + "/#direction-sec"


def _registry_programs() -> list[str]:
    reg = json.loads((ROOT / "doctrine" / "kit" / "vocab" / "programs.json").read_text(encoding="utf-8"))
    return sorted(p["id"] for p in reg.get("programs") or []
                  if isinstance(p, dict) and p.get("id") and p.get("status") == "live" and p["id"] != "cop")


def direction_items(direction: dict | None) -> list[dict]:
    """One pseudo-item per watched area: its direction word as the status, its layers' readings as the summary."""
    if not direction:
        return []
    note = direction.get("not_a_warning") or ""
    out, seen = [], set()
    for a in (direction.get("problems") or []) + (direction.get("areas") or []):
        if not isinstance(a, dict) or not a.get("area") or a["area"] in seen:
            continue
        seen.add(a["area"])
        layers = [x for x in a.get("layers") or [] if isinstance(x, dict)]
        days = sorted(str((x.get("test") or {}).get("through")) for x in layers if (x.get("test") or {}).get("through"))
        when = (days[-1] + "T00:00:00Z") if days else direction.get("generated_at")
        readings = " ".join(f"{x.get('name')}: {x.get('text')}" for x in layers if x.get("name") and x.get("text"))
        out.append({"type": "Feature", "geometry": None, "properties": {
            "id": f"cop:direction:{a['area']}", "kind": "observation", "tier": "routine",
            "area": a["area"], "direction": a.get("direction"),
            "title": f"{a.get('name') or a['area']}: {a.get('word') or a.get('direction')}",
            "summary": " ".join(s for s in (readings, note) if s),
            "published_at": when, "visual": {"type": "page", "url": DIRECTION_URL},
            "sources": [{"publisher": "COP, The Intelligence Company"}]}})
    return out


def collection(snapshot: dict, direction: dict | None) -> dict:
    anomalies = [f for f in (snapshot or {}).get("features") or []
                 if ((f or {}).get("properties") or {}).get("tier") in ("anomaly", "warning")]
    return {"type": "FeatureCollection", "contract": "tic-feed/2", "program": "cop",
            "generated_at": (snapshot or {}).get("generated_at") or (direction or {}).get("generated_at"),
            "licence": "Each item under its own program's licence and its sources' terms, as the item states them.",
            "features": anomalies + direction_items(direction)}


def build(snapshot: dict, direction: dict | None, out: Path) -> dict:
    fc = collection(snapshot, direction)
    areas = [f["properties"]["area"] for f in direction_items(direction)]
    progs = _registry_programs()
    return tic_feeds.build(fc, out, site=SITE, title="COP", by=[("area", "area"), ("program", "program")],
                           views=[("direction", "id:2", ["direction"])], known={"area": areas, "program": progs},
                           status_keys=tic_feeds.STATUS_KEYS + ("direction",))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--snapshot", default="site/data/today.geojson")
    ap.add_argument("--direction", default="site/data/direction.json")
    ap.add_argument("--out", default="site/feeds")
    a = ap.parse_args(argv)
    snapshot = json.loads(Path(a.snapshot).read_text(encoding="utf-8"))
    dpath = Path(a.direction)
    direction = json.loads(dpath.read_text(encoding="utf-8")) if dpath.exists() else None
    index = build(snapshot, direction, Path(a.out))
    bad = tic_feeds.check_dir(Path(a.out))
    for b in bad:
        print(f"feeds: {b}")
    n = {f["path"]: f["entries"] for f in index["feeds"]}
    print(f"feeds: {len(index['feeds'])} files; {n.get('feeds/feed.xml', 0)} entries in feed.xml, "
          f"{n.get('feeds/direction.xml', 0)} in direction.xml" + ("" if direction else " (no direction.json)"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
