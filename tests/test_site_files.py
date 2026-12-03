"""The site file count against the Cloudflare Pages limit: counted, warned past 15,000, failed at 20,000."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import site_files as sf  # noqa: E402


class SiteFiles(unittest.TestCase):
    def test_counts_all_files_and_place_files(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "data" / "history" / "place" / "IR").mkdir(parents=True)
            (d / "index.html").write_text("x", encoding="utf-8")
            (d / "data" / "history" / "manifest.json").write_text("{}", encoding="utf-8")
            for w in ("2026-11-16", "2026-11-23"):
                (d / "data" / "history" / "place" / "IR" / f"{w}.json").write_text("{}", encoding="utf-8")
            c = sf.count(d)
            self.assertEqual((c["files"], c["place_files"]), (4, 2))

    def test_thresholds(self):
        self.assertEqual((sf.LIMIT, sf.WARN_AT), (20_000, 15_000))
        ok = {"files": 14_999, "place_files": 1, "limit": sf.LIMIT, "warn_at": sf.WARN_AT}
        code, msg = sf.verdict(ok)
        self.assertEqual(code, 0)
        self.assertNotIn("::", msg)
        code, msg = sf.verdict(dict(ok, files=15_000))
        self.assertEqual(code, 0)
        self.assertTrue(msg.startswith("::warning::"))
        code, msg = sf.verdict(dict(ok, files=20_000))
        self.assertEqual(code, 1)
        self.assertTrue(msg.startswith("::error::"))

    def test_the_checked_in_site_is_under_the_warning(self):
        c = sf.count(ROOT / "site")
        self.assertLess(c["files"], sf.WARN_AT)

    def test_runs_before_the_deploy(self):
        wf = (ROOT / ".github" / "workflows" / "build.yml").read_text(encoding="utf-8")
        self.assertIn("python tools/site_files.py site", wf)
        self.assertLess(wf.index("python tools/site_files.py site"), wf.index("pages deploy site"))


if __name__ == "__main__":
    unittest.main()
