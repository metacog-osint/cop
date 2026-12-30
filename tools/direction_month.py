"""COP's month of direction words: which places' concern rose or fell, in the shape of a monthly conflict tracker.

    python tools/direction_month.py --log site/data/direction-log.jsonl --publish site/direction \
        --data site/data/direction-months.json [--now 2026-12-10]

Reads the locked direction log (tools/direction_log.py: one "call" line per place each Monday, hash-chained) and writes
one page per month, an index and the months as JSON. A month holds the calls whose Monday falls in it. For each place the page
lists that month's weekly words in order and sorts the place under one heading:

    Rose        at least one week Rising or Edging up, none Easing, Edging down or Mixed
    Fell        at least one week Easing or Edging down, none Rising, Edging up or Mixed
    Both ways   weeks in both directions, or a Mixed week
    Steady      every week Steady (a week still Building a baseline may sit among them)
    Building    every week Building a baseline: too little data to read a direction yet

"Layers moving" counts, per layer, the place-weeks in which that layer moved up or down. Counts of place-weeks are
added, never measurements (D3). A correction line in the log (a layer found later not to be comparable) is shown beside
the week it names; the call itself is never changed. Words are measurements of change against each place's own recent
normal, not warnings or forecasts. The pages are rebuilt in full from the log on every build, so a month's page only
ever changes while its weeks are still being locked. Standard-library Python only.
"""

import argparse
import html
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import direction_log as dlog  # noqa: E402

CONTRACT = "cop-direction-month/1"
SITE = "https://cop.theintelligence.company"
WORDS = {"rising": "Rising", "easing": "Easing", "mixed": "Mixed", "edging_up": "Edging up",
         "edging_down": "Edging down", "steady": "Steady", "building": "Building a baseline"}
UP, DOWN = {"rising", "edging_up"}, {"easing", "edging_down"}
GROUPS = [("rose", "Rose", "At least one week Rising or Edging up, and none the other way."),
          ("fell", "Fell", "At least one week Easing or Edging down, and none the other way."),
          ("both", "Both ways", "Weeks in both directions, or a week with layers moving both ways (Mixed)."),
          ("steady", "Steady", "No layer moved against its own recent normal in any week."),
          ("building", "Building a baseline", "Too little data yet to read a direction.")]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def month_of(week):
    return week[:7]


def month_name(m):
    y, n = m.split("-")
    return f"{MONTHS[int(n) - 1]} {y}"


def mondays(m):
    """Every Monday in month m (YYYY-MM)."""
    y, n = (int(x) for x in m.split("-"))
    d = date(y, n, 1)
    d += timedelta(days=(7 - d.weekday()) % 7)
    out = []
    while d.month == n:
        out.append(d.isoformat())
        d += timedelta(days=7)
    return out


def group_for(words):
    ws = set(words)
    up, down = bool(ws & UP), bool(ws & DOWN)
    if "mixed" in ws or (up and down):
        return "both"
    if up:
        return "rose"
    if down:
        return "fell"
    if ws <= {"building"}:
        return "building"
    return "steady"


def months(records, today):
    """The log's calls gathered by month: one dict per month, newest first."""
    calls = [r for r in records if r.get("type") == "call"]
    missed = {r["week"] for r in records if r.get("type") == "missed"}
    corrections = {}
    for r in records:
        if r.get("type") == "correction":
            corrections.setdefault((r["week"], r["area"]), []).append(
                {"layer": r["layer"], "why": r.get("why", ""), "noted": str(r.get("noted_at", ""))[:10]})
    out = []
    for m in sorted({month_of(r["week"]) for r in calls} | {month_of(w) for w in missed}, reverse=True):
        weeks = sorted({r["week"] for r in calls if month_of(r["week"]) == m})
        expected = [w for w in mondays(m) if w >= dlog.FIRST_WEEK]
        pending = [w for w in expected if w not in weeks and w not in missed and w >= today]
        places, order = {}, []
        for r in sorted((r for r in calls if month_of(r["week"]) == m), key=lambda r: r["week"]):
            if r["area"] not in places:
                order.append(r["area"])
                places[r["area"]] = {"area": r["area"], "name": r.get("name", r["area"]), "weeks": [],
                                     "scored": False}
            p = places[r["area"]]
            p["scored"] = p["scored"] or bool(r.get("scored"))
            p["weeks"].append({"week": r["week"], "word": r["word"], "up": list(r.get("up", [])),
                               "down": list(r.get("down", [])),
                               "corrections": corrections.get((r["week"], r["area"]), [])})
        layers = {}
        for p in places.values():
            p["group"] = group_for(w["word"] for w in p["weeks"])
            for w in p["weeks"]:
                for side in ("up", "down"):
                    for layer in w[side]:
                        layers.setdefault(layer, {"layer": layer, "up": 0, "down": 0, "places": set()})
                        layers[layer][side] += 1
                        layers[layer]["places"].add(p["name"])
        out.append({"month": m, "name": month_name(m), "weeks": weeks,
                    "missed": sorted(w for w in missed if month_of(w) == m),
                    "pending": pending, "complete": not pending,
                    "places": [places[a] for a in order],
                    "layers": [{"layer": x["layer"], "up": x["up"], "down": x["down"],
                                "places": sorted(x["places"])} for x in
                               sorted(layers.values(), key=lambda x: (-(x["up"] + x["down"]), x["layer"]))]})
    return out


# ---------------------------------------------------------------- pages

def _esc(v):
    return html.escape(str(v), quote=True)


def _day(d):
    y, m, n = d.split("-")
    return f"{int(n)} {MONTHS[int(m) - 1][:3]}"


HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title} · COP · The Intelligence Company</title>
<link rel="canonical" href="{canonical}">
<meta name="description" content="{description}">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="article">
<meta property="og:site_name" content="The Intelligence Company">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="https://cop.theintelligence.company/card-fallback.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="627">
<meta property="og:image:alt" content="COP&#x27;s name beside a map of the world, with the line: the latest findings from every Intelligence Company program.">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23142235'/%3E%3Ccircle cx='16' cy='16' r='9' fill='none' stroke='%23e3a83b' stroke-width='3'/%3E%3Ccircle cx='16' cy='16' r='3' fill='%23e3a83b'/%3E%3C/svg%3E">
<link rel="preload" href="../fonts/ibm-plex-sans-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="../shared/tic-time.css">
<link rel="stylesheet" href="../cop.css">
<link rel="stylesheet" href="../scoring.css">
</head>
<body class="doc">
<a class="skip" href="#main">Skip to the month</a>
<header class="bar">
  <a class="brand" href="../" aria-label="COP, the map">
    <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="10.5" class="mark-ring"/><circle cx="16" cy="16" r="3.5" class="mark-dot"/></svg>
    <span class="brand-name">COP</span>
    <span class="brand-sub">The Intelligence Company</span>
  </a>
  <nav class="bar-nav" aria-label="Site">
    <a href="../">Map</a>
    <a href="../brief/">Brief</a>
    <a href="./">Direction by month</a>
    <a href="../scoring.html#direction">How COP scores</a>
    <span id="time-settings"></span>
  </nav>
</header>
<main class="doc-main" id="main">
"""

LEDE = """  <p class="doc-lede">Which places' concern rose or fell over a month, from COP's direction words. Each Monday
    COP locks one word per place, counting the layers (attacks, interference, notices, outages, press) that moved in
    the week against the two weeks before; the words are kept in a hash-chained log that Verdict scores a week later.
    A month gathers the Mondays that fall in it. The word counts layers moving and never adds measurements. It is not a
    warning, a forecast or a finding of cause. <a href="../scoring.html#direction">How the word is read</a>.</p>
"""

FOOT = """  <p class="credits">From the direction log (<a href="../data/direction-log.jsonl">direction-log.jsonl</a>, also
    the branch <code>direction-log</code> of the public repository), rebuilt in full on every build; the month's data
    is <a href="../data/direction-months.json">direction-months.json</a>. Dates are UTC Mondays. The Intelligence Company, publicly available
    information only.</p>
</main>
<script src="../shared/tic-time.js"></script>
<script src="../brief.js"></script>
<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "b57ed2949a6842e5a45837b0b6f8aef2", "spa": false}'></script>
</body>
</html>
"""


def page(title, canonical, description, body):
    return HEAD.format(title=_esc(title), canonical=_esc(canonical), description=_esc(description)) + body + FOOT


def _layers_text(w):
    parts = []
    if w["up"]:
        parts.append("up: " + ", ".join(w["up"]))
    if w["down"]:
        parts.append("down: " + ", ".join(w["down"]))
    return "; ".join(parts)


def place_html(p):
    weeks = []
    for w in p["weeks"]:
        moved = _layers_text(w)
        text = f'{_esc(_day(w["week"]))}: <strong>{_esc(WORDS.get(w["word"], w["word"]))}</strong>'
        if moved:
            text += f" ({_esc(moved)})"
        for c in w["corrections"]:
            noted = f' {_day(c["noted"])}' if c["noted"] else ""
            text += (f' <span class="note">(Correction noted{_esc(noted)}: {_esc(c["layer"])} left out of the '
                     f'follow-up. {_esc(c["why"].rstrip(" ."))}.)</span>')
        weeks.append(text)
    tail = "" if p["scored"] else ' <span class="note">(not scored)</span>'
    return (f'    <li><a href="../place.html?area={_esc(p["area"])}">{_esc(p["name"])}</a>{tail}: '
            + "; ".join(weeks) + ".</li>")


def month_body(mo):
    out = [f'  <h1>Direction of concern, {_esc(mo["name"])}</h1>', LEDE]
    weeks = ", ".join(_day(w) for w in mo["weeks"]) or "none yet"
    status = f"Mondays locked: {_esc(weeks)}."
    if mo["missed"]:
        status += f' Missed (no reading locked in time): {_esc(", ".join(_day(w) for w in mo["missed"]))}.'
    if mo["pending"]:
        status += (f' Still to come: {_esc(", ".join(_day(w) for w in mo["pending"]))}. This page will change until '
                   "the month's last Monday is locked.")
    out.append(f'  <p class="note">{status}</p>')
    for key, label, means in GROUPS:
        rows = [p for p in mo["places"] if p["group"] == key]
        if not rows:
            continue
        out.append(f'  <section class="doc-box" id="{key}">\n  <h2>{_esc(label)} ({len(rows)})</h2>\n'
                   f'  <p class="note">{_esc(means)}</p>\n  <ul class="list">')
        out.extend(place_html(p) for p in rows)
        out.append("  </ul>\n  </section>")
    out.append('  <section class="doc-box" id="layers">\n  <h2>Layers moving</h2>')
    if mo["layers"]:
        out.append('  <p class="note">Place-weeks in which each layer moved against its own recent normal. A count of '
                   'weeks, never a sum of measurements.</p>\n  <table>\n'
                   '    <thead><tr><th scope="col">Layer</th><th scope="col">Weeks up</th>'
                   '<th scope="col">Weeks down</th><th scope="col">Places</th></tr></thead>\n    <tbody>')
        for x in mo["layers"]:
            out.append(f'      <tr><th scope="row">{_esc(x["layer"])}</th><td>{x["up"]}</td><td>{x["down"]}</td>'
                       f'<td>{_esc(", ".join(x["places"]))}</td></tr>')
        out.append("    </tbody>\n  </table>")
    else:
        out.append('  <p class="note">No layer moved in any place this month.</p>')
    out.append("  </section>")
    return "\n".join(out) + "\n"


def summary(mo):
    n = {k: sum(1 for p in mo["places"] if p["group"] == k) for k, _, _ in GROUPS}
    return (f'rose {n["rose"]}, fell {n["fell"]}, both ways {n["both"]}, steady {n["steady"]}'
            + (f', building a baseline {n["building"]}' if n["building"] else "")
            + (", in progress" if mo["pending"] else ""))


def month_page(mo, newer, older):
    nav = []
    if older:
        nav.append(f'<a href="{_esc(older)}.html">Earlier: {_esc(month_name(older))}</a>')
    if newer:
        nav.append(f'<a href="{_esc(newer)}.html">Later: {_esc(month_name(newer))}</a>')
    body = month_body(mo) + (f'  <p class="note">{" · ".join(nav)}</p>\n' if nav else "")
    return page(f"Direction of concern, {mo['name']}", f"{SITE}/direction/{mo['month']}",
                f"Which places' concern rose or fell in {mo['name']}: {summary(mo)}.", body)


def index_page(ms):
    body = ["  <h1>Direction of concern, month by month</h1>", LEDE]
    if not ms:
        body.append('  <p class="note">No Monday has been locked yet.</p>')
    else:
        body.append('  <ul class="list">')
        body.extend(f'    <li><a href="{_esc(m["month"])}.html">{_esc(m["name"])}</a>: {_esc(summary(m))}.</li>'
                    for m in ms)
        body.append("  </ul>")
    return page("Direction of concern, month by month", f"{SITE}/direction/",
                "Which places' concern rose or fell each month, from COP's locked direction words.",
                "\n".join(body) + "\n")


def render(ms, out, now, data_out=None):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.html"):
        old.unlink()
    (out / "index.html").write_text(index_page(ms), encoding="utf-8", newline="\n")
    for i, mo in enumerate(ms):
        newer = ms[i - 1]["month"] if i > 0 else None
        older = ms[i + 1]["month"] if i + 1 < len(ms) else None
        (out / f"{mo['month']}.html").write_text(month_page(mo, newer, older), encoding="utf-8", newline="\n")
    doc = {"contract": CONTRACT, "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "rule": dlog.RULE,
           "groups": {k: means for k, _, means in GROUPS}, "months": ms}
    target = Path(data_out) if data_out else out / "months.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8",
                                     newline="\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--log", required=True)
    ap.add_argument("--publish", required=True)
    ap.add_argument("--data", help="where months.json goes (default: inside --publish)")
    ap.add_argument("--now", help="UTC date YYYY-MM-DD (tests); default today")
    a = ap.parse_args(argv)
    now = (datetime.strptime(a.now, "%Y-%m-%d").replace(tzinfo=timezone.utc) if a.now
           else datetime.now(timezone.utc))
    records = [rec for _, rec in dlog.read_log(a.log)]
    ms = months(records, now.date().isoformat())
    render(ms, a.publish, now, a.data)
    print(f"direction by month: {len(ms)} month(s): " + "; ".join(f"{m['month']} {summary(m)}" for m in ms))
    return 0


if __name__ == "__main__":
    sys.exit(main())
