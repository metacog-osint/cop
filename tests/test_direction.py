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
    """No GPS event over a country with no aircraft data is not a reading of none."""
    CFG = {"problems": [{"area": "gulf", "countries": ["IR", "AE"]}, {"area": "shutdowns", "worldwide": True}],
           "areas": [{"area": "sudan", "countries": ["SD"]}, {"area": "india-pakistan", "countries": ["IN", "PK"]},
                     {"area": "ukraine", "countries": ["UA"]}, {"area": "cuba", "countries": ["CU"]},
                     {"area": "yemen", "countries": ["YE"]}]}
    COVERAGE = {"day": "2026-12-27", "not_covered_countries": ["SD", "PK", "YE"], "thin_countries": ["UA", "IR"]}

    def board(self, coverage):
        gps = lambda state, text: {"layer": "interference", "state": state, "text": text}
        none = lambda: gps("quiet", "None in the last 21 days.")
        place = lambda a, x: {"area": a, "direction": "steady", "word": "Steady", "layers": [x, l("quiet")]}
        doc = {"problems": [place("gulf", gps("steady", "25 in the last 7 days.")), place("shutdowns", l("steady"))],
               "areas": [place("sudan", none()), place("india-pakistan", none()), place("ukraine", none()), place("cuba", none()),
                         place("yemen", gps("thin", "No current data."))]}
        d.mark_coverage(doc, coverage, self.CFG)
        return {x["area"]: x for x in doc["problems"] + doc["areas"]}

    def test_a_place_with_no_aircraft_data_reads_blind_never_none(self):
        got = self.board(self.COVERAGE)
        sudan = got["sudan"]["layers"][0]
        self.assertEqual(sudan["state"], "blind")
        self.assertIn("no aircraft data over Sudan on 27 Dec", sudan["text"])
        self.assertIn("no finding that there was none", sudan["text"])
        self.assertFalse(sudan["text"].startswith("None"))
        for area, name in (("india-pakistan", "no aircraft data over Pakistan"), ("ukraine", "few aircraft over Ukraine")):
            self.assertEqual(got[area]["layers"][0]["state"], "partly_blind")
            self.assertIn(name, got[area]["layers"][0]["text"])
            self.assertFalse(got[area]["layers"][0]["text"].startswith("None"))

    def test_only_the_gps_layer_changes_and_never_the_word(self):
        got = self.board(self.COVERAGE)
        self.assertEqual({x["word"] for x in got.values()}, {"Steady"})
        self.assertEqual({x["layers"][1]["state"] for x in got.values()}, {"quiet"})
        self.assertEqual(got["cuba"]["layers"][0]["text"], "None in the last 21 days.", "a covered place keeps its reading")
        self.assertEqual(got["yemen"]["layers"][0]["text"], "No current data.", "a layer with no data already says so")

    def test_a_place_with_events_keeps_its_reading_and_names_the_gap(self):
        gulf = self.board(self.COVERAGE)["gulf"]["layers"][0]
        self.assertEqual((gulf["state"], gulf["text"]), ("steady", "25 in the last 7 days."))
        self.assertIn("few aircraft over Iran on 27 Dec", gulf["coverage"])

    def test_the_newest_summary_is_read_and_a_missing_one_changes_nothing(self):
        f = lambda day: {"properties": {"id": f"noisefloor-summary-{day}", "coverage": {"day": day}}}
        self.assertEqual(d.coverage_of({"features": [f("2026-12-27"), f("2026-12-26"), {"properties": {"id": "x"}}]})["day"], "2026-12-27")
        self.assertIsNone(d.coverage_of({"features": []}))
        self.assertEqual(self.board(None)["sudan"]["layers"][0]["state"], "quiet")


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
