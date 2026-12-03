"""The shared matcher (tools/meet.py): the departure rule, independence groups, place keys, base rates, and the
diagnostic's refusal to be written where the site is deployed from."""
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import meet  # noqa: E402

NOW = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc)
NOW_S = "2026-12-02T12:00:00Z"


def item(item_id, program, groups=("g1",), countries=("IR",), **props):
    p = {"id": item_id, "subject_id": item_id, "cop_program": program, "countries": list(countries),
         "tier": "anomaly", "last_change": "new", "last_change_at": "2026-12-02T06:00:00Z",
         "data_as_of": "2026-12-02T06:00:00Z", "event_start": "2026-12-02T06:00:00Z", "title": item_id,
         "sources": [{"id": g, "publisher": g.upper(), "independence_group": g, "source_type": "dataset"}
                     for g in groups]}
    p.update(props)
    return {"type": "Feature", "geometry": None, "properties": p}


def props(f):
    return f["properties"]


class DepartureRule(unittest.TestCase):
    def test_new_or_raised_anomaly_in_the_window_departs(self):
        self.assertEqual(meet.departs(props(item("noisefloor-1", "noisefloor")), NOW), "change")
        self.assertEqual(meet.departs(props(item("x:a:1", "elements", last_change="raised", tier="warning")), NOW),
                         "change")

    def test_standing_states_never_depart(self):
        for change in ("none", "changed", "lowered", None):
            self.assertIsNone(meet.departs(props(item("x:a:1", "elements", last_change=change)), NOW), change)

    def test_routine_tier_does_not_depart(self):
        self.assertIsNone(meet.departs(props(item("x:a:1", "cordon", tier="routine")), NOW))

    def test_change_outside_the_window_does_not_depart(self):
        old = props(item("x:a:1", "cordon", last_change_at="2026-11-29T11:00:00Z"))
        self.assertIsNone(meet.departs(old, NOW))
        edge = props(item("x:a:1", "cordon", last_change_at="2026-11-29T12:00:00Z"))
        self.assertEqual(meet.departs(edge, NOW), "change")

    def test_rarity_figure_decides_when_present(self):
        rare = props(item("x:a:1", "wake", last_change="none", tier="routine",
                          cop_rarity={"exceedance": 0.04, "whose": "cop"}))
        self.assertEqual(meet.departs(rare, NOW), "rarity")
        usual = props(item("x:a:1", "wake", cop_rarity={"exceedance": 0.2, "whose": "cop"}))
        self.assertIsNone(meet.departs(usual, NOW), "a figure above 1 in 20 does not depart, whatever the change")
        own = props(item("x:a:1", "headwind", last_change="none", signal={"value": 3, "exceedance": 0.05}))
        self.assertEqual(meet.departs(own, NOW), "rarity")

    def test_rarity_with_no_figure_falls_back_to_the_change_rule(self):
        p = props(item("x:a:1", "watchfloor", cop_rarity={"exceedance": None, "whose": None}))
        self.assertEqual(meet.departs(p, NOW), "change")

    def test_rare_but_old_does_not_depart(self):
        p = props(item("x:a:1", "wake", cop_rarity={"exceedance": 0.01}, event_start="2026-11-20T00:00:00Z",
                       event_end="2026-11-21T00:00:00Z"))
        self.assertIsNone(meet.departs(p, NOW))

    def test_forecasts_conditions_stale_and_ended_never_depart(self):
        self.assertIsNone(meet.departs(props(item("vis:2026-12-02:a", "vis", kind="forecast")), NOW))
        self.assertIsNone(meet.departs(props(item("wake:chokepoint:hormuz", "wake",
                                                  cop_rarity={"exceedance": 0.01})), NOW))
        self.assertIsNone(meet.departs(props(item("wake:port:x", "wake")), NOW))
        self.assertIsNone(meet.departs(props(item("x:a:1", "elements", cop_stale=True)), NOW))
        self.assertIsNone(meet.departs(props(item("x:a:1", "elements", measures={"current": False})), NOW))
        self.assertIsNone(meet.departs(props(item("x:a:1", "elements", valid_until="2026-12-02T00:00:00Z")), NOW))


class PlacesAndGroups(unittest.TestCase):
    def test_named_place_is_not_a_country_meeting(self):
        self.assertEqual(meet.places_of(props(item("x:a:1", "cordon", place_basis="named")), "country"), [])
        self.assertEqual(meet.places_of(props(item("x:a:1", "cordon", place_basis="subject")), "country"), ["IR"])

    def test_cell_and_sea_keys(self):
        p = props(item("x:a:1", "noisefloor", cop_cells=["8243effffffffff"], sea_areas=["persian-gulf"]))
        self.assertEqual(meet.places_of(p, "cell"), ["8243effffffffff"])
        self.assertEqual(meet.places_of(p, "sea"), ["persian-gulf"])
        self.assertEqual(meet.places_of(props(item("x:a:1", "cordon")), "cell"), [])

    def test_layers_sharing_a_group_count_once(self):
        feats = [item("watchfloor:1", "watchfloor", ["gdelt"]), item("context:1", "context", ["gdelt"]),
                 item("noisefloor-1", "noisefloor", ["adsb-feeders"])]
        r = meet.meet(feats, NOW, "country")["IR"]
        self.assertEqual(r["programs"], ["context", "noisefloor", "watchfloor"])
        self.assertEqual((r["independent"], r["groups"]), (2, ["adsb-feeders", "gdelt"]))

    def test_suite_readings_and_state_media_are_not_counted(self):
        own = item("blackout:a:1", "blackout", [])
        own["properties"]["sources"] = [{"id": "x", "independence_group": "blackout-model", "source_type": "model"}]
        state = item("context:1", "context", [])
        state["properties"]["sources"] = [{"id": "irna", "independence_group": "irna", "owner": "state",
                                           "source_type": "news agency"}]
        r = meet.meet([own, state, item("noisefloor-1", "noisefloor", ["adsb"])], NOW, "country")["IR"]
        self.assertEqual((r["independent"], r["groups"]), (1, ["adsb"]))
        self.assertEqual((r["set_aside"], r["not_counted"]), (["irna"], ["blackout-model"]))

    def test_one_item_per_subject(self):
        a = item("cordon:alert:1", "cordon", ["state"], subject_id="cordon:alert:s")
        b = item("cordon:alert:2", "cordon", ["state"], subject_id="cordon:alert:s")
        r = meet.meet([a, b], NOW, "country")["IR"]
        self.assertEqual(len(r["layers"]["cordon"]), 1)

    def test_standing_items_do_not_make_a_meeting(self):
        feats = [item("noisefloor-1", "noisefloor", ["adsb"]),
                 item("elements:gdacs:1", "elements", ["gdacs"], last_change="none")]
        self.assertEqual(meet.meet(feats, NOW, "country")["IR"]["programs"], ["noisefloor"])


def snapshot(at, features):
    return {"generated_at": at, "features": features}


class BaseRates(unittest.TestCase):
    def past_day(self, day, both):
        at = f"2026-11-{day:02d}T12:00:00Z"
        feats = [item(f"noisefloor-{day}", "noisefloor", ["adsb"], last_change_at=at, data_as_of=at, event_start=at)]
        if both:
            feats.append(item(f"wake:ais-gap:{day}", "wake", ["ais"], last_change_at=at, data_as_of=at,
                              event_start=at))
        return snapshot(at, feats)

    def test_per_place_and_suite_rates(self):
        past = [self.past_day(d, both=d % 5 == 0) for d in range(1, 31)]          # both on 6 of 30 days
        today = snapshot(NOW_S, [item("noisefloor-x", "noisefloor", ["adsb"]), item("wake:ais-gap:x", "wake", ["ais"])])
        doc = meet.build(today, past)
        rec = doc["keys"]["country"]["places"][0]
        self.assertEqual((rec["place"], rec["independent"]), ("IR", 2))
        b = rec["base_rate"]
        self.assertEqual((b["days"], b["days_with_as_many_groups"], b["layer_days"]),
                         (30, 6, {"noisefloor": 30, "wake": 6}))
        self.assertEqual(b["independence_expected_days"], 6.0)
        two = doc["keys"]["country"]["suite"][1]
        self.assertEqual((two["groups_at_least"], two["places_now"], two["median_a_day"], two["max_a_day"]),
                         (2, 1, 0, 1))
        self.assertEqual(doc["archive"]["days"], 30)
        self.assertEqual(doc["caveats"], [])

    def test_only_the_30_days_before_today_one_a_day(self):
        past = [self.past_day(d, both=False) for d in range(1, 31)] + [snapshot("2026-11-30T23:00:00Z", [])]
        past.append(snapshot("2026-12-02T01:00:00Z", [item("noisefloor-z", "noisefloor")]))   # today: left out
        picked = meet.pick_past(past, "2026-12-02")
        self.assertEqual(len(picked), 30)
        self.assertEqual(picked[-1][1]["generated_at"], "2026-11-30T23:00:00Z", "the day's latest snapshot")

    def test_days_before_the_change_fields_are_left_out(self):
        old = snapshot("2026-11-10T12:00:00Z", [{"type": "Feature", "geometry": None,
                                                 "properties": {"id": "noisefloor-1", "tier": "anomaly"}}])
        doc = meet.build(snapshot(NOW_S, [item("noisefloor-x", "noisefloor")]), [old, self.past_day(20, True)])
        self.assertEqual((doc["archive"]["days"], doc["archive"]["days_left_out"]), (1, 1))
        self.assertEqual(len(doc["caveats"]), 2)


class Gate(unittest.TestCase):
    def test_the_diagnostic_is_never_written_where_the_site_is_deployed_from(self):
        doc = meet.build(snapshot(NOW_S, [item("noisefloor-x", "noisefloor")]))
        self.assertEqual(gate.review(doc["join"], doc)["review_class"], "open")
        self.assertFalse(meet.JOIN["published"])
        for d in gate.DEPLOYED:
            with self.assertRaises(SystemExit):
                meet.safe_out(ROOT / d / "data")
            with self.assertRaises(SystemExit):
                gate.write(doc["join"], doc, ROOT / d / "data", ("x.json",))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(gate.write(doc["join"], doc, tmp, ("x.json",))["review_class"], "open")

    def test_voice(self):
        text = meet.RULE_TEXT + str(meet.build(snapshot(NOW_S, []))["note"])
        for word in ("converg", "likely", "warning of", "attack", "strike"):
            self.assertNotIn(word, text.lower())


if __name__ == "__main__":
    unittest.main()
