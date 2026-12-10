"""Offline tests for COP's direction by month (tools/direction_month.py). Run as a plain script:
python tests/test_direction_month.py"""

import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
spec = importlib.util.spec_from_file_location("direction_month", ROOT / "tools" / "direction_month.py")
dm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dm)
dlog = dm.dlog


def call(week, area, word, up=(), down=(), scored=True):
    return {"type": "call", "schema": dlog.SCHEMA, "rule": dlog.RULE, "week": week, "area": area,
            "name": area.title(), "word": word, "up": list(up), "down": list(down), "scored": scored, "layers": []}


RECORDS = [
    call("2026-11-23", "gulf", "rising", up=["press", "interference"]),
    call("2026-11-23", "korea", "steady"),
    call("2026-11-23", "sudan", "edging_down", down=["attacks"]),
    call("2026-11-23", "shutdowns", "building", scored=False),
    call("2026-11-23", "taiwan", "edging_up", up=["press"]),
    {"type": "correction", "week": "2026-11-23", "area": "gulf", "layer": "press", "why": "Scope changed.",
     "noted_at": "2026-11-27T16:17:07Z", "action": "left_out_of_followup"},
    call("2026-11-30", "gulf", "edging_up", up=["press"]),
    call("2026-11-30", "korea", "steady"),
    call("2026-11-30", "sudan", "steady"),
    call("2026-11-30", "shutdowns", "building", scored=False),
    call("2026-11-30", "taiwan", "edging_down", down=["notices"]),
    call("2026-12-07", "gulf", "mixed", up=["press"], down=["notices"]),
]


class Groups(unittest.TestCase):
    def test_group_rules(self):
        self.assertEqual(dm.group_for(["steady", "rising"]), "rose")
        self.assertEqual(dm.group_for(["edging_down", "steady"]), "fell")
        self.assertEqual(dm.group_for(["edging_up", "easing"]), "both")
        self.assertEqual(dm.group_for(["mixed"]), "both")
        self.assertEqual(dm.group_for(["steady", "building"]), "steady")
        self.assertEqual(dm.group_for(["building", "building"]), "building")

    def test_mondays(self):
        self.assertEqual(dm.mondays("2026-11"), ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"])
        self.assertEqual(dm.mondays("2026-12")[0], "2026-12-07")


class Months(unittest.TestCase):
    def setUp(self):
        self.ms = dm.months(RECORDS, "2026-12-10")
        self.by = {m["month"]: m for m in self.ms}

    def test_newest_first_and_weeks(self):
        self.assertEqual([m["month"] for m in self.ms], ["2026-12", "2026-11"])
        self.assertEqual(self.by["2026-11"]["weeks"], ["2026-11-23", "2026-11-30"])

    def test_weeks_before_the_first_lock_are_not_pending(self):
        nov = self.by["2026-11"]
        self.assertEqual(nov["pending"], [])
        self.assertTrue(nov["complete"])

    def test_current_month_is_in_progress(self):
        dec = self.by["2026-12"]
        self.assertEqual(dec["pending"], ["2026-12-14", "2026-12-21", "2026-12-28"])
        self.assertFalse(dec["complete"])

    def test_place_groups(self):
        g = {p["area"]: p["group"] for p in self.by["2026-11"]["places"]}
        self.assertEqual(g, {"gulf": "rose", "korea": "steady", "sudan": "fell", "shutdowns": "building",
                             "taiwan": "both"})

    def test_layers_count_place_weeks_never_measurements(self):
        layers = {x["layer"]: x for x in self.by["2026-11"]["layers"]}
        self.assertEqual((layers["press"]["up"], layers["press"]["down"]), (3, 0))
        self.assertEqual(layers["press"]["places"], ["Gulf", "Taiwan"])
        self.assertEqual((layers["notices"]["up"], layers["notices"]["down"]), (0, 1))
        self.assertEqual(self.ms[1]["layers"][0]["layer"], "press")   # most place-weeks first

    def test_correction_sits_beside_its_week(self):
        gulf = next(p for p in self.by["2026-11"]["places"] if p["area"] == "gulf")
        self.assertEqual(gulf["weeks"][0]["corrections"][0]["layer"], "press")
        self.assertEqual(gulf["weeks"][1]["corrections"], [])


class Pages(unittest.TestCase):
    def test_writes_from_a_chained_log(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            log = tmp / "direction-log.jsonl"
            dlog.append(log, [], RECORDS)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(dm.main(["--log", str(log), "--publish", str(tmp / "direction"),
                                          "--data", str(tmp / "months.json"), "--now", "2026-12-10"]), 0)
            out = tmp / "direction"
            self.assertEqual(sorted(x.name for x in out.iterdir()), ["2026-11.html", "2026-12.html", "index.html"])
            nov = (out / "2026-11.html").read_text(encoding="utf-8")
            self.assertIn("Direction of concern, November 2026", nov)
            self.assertIn('<a href="2026-12.html">Later: December 2026</a>', nov)
            self.assertIn("(Correction noted 27 Nov: press left out of the follow-up. Scope changed.)", nov)
            self.assertIn('href="../place.html?area=gulf"', nov)
            self.assertIn("(not scored)", nov)
            self.assertNotIn("<script>", nov)            # CSP: no inline script
            self.assertNotIn("style=", nov)              # CSP: no inline style
            dec = (out / "2026-12.html").read_text(encoding="utf-8")
            self.assertIn("Still to come: 14 Dec, 21 Dec, 28 Dec", dec)
            doc = json.loads((tmp / "months.json").read_text(encoding="utf-8"))
            self.assertEqual(doc["contract"], dm.CONTRACT)
            self.assertEqual(doc["months"][0]["month"], "2026-12")

    def test_broken_chain_stops(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "log.jsonl"
            dlog.append(log, [], RECORDS[:2])
            lines = log.read_text(encoding="utf-8").splitlines()
            log.write_text(lines[0].replace("rising", "easing") + "\n" + lines[1] + "\n", encoding="utf-8")
            with self.assertRaises(SystemExit):
                dm.main(["--log", str(log), "--publish", str(Path(tmp) / "d")])

    def test_voice(self):
        text = (ROOT / "tools" / "direction_month.py").read_text(encoding="utf-8")
        self.assertIn("not a\n    warning, a forecast or a finding of cause", text)
        for word in ("likely", "probability of", "threat level", "escalat"):
            self.assertNotIn(word, text.lower())

    def test_scoring_page_states_the_groups(self):
        html = (ROOT / "site" / "scoring.html").read_text(encoding="utf-8")
        self.assertIn('<a href="direction/">direction/</a>', html)
        for g in ("<em>rose</em>", "<em>fell</em>", "<em>both ways</em>", "<em>steady</em>"):
            self.assertIn(g, html)


if __name__ == "__main__":
    unittest.main()
