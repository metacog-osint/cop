"""Count the files a Cloudflare Pages deploy of site/ would upload, against the Pages file limit.

Cloudflare Pages takes at most 20,000 files per site on the Free plan (developers.cloudflare.com/pages/platform/limits,
read 3 Dec 2026). The history set's per-place files (site/data/history/place/<KEY>/<monday>.json) add one file per
country or area and week, about 300 a week in Dec 2026, so the count grows without bound. This check runs before the
deploy: at WARN_AT it prints a GitHub warning so the layout can change while there is room; at LIMIT it fails, since
the deploy would be refused anyway.

    python tools/site_files.py [folder]      (default: site)
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 20_000
WARN_AT = 15_000


def count(folder):
    """Files under folder, and how many of them are history place files."""
    folder = Path(folder)
    files = [p for p in folder.rglob("*") if p.is_file()]
    place = folder / "data" / "history" / "place"
    n_place = sum(1 for p in files if place in p.parents)
    return {"files": len(files), "place_files": n_place, "limit": LIMIT, "warn_at": WARN_AT}


def verdict(c):
    """(exit code, message) for a count."""
    msg = (f"site files: {c['files']:,} of the {c['limit']:,} Cloudflare Pages allows "
           f"({c['place_files']:,} history place files)")
    if c["files"] >= c["limit"]:
        return 1, f"::error::{msg}. The deploy would be refused: serve older place files from the history release."
    if c["files"] >= c["warn_at"]:
        return 0, f"::warning::{msg}. Past {c['warn_at']:,}: change the place-file layout before the limit."
    return 0, msg


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("folder", nargs="?", default=str(ROOT / "site"))
    ap.add_argument("--json", action="store_true", help="print the count as JSON as well")
    a = ap.parse_args(argv)
    c = count(a.folder)
    code, msg = verdict(c)
    print(msg)
    if a.json:
        print(json.dumps(c))
    return code


if __name__ == "__main__":
    sys.exit(main())
