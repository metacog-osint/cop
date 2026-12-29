"""Work out, from the saved snapshot, the parts that later servers read and the site did not yet publish that day.

    python evals/mcp/make_overlay.py evals/mcp/snapshot-2026-12-28.json.gz evals/mcp

It writes one file for each server that began to read something new, and run.mjs lays them over the snapshot in order:

    overlay-0.2.1.json  the date a volcano's alert level changed (an index column), and where the GPS layer has no
                        aircraft data (direction.json)
    overlay-0.2.3.json  what a travel or airspace notice changed, and when (two index columns), and the countries where
                        Noisefloor had no or little aircraft data (gps_coverage in the index)

All of it comes from items that are in the snapshot, by the same functions the build uses, so an overlay adds no data
of its own.
"""
import gzip
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import agent_index  # noqa: E402
import direction  # noqa: E402


def items(docs):
    return [f for path, doc in docs.items() if path.startswith("agent/items/") for f in doc["items"].values()]


def notices(docs):
    features = items(docs)
    rows = {f["properties"]["id"]: agent_index.notice_change(f["properties"]) for f in features}
    column = lambda n: {k: rows[k][n] for k in sorted(rows) if rows[k][0]}  # noqa: E731
    return {"about": "Added to the snapshot for server 0.2.3. evals/mcp/make_overlay.py works it out from the snapshot.",
            "columns": {"change": column(0), "changed_at": column(1)}, "gps_coverage": agent_index.gps_coverage(features)}


def build(docs):
    features = items(docs)
    dates = {f["properties"]["id"]: agent_index.level_changed_at(f["properties"]) for f in features}
    config = json.loads((ROOT / "config" / "areas.json").read_text(encoding="utf-8"))
    board = docs["direction.json"]
    direction.mark_coverage(board, direction.coverage_of({"features": features}), config)
    return {"about": "Added to the snapshot for server 0.2.1. evals/mcp/make_overlay.py works it out from the snapshot.",
            "level_changed_at": {k: dates[k] for k in sorted(dates) if dates[k]}, "direction.json": board}


def main(argv):
    docs = json.loads(gzip.decompress(Path(argv[0]).read_bytes()))
    for name, doc in (("overlay-0.2.1.json", build(docs)), ("overlay-0.2.3.json", notices(docs))):
        text = json.dumps(doc, ensure_ascii=False, indent=1) + "\n"
        (Path(argv[1]) / name).write_text(text, encoding="utf-8", newline="\n")
        print(f"wrote {name}")


if __name__ == "__main__":
    main(sys.argv[1:])
