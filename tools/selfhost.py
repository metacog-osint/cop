"""Run your own copy of COP: one command rebuilds the site from the programs' public feeds. Standard library only.

    python tools/selfhost.py                 feeds, plus COP's public archive copies for the joins that need them
    python tools/selfhost.py --feeds-only    feeds only: the joins that need the archive are left out and say so
    python tools/selfhost.py --dry-run       list the steps, change nothing
    python tools/serve.py                    then open http://127.0.0.1:5071

It runs the same tools, with the same arguments, as the build (.github/workflows/build.yml) for everything that reads
public data, and leaves out what only the hosted build does: the private archive, the release uploads, the hash-chained
logs on their branches and the deploy. Needs no key, account or token.

What it reads:
- every program's contract-v2 feed, from the suite registry (tools/snapshot.py), and the live site's last snapshot for
  a failed feed's last good items, as the build does;
- unless --feeds-only, these public release assets of metacog-osint/cop, through GitHub's public API (about 50 MB):
  the daily snapshot copies of this month and the last (snapshots-YYYY-MM), for triage's base rates, the four-signal
  join and the direction of concern; COP's memory (release memory), for comparable rarity and direction; and the
  history set (release history, history.tar.gz), for the place pages' lines and change logs. A download that fails
  leaves its steps out, never the build.

Writes site/data/ (and site/feeds/), out/ended/ and out/selfhost/. A step that fails removes its own output, as the build
does, so the page and the MCP server say that part is unavailable instead of showing an old file as current. Only a
failed snapshot stops the run. The MCP server (/mcp) runs under Cloudflare's Pages runtime: see README, "Run your own
copy".
"""

import argparse
import json
import shutil
import subprocess
import sys
import tarfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "metacog-osint/cop"
API = f"https://api.github.com/repos/{REPO}/releases/tags/"
AGENT = "cop-selfhost (+https://github.com/metacog-osint/cop)"
WORK = ROOT / "out" / "selfhost"
SNAP = "site/data/today.geojson"


def months(now):
    """This UTC month and the one before, as build.yml reads them for the rates archive."""
    y, m = now.year, now.month
    prev = (y - 1, 12) if m == 1 else (y, m - 1)
    return [f"{prev[0]:04d}-{prev[1]:02d}", f"{y:04d}-{m:02d}"]


def wanted(name, patterns):
    return any(Path(name).match(p) for p in patterns)


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def download(tag, patterns, dest, fetch=fetch_json, opener=urllib.request.urlopen):
    """Each asset of the public release `tag` whose name matches a pattern, into dest. Returns the names saved."""
    dest.mkdir(parents=True, exist_ok=True)
    try:
        assets = fetch(API + tag).get("assets") or []
    except Exception as e:  # noqa: BLE001 - a missing release leaves its steps out
        print(f"selfhost: release {tag} could not be read ({e}); its steps are left out", file=sys.stderr)
        return []
    saved = []
    for a in assets:
        name = a.get("name") or ""
        url = a.get("browser_download_url") or ""
        if not wanted(name, patterns) or not url.startswith("https://github.com/") or "/" in name or "\\" in name:
            continue
        try:
            req = urllib.request.Request(url, headers={"User-Agent": AGENT})
            with opener(req, timeout=300) as r, open(dest / name, "wb") as f:
                shutil.copyfileobj(r, f)
            saved.append(name)
        except Exception as e:  # noqa: BLE001
            print(f"selfhost: {tag}/{name} could not be downloaded ({e})", file=sys.stderr)
    return saved


def plan(archive, memory, history):
    """The steps, in build order: (label, tool arguments, outputs removed on failure, stops the run)."""
    rates, ended = "out/selfhost/rates-archive", "out/ended/elements.geojson"
    steps = [("snapshot of the program feeds",
              ["tools/snapshot.py", "--archive", "out/selfhost/archive"]
              + (["--memory", "out/selfhost/memory/memory.json.gz"] if memory else []), [], True),
             ("files for the MCP server", ["tools/agent_index.py"], [], False)]
    if archive:
        steps.append(("triage base rates", ["tools/triage_rates.py", "--archive", rates], [], False))
    steps.append(("outage triage", ["tools/joins.py", "run", "outage-triage", "--", "--snapshot", SNAP, "--ended", ended,
                                    "--publish", "site/data"], ["site/data/triage.json"], False))
    if archive:
        steps.append(("four-signal join", ["tools/joins.py", "run", "three-signal", "--", "--snapshot", SNAP,
                                           "--archive", rates, "--publish", "site/data"],
                      ["site/data/three-signal.json"], False))
    steps.append(("Red River Valley view", ["tools/red_river.py", "--snapshot", SNAP, "--publish", "site/data"],
                  ["site/data/red-river.json"], False))
    if archive:
        mem = (["tools/memory.py", "--snapshot", SNAP, "--assets", "out/selfhost/memory"] if memory else
               ["tools/memory.py", "--replay", rates, "--snapshot", SNAP, "--assets", "out/selfhost/memory"])
        steps.append(("memory", mem, ["site/data/direction.json"], False))
        steps.append(("direction of concern", ["tools/direction.py", "--memory", "out/selfhost/memory", "--archive", rates,
                                               "--snapshot", SNAP, "--verdict", "site/data/agent/verdict.json",
                                               "--picks", "site/data/picks.json", "--publish", "site/data"],
                      ["site/data/direction.json"], False))
    steps.append(("feeds", ["tools/feeds.py", "--snapshot", SNAP, "--direction", "site/data/direction.json",
                            "--out", "site/feeds"], [], False))
    steps.append(("place pages", ["tools/place.py", "--snapshot", SNAP, "--history",
                                  "site/data/history/areas" if history else "out/selfhost/no-history",
                                  "--publish", "site/data"], ["site/data/places"], False))
    steps.append(("join check", ["tools/gate.py", "--check"], [], True))
    return steps


def remove(paths):
    for p in paths:
        q = ROOT / p
        if q.is_dir():
            shutil.rmtree(q, ignore_errors=True)
        elif q.exists():
            q.unlink()


def fetch_archive(now):
    """The public release assets the joins read. Returns which parts arrived: (archive, memory, history)."""
    rates = WORK / "rates-archive"
    got = []
    for month in months(now):
        got += download(f"snapshots-{month}", ["*.geojson.gz", "*-ended.json.gz"], rates)
    memory = "memory.json.gz" in download("memory", ["memory.json.gz"], WORK / "memory")
    history = False
    if "history.tar.gz" in download("history", ["history.tar.gz"], WORK / "history-in"):
        target = ROOT / "site" / "data" / "history"
        shutil.rmtree(target, ignore_errors=True)
        target.mkdir(parents=True)
        try:
            with tarfile.open(WORK / "history-in" / "history.tar.gz") as t:
                t.extractall(target, filter="data")
            history = (target / "areas").is_dir()
        except (tarfile.TarError, OSError, ValueError) as e:
            print(f"selfhost: the history set could not be unpacked ({e})", file=sys.stderr)
    return bool(got), memory, history


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--feeds-only", action="store_true", help="read the feeds only; download nothing from the releases")
    ap.add_argument("--dry-run", action="store_true", help="list the steps and change nothing")
    a = ap.parse_args(argv)
    now = datetime.now(timezone.utc)
    if a.dry_run:
        archive = memory = history = not a.feeds_only
    elif a.feeds_only:
        archive = memory = history = False
    else:
        archive, memory, history = fetch_archive(now)
    steps = plan(archive, memory, history)
    if not a.dry_run and not archive:  # an earlier run's copies would read as current
        remove(["site/data/three-signal.json", "site/data/direction.json"])
    if a.dry_run:
        for label, args, _, _ in steps:
            print(f"{label}: python {' '.join(args)}")
        return 0
    failed = []
    for i, (label, args, outputs, stops) in enumerate(steps):
        print(f"selfhost: {label}", flush=True)
        ok = subprocess.run([sys.executable, *args], cwd=ROOT).returncode == 0
        if ok and i == 0 and archive:     # today's copy joins the archive, as in the build
            for f in (WORK / "archive").glob("*.gz"):
                shutil.copy2(f, WORK / "rates-archive" / f.name)
        if not ok:
            remove(outputs)
            failed.append(label)
            if stops:
                print(f"selfhost: {label} failed; stopping", file=sys.stderr)
                return 1
    left_out = [] if archive else ["triage base rates", "four-signal join", "direction of concern"]
    print("selfhost: done." + (f" Failed: {', '.join(failed)}." if failed else "")
          + (f" Left out without the archive: {', '.join(left_out)}." if left_out else "")
          + " Serve with: python tools/serve.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
