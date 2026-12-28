"""The coincidence join: python tests/test_coincidence.py"""

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import coincidence as co  # noqa: E402

NOW = datetime(2026, 11, 25, 12, tzinfo=timezone.utc)


def item(ident, group, cause="hazard_to_people", tier="notable", state="US-IA", geometry=None, start=None,
         measures=None, rarity="history_short", program="cordon"):
    m = dict(measures or {})
    if cause:
        m["significance"] = {"tier": tier, "cause_group": cause, "rarity": rarity, "basis": cause}
    return {"type": "Feature", "geometry": geometry, "properties": {
        "id": ident, "title": ident, "cop_program": program, "subdivisions": [state] if state else [],
        "event_start": start or "2026-11-24T12:00:00Z", "sources": [{"independence_group": group}], "measures": m}}


def square(lon, lat, d=0.05):
    return {"type": "Polygon", "coordinates": [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d],
                                                [lon - d, lat + d], [lon - d, lat - d]]]}


TFR = item("cordon:tfr:6-9186", "faa", geometry=square(-91.2, 40.8), measures={"description": "Middletown, IA"})
EPA = item("cordon:epa:1", "epa", measures={"city": "Middletown"}, start="2026-11-23T00:00:00Z")


def run(*features):
    return co.run({"features": list(features)}, NOW)["events"]


class GroupList(unittest.TestCase):
    """A source that carries only the list form (`independence_groups`, kit 0.6.40) counts each group."""

    def test_list_form_counts_each_group_and_keeps_plus_names_whole(self):
        a = item("cordon:a", "faa")
        a["properties"]["sources"] = [{"id": "tip", "independence_groups": ["epa", "faa"]}]
        self.assertEqual(co.groups_of(a["properties"]), ["epa", "faa"])
        b = item("cordon:b", "x")
        b["properties"]["sources"] = [{"id": "t", "independence_group": "a+b"}]
        self.assertEqual(co.groups_of(b["properties"]), ["a+b"])
        self.assertEqual(co.lines_of([a, b]), ["a+b", "epa", "faa"])


class Coincidence(unittest.TestCase):
    def test_two_bodies_naming_one_place_are_one_significant_event(self):
        (e,) = run(TFR, EPA)
        self.assertEqual((e["tier"], e["lines"]), ("significant", 2))
        self.assertEqual({f["joined_by"] for f in e["footprints"]}, {"same place name"})

    def test_a_shared_state_alone_is_listed_and_not_counted(self):
        other = item("cordon:epa:2", "epa", measures={"city": "Davenport"})
        events = run(TFR, other)
        self.assertEqual({e["lines"] for e in events}, {1})
        tfr = next(e for e in events if e["id"] == "cordon:tfr:6-9186")
        self.assertIn({"id": "cordon:epa:2"}, tfr["same_state_not_counted"])

    def test_a_defense_release_adds_no_line_beside_the_faa(self):
        near = item("cordon:dvids:x", "dvids", geometry=square(-91.2, 40.8))
        (e,) = run(TFR, near)
        self.assertEqual((e["lines"], e["tier"]), (1, "notable"))

    def test_times_apart_do_not_join(self):
        late = item("cordon:epa:1", "epa", measures={"city": "Middletown"}, start="2026-12-10T00:00:00Z")
        self.assertEqual(len(run(TFR, late)), 2)

    def test_causes_must_agree(self):
        fire = item("elements:nifc:1", "nifc", cause=None, geometry=square(-91.2, 40.8), program="elements")
        (e,) = run(TFR, fire)
        self.assertEqual(e["lines"], 1)

    def test_a_scheduled_cause_stays_routine(self):
        vip = item("cordon:tfr:1", "faa", cause="scheduled_and_routine", tier="routine")
        self.assertEqual(run(vip), [])

    def test_stale_items_count_for_nothing(self):
        old = item("cordon:epa:1", "epa", measures={"city": "Middletown"})
        old["properties"]["cop_stale"] = True
        (e,) = run(TFR, old)
        self.assertEqual(e["lines"], 1)


if __name__ == "__main__":
    unittest.main()
