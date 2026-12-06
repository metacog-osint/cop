"""Fragility baseline: V-Dem's yearly country indices, the slow structural context beside COP's live layers.

Refreshed by hand once a year (V-Dem publishes each March): download the "vdem.RData" file of the V-Dem R package
(https://github.com/vdeminstitute/vdemdata, data/vdem.RData) and run

    python tools/fragility.py --rdata vdem.RData --version 16 --out site/fragility/vdem.json

Reading the .RData needs `pyreadr` (pip install pyreadr pandas), used here only; COP's build and tests never need it.
`--csv` takes the same columns from a plain CSV instead. The output is one small committed file that the build and the
page read with the standard library alone.

Licence: V-Dem Dataset v16, Coppedge et al., CC BY-SA 4.0, DOI 10.23696/vdemds26. The output is a derived work, so it
carries the same licence, written into the file. COP adds no score of its own: each figure is V-Dem's, the change is a
plain difference, and nothing here is added across indices or joined to a live layer.

Standard-library Python except for reading .RData.
"""

import argparse
import csv
import json
import math
import sys
from pathlib import Path

FORMAT = "cop-fragility/1"
CHANGE_YEARS = 5
# id -> (V-Dem column, label, plain-words meaning, direction note)
INDICES = {
    "polyarchy": ("v2x_polyarchy", "Electoral democracy",
                  "How far leaders are chosen in clean, competitive elections with the freedoms that make them meaningful.",
                  "higher means more democratic"),
    "libdem": ("v2x_libdem", "Liberal democracy",
               "Electoral democracy plus courts and legislatures that limit those in power and protect individual rights.",
               "higher means more democratic"),
    "civlib": ("v2x_civlib", "Civil liberties",
               "Freedom from government coercion and of speech, movement, religion and association.",
               "higher means more freedom"),
    "rule": ("v2x_rule", "Rule of law",
             "How far laws are transparent, applied predictably and fairly, and officials are held to them.",
             "higher means stronger rule of law"),
    "corr": ("v2x_corr", "Political corruption",
             "How widely public office is used for private gain, from bribes to theft, in the executive, legislature, "
             "judiciary and public sector.", "higher means more corruption"),
    "clphy": ("v2x_clphy", "Freedom from political violence",
              "Freedom from political killings and torture by the state.", "higher means more freedom from it"),
}
REGIMES = {0: "Closed autocracy", 1: "Electoral autocracy", 2: "Electoral democracy", 3: "Liberal democracy"}
LICENCE = {
    "name": "V-Dem Dataset v{v} (Varieties of Democracy Institute, University of Gothenburg)",
    "citation": "Coppedge, Michael, et al. 2026. V-Dem Country-Year Dataset v{v}. Varieties of Democracy Project. "
                "https://doi.org/10.23696/vdemds26",
    "licence": "CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)",
    "terms": "Derived values here carry the same licence: share alike, with attribution to V-Dem.",
}


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def build(rows, version):
    """rows: dicts with country_name, country_text_id, year and the V-Dem columns. Returns the output document."""
    by = {}
    for r in rows:
        y, c = num(r.get("year")), r.get("country_text_id")
        if y is None or not c:
            continue
        by.setdefault(c, {})[int(y)] = r
    last = max(max(ys) for ys in by.values())
    out = []
    for c, ys in sorted(by.items()):
        if last not in ys:   # a state that no longer exists, or not coded this year
            continue
        now, then = ys[last], ys.get(last - CHANGE_YEARS)
        rec = {"iso3": c, "name": now["country_name"], "indices": {}}
        for key, (col, *_rest) in INDICES.items():
            v = num(now.get(col))
            if v is None:
                continue
            ch = num(then.get(col)) if then else None
            rec["indices"][key] = {"value": round(v, 3),
                                   "change": None if ch is None else round(v - ch, 3)}
        reg = num(now.get("v2x_regime"))
        if reg is not None and int(reg) in REGIMES:
            rec["regime"] = REGIMES[int(reg)]
        if rec["indices"]:
            out.append(rec)
    return {
        "format": FORMAT, "year": last, "change_years": CHANGE_YEARS, "version": version,
        "source": {k: v.format(v=version) for k, v in LICENCE.items()},
        "indices": {k: {"label": lab, "meaning": mean, "direction": d} for k, (_c, lab, mean, d) in INDICES.items()},
        "countries": out,
    }


def read_rdata(path):
    try:
        import pyreadr
    except ImportError:
        sys.exit("reading .RData needs pyreadr and pandas (pip install pyreadr pandas)")
    df = next(iter(pyreadr.read_r(str(path)).values()))
    cols = ["country_name", "country_text_id", "year", "v2x_regime"] + [c for c, *_ in INDICES.values()]
    return df[cols].to_dict("records")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--rdata")
    src.add_argument("--csv")
    ap.add_argument("--version", required=True, help="V-Dem dataset version, e.g. 16")
    ap.add_argument("--out", default="site/fragility/vdem.json")
    a = ap.parse_args(argv)
    if a.rdata:
        rows = read_rdata(a.rdata)
    else:
        with open(a.csv, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
    doc = build(rows, a.version)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(doc['countries'])} countries, year {doc['year']}")


if __name__ == "__main__":
    main()
