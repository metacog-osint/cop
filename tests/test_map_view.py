"""The page show_map draws: the built module matches its source, and the page can load nothing from outside."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import map_view  # noqa: E402


class MapView(unittest.TestCase):
    def test_the_module_is_the_page_as_built_now(self):
        self.assertTrue(map_view.current(), "run python tools/map_view.py --write")

    def test_the_page_names_no_address_and_loads_nothing(self):
        html = map_view.page()
        self.assertEqual(set(re.findall(r"https?://[^\s\"'`<)]+", html)), {"http://www.w3.org/2000/svg"})
        for bad in (r"<link\b", r"<img\b", r"<iframe\b", r"\ssrc\s*=", r"@import", r"\burl\(", r"\bfetch\(", r"XMLHttpRequest",
                    r"WebSocket", r"EventSource", r"sendBeacon", r"\bimport\s*[({*]", r"localStorage", r"document\.cookie"):
            self.assertIsNone(re.search(bad, html), bad)

    def test_text_from_an_item_can_only_be_text(self):
        html = map_view.page()
        for bad in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"):
            self.assertNotIn(bad, html)

    def test_every_program_has_a_shape_of_its_own(self):
        table, grey = map_view.programs()
        block = map_view.SOURCE.read_text(encoding="utf-8").split("const SHAPES = {")[1].split("};")[0]
        shapes = dict(re.findall(r"^\s*(\w+): \"([^\"]+)\"", block, re.M))
        self.assertEqual(set(shapes), set(table))
        self.assertEqual(len(set(shapes.values())), len(table))
        self.assertRegex(grey, r"^#[0-9A-Fa-f]{6}$")

    def test_the_land_outline_stays_small_and_on_the_map(self):
        whole, filled, lines = map_view.land_paths()
        path = whole + filled
        self.assertLess(len(path + lines), 130000)
        # A browser stops at the first thing it cannot read and draws nothing after it, so the whole path must parse.
        self.assertRegex(path, r"^(M-?\d+[ -]\d+l(-?\d+[ -]\d+)([ -]\d+[ -]\d+)+z)+$")
        self.assertEqual(bool(filled), bool(lines))
        self.assertRegex(lines, r"^(M-?\d+[ -]\d+l(-?\d+[ -]\d+)([ -]\d+[ -]\d+)*)*$")
        for step in re.findall(r"[l ]?(-?\d+) ?-?\d+", re.sub(r"M-?\d+ ?-?\d+", "", lines)):
            self.assertLess(abs(int(step)), 60, "no border runs straight across Asia")
        starts = [tuple(map(int, m)) for m in re.findall(r"M(-?\d+) ?(-?\d+)l", path)]
        self.assertGreater(len(starts), 240, "every country is there")
        self.assertTrue(all(abs(x) <= 720 and abs(y) <= 360 for x, y in starts))


if __name__ == "__main__":
    unittest.main()
