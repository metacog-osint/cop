"""The storm-hours join (tools/storm_hours.py): python tests/test_storm_hours.py

Items in NOAA G3+ hours or under an ICAO GNSS advisory, a base rate first, "not read" never "not in storm hours",
nothing given as a cause, published off.
"""
import contextlib
import copy
import io
import json
import re
import shutil
import sys
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import joins  # noqa: E402
import storm_hours as sh  # noqa: E402
import swx  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "swx" / "current.json"
DOC = json.loads(FIXTURE.read_text(encoding="utf-8"))
NOW = swx.utc("2026-12-10T20:30:00Z")
OK = {"ok": True, "status": 200, "seconds": 0, "bytes": 1}
BANNED = re.compile(r"\b(explain\w*|caused|causes|due to|likely|unlikely|probabl\w+|p-value)\b")


def feat(iid, program, start=None, end=None, **props):
    p = {"id": iid, "program": program, "cop_program": program, "tier": "anomaly", "title": f"item {iid}", **props}
    if start:
        p |= {"event_start": start, "event_end": end or start, "data_as_of": end or start}
    return {"type": "Feature", "geometry": None, "properties": p}


STORM = "noisefloor-event-2026-12-09-1"           # 00-07Z on 9 Dec: the G3 window (03-06Z) and the PECASUS advisory
CALM = "noisefloor-event-2026-12-06-1"            # 6 Dec: Kp under 5, no advisory
ADVISORY = "blackout:outage:xx:2026-12-09T10"     # 10:00-12:30Z on 9 Dec: Kp 5, inside the advisory (01-13Z) only
BEFORE = "blackout:us-power:tx:2026-12-01"        # before the 7-day record
LONG = "blackout:radar-outage:yy:2026-12-02"      # began before the record and ran through the storm
EDGE = "noisefloor-rise-824217fffffffff-2026-12-03"   # began before the record, the part inside met no storm hours
SNAP = {"type": "FeatureCollection", "generated_at": "2026-12-10T20:20:00Z", "features": [
    feat(STORM, "noisefloor", "2026-12-09T00:00:00Z", "2026-12-09T07:00:00Z"),
    feat(CALM, "noisefloor", "2026-12-06T02:00:00Z", "2026-12-06T09:00:00Z"),
    feat(ADVISORY, "blackout", "2026-12-09T10:00:00Z", "2026-12-09T12:30:00Z",
         visual={"url": "https://blackout.theintelligence.company/#XX"}),
    feat(BEFORE, "blackout", "2026-12-01T03:00:00Z", "2026-12-01T05:00:00Z"),
    feat(LONG, "blackout", "2026-12-02T00:00:00Z", "2026-12-10T20:00:00Z"),
    feat(EDGE, "noisefloor", "2026-12-03T12:00:00Z", "2026-12-04T06:00:00Z"),
    # kinds the join does not read, in the same storm hours
    feat("noisefloor-summary-2026-12-09", "noisefloor", "2026-12-09T03:00:00Z"),
    feat("noisefloor-ended-822db7fffffffff-2026-12-09", "noisefloor", "2026-12-09T03:00:00Z"),
    feat("blackout:ooni:ir:2026-12-09", "blackout", "2026-12-09T03:00:00Z"),
    feat("blackout:provider-status:starlink:1", "blackout", "2026-12-09T03:00:00Z"),
    feat("wake:ais-gap:1:2", "wake", "2026-12-09T03:00:00Z"),
]}


def run(doc=DOC, rep=OK, now=NOW, snap=SNAP, days=None):
    return sh.run(snap, doc, rep, now, days)


def rows(out):
    return {r["id"]: r for r in out["items"]}


class Readings(unittest.TestCase):
    def setUp(self):
        self.out = run()
        self.rows = rows(self.out)

    def test_only_the_declared_kinds_are_read(self):
        self.assertEqual(list(self.rows), [STORM, CALM, ADVISORY, BEFORE, LONG, EDGE])
        want = sh.prefixes()
        gnss = next(r for r in swx.CONFIG["context"] if r["program"] == "noisefloor")
        self.assertEqual(want["noisefloor"], tuple(gnss["id_prefix"]))
        self.assertEqual(want["blackout"], ("blackout:outage:", "blackout:radar-outage:", "blackout:us-power:"))

    def test_the_storm_on_9_dec(self):
        r = self.rows[STORM]
        self.assertEqual((r["reading"], r["met"], r["kp_max"], r["g"], r["kp_basis"], r["partial"]),
                         ("in storm hours", ["kp", "advisory"], 7.33, 3, "observed", False))
        self.assertEqual((r["from"], r["to"], r["kp_at"]),
                         ("2026-12-09T00:00:00Z", "2026-12-09T07:00:00Z", "2026-12-09T03:00:00Z"))
        self.assertEqual([(a["advisory"], a["centre"], a["counted"], a["forecast"]) for a in r["advisories"]],
                         [("PECASUS-2026/0118", "PECASUS", True, False)])
        self.assertIn("G3 (strong) on NOAA's geomagnetic storm scale", r["text"])
        self.assertIn("does not give it as the cause", r["text"])

    def test_a_calm_day_is_not_in_storm_hours(self):
        r = self.rows[CALM]
        self.assertEqual((r["reading"], r["met"], r["g"], r["advisories"], r["partial"]),
                         ("not in storm hours", [], 0, [], False))
        self.assertIn("below G1", r["text"])
        self.assertNotIn("quiet", json.dumps(self.out).lower())

    def test_a_gnss_advisory_alone_counts(self):
        r = self.rows[ADVISORY]
        self.assertLess(r["g"], 3)
        self.assertEqual((r["reading"], r["met"], r["kp_max"]), ("in storm hours", ["advisory"], 5.0))
        self.assertEqual(r["url"], "https://blackout.theintelligence.company/#XX")

    def test_another_effect_does_not_count(self):
        # the HF COM advisory of 10 Dec (observed) is not a GNSS advisory: it is neither listed nor counted
        snap = {"features": [feat("noisefloor-event-2026-12-10-1", "noisefloor", "2026-12-10T19:50:00Z",
                                  "2026-12-10T20:10:00Z")]}
        r = run(snap=snap)["items"][0]
        self.assertEqual((r["reading"], r["advisories"], r["kp_basis"]), ("not in storm hours", [], "estimated"))
        self.assertIn("estimates", r["text"])

    def test_the_published_advisory_states(self):
        doc = copy.deepcopy(DOC)
        doc["advisories"] += [
            # forecast by the centre and none observed, on two effects at once: listed, never counted
            {"id": "SWPC-2026/0031", "centre": "SWPC", "effect": "HF COM and GNSS", "level": None,
             "forecast_level": "MOD", "observed": False, "status": "in force", "valid_from": "2026-12-06T00:00:00Z",
             "valid_to": None, "updated": "2026-12-06T00:00:00Z"},
            # observed, then no later advisory on file: counts to its newest advisory (06:00Z), not to now
            {"id": "CRC-2026/0009", "centre": "CRC", "effect": "GNSS", "level": "SEV", "observed": True,
             "status": "no later advisory on file", "valid_from": "2026-12-05T00:00:00Z", "valid_to": None,
             "updated": "2026-12-05T06:00:00Z"}]
        out = run(doc)
        r = rows(out)[CALM]
        self.assertEqual([(a["advisory"], a["counted"], a["forecast"]) for a in r["advisories"]],
                         [("SWPC-2026/0031", False, True)])
        self.assertEqual(r["reading"], "not in storm hours")
        self.assertEqual(out["base_rate"]["from_file"]["gnss_advisory_hours"], 12 + 6)

    def test_a_forecast_advisory_is_listed_and_not_counted(self):
        doc = copy.deepcopy(DOC)
        doc["advisories"].append({"id": "PECASUS-2026-117", "centre": "PECASUS", "effect": "GNSS", "level": "MOD",
                                  "status": "forecast", "area": "HNH", "valid_from": "2026-12-06T00:00:00Z",
                                  "valid_to": "2026-12-06T12:00:00Z"})
        out = run(doc)
        r = rows(out)[CALM]
        self.assertEqual(r["reading"], "not in storm hours")
        self.assertEqual([(a["advisory"], a["counted"], a["forecast"]) for a in r["advisories"]],
                         [("PECASUS-2026-117", False, True)])
        self.assertIn("issued as a forecast, not counted", r["text"])
        self.assertEqual(out["base_rate"]["from_file"]["gnss_advisory_hours"], 12)     # the forecast adds no hours
        listed = {a["advisory"]: a["forecast"] for a in out["space_weather"]["gnss_advisories"]}
        self.assertEqual(listed, {"PECASUS-2026/0118": False, "PECASUS-2026-117": True})

    def test_outside_the_7_day_record_is_not_read(self):
        r = self.rows[BEFORE]
        self.assertEqual(r["reading"], "not read")
        self.assertIn("outside the 7-day", r["why"])
        self.assertNotIn("met", r)

    def test_hours_the_record_only_partly_covers(self):
        # the part inside the record met the storm: listed, marked partial, kept out of the base-rate comparison
        long = self.rows[LONG]
        self.assertEqual((long["reading"], long["partial"], long["kp_max"]), ("in storm hours", True, 7.33))
        self.assertIn("the part of this item's hours that the record covers", long["text"])
        # the part inside met none: the hours before the record are unknown, so not read
        edge = self.rows[EDGE]
        self.assertEqual(edge["reading"], "not read")
        self.assertIn("does not cover all of its hours", edge["why"])

    def test_an_item_with_no_time_or_still_ahead_is_not_read(self):
        snap = {"features": [feat("noisefloor-new-1-2026-12-09", "noisefloor"),
                             feat("blackout:outage:zz:2026-12-11T02", "blackout", "2026-12-11T02:00:00Z")]}
        self.assertEqual([r["reading"] for r in run(snap=snap)["items"]], ["not read", "not read"])

    def test_counts(self):
        c = self.out["counts"]
        self.assertEqual((c["items"], c["in storm hours"], c["not in storm hours"], c["not read"]), (6, 3, 1, 2))
        self.assertEqual(c["by_program"]["noisefloor"], {"items": 3, "in storm hours": 1, "not in storm hours": 1,
                                                         "not read": 1})
        self.assertEqual(c["by_program"]["blackout"]["in storm hours"], 2)


class NoReading(unittest.TestCase):
    def assert_none_read(self, out):
        self.assertTrue(out["items"])
        self.assertEqual({r["reading"] for r in out["items"]}, {"not read"})
        self.assertEqual(out["counts"]["not in storm hours"], 0)
        self.assertFalse(out["base_rate"]["from_file"]["read"])
        self.assertIn("No item is counted as not in storm hours", out["base_rate"]["from_file"]["sentence"])

    def test_an_old_file(self):
        out = run(now=swx.utc("2026-12-10T23:30:00Z"))       # 3 h 20 min after the file was made
        self.assert_none_read(out)
        self.assertEqual(out["space_weather"]["state"], "none")
        self.assertIn("hours ago", out["items"][0]["why"])
        self.assertEqual(run(now=swx.utc("2026-12-10T23:00:00Z"))["space_weather"]["state"], "current")

    def test_a_missing_file(self):
        doc, rep = swx.read_local(ROOT / "tests" / "fixtures" / "swx" / "absent.json")
        out = run(doc, rep)
        self.assert_none_read(out)
        self.assertIn("could not be read", out["space_weather"]["why"])

    def test_another_contract(self):
        self.assert_none_read(run(DOC | {"contract": "nf-swx/2"}))

    def test_a_stale_source(self):
        doc = copy.deepcopy(DOC)
        doc["sources"][0]["stale"] = True                   # NOAA's products and the ICAO centres' advisories
        doc["sources"][1]["stale"] = True
        out = run(doc)
        self.assert_none_read(out)
        self.assertIn("stale", out["space_weather"]["kp"]["unread"])

    def test_one_side_unread_gives_no_negative(self):
        # no advisories in the file: the Kp record still shows the storm, but no item is cleared
        out = run({k: v for k, v in DOC.items() if k != "advisories"})
        got = {i: r["reading"] for i, r in rows(out).items()}
        self.assertEqual(got[STORM], "in storm hours")
        self.assertEqual(rows(out)[STORM]["met"], ["kp"])
        self.assertEqual({got[CALM], got[ADVISORY]}, {"not read"})
        self.assertFalse(out["base_rate"]["from_file"]["read"])
        # no Kp record: the advisory still counts, and nothing else is cleared
        out = run(DOC | {"indices": {}})
        got = {i: r["reading"] for i, r in rows(out).items()}
        self.assertEqual((got[STORM], got[ADVISORY], got[CALM]), ("in storm hours", "in storm hours", "not read"))
        self.assertNotIn("kp_max", rows(out)[STORM])


class BaseRate(unittest.TestCase):
    def test_from_the_file(self):
        b = run()["base_rate"]["from_file"]
        self.assertEqual((b["record_from"], b["record_to"]), ("2026-12-03T21:00:00Z", "2026-12-10T21:00:00Z"))
        self.assertEqual((b["windows"], b["windows_g3_or_higher"], b["windows_share_pct"]), (56, 1, 1.8))
        self.assertEqual((b["record_hours"], b["gnss_advisory_hours"], b["gnss_advisory_share_pct"]), (168, 12, 7.1))
        self.assertEqual((b["storm_hours"], b["storm_share_pct"]), (12, 7.1))      # the G3 window lies inside the advisory
        # compared: the three items whose hours lie wholly inside the record; two met storm hours
        self.assertEqual((b["items_compared"], b["seen_in_storm_hours"]), (3, 2))
        self.assertEqual(b["expected_by_hours_share"], 0.2)                        # 3 x 12/168
        self.assertEqual(b["expected_by_own_length"], 0.3)                         # 19/161 + 19/161 + 14.5/165.5
        for words in ("1 of 56 3-hour windows was at G3 or higher (1.8%)", "12 of 168 hours", "Timing alone would put",
                      "most items meet them by timing alone"):
            self.assertIn(words, b["sentence"])
        self.assertEqual(b["items_by_day"], {"2026-12-06": 1, "2026-12-09": 2})

    def test_placement_share(self):
        r0, r1 = swx.utc("2026-12-03T21:00:00Z"), swx.utc("2026-12-10T21:00:00Z")
        storm = [(swx.utc("2026-12-09T01:00:00Z"), swx.utc("2026-12-09T13:00:00Z"))]
        self.assertAlmostEqual(sh.placement_share(timedelta(0), storm, r0, r1), 12 / 168)
        self.assertAlmostEqual(sh.placement_share(timedelta(hours=7), storm, r0, r1), 19 / 161)
        self.assertEqual(sh.placement_share(timedelta(hours=7), [], r0, r1), 0)
        self.assertEqual(sh.placement_share(timedelta(days=8), storm, r0, r1), 1.0)

    def test_base_rate_comes_before_any_reading(self):
        keys = list(run())
        self.assertLess(keys.index("base_rate"), keys.index("counts"))
        self.assertLess(keys.index("base_rate"), keys.index("items"))

    def test_noaa_long_run_is_the_register_copy(self):
        n = run()["base_rate"]["noaa_long_run"]
        self.assertEqual(n["url"], "https://www.swpc.noaa.gov/noaa-scales-explanation")
        self.assertRegex(n["read_on"], r"^\d{4}-\d\d-\d\d$")
        self.assertEqual([(r["level"], r["kp"], r["events_per_cycle"], r["days_per_cycle"]) for r in n["levels"]],
                         [("G3", "Kp = 7", 200, 130), ("G4", "Kp = 8, including a 9-", 100, 60), ("G5", "Kp = 9", 4, 4)])
        self.assertEqual(n["cycle_years"], 11)
        self.assertIn("G3 (Strong, Kp = 7) 200 per cycle (130 days per cycle)", n["sentence"])
        self.assertEqual(n["levels"][0]["share_of_days_pct"], 3.2)                 # 130 of 11 x 365.25 days
        # the join's threshold is NOAA's: Kp 7 is G3
        self.assertEqual((swx.g_from_kp(7), swx.g_from_kp(6.67), sh.G_MIN), (3, 2, 3))

    def test_the_per_day_index_is_optional(self):
        self.assertEqual(run()["base_rate"]["by_day"], {"read": False, "why": "no per-day index was given"})
        rows_, why = sh.read_days(ROOT / "tests" / "fixtures" / "swx" / "index.json")
        self.assertIsNone(rows_)
        self.assertIn("no per-day index was read", why)
        self.assertFalse(run(days=(rows_, why))["base_rate"]["by_day"]["read"])
        index = {"days": [
            {"day": "2026-12-07", "g_max": 0, "icao_gnss": False, "complete": True},
            {"day": "2026-12-08", "g_max": 1, "icao_gnss": True, "complete": True},
            {"day": "2026-12-09", "g_max": 3, "icao_gnss": True, "complete": True},
            {"day": "2026-12-06", "g_max": 4, "icao_gnss": False, "complete": True},
            {"day": "2026-12-10", "g_max": 5, "icao_gnss": True, "complete": False},     # not complete: not counted
            {"day": "2026-12-05", "complete": True}, "not a row"]}
        tmp = Path(tempfile.mkdtemp(prefix="cop-sh-"))
        try:
            (tmp / "index.json").write_text(json.dumps(index), encoding="utf-8")
            d = run(days=sh.read_days(tmp / "index.json"))["base_rate"]["by_day"]
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual((d["complete_days"], d["first"], d["last"]), (4, "2026-12-06", "2026-12-09"))
        self.assertEqual((d["g3_or_higher_days"], d["gnss_advisory_days"], d["storm_days"], d["storm_days_share_pct"]),
                         (2, 2, 3, 75.0))
        self.assertEqual(sh.from_days(([], None))["read"], False)


class Voice(unittest.TestCase):
    def test_the_rule_is_stated_in_the_join_s_own_words(self):
        e = joins.entry("storm-hours")
        out = run()
        self.assertEqual(out["join"]["rule"], e["rule"])
        for words in ("G3 or higher (Kp 7 or more)", "ICAO space weather advisory for GNSS", "in which the centre observed a level",
                      "issued as a forecast is listed and marked forecast, not counted",
                      f"over {swx.CONFIG['max_age_hours']} hours old", "never counted as not in storm hours",
                      "measured in the same hours", "timing alone puts some items in storm hours",
                      "never gives space weather as the cause of an item", "changes no tier or pick"):
            self.assertIn(words, e["rule"])
        for words in ("measured in the same hours", "Timing alone puts some items in storm hours",
                      "never gives space weather as the cause of an item", "changes no tier, strength or pick"):
            self.assertIn(words, out["note"])
        self.assertEqual(set(e["reading"]), {sh.IN, sh.OUT, sh.NOT_READ})
        self.assertEqual(out["readings"], e["reading"])
        for words in ("Kp 7 or more", "never gives space weather as the cause"):
            self.assertIn(words, sh.__doc__)

    def test_no_inference_in_the_output_or_the_register(self):
        doc = copy.deepcopy(DOC)
        doc["advisories"].append({"centre": "ACFJ", "effect": "GNSS", "level": "SEV", "status": "forecast",
                                  "valid_from": "2026-12-09T00:00:00Z"})
        for out in (run(), run(doc), run(now=swx.utc("2026-12-10T23:30:00Z")), run(None, {"ok": False, "error": "x"})):
            text = json.dumps(out, ensure_ascii=False).lower()
            self.assertIsNone(BANNED.search(text), BANNED.search(text))
        entry = json.dumps(joins.entry("storm-hours")).lower()
        self.assertIsNone(BANNED.search(entry))
        self.assertIsNone(BANNED.search(sh.__doc__.lower()))
        # no number is put on any single item
        for r in run()["items"]:
            self.assertFalse({"probability", "p", "expected", "share"} & set(r))

    def test_nothing_on_the_items_is_changed(self):
        snap = copy.deepcopy(SNAP)
        run(snap=snap)
        self.assertEqual(snap, SNAP)


class Gate(unittest.TestCase):
    def setUp(self):
        self.out = run()

    def test_open_but_not_published(self):
        self.assertIs(joins.entry("storm-hours")["published"], False)
        self.assertIs(sh.JOIN["published"], False)
        self.assertEqual(sh.JOIN["inputs"], ["noisefloor", "blackout"])
        v = gate.review(sh.JOIN, self.out)
        self.assertEqual(v["review_class"], "open", v["reasons"])
        self.assertFalse(v["may_publish"])
        for folder in ("site/data", "functions", "mcp"):
            self.assertIsNotNone(gate.allowed(v, ROOT / folder))
            with self.assertRaises(SystemExit):
                gate.write(sh.JOIN, copy.deepcopy(self.out), ROOT / folder, ["storm-hours.json"])

    def test_an_item_from_an_undeclared_program_is_refused(self):
        doc = copy.deepcopy(self.out)
        doc["items"].append({"id": "wake:ais-gap:1:2", "program": "wake", "reading": "in storm hours"})
        v = gate.review(sh.JOIN, doc)
        self.assertEqual(v["review_class"], "refused")
        self.assertIn("wake:ais-gap", " ".join(v["reasons"]))
        with self.assertRaises(SystemExit):
            gate.write(sh.JOIN, doc, tempfile.gettempdir(), ["storm-hours.json"])

    def test_a_run_writes_only_to_out(self):
        tmp = Path(tempfile.mkdtemp(prefix="cop-sh-"))
        try:
            (tmp / "today.geojson").write_text(json.dumps(SNAP), encoding="utf-8")
            said = io.StringIO()
            with contextlib.redirect_stdout(said):
                code = joins.run("storm-hours", ["--snapshot", str(tmp / "today.geojson"), "--swx", str(FIXTURE),
                                                 "--now", "2026-12-10T20:30:00Z", "--out", str(tmp / "out"),
                                                 "--publish", str(ROOT / "site" / "data")])
            self.assertEqual(code, 0)
            wrote = json.loads((tmp / "out" / "storm-hours.json").read_text(encoding="utf-8"))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertIn("published is off; nothing written", said.getvalue())
        self.assertEqual((wrote["join"]["id"], wrote["join"]["version"], wrote["generated_at"]),
                         ("storm-hours", joins.entry("storm-hours")["version"], "2026-12-10T20:30:00Z"))
        self.assertEqual(wrote["gate"]["review_class"], "open")
        self.assertEqual(wrote["counts"]["in storm hours"], 3)
        for folder in gate.DEPLOYED:
            self.assertEqual([p for p in (ROOT / folder).rglob("storm-hours.json") if "node_modules" not in p.parts], [])


if __name__ == "__main__":
    unittest.main()
