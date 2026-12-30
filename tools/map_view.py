"""Builds mcp/map-view.js, the page that COP's MCP tool show_map draws in a chat, from mcp/map-view.html.

The page has to hold everything it needs, because it may load nothing. This puts three things into it: each program's
name and colours (config/programs.json and the kit's registry), the grey for stale items, and the land outline. The
outline is snapshot.world_shapes() (Natural Earth, public domain) on a grid of a quarter of a degree, without the points that
lie on a straight line and without small islands, except that every country keeps its largest part. A country that is
smaller than the grid is a triangle a quarter of a degree wide.

python tools/map_view.py --write    writes mcp/map-view.js
python tools/map_view.py            says whether it is up to date (tests/test_map_view.py fails when it is not)

Standard library only.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import snapshot  # noqa: E402

SOURCE = ROOT / "mcp" / "map-view.html"
OUT = ROOT / "mcp" / "map-view.js"
CONFIG = ROOT / "config" / "programs.json"
REGISTRY = ROOT / "doctrine" / "kit" / "vocab" / "programs.json"
STEP = 0.25       # degrees; the page draws the outline at a scale of 0.5, since its own unit is half a degree
SMALL = 0.75      # square degrees; a smaller ring is dropped unless it is its country's largest

# Up to kit 0.6.45 the outline of Russia is in pieces, cut along these parallels where Crimea was taken out. Each cut
# also joins a piece's west and east by a line across Asia, so it is filled but never drawn as a border. Without such a
# join nothing is left out, so a corrected outline needs no change here.
CUTS = {"RU": (44.25, 46.25)}
JOIN = 15         # degrees: a longer edge along a cut is a join


def ring_area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))) / 2


def straightened(points):
    """The points without those that lie on the line between their neighbours."""
    out = []
    for p in points:
        while len(out) > 1 and (out[-1][0] - out[-2][0]) * (p[1] - out[-1][1]) == (out[-1][1] - out[-2][1]) * (p[0] - out[-1][0]):
            out.pop()
        out.append(p)
    return out


def path(points, close):
    steps = " ".join(f"{b[0] - a[0]} {b[1] - a[1]}" for a, b in zip(points, points[1:-1] if close else points[1:]))
    return f"M{points[0][0]} {points[0][1]}l{steps}{'z' if close else ''}".replace(" -", "-")


def land_paths():
    """SVG paths in quarter degrees with y pointing south: (land with its border, land without one, borders alone). The last
    two are for the rings that CUTS names."""
    whole, filled, lines = [], [], []
    for f in snapshot.world_shapes(STEP)["features"]:
        cuts = {-round(y / STEP) for y in CUTS.get(f["properties"]["cc"], ())}
        rings = sorted((r for poly in f["geometry"]["coordinates"] for r in poly), key=ring_area, reverse=True)
        if not any(-round(a[1] / STEP) in cuts and a[1] == b[1] and abs(a[0] - b[0]) > JOIN for r in rings for a, b in zip(r, r[1:])):
            cuts = set()
        for i, ring in enumerate(rings):
            if i and ring_area(ring) < SMALL:
                continue
            raw = [(round(x / STEP), -round(y / STEP)) for x, y in ring]
            pts = straightened(raw)
            if len(pts) < 4:  # a country smaller than the grid: one corner of it, since a path with no line is an error
                x, y = pts[0]
                pts = [(x, y), (x + 1, y), (x + 1, y + 1), (x, y)]
            if not any(a[1] == b[1] and a[1] in cuts for a, b in zip(raw, raw[1:])):
                whole.append(path(pts, True))
                continue
            filled.append(path(pts, True))
            run = [raw[0]]
            for a, b in zip(raw, raw[1:]):
                if a[1] == b[1] and a[1] in cuts:
                    lines += [path(straightened(run), False)] if len(run) > 1 else []
                    run = [b]
                else:
                    run.append(b)
            lines += [path(straightened(run), False)] if len(run) > 1 else []
    return "".join(whole), "".join(filled), "".join(lines)


def programs():
    names = {p["id"]: p["name"] for p in json.loads(REGISTRY.read_text(encoding="utf-8"))["programs"]}
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    # Each: name, fill, outline on a light ground, outline on a dark one.
    return ({p["id"]: [names[p["id"]], p["color"]["fill"], p["color"]["outline_light"], p["color"]["outline_dark"]]
             for p in config["programs"]}, config["stale_color"]["fill"])


def page():
    html = SOURCE.read_text(encoding="utf-8").replace("\r\n", "\n")
    table, grey = programs()
    for mark, value in (("__PROGRAMS__", json.dumps(table, ensure_ascii=False, separators=(",", ":"))),
                        ("__STALE__", grey), ("__LAND__", json.dumps(land_paths()))):
        if html.count(mark) != 1:
            raise SystemExit(f"map_view: {SOURCE.name} should hold {mark} once, and holds it {html.count(mark)} times")
        html = html.replace(mark, value)
    return html


def module():
    return ("// Written by tools/map_view.py from mcp/map-view.html: change that file, then run the script with --write.\n"
            "// The land outline is Natural Earth's, which is in the public domain.\n"
            f"export const MAP_HTML = {json.dumps(page(), ensure_ascii=False)};\n")


def current():
    return OUT.exists() and OUT.read_text(encoding="utf-8").replace("\r\n", "\n") == module()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--write", action="store_true")
    if ap.parse_args(argv).write:
        OUT.write_text(module(), encoding="utf-8", newline="\n")
        print(f"map_view: wrote {OUT.relative_to(ROOT)}, {OUT.stat().st_size:,} bytes")
        return 0
    ok = current()
    print("map_view: up to date" if ok else "map_view: mcp/map-view.js is out of date; run python tools/map_view.py --write")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
