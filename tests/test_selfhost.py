"""Self-host recipe: the steps match the build's tools, the archive is optional, and downloads stay on GitHub."""
import io
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import selfhost as sh  # noqa: E402


class SelfHost(unittest.TestCase):
    def test_every_step_runs_a_tool_the_build_runs(self):
        build = (ROOT / ".github" / "workflows" / "build.yml").read_text(encoding="utf-8")
        for label, args, _, _ in sh.plan(True, True, True):
            self.assertTrue((ROOT / args[0]).is_file(), label)
            self.assertIn(f"python {args[0]}", build, f"{label}: the build runs the same tool")

    def test_feeds_only_leaves_out_the_archive_joins(self):
        labels = [s[0] for s in sh.plan(False, False, False)]
        for gone in ("triage base rates", "four-signal join", "memory", "direction of concern"):
            self.assertNotIn(gone, labels)
        self.assertEqual(labels[0], "snapshot of the program feeds")
        self.assertEqual(labels[-1], "join check")
        snap = sh.plan(False, False, False)[0]
        self.assertTrue(snap[3], "a failed snapshot stops the run")
        self.assertNotIn("--memory", snap[1])

    def test_months_cross_the_year(self):
        self.assertEqual(sh.months(datetime(2027, 1, 3, tzinfo=timezone.utc)), ["2026-12", "2027-01"])

    def test_only_matching_github_assets_are_saved(self):
        assets = {"assets": [
            {"name": "2026-12-01.geojson.gz", "browser_download_url": "https://github.com/x/y/releases/download/t/a"},
            {"name": "notes.txt", "browser_download_url": "https://github.com/x/y/releases/download/t/b"},
            {"name": "2026-12-02.geojson.gz", "browser_download_url": "https://example.org/elsewhere"},
            {"name": "../2026-12-03.geojson.gz", "browser_download_url": "https://github.com/x/y/releases/download/t/c"}]}
        opened = []

        def opener(req, timeout):
            opened.append(req.full_url)
            return io.BytesIO(b"data")
        with tempfile.TemporaryDirectory() as d:
            saved = sh.download("t", ["*.geojson.gz"], Path(d), fetch=lambda url: assets, opener=opener)
            self.assertEqual(saved, ["2026-12-01.geojson.gz"])
            self.assertEqual((Path(d) / saved[0]).read_bytes(), b"data")
        self.assertEqual(len(opened), 1)

    def test_a_missing_release_leaves_its_steps_out(self):
        def fail(url):
            raise OSError("404")
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(sh.download("nope", ["*"], Path(d), fetch=fail), [])

    def test_the_readme_gives_the_command(self):
        self.assertIn("python tools/selfhost.py", (ROOT / "README.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
