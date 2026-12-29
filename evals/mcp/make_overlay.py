"""Work out, from the saved snapshot, the parts that server 0.2.1 reads and the site did not yet publish that day.

    python evals/mcp/make_overlay.py evals/mcp/snapshot-2026-12-28.json.gz evals/mcp/overlay-0.2.1.json

Server 0.2.1 reads two things that the build began to write after the snapshot was saved: the date a volcano's alert
level changed (an index column), and where the GPS layer has no aircraft data (direction.json). Both come from items
that are in the snapshot, by the same functions the build uses, so the overlay adds no data of its own.
"""
import gzip
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import agent_index  # noqa: E402
import direction  # noqa: E402


def build(docs):
    features = [f for path, doc in docs.items() if path.startswith("agent/items/") for f in doc["items"].values()]
    dates = {f["properties"]["id"]: agent_index.level_changed_at(f["properties"]) for f in features}
    config = json.loads((ROOT / "config" / "areas.json").read_text(encoding="utf-8"))
    board = docs["direction.json"]
    direction.mark_coverage(board, direction.coverage_of({"features": features}), config)
    return {"about": "Added to the snapshot for server 0.2.1. evals/mcp/make_overlay.py works it out from the snapshot.",
            "level_changed_at": {k: dates[k] for k in sorted(dates) if dates[k]}, "direction.json": board}


def main(argv):
    docs = json.loads(gzip.decompress(Path(argv[0]).read_bytes()))
    Path(argv[1]).write_text(json.dumps(build(docs), ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {argv[1]}")


if __name__ == "__main__":
    main(sys.argv[1:])
