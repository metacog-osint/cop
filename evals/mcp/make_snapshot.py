"""Freeze the data the MCP server reads into one file, so the evaluation asks every version the same questions.

    python evals/mcp/make_snapshot.py <data dir> evals/mcp/snapshot-YYYY-MM-DD.json.gz

<data dir> is a copy of the site's /data folder. The output is gzipped JSON, {path: document}, holding only the files
the server reads (mcp/data.js, PATHS). Two things are left out: leak-site claims and breach notices, which name
victims and which no question needs, and the names of people in the forecast ledger. The same data always gives the
same file, byte for byte.
"""
import gzip
import json
import re
import sys
from pathlib import Path

TOP = ("picks.json", "triage.json", "three-signal.json", "direction.json", "lanes.json")
LEFT_OUT = ("vigil:claim:", "vigil:disclosure:")
PERSON = re.compile(r"\s*\((?:chosen by )?[A-Z][a-z]+, \d{1,2} \w{3} \d{4}\)")  # in the ledger's rule notes


def named(value):
    return isinstance(value, str) and value.startswith(LEFT_OUT)


def clean(doc):
    """Drop the names of people from the forecast ledger, at any depth."""
    if isinstance(doc, dict):
        return {k: clean(v) for k, v in doc.items() if k != "approved_by"}
    if isinstance(doc, list):
        return [clean(v) for v in doc]
    return PERSON.sub("", doc) if isinstance(doc, str) else doc


def without_named(path, doc):
    if path == "agent/index.json":
        at = doc["fields"].index("id")
        doc["rows"] = [r for r in doc["rows"] if not named(r[at])]
    elif path.startswith("agent/items/"):
        items = doc["items"]
        doc["items"] = ({k: v for k, v in items.items() if not named(k)} if isinstance(items, dict)
                        else [i for i in items if not named(i.get("id"))])
    elif path.startswith("history/place/"):
        for table in doc.values():
            if isinstance(table, dict) and "item_id" in table.get("cols", []):
                at = table["cols"].index("item_id")
                table["rows"] = [r for r in table["rows"] if not named(r[at])]
    return doc


def build(data):
    files = sorted((data / "agent").rglob("*.json")) + [data / n for n in TOP if (data / n).exists()]
    files += [data / "history" / "manifest.json"] + sorted((data / "history" / "place").rglob("*.json"))
    out = {}
    for f in files:
        path = f.relative_to(data).as_posix()
        doc = without_named(path, json.loads(f.read_text(encoding="utf-8")))
        out[path] = clean(doc) if path == "agent/verdict.json" else doc
    return out


def main(argv):
    data, target = Path(argv[0]), Path(argv[1])
    text = json.dumps(build(data), ensure_ascii=False, separators=(",", ":"))
    for word in LEFT_OUT + ("approved_by",):
        if word in text:
            print(f"warning: {word} is still in the snapshot {text.count(word)} time(s)")
    target.write_bytes(gzip.compress(text.encode("utf-8"), 9, mtime=0))
    print(f"wrote {target}: {target.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main(sys.argv[1:])
