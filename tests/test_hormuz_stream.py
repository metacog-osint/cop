"""The Hormuz weekly stream: weekly bucketing, the 150 km share, severity coding, keeping every report, the voice rule."""
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import hormuz_stream as hs  # noqa: E402
import triage as tri  # noqa: E402

NOW = tri.utc("2026-11-21T12:00:00Z")


def report(n, incident, lat=26.55, lon=56.45, kind="Attack", **codes):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"id": f"wake:ukmto:ukmto-{n}", "data_as_of": incident,
                           "measures": {"ukmto_number": n, "report_type": kind, "incident_at": incident,
                                        "created_at": incident, **codes}}}


def transit(day, per_day=2.3):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [56.86, 26.3]},
            "properties": {"id": f"{hs.TRANSIT_PREFIX}{day}",
                           "measures": {"n_total_7d": per_day, "n_tanker_7d": 1.0, "baseline_90d_median": 3.8,
                                        "baseline_year_ago_median": 78.3, "change_year_ago_pct": -97.0}}}


def snap(*features, at="2026-11-21T12:00:00Z"):
    return {"generated_at": at, "features": list(features)}


def week(doc, key):
    return next(w for w in doc["weeks"] if w["week"] == key)


# Weekly bucketing: Monday to Sunday UTC, by incident time, and an empty week between two others is still a row.
st = hs.add(hs.new_state(), snap(report(1, "2026-11-01T23:59:00Z"), report(2, "2026-11-02T00:00:00Z"),
                                 report(3, "2026-11-16T08:00:00Z")))
doc = hs.build(st, NOW)
assert [w["week"] for w in doc["weeks"]] == ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]
assert [w["attacks"] for w in doc["weeks"]] == [1, 1, 0, 1]
assert week(doc, "2026-11-16")["complete"] is False and week(doc, "2026-11-16")["still_filling"] is True
assert week(doc, "2026-10-26")["week_to"] == "2026-11-01"

# A transit item dated Sunday lands in the week it closes.
st = hs.add(hs.new_state(), snap(transit("2026-11-15"), report(1, "2026-11-10T00:00:00Z")))
assert hs.build(st, NOW)["weeks"][0]["transits"]["per_day"] == 2.3

# The 150 km share: only Attack reports, inside the 900 km circle, measured from the strait's reference point.
assert hs.km_from_strait(*hs.STRAIT) == 0
st = hs.add(hs.new_state(), snap(report(1, "2026-11-10T00:00:00Z"),                       # at the strait
                                 report(2, "2026-11-10T01:00:00Z", lat=24.433, lon=58.433),  # about 300 km
                                 report(3, "2026-11-10T02:00:00Z", kind="Advisory"),      # not an Attack
                                 report(4, "2026-11-10T03:00:00Z", lat=12.0, lon=45.0)))  # outside the circle
w = hs.build(st, NOW)["weeks"][0]
assert (w["reports"], w["attacks"], w["attacks_within_150km"], w["share_within_150km"]) == (3, 2, 1, 0.5)
st = hs.add(hs.new_state(), snap(report(1, "2026-11-10T00:00:00Z", kind="Advisory")))
assert hs.build(st, NOW)["weeks"][0]["share_within_150km"] is None

# Severity: a stated code only, never guessed; casualties stay a separate flag; an outcome other than collide has none.
assert hs.code_severity({"severity": "L3 disabled or abandoned", "outcome": "collide"}) == "L3"
assert hs.code_severity({"severity": "L2"}) == "L2"
assert hs.code_severity({"severity": "L9"}) is None
assert hs.code_severity({}) is None
assert hs.code_severity({"severity": "L2", "outcome": "intersect"}) is None
assert hs.code_outcome({"outcome": "Collide"}) == "collide" and hs.code_outcome({"outcome": "destroy"}) is None
st = hs.add(hs.new_state(), snap(report(1, "2026-11-10T00:00:00Z", severity="L4", outcome="collide", casualties=True),
                                 report(2, "2026-11-10T01:00:00Z"),
                                 report(3, "2026-11-10T02:00:00Z", outcome="intersect")))
w = hs.build(st, NOW)["weeks"][0]
assert w["severity"]["L4"] == 1 and w["severity"]["not_coded"] == 1 and w["casualty_reports"] == 1

# Nothing is lost: a report that leaves the feed stays, and takes a code a later copy states.
st = hs.add(hs.new_state(), snap(report(1, "2026-10-01T00:00:00Z")))
hs.add(st, snap(report(2, "2026-11-10T00:00:00Z")))
assert set(st["reports"]) == {"wake:ukmto:ukmto-1", "wake:ukmto:ukmto-2"}
hs.add(st, snap(report(1, "2026-10-01T00:00:00Z", severity="L1", outcome="collide")))
assert st["reports"]["wake:ukmto:ukmto-1"]["severity"] == "L1"
hs.add(st, snap(report(1, "2026-10-01T00:00:00Z")))
assert st["reports"]["wake:ukmto:ukmto-1"]["severity"] == "L1"
with tempfile.TemporaryDirectory() as tmp:
    hs.save_state(st, tmp)
    assert hs.load_state(tmp) == st

# A base rate needs enough complete, settled weeks, and a week is never measured against itself.
feats = [report(i, f"2026-{m}T00:00:00Z") for i, m in enumerate(
    ["10-06", "10-13", "10-14", "10-20", "10-27", "11-03"], 1)]
st = hs.add(hs.new_state(), snap(*feats))
st["covered_from"] = "2026-10-01T00:00:00Z"
doc = hs.build(st, NOW)
assert week(doc, "2026-10-05")["attacks_base"]["enough"] is False
b = week(doc, "2026-11-02")["attacks_base"]
assert b["enough"] is True and b["weeks"] == 4 and b["median"] == 1

# The join goes through the gate, cites only its declared inputs, and a citation outside them is refused.
assert gate.review(hs.JOIN, doc)["may_publish"] is True
bad = json.loads(json.dumps(doc))
bad["weeks"][0]["items"].append({"id": "noisefloor-new-1"})
assert gate.review(hs.JOIN, bad)["review_class"] == "refused"

# The voice rule, in the join's own words: no probability, per-transit rate, attribution or forecast.
words = json.dumps({k: doc[k] for k in ("what", "not_a_warning", "limits", "credit")}).lower()
for banned in ("hit rate", "per transit", "per-transit", "likely", "irgc", "iran", "houthi", "strike window",
               "will ", "expect", "intent"):
    assert banned not in words, banned
for needed in ("45-77", "79-103", "7 single numbers", "baltic only", "not counted", "name no one", "never divided"):
    assert needed in words, needed
assert "probability" in doc["not_a_warning"] and "no probability" in doc["not_a_warning"]

# The optional second action is kept beside the outcome, never in its place; outcomes count every report in the week.
assert hs.code_then({"then_action": "Careen"}) == "careen" and hs.code_then({"then_action": "collide"}) is None
st = hs.add(hs.new_state(), snap(report(1, "2026-11-10T00:00:00Z", outcome="collide", severity="L1",
                                        then_action="careen"),
                                 report(2, "2026-11-10T01:00:00Z", kind="Suspicious Activity", outcome="intersect"),
                                 report(3, "2026-11-10T02:00:00Z")))
doc2 = hs.build(st, NOW)
w = doc2["weeks"][0]
assert st["reports"]["wake:ukmto:ukmto-1"]["outcome"] == "collide"
assert st["reports"]["wake:ukmto:ukmto-1"]["then_action"] == "careen"
assert w["outcomes"]["collide"] == 1 and w["outcomes"]["intersect"] == 1 and w["outcomes"]["not_coded"] == 1
assert w["then_action_reports"] == 1 and w["severity"]["not_coded"] == 1
assert doc2["reports_coded"] == 2 and doc2["reports_held"] == 3
assert doc2["data_to"]["reports"] == "2026-11-10T02:00:00Z"
# A state written before then_action existed still merges.
old = hs.new_state()
old["reports"]["wake:ukmto:ukmto-9"] = {k: v for k, v in hs._report(report(9, "2026-11-11T00:00:00Z")).items()
                                        if k != "then_action"}
hs.add(old, snap(report(9, "2026-11-11T00:00:00Z", outcome="collide", severity="L0", then_action="careen")))
assert old["reports"]["wake:ukmto:ukmto-9"]["then_action"] == "careen" and hs.build(old, NOW)["weeks"]
assert "not coded yet" in doc["limits"]["severity"] and "rule v1" in doc["limits"]["severity"]

# A boarding is coded and has no severity, and may also be a second action.
assert hs.code_outcome({"outcome": "board"}) == "board" and hs.code_then({"then_action": "board"}) == "board"
st = hs.add(hs.new_state(), snap(report(1, "2026-11-10T00:00:00Z", kind="Hijack", outcome="board"),
                                 report(2, "2026-11-10T01:00:00Z", outcome="board", severity="L2"),
                                 report(3, "2026-11-10T02:00:00Z", outcome="collide", severity="L1", then_action="board")))
doc = hs.build(st, NOW)
w = doc["weeks"][0]
assert w["outcomes"]["board"] == 2 and w["outcomes"]["not_coded"] == 0 and doc["reports_coded"] == 3
assert w["severity"]["no_severity"] == 1 and w["severity"]["L1"] == 1 and w["severity"]["not_coded"] == 0

# A correction replaces the whole set, so a code that is now empty is cleared. An older copy never undoes it, whether
# it comes from an archived snapshot or an ended list, and an unchanged copy leaves the state as it was.
RID, INC = "wake:ukmto:ukmto-1", "2026-11-10T00:00:00Z"
first = snap(report(1, INC, outcome="collide", severity="L2", casualties=True, then_action="careen"), at="2026-11-11T00:00:00Z")
fixed = snap(report(1, INC, outcome="intersect", severity=None, casualties=False), at="2026-11-12T00:00:00Z")
st = hs.add(hs.add(hs.new_state(), first), fixed)
rec = st["reports"][RID]
assert (rec["outcome"], rec["severity"], rec["casualties"], rec["then_action"]) == ("intersect", None, False, None)
kept = json.dumps(st, sort_keys=True)
hs.add(st, first)
late_list = json.loads(json.dumps(first))
late_list["generated_at"] = "2026-11-13T00:00:00Z"
late_list["features"][0]["properties"]["published_at"] = "2026-11-11T00:00:00Z"
hs.add(st, late_list, covers=False)
hs.add(st, snap(report(1, INC), at="2026-11-14T00:00:00Z"))       # a copy with no code at all changes nothing
hs.add(st, {**fixed, "generated_at": "2026-11-15T00:00:00Z"})
assert json.dumps(st, sort_keys=True) == kept

# A state written before coded_at existed takes the correction too, whatever order the archive is read in after it.
st = hs.new_state()
st["reports"][RID] = {k: v for k, v in hs._report(first["features"][0]).items() if k != "encounter"}
for d in (first, fixed, first):
    hs.add(st, d)
assert st["reports"][RID]["outcome"] == "intersect" and st["reports"][RID]["severity"] is None

# A report Wake read as no encounter is read, not "not coded yet", and clears an earlier outcome.
none = snap(report(1, INC, outcome=None, severity=None, coding={"rule": "v1", "by": "hand", "encounter": False}),
            at="2026-11-13T00:00:00Z")
doc = hs.build(hs.add(st, none), NOW)
w = doc["weeks"][0]
assert st["reports"][RID]["outcome"] is None and doc["reports_coded"] == 1
assert w["outcomes"]["no_encounter"] == 1 and w["outcomes"]["not_coded"] == 0 and w["severity"]["not_coded"] == 0

# UKMTO changed a report from one type to another: the later type counts, and an archived copy read again after it does
# not undo it. The state stays the same when nothing changed.
early = snap(report(1, INC, kind="Suspicious Activity"), at="2026-11-11T00:00:00Z")
later = snap(report(1, INC, kind="Attack"), at="2026-11-12T00:00:00Z")
st = hs.add(hs.add(hs.new_state(), early), later)
assert st["reports"][RID]["report_type"] == "Attack" and hs.build(st, NOW)["weeks"][0]["attacks"] == 1
kept = json.dumps(st, sort_keys=True)
hs.add(hs.add(st, early), {**later, "generated_at": "2026-11-15T00:00:00Z"})
assert json.dumps(st, sort_keys=True) == kept

# The comparison median carries the dates of its period.
wk = transit("2026-11-15")
wk["properties"]["measures"].update(reference_from="2025-01-22", reference_to="2025-04-22")
t = hs.build(hs.add(hs.new_state(), snap(wk)), NOW)["weeks"][0]["transits"]
assert (t["median_year_ago_from"], t["median_year_ago_to"]) == ("2025-01-22", "2025-04-22")
page = (ROOT / "site" / "cop.js").read_text(encoding="utf-8")
assert "year-ago median" not in page and "median_year_ago_from" in page

print("test_hormuz_stream: ok")
