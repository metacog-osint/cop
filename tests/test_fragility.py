"""tools/fragility.py: V-Dem rows become one small file with the licence, plain differences and no score of COP's own."""
import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import fragility  # noqa: E402


def row(c, y, **kw):
    r = {"country_name": c.title(), "country_text_id": c, "year": y, "v2x_regime": 2}
    r.update({col: 0.5 for col, *_ in fragility.INDICES.values()})
    r.update(kw)
    return r


class T(unittest.TestCase):
    def test_build(self):
        rows = [row("aaa", 2020, v2x_polyarchy=0.8), row("aaa", 2025, v2x_polyarchy=0.6),
                row("bbb", 2025, v2x_polyarchy=float("nan")), row("ccc", 2024)]   # ccc not coded in the last year
        d = fragility.build(rows, "16")
        self.assertEqual(d["year"], 2025)
        self.assertEqual([c["iso3"] for c in d["countries"]], ["aaa", "bbb"])
        a = d["countries"][0]
        self.assertEqual(a["indices"]["polyarchy"], {"value": 0.6, "change": -0.2})
        self.assertEqual(a["indices"]["rule"]["change"], 0.0)
        self.assertIsNone(fragility.build([row("zzz", 2025)], "16")["countries"][0]["indices"]["rule"]["change"])
        self.assertNotIn("polyarchy", d["countries"][1]["indices"])   # missing stays missing, never zero
        self.assertEqual(a["regime"], "Electoral democracy")

    def test_licence_and_page(self):
        d = fragility.build([row("aaa", 2025)], "16")
        self.assertIn("CC BY-SA 4.0", d["source"]["licence"])
        self.assertIn("10.23696/vdemds26", d["source"]["citation"])
        src = json.loads((ROOT / "config" / "sources.json").read_text(encoding="utf-8"))["sources"]
        self.assertIn("share-alike", src["vdem"]["basis"])
        shipped = json.loads((ROOT / "site" / "fragility" / "vdem.json").read_text(encoding="utf-8"))
        self.assertEqual(shipped["format"], fragility.FORMAT)
        self.assertGreater(len(shipped["countries"]), 150)
        html = (ROOT / "site" / "fragility.html").read_text(encoding="utf-8")
        for k in shipped["indices"]:
            self.assertIn(k, fragility.INDICES)
        self.assertNotIn("style=", html)

    def test_pages_link_countries_to_their_row(self):
        """Place pages and the map card link a country to fragility.html?c=<part of V-Dem's name for it>."""
        names = " ".join(c["name"] for c in json.loads(
            (ROOT / "site" / "fragility" / "vdem.json").read_text(encoding="utf-8"))["countries"])
        js = (ROOT / "site" / "country-names.js").read_text(encoding="utf-8")
        for term in ("Burma", "rkiye", "Cape Verde", "Gambia", "Palestine"):
            self.assertIn(term, names, f"V-Dem has a row for {term}")
            self.assertIn(f'"{term}"', js)
        self.assertIn("fragilityLinks(it.countries)", (ROOT / "site" / "place.js").read_text(encoding="utf-8"))
        self.assertIn("fragilityHref(cc)", (ROOT / "site" / "cop.js").read_text(encoding="utf-8"))
        self.assertIn('get("c")', (ROOT / "site" / "fragility.js").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
