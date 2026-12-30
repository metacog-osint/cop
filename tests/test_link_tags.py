"""Link previews, canonical addresses and the sitemap: every page that can be shared carries the tags."""
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import brief  # noqa: E402
import card  # noqa: E402
import direction_month  # noqa: E402
import sitemap  # noqa: E402

SITE = ROOT / "site"
PAGES = ("index.html", "assistant.html", "fragility.html", "interests.html", "place.html", "refresh.html", "scoring.html")
TAGS = ('property="og:type"', 'property="og:site_name"', 'property="og:title"', 'property="og:description"',
        'property="og:image"', 'property="og:image:width"', 'property="og:image:height"', 'property="og:image:alt"',
        'name="twitter:card" content="summary_large_image"', 'name="description"')


class LinkTags(unittest.TestCase):
    def check_tags(self, html):
        for tag in TAGS:
            self.assertEqual(html.count(tag), 1, tag)

    def test_every_page_carries_the_tags_and_its_own_address(self):
        for name in PAGES:
            with self.subTest(page=name):
                html = (SITE / name).read_text(encoding="utf-8")
                self.check_tags(html)
                here = sitemap.URL + sitemap.address(name)
                if name in sitemap.NO_ADDRESS:
                    self.assertNotIn('rel="canonical"', html)
                    self.assertNotIn('property="og:url"', html)
                else:
                    self.assertIn(f'<link rel="canonical" href="{here}">', html)
                    self.assertIn(f'<meta property="og:url" content="{here}">', html)

    def test_the_drawn_pages_carry_them_too(self):
        for mod in (brief, direction_month):
            with self.subTest(module=mod.__name__):
                html = mod.page("A title", sitemap.URL + "x/2026-12-01", "A description", "")
                self.check_tags(html)
                self.assertIn(f'<link rel="canonical" href="{sitemap.URL}x/2026-12-01">', html)

    def test_only_the_home_page_shows_the_live_card(self):
        for name in PAGES:
            html = (SITE / name).read_text(encoding="utf-8")
            image = re.search(r'property="og:image" content="([^"]+)"', html).group(1)
            self.assertEqual(image, sitemap.URL + ("data/card.png" if name == "index.html" else "card-fallback.png"))
        self.assertEqual(card.png_size(SITE / "card-fallback.png"), (1200, 627))

    def test_the_sitemap_lists_pages_and_leaves_out_the_rest(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            for rel, body in (("index.html", ""), ("scoring.html", ""), ("place.html", ""), ("404.html", ""),
                              ("brief/index.html", ""), ("brief/2026-12-01.html", ""), ("vendor/x.html", ""),
                              ("embed/index.html", '<meta name="robots" content="noindex">')):
                (d / rel).parent.mkdir(parents=True, exist_ok=True)
                (d / rel).write_text(body, encoding="utf-8")
            sitemap.main([str(d)])
            locs = [e.text for e in ET.parse(d / "sitemap.xml").iter() if e.tag.endswith("loc")]
        self.assertEqual(locs, [sitemap.URL + p for p in ("", "brief/", "brief/2026-12-01", "scoring")])

    def test_the_build_writes_it_after_the_drawn_pages_and_robots_names_it(self):
        wf = (ROOT / ".github" / "workflows" / "build.yml").read_text(encoding="utf-8")
        at = wf.index("python tools/sitemap.py site")
        self.assertGreater(at, wf.index("python tools/direction_month.py"))
        self.assertLess(at, wf.index("pages deploy site"))
        self.assertIn(f"Sitemap: {sitemap.URL}sitemap.xml", (SITE / "robots.txt").read_text(encoding="utf-8"))

    def test_the_output_guard_runs_before_the_deploy(self):
        wf = (ROOT / ".github" / "workflows" / "build.yml").read_text(encoding="utf-8")
        self.assertLess(wf.index("doctrine/kit/tic.py guard --output site"), wf.index("pages deploy site"))


if __name__ == "__main__":
    unittest.main()
