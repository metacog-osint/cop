"""The page view counter: one on every page COP counts, and a Content-Security-Policy that lets it load and report.
"spa" is false: with it on, each move to another #section of a page counts as another page view.
Three pages are not counted. The interests page is served with a policy that lets it reach this site only, because a
reader loads a file of their own there. The embed card shows inside other sites' pages, so its loads are not visits.
The page on connecting an assistant loads no scripts at all."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import brief  # noqa: E402
import direction_month  # noqa: E402

SITE = ROOT / "site"
NOT_COUNTED = ("interests.html", "embed/index.html", "assistant.html")
TAG = re.compile(r'<script type="module" src="https://static\.cloudflareinsights\.com/beacon\.min\.js" '
                 r"data-cf-beacon='\{\"token\": \"[0-9a-f]{32}\", \"spa\": false\}'></script>\s*</body>")
HOSTS = ("https://static.cloudflareinsights.com", "https://cloudflareinsights.com")


class PageCounter(unittest.TestCase):
    def test_every_counted_page_carries_one_counter(self):
        pages = {p: (SITE / p).read_text(encoding="utf-8")
                 for p in ("index.html", "404.html", "fragility.html", "place.html", "refresh.html",
                           "scoring.html")}
        pages["a brief"], pages["a month of directions"] = brief.FOOT, direction_month.FOOT
        for name, html in pages.items():
            with self.subTest(page=name):
                self.assertEqual(html.count("cloudflareinsights.com/beacon"), 1)
                self.assertRegex(html, TAG)

    def test_the_other_pages_carry_none_and_their_policies_name_no_counter(self):
        for name in NOT_COUNTED:
            self.assertNotIn("cloudflareinsights", (SITE / name).read_text(encoding="utf-8"), name)
        rules = re.split(r"\n(?=/)", (SITE / "_headers").read_text(encoding="utf-8"))
        for rule in rules[1:]:
            self.assertNotIn("cloudflareinsights", rule, rule.split("\n")[0])

    def test_the_site_policy_allows_the_counter_and_no_other_outside_script(self):
        rule = re.split(r"\n(?=/)", (SITE / "_headers").read_text(encoding="utf-8"))[0]
        self.assertEqual(re.search(r"script-src ([^;]*);", rule).group(1).split(), ["'self'", HOSTS[0]])
        self.assertIn(HOSTS[1], re.search(r"connect-src ([^;]*);", rule).group(1).split())


if __name__ == "__main__":
    unittest.main()
