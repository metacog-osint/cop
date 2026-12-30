"""The shared space weather line on the main page: vendored files, element, load order and CSP origin."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"


class SwxLine(unittest.TestCase):
    def test_shared_files_are_vendored_with_their_version_lines(self):
        js = (SITE / "shared" / "tic-swx.js").read_text(encoding="utf-8")
        css = (SITE / "shared" / "tic-swx.css").read_text(encoding="utf-8")
        self.assertRegex(js, r"^/\*! tic-swx\.js v\d+\.\d+")
        self.assertRegex(css, r"^/\*! tic-swx\.css v\d+\.\d+")
        self.assertNotIn("\r", js, "copied from the hub's committed blob, LF")

    def test_main_page_carries_the_line_after_tic_time(self):
        html = (SITE / "index.html").read_text(encoding="utf-8")
        self.assertIn("data-tic-swx hidden", html)
        self.assertNotIn('data-link="off"', html, "the link to Noisefloor stays on")
        self.assertIn('href="shared/tic-swx.css"', html)
        self.assertLess(html.index('src="shared/tic-time.js"'), html.index('src="shared/tic-swx.js"'))
        bar = html.split('<header class="bar">')[1].split("</header>")[0]
        self.assertNotIn("data-tic-swx", bar, "the header strip keeps its width for the build time")
        fold = html.split('id="swx-fold"')[1].split("</details>")[0]
        self.assertIn("data-tic-swx", fold, "in the panel's own space weather row")
        self.assertIn('id="swx"', fold)

    def test_csp_allows_noisefloor_for_the_main_page_only(self):
        headers = (SITE / "_headers").read_text(encoding="utf-8")
        first = re.search(r"Content-Security-Policy: (.*)", headers).group(1)
        self.assertRegex(first, r"connect-src [^;]*https://noisefloor\.theintelligence\.company")


if __name__ == "__main__":
    unittest.main()
