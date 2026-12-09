"""The page's copy of the kit's framework vocab (site/vendor/vocab/) matches the kit (doctrine/kit/vocab/)."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = ("frameworks.json", "infrastructure.json")


class VendorVocab(unittest.TestCase):
    def test_matches_the_kit(self):
        for name in FILES:
            kit = (ROOT / "doctrine" / "kit" / "vocab" / name).read_bytes().replace(b"\r\n", b"\n")
            site = (ROOT / "site" / "vendor" / "vocab" / name).read_bytes().replace(b"\r\n", b"\n")
            self.assertEqual(site, kit, f"site/vendor/vocab/{name} differs from the kit: copy it again")


if __name__ == "__main__":
    unittest.main()
