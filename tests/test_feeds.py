"""COP's subscribable feeds (tools/feeds.py): the suite's anomalies and each area's direction of concern, as Atom
and JSON Feed files written with the kit's builder. Run: python tests/test_feeds.py"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import feeds  # noqa: E402
from tic_doctrine import feeds as tic_feeds  # noqa: E402


def item(iid, program, tier="anomaly", at="2026-12-09T00:00:00Z"):
    return {"type": "Feature", "geometry": None,
            "properties": {"id": iid, "program": program, "kind": "observation", "tier": tier, "title": iid,
                           "summary": "s", "last_change_at": at}}


def area(key, direction, word, through="2026-12-09"):
    return {"area": key, "name": key.title(), "direction": direction, "word": word,
            "layers": [{"name": "Press reports of violence", "text": "9 a day, against 5.",
                        "test": {"through": through}}]}


SNAP = {"generated_at": "2026-12-10T10:00:00Z",
        "features": [item("noisefloor:event:1", "noisefloor"), item("cordon:n:2", "cordon", tier="routine"),
                     item("wake:ukmto:3", "wake", at="2026-12-08T00:00:00Z")]}
DIRECTION = {"generated_at": "2026-12-10T10:00:00Z", "not_a_warning": "A direction is not a warning.",
             "problems": [area("gulf", "steady", "Steady")],
             "areas": [area("sudan", "edging_up", "Edging up")]}


class Feeds(unittest.TestCase):
    def build(self, direction=DIRECTION):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        out = Path(d.name) / "feeds"
        index = feeds.build(SNAP, direction, out)
        return out, index, {f["path"]: f["entries"] for f in index["feeds"]}

    def test_anomalies_and_directions_valid_and_split(self):
        out, index, n = self.build()
        self.assertEqual(tic_feeds.check_dir(out), [])
        self.assertEqual(n["feeds/feed.xml"], 4)           # two anomalies (the routine item left out), two areas
        self.assertEqual(n["feeds/direction.xml"], 2)
        self.assertEqual((n["feeds/area/gulf.xml"], n["feeds/area/sudan.xml"]), (1, 1))
        self.assertEqual((n["feeds/program/noisefloor.xml"], n["feeds/program/cordon.xml"]), (1, 0))
        self.assertIn("feeds/program/vis.xml", n)           # every live program has a file, even with none today
        self.assertNotIn("feeds/program/cop.xml", n)
        self.assertNotIn("feeds/program/fieldcast.xml", n)  # planned programs have none

    def test_a_direction_move_is_a_new_entry_and_says_it_is_not_a_warning(self):
        a = tic_feeds.entries(feeds.collection({}, DIRECTION), feeds.SITE, tic_feeds.STATUS_KEYS + ("direction",))
        moved = dict(DIRECTION, problems=[area("gulf", "edging_up", "Edging up")])
        b = tic_feeds.entries(feeds.collection({}, moved), feeds.SITE, tic_feeds.STATUS_KEYS + ("direction",))
        ids_a, ids_b = {e["key"]: e["id"] for e in a}, {e["key"]: e["id"] for e in b}
        self.assertNotEqual(ids_a["cop:direction:gulf"], ids_b["cop:direction:gulf"])
        self.assertEqual(ids_a["cop:direction:sudan"], ids_b["cop:direction:sudan"])
        self.assertIn("A direction is not a warning.", a[0]["summary"])
        self.assertEqual(tic_feeds._stamp(a[0]["updated"]), "2026-12-09T00:00:00Z")

    def test_no_direction_file_leaves_directions_out(self):
        out, index, n = self.build(direction=None)
        self.assertEqual(tic_feeds.check_dir(out), [])
        self.assertEqual((n["feeds/feed.xml"], n["feeds/direction.xml"]), (2, 0))

    def test_the_page_links_the_feeds(self):
        page = (ROOT / "site" / "index.html").read_text(encoding="utf-8")
        self.assertIn('<link rel="alternate" type="application/atom+xml" title="COP: new items and level changes" '
                      'href="feeds/feed.xml">', page)
        for href in ("feeds/feed.xml", "feeds/feed.json", "feeds/direction.xml", "feeds/index.json"):
            self.assertIn(f'href="{href}"', page)


if __name__ == "__main__":
    unittest.main()
