"""data/sources.json: python tests/test_source_catalog.py"""
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import source_catalog as sc  # noqa: E402

NOW = datetime(2026, 12, 17, 14, 0, tzinfo=timezone.utc)
REG = {"gdacs": {"name": "GDACS", "licence": "CC BY 4.0", "commercial_ok": True, "basis": "x"},
       "usembassy-*": {"name": "US embassy notices", "licence": "US public domain", "commercial_ok": True, "basis": "y"}}


def feat(prog, *srcs):
    return {"properties": {"cop_program": prog, "sources": list(srcs)}}


class Catalog(unittest.TestCase):
    def setUp(self):
        self.doc = sc.catalog([
            feat("elements", {"id": "gdacs", "publisher": "GDACS"}),
            feat("relief", {"id": "gdacs", "publisher": "GDACS"}),
            feat("cordon", {"id": "usembassy-cy", "publisher": "US Embassy Nicosia"}),
            feat("orbit", {"id": "cdse-stac", "publisher": "Copernicus Data Space", "licence": "CC BY 4.0"}),
            {"properties": {"cop_program": "x", "sources": ["bad", {"id": 5}]}},
        ], REG, NOW)
        self.by = {s["id"]: s for s in self.doc["sources"]}

    def test_join(self):
        self.assertEqual(self.by["gdacs"]["programs"], ["elements", "relief"])
        self.assertEqual(self.by["gdacs"]["name"], "GDACS")

    def test_prefix_key(self):
        self.assertEqual(self.by["usembassy-cy"]["name"], "US embassy notices")

    def test_unregistered_uses_feed_words(self):
        self.assertEqual(self.by["cdse-stac"]["name"], "Copernicus Data Space")
        self.assertEqual(self.by["cdse-stac"]["licence"], "CC BY 4.0")

    def test_no_commercial_fields_and_header(self):
        text = json.dumps(self.doc)
        self.assertNotIn("commercial_ok", text)
        self.assertNotIn("basis", text)
        self.assertEqual(self.doc["generated_at"], "2026-12-17T14:00:00Z")
        self.assertEqual(self.doc["count"], 3)


if __name__ == "__main__":
    unittest.main()
