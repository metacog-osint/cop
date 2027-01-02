"""Direction of concern: each layer against its own last two weeks, counted and never added."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import direction as d  # noqa: E402
import gate  # noqa: E402


def l(state, layer="notices"):
    return {"layer": layer, "state": state, "name": layer}


class Direction(unittest.TestCase):
    def test_a_count_moves_only_on_a_real_change(self):
        self.assertEqual(d.count_move(12, 6, 7, 14), "up")
        self.assertEqual(d.count_move(1, 20, 7, 14), "down")
        self.assertEqual(d.count_move(7, 12, 7, 14), "steady", "7 against about 6 a week is not a rise")
        self.assertEqual(d.count_move(2, 0, 7, 14), "steady", "too few events to move")

    def test_a_level_must_leave_its_middle_half(self):
        self.assertEqual(d.level_move([200] * 7, [100, 110, 90, 105, 95, 100, 120, 80]), "up")
        self.assertEqual(d.level_move([100] * 7, [100, 110, 90, 105, 95, 100, 120, 80]), "steady")

    def test_the_word_counts_layers(self):
        self.assertEqual(d.word_for([l("up"), l("up"), l("steady")]), "rising")
        self.assertEqual(d.word_for([l("down"), l("down"), l("up")]), "easing")
        self.assertEqual(d.word_for([l("up"), l("down"), l("steady")]), "mixed")
        self.assertEqual(d.word_for([l("up"), l("steady")]), "edging_up")
        self.assertEqual(d.word_for([l("steady"), l("quiet")]), "steady")
        self.assertEqual(d.word_for([l("thin"), l("thin")]), "building")

    def test_a_measure_on_two_cards_says_what_each_covers(self):
        areas = [{"area": "gulf", "name": "Gulf"}, {"area": "shutdowns", "name": "Shutdowns", "worldwide": True}]
        names = []
        for a in areas:
            out = d.read_area({"subjects": {}, "days": {}}, {"features": []}, a, ["outages"], "2026-11-23", {}, {})
            names.append(out["layers"][0]["name"])
        self.assertEqual(len(set(names)), 2)
        self.assertIn("worldwide", names[1])

    def test_ship_transits_are_a_condition_and_never_count(self):
        self.assertEqual(d.word_for([l("up", "traffic"), l("steady"), l("steady")]), "steady")

    def test_a_transit_count_without_a_baseline_is_still_given(self):
        area = {"chokepoint": "kerch"}
        item = {"id": "wake:chokepoint:kerch:2026-11-15", "data_as_of": "2026-11-15T00:00:00Z",
                "measures": {"n_total_7d": 0.4, "change_90d_pct": None, "z_90d": None, "baseline_90d_median": 0}}
        snap = {"features": [{"properties": item}]}
        got = d.read_traffic(snap, area)
        self.assertEqual(got["state"], "thin")
        self.assertIn("0.4 a day", got["text"])
        self.assertIn("too thin to compare", got["text"])
        self.assertNotIn("No current transit count", got["text"])
        self.assertTrue(got["condition"])
        for gone in ({"features": []}, {"features": [{"properties": item | {"cop_stale": True}}]}):
            self.assertEqual(d.read_traffic(gone, area)["text"], "No current transit count.",
                             "a missing or stale item has no current count")

    def test_a_count_that_rounds_to_its_median_reads_level(self):
        def line(pct):
            item = {"id": "wake:chokepoint:x:2026-11-22", "data_as_of": "2026-11-22T00:00:00Z",
                    "measures": {"n_total_7d": 27, "change_90d_pct": pct, "z_90d": -0.1, "baseline_90d_median": 27.14}}
            return d.read_traffic({"features": [{"properties": item}]}, {"chokepoint": "x"})["text"]
        self.assertIn("level with its 90-day median", line(-0.5))
        self.assertNotIn("0% below", line(-0.5))
        self.assertIn("12% below", line(-12.0))
        self.assertIn("3% above", line(3.2))

    def test_one_alert_under_two_ids_counts_once(self):
        a = d._same("cordon:alert:UA:1", {"c": ["UA"], "t": "Security Alert: Kyiv"})
        b = d._same("cordon:alert:UA:2", {"c": ["UA"], "t": "Security  alert: kyiv"})
        self.assertEqual(a, b)

    def test_a_holiday_travel_alert_is_not_a_security_notice(self):
        r = {"t": "US embassy (UA): Security Alert: Holiday Travel, November 13, 2026"}
        self.assertFalse(d.in_family("cordon:alert:UA:1", r, "notices"))

    def test_press_does_not_compare_across_a_change_of_scope(self):
        days = [f"2026-11-{n:02d}" for n in range(2, 23)]
        v = {x: (100 if x < "2026-11-18" else 200) for x in days}
        vs = {x: ("original" if x < "2026-11-18" else "wide") for x in days}
        area = {"press_zone": "z"}
        mem = {"subjects": {"watchfloor:zone:z": {"id": "x", "v": v}}}
        self.assertEqual(d.read_press(mem, area, "2026-11-23", d._d("2026-11-22"))["state"], "up")
        mem["subjects"]["watchfloor:zone:z"]["vs"] = vs
        out = d.read_press(mem, area, "2026-11-23", d._d("2026-11-22"))
        self.assertEqual(out["state"], "thin")
        self.assertIn("changed on 18 Nov", out["text"])

    def test_the_voice_rule(self):
        text = (d.WHAT + d.NOT_A_WARNING).lower()
        self.assertIn("not a warning", text)
        for word in ("strike", "attack likely", "imminent", "intent"):
            self.assertNotIn(word, text)

    def test_the_join_is_declared(self):
        doc = {"join": d.JOIN, "x": [{"id": "wake:ukmto:ukmto-1"}, {"id": "verdict:2026-11-16:a"}]}
        self.assertTrue(gate.review(d.JOIN, doc)["may_publish"])

    def test_the_areas_are_well_formed(self):
        cfg = json.loads((ROOT / "config" / "areas.json").read_text(encoding="utf-8"))
        names = [a["area"] for a in cfg["problems"] + cfg["areas"]]
        self.assertEqual(len(names), len(set(names)))

    def test_a_pick_names_the_moving_places_it_falls_in(self):
        cfg = {"problems": [{"area": "gulf", "name": "Gulf", "center": [56.4, 27.2], "radius_km": 900,
                             "countries": ["IR"]},
                            {"area": "shutdowns", "name": "Shutdowns", "worldwide": True}],
               "areas": [{"area": "ukraine", "name": "Ukraine", "countries": ["UA"]},
                         {"area": "sudan", "name": "Sudan", "countries": ["SD"]}]}
        word = lambda a, w: {"area": a, "name": a, "direction": w, "word": d.WORDS[w], "up": ["x"], "down": []}
        doc = {"problems": [word("gulf", "rising"), word("shutdowns", "rising")],
               "areas": [word("ukraine", "edging_up"), word("sudan", "steady")]}
        pt = lambda lon, lat, cc: {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
                                   "properties": {"id": f"noisefloor-event-{cc}", "countries": [cc]}}
        snap = {"features": [pt(55.0, 26.0, "IR"), pt(31.0, 49.0, "UA"), pt(30.0, 15.0, "SD")]}
        picks = {"picks": [{"id": "noisefloor-event-IR"}, {"id": "noisefloor-event-UA"}, {"id": "noisefloor-event-SD"},
                           {"id": "gone"}]}
        out = {x["pick"]: x for x in d.pick_places(doc, snap, picks, cfg)}
        self.assertEqual([p["area"] for p in out["noisefloor-event-IR"]["places"]], ["gulf"])  # never the worldwide one
        self.assertTrue(out["noisefloor-event-IR"]["rising"])
        self.assertFalse(out["noisefloor-event-UA"]["rising"])            # Edging up is named, never reordered
        self.assertNotIn("noisefloor-event-SD", out)                       # a steady place says nothing
        doc["picks"] = list(out.values())
        self.assertTrue(gate.review(d.JOIN, doc)["may_publish"], "pick ids are not citations of the join")


class BlindGps(unittest.TestCase):
    """No GPS event over a country Noisefloor could not read is not a reading of none."""
    DAYS = [f"2026-12-{n:02d}" for n in range(9, 30)]
    TODAY = "2026-12-30"

    def read(self, classes, events=()):
        """The GPS layer for an area whose countries have these classes: one for every day, or a list of 21."""
        held = {cc: dict(zip(self.DAYS, c if isinstance(c, list) else [c] * 21)) for cc, c in classes.items() if c}
        mem = {"subjects": {}, "days": {}, "coverage": {"noisefloor": held},
               "events": {"noisefloor": {x: [[15.0, 30.0, 1]] if x in events else [] for x in self.DAYS}}}
        area = {"area": "a", "countries": list(classes), "center": [30.0, 15.0], "radius_km": 100}
        return d.read_interference(mem, area, self.TODAY, {}, False, {})

    def test_none_is_said_only_where_every_country_was_covered_on_every_day(self):
        self.assertEqual(self.read({"IL": "covered", "LB": "covered"})["text"], "None in the last 21 days.")
        one_day = ["covered"] * 20 + ["not_covered"]
        for classes in ({"SD": "not_covered"}, {"UA": "partly"}, {"CU": one_day}, {"IL": "covered", "SD": "not_covered"},
                        {"IL": None}, {"IL": "covered", "LB": None}, {"IL": ["covered"] * 20}):
            got = self.read(classes)
            self.assertNotIn(got["state"], ("quiet", "steady"), classes)
            self.assertFalse(got["text"].startswith("None"), classes)

    def test_a_place_noisefloor_could_not_read_is_not_covered_and_leaves_the_word(self):
        got = self.read({"SD": "not_covered"})
        self.assertEqual(got["state"], "blind")
        self.assertTrue(got["text"].startswith("Not covered. "))
        self.assertIn("too few aircraft over Sudan", got["text"])
        self.assertEqual(d.word_for([l("blind"), l("quiet")]), "building", "a blind layer is not one of the layers read")
        near = self.read({"SD": "not_covered"}, events=self.DAYS[-6:])
        self.assertEqual(near["state"], "blind", "events near the border are no reading of the country")
        self.assertIn("6 events within", near["text"])
        self.assertNotIn("test", near)

    def test_a_partly_covered_place_says_so_with_or_without_events(self):
        got = self.read({"IN": "covered", "PK": "not_covered"})
        self.assertEqual(got["state"], "partly_blind")
        self.assertTrue(got["text"].startswith("Partly covered. "))
        self.assertIn("Pakistan", got["text"])
        self.assertNotIn("India", got["text"])
        seen = self.read({"UA": "partly"}, events=self.DAYS[-6:])
        self.assertEqual((seen["state"], seen["recent"]), ("up", 6))
        self.assertTrue(seen["coverage"].startswith("Partly covered. "))

    def test_coverage_that_was_not_read_is_named_and_never_none(self):
        got = self.read({"IL": None})
        self.assertEqual(got["state"], "thin")
        self.assertIn("could not read Noisefloor's coverage of Israel", got["text"])
        self.assertIn("coverage of Israel", self.read({"IL": None}, events=self.DAYS[-6:])["coverage"])


class RedatedAlerts(unittest.TestCase):
    def test_each_layer_carries_its_21_days_for_the_sparkline(self):
        days = [f"2026-11-{n:02d}" for n in range(2, 23)]
        mem = {"days": {x: ["cordon"] for x in days if x != "2026-11-05"},
               "subjects": {"cordon:alert:QA:1": {"p": "cordon", "c": ["QA"], "t": "Security Alert: Doha", "at": ["2026-11-20"]},
                            "cordon:alert:QA:2": {"p": "cordon", "c": ["QA"], "t": "Security Alert: Al Khor", "at": ["2026-11-21"]}}}
        out = d.read_count(mem, {"worldwide": True}, "notices", "2026-11-23", d._d("2026-11-22"), None, False)
        s = out["daily"]
        self.assertEqual((s["through"], s["recent_days"], len(s["values"])), ("2026-11-22", 7, 21))
        self.assertEqual((s["values"][18], s["values"][19], s["values"][20]), (1, 1, 0))
        self.assertEqual(sum(v or 0 for v in s["values"]), out["test"]["a"] + out["test"]["b"])
        if "notices" not in d.FEED_HISTORY_DAYS:
            self.assertIsNone(s["values"][3], "a day the program was not read is a gap, not a zero")
        mem["subjects"] = {}
        self.assertNotIn("daily", d.read_count(mem, {"worldwide": True}, "notices", "2026-11-23", d._d("2026-11-22"), None, False))
        v = {x: 100 + i for i, x in enumerate(days)}
        press = d.read_press({"subjects": {"watchfloor:zone:z": {"id": "x", "v": v}}}, {"press_zone": "z"}, "2026-11-23",
                             d._d("2026-11-22"))
        self.assertEqual(press["daily"]["values"], [100 + i for i in range(21)])

    def test_a_re_dated_alert_counts_on_its_first_date_only(self):
        """memory.fold keeps every date an alert has carried; direction counts the first, as triage does."""
        area = {"worldwide": True}
        r = {"p": "cordon", "c": ["QA"], "t": "Security Alert: Doha", "at": ["2026-11-20", "2026-11-26", "2026-12-02"]}
        mem = {"subjects": {"cordon:alert:QA:1": r}}
        layer = "notices"
        self.assertEqual(d.LAYER_PROGRAM[layer], "cordon")
        self.assertTrue(d.in_family("cordon:alert:QA:1", r, layer), "the notices layer must take this title")
        late = d.dated_events(mem, area, layer, {"2026-11-26", "2026-12-02"})
        self.assertEqual(late, set())
        first = d.dated_events(mem, area, layer, {"2026-11-20", "2026-11-26", "2026-12-02"})
        self.assertEqual({day for _, day in first}, {"2026-11-20"})

    def test_two_ids_of_one_alert_count_once_on_the_earlier_first_date(self):
        area, layer = {"worldwide": True}, "notices"
        a = {"p": "cordon", "c": ["QA"], "t": "Security Alert: Doha", "at": ["2026-11-26", "2026-12-02"]}
        b = dict(a, at=["2026-11-20", "2026-12-02"])
        mem = {"subjects": {"cordon:alert:QA:1": a, "cordon:alert:QA:2": b}}
        self.assertEqual(d._same("cordon:alert:QA:1", a), d._same("cordon:alert:QA:2", b))
        got = d.dated_events(mem, area, layer, {"2026-11-20", "2026-11-26", "2026-12-02"})
        self.assertEqual({day for _, day in got}, {"2026-11-20"})
        self.assertEqual(len(got), 1)

    def test_the_memory_never_drops_a_date_an_alert_has_carried(self):
        """Counting on min(at) is the first date only while fold and merge keep every earlier date."""
        import memory
        mem = memory.empty()
        for day in ("2026-11-20", "2026-11-26", "2026-12-02"):
            snapshot = {"generated_at": f"{day}T12:00:00Z", "cop_programs": {"cordon": {"state": "fresh"}},
                        "features": [{"type": "Feature", "geometry": None, "properties": {
                            "id": "cordon:alert:QA:1", "cop_program": "cordon", "title": "Security Alert: Doha",
                            "countries": ["QA"], "event_start": f"{day}T00:00:00Z", "data_as_of": f"{day}T00:00:00Z"}}]}
            memory.fold(mem, snapshot)
            self.assertEqual(mem["subjects"]["cordon:alert:QA:1"]["at"][0], "2026-11-20")
        self.assertEqual(mem["subjects"]["cordon:alert:QA:1"]["at"], ["2026-11-20", "2026-11-26", "2026-12-02"])


class AlertsAndReports(unittest.TestCase):
    """Rule 2: one alert is one dated title, and one UKMTO report is one id."""
    DAYS = {f"2026-12-{n:02d}" for n in range(9, 30)}

    def alert(self, item, title, day, earlier=()):
        return {"type": "Feature", "geometry": None, "properties": {
            "id": f"cordon:alert:LB:{item}", "subject_id": "cordon:alert:LB:same", "cop_program": "cordon",
            "title": f"US embassy (LB): {title}", "countries": ["LB"], "event_start": f"{day}T08:00:00Z",
            "data_as_of": f"{day}T08:00:00Z",
            "measures": {"earlier": [{"title": t, "published_at": f"{x}T08:00:00Z"} for t, x in earlier]}}}

    def memory(self):
        import memory
        mem, title = memory.empty(), "Security Alert: U.S. Embassy Beirut – December {}, 2026"
        for day, item, n, earlier in (("2026-12-11", "a", 11, ()), ("2026-12-22", "b", 22, ()),
                                      ("2026-12-24", "b", 22, ()), ("2026-12-27", "c", 27, ((title.format(22), "2026-12-22"),))):
            memory.fold(mem, {"generated_at": f"{day}T12:00:00Z", "cop_programs": {"cordon": {"state": "fresh"}},
                              "features": [self.alert(item, title.format(n), day, earlier)]})
        return mem

    def test_separate_alerts_under_one_subject_each_count_and_an_edit_does_not(self):
        area, mem = {"countries": ["LB"]}, self.memory()
        got = d.dated_events(mem, area, "notices", self.DAYS)
        self.assertEqual(sorted(day for _, day in got), ["2026-12-11", "2026-12-22", "2026-12-27"])
        self.assertEqual(len(d.dated_events(mem, area, "notices", self.DAYS, rule="1")), 1, "rule 1 calls keep rule 1")

    def test_an_alert_is_described_from_its_own_first_day(self):
        import memory
        mem = self.memory()
        line = memory.compare(mem, {"id": "cordon:alert:LB:c", "subject_id": "cordon:alert:LB:same", "countries": ["LB"],
                                    "event_day": "2026-12-27"}, "2026-12-28")["line"]
        self.assertIn("On the picture 2 days running", line)
        self.assertIn("22 Dec, 5 days earlier", line)

    def test_the_date_in_a_title_is_read_in_each_form(self):
        import memory
        for title, want in (("Security Alert: U.S. Embassy Doha – December 22, 2026 - https://qa.usembassy.gov/", "2026-12-22"),
                            ("Maximum Telework at U.S. Embassy Kyiv, Ukraine [11 December 2026]", "2026-12-11"),
                            ("Istanbul (Release Date: December 29, 2026)", "2026-12-29"),
                            ("U.S. Embassy Kampala, Uganda(December 7, 2026)", "2026-12-07"),
                            ("Traffic Disruptions on Friday, October 30", None), ("Bad date February 31, 2026", None)):
            self.assertEqual(memory.titled_date(title), want, title)

    def test_two_reports_with_one_number_are_two(self):
        report = {"p": "wake", "t": "UKMTO report 267: Attack, Gulf of Oman, 24 Dec 2026", "at": ["2026-12-24"], "xy": [56.5, 24.8]}
        mem = {"subjects": {"wake:ukmto:ukmto-267": report, "wake:ukmto:ukmto-267-20261224t095638": dict(report)}}
        self.assertEqual(len(d.dated_events(mem, {"worldwide": True}, "attacks", self.DAYS)), 2)
        self.assertEqual(len(d.dated_events(mem, {"worldwide": True}, "attacks", self.DAYS, rule="1")), 1)

    def test_the_summary_never_prints_empty_brackets(self):
        got = d.summary([{"name": "Cuba", "direction": "edging_up", "layers": [l("steady", "press")]}])
        self.assertNotIn("()", got)
        self.assertIn("Cuba (steady today)", got)


class ChanceAndHold(unittest.TestCase):
    def doc(self, day, word):
        area = {"area": "gulf", "name": "Gulf", "direction": word, "word": d.WORDS[word], "layers": []}
        return {"generated_at": f"{day}T12:00:00Z", "problems": [], "areas": [area]}

    def test_a_new_word_waits_for_a_second_day(self):
        mem, shown = {}, []
        for day, word in (("2026-12-01", "steady"), ("2026-12-02", "rising"), ("2026-12-03", "steady"),
                          ("2026-12-04", "easing"), ("2026-12-05", "easing")):
            doc = self.doc(day, word)
            d.log_directions(mem, doc)
            shown.append(doc["areas"][0]["direction"])
        self.assertEqual(shown, ["steady", "steady", "steady", "steady", "easing"])

    def test_chance_moves_are_counted_from_the_test_itself(self):
        self.assertEqual(d.chance_of_a_move(1, 1, 7, 14), 0)     # below MIN_EVENTS nothing moves
        self.assertTrue(0 < d.chance_of_a_move(4, 8, 7, 14) < 0.3)

if __name__ == "__main__":
    unittest.main()
