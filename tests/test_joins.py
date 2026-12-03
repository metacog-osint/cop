"""The named-join register and its runner: python tests/test_joins.py

Parity: the four-signal join and outage triage, run by id from config/joins.json, give the same documents on the
fixtures as they did before the register (tests/fixtures/joins_parity/, recorded from the joins' own modules). An
intended change to a join's output is recorded again with `python tests/test_joins.py --record`, and the diff is
reviewed like any other change.
"""

import contextlib
import gzip
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import joins  # noqa: E402
import meet  # noqa: E402
import snapshot as snap  # noqa: E402
import triage as tri  # noqa: E402

FIX = ROOT / "tests" / "fixtures"
PARITY = FIX / "joins_parity"
NOW = "2026-10-31T20:30:00Z"
PARITY_JOINS = ("three-signal", "outage-triage")


def digest(doc):
    return hashlib.sha256(json.dumps(doc, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def outputs(tmp, run):
    """{join id: (public document, full document)} on the fixture snapshot, each join run by run(id, argv)."""
    tmp = Path(tmp)
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        assert snap.main(["--fixtures", str(FIX), "--out", str(tmp / "site"), "--ended-out", str(tmp / "ended"),
                          "--now", NOW]) == 0
        out = {}
        for jid in PARITY_JOINS:
            e = joins.entry(jid)
            assert run(jid, ["--snapshot", str(tmp / "site" / "today.geojson"), "--out", str(tmp / "out" / jid),
                             "--publish", str(tmp / "pub")]) == 0
            public = json.loads((tmp / "pub" / e["public_name"]).read_text(encoding="utf-8"))
            full = json.loads((tmp / "out" / jid / "latest.json").read_text(encoding="utf-8"))
            out[jid] = (public, full)
    return out


def record():
    """Write the parity files from the joins' own modules (not the runner)."""
    PARITY.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        docs = outputs(tmp, lambda jid, argv: joins.module(jid).main(argv))
    for jid, (public, full) in docs.items():
        with gzip.open(PARITY / f"{jid}.public.json.gz", "wt", encoding="utf-8", newline="\n") as fh:
            json.dump(public, fh, ensure_ascii=False, indent=1, sort_keys=True)
        (PARITY / f"{jid}.full.sha256").write_text(digest(full) + "\n", encoding="utf-8", newline="\n")
        print(f"recorded {jid}")


class Register(unittest.TestCase):
    def test_register_is_well_formed(self):
        self.assertEqual(joins.problems(), [])

    def test_every_module_states_what_the_register_says(self):
        self.assertEqual(joins.disagreements(), [])

    def test_published_switches_are_the_gate_switches(self):
        for e in joins.entries():
            self.assertIs(joins.module(e["id"]).JOIN["published"], e["published"], e["id"])

    def test_undertow_joins_stay_unpublished(self):
        for jid in ("undertow-sanctions", "undertow-elections"):
            self.assertIs(joins.entry(jid)["published"], False)

    def test_problems_are_found(self):
        doc = json.loads(joins.REGISTER.read_text(encoding="utf-8"))
        bad = doc["joins"][0]
        bad["place_key"] = "planet"
        bad["needs"] = "most"
        bad["window_hours"] = -1
        bad["rules"]["weather"]["input"] = "orbit"
        bad["inputs"] = bad["inputs"] + ["nobody"]
        found = " ".join(joins.problems(doc))
        for word in ("place_key", "needs", "window_hours", "orbit", "nobody"):
            self.assertIn(word, found)

    def test_a_module_that_drifts_is_named(self):
        import three_signal as ts
        old = ts.JOIN
        try:
            ts.JOIN = dict(old, version="9.9")
            self.assertEqual(joins.disagreements(), ["three-signal: three_signal.JOIN differs from the register"])
        finally:
            ts.JOIN = old

    def test_the_runner_does_not_bypass_the_gate(self):
        # A join whose switch is off is refused inside site/ when run by id, as when run directly.
        with self.assertRaises(SystemExit):
            gate.write(joins.join_block("undertow-sanctions"), {"items": []}, ROOT / "site" / "data", ["x.json"])

    def test_mcp_tools_named_in_the_register(self):
        tools = {e["mcp"]["tool"] for e in joins.entries() if e.get("mcp")}
        self.assertEqual(tools, {"three_signal", "outage_triage"})
        server = (ROOT / "mcp" / "server.js").read_text(encoding="utf-8")
        self.assertIn('"named_join"', server)
        tools_js = (ROOT / "mcp" / "tools.js").read_text(encoding="utf-8")
        for e in joins.entries():
            self.assertIn(f'"{e["id"]}"', tools_js, e["id"])


class Places(unittest.TestCase):
    def test_country_places_come_from_the_shared_matcher(self):
        p = {"countries": ["IR", "AE"]}
        self.assertEqual(sorted(tri.place_countries(p)), meet.places_of(p, "country"))
        self.assertEqual(tri.place_countries({"countries": ["IR"], "place_basis": "named"}), [])


class Parity(unittest.TestCase):
    def test_outputs_unchanged_on_the_fixtures(self):
        with tempfile.TemporaryDirectory() as tmp:
            docs = outputs(tmp, joins.run)
        for jid, (public, full) in docs.items():
            with gzip.open(PARITY / f"{jid}.public.json.gz", "rt", encoding="utf-8") as fh:
                self.assertEqual(public, json.load(fh), f"{jid}: the public document changed")
            want = (PARITY / f"{jid}.full.sha256").read_text(encoding="utf-8").strip()
            self.assertEqual(digest(full), want, f"{jid}: the full document changed")


if __name__ == "__main__":
    if "--record" in sys.argv:
        record()
        sys.exit(0)
    unittest.main()
