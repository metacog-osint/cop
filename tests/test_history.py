"""History across programs: keys, churn, comparability marks, places, closed days only, and sources left untouched."""
import gzip
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import gate  # noqa: E402
import history as h  # noqa: E402


def feat(id_, program, countries, tier="routine", subject=None, mv=None, measures=None, lonlat=(51.4, 35.7)):
    p = {"id": id_, "program": program, "cop_program": program, "title": f"{id_} title", "tier": tier,
         "kind": "observation", "countries": countries, "method_version": mv or f"{program}-1.0 (details)",
         "data_as_of": "2026-11-20T00:00:00Z", "cop_strength": 2.5, "cop_strength_text": "2.5 times usual"}
    if subject:
        p["subject_id"] = subject
    if measures is not None:
        p["measures"] = measures
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": list(lonlat)}, "properties": p}


def snap(day, features, read=("cordon", "context", "watchfloor")):
    return {"generated_at": f"{day}T23:00:00Z", "features": features,
            "cop_programs": {k: {"state": "fresh"} for k in read}}


def line(at, change, id_, program, subject=None, backfill=None, countries=("IR",)):
    ln = {"format": "tic-history/1", "at": at, "change": change, "id": id_, "program": program, "lane": program,
          "item": {"type": "Feature", "geometry": None,
                   "properties": {"id": id_, "program": program, "tier": "routine", "title": id_,
                                  "countries": list(countries), "method_version": f"{program}-1.0"}}}
    if subject:
        ln["subject_id"] = subject
    if backfill:
        ln["backfill"] = backfill
    return ln


def write_gz(path, obj=None, lines=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        if lines is not None:
            fh.write("".join(json.dumps(x) + "\n" for x in lines))
        else:
            json.dump(obj, fh)


def digest(folder):
    return {str(p.relative_to(folder)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(Path(folder).rglob("*")) if p.is_file()}


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.archive, self.ledger, self.logs = t / "snap", t / "ledger", t / "logs"
        self.out = t / "out"
        for day in ("2026-11-16", "2026-11-17", "2026-11-18"):
            feats = [feat("cordon:alert:ir-1", "cordon", ["IR"], subject="cordon:alert:ir"),
                     feat(f"context:{day}_0000Z:Z11", "context", [], measures={} if day == "2026-11-16" else
                          {"volume_12h": 5}, subject="context:zone:11_Iran_Red_Sea"),
                     feat(f"watchfloor:{day}:11_Iran_Red_Sea", "watchfloor", ["IR", "IQ"],
                          measures={"zone_scope": "a" if day < "2026-11-18" else "b"})]
            write_gz(self.archive / f"{day}.geojson.gz", snap(day, feats))
        write_gz(self.archive / "2026-11-18T06Z.snap.json.gz", snap("2026-11-18", []))    # a slot copy: not read
        write_gz(self.ledger / "2026-11-17.jsonl.gz", lines=[
            line("2026-11-17T02:20:00Z", "ended", "vigil:claim:2026-11-16:x", "vigil", backfill="daily archive"),
            line("2026-11-17T02:20:00Z", "new", "vigil:claim:2026-11-17:x", "vigil", backfill="daily archive"),
            line("2026-11-17T04:20:00Z", "new", "cordon:alert:ir-1", "cordon", subject="cordon:alert:ir")])
        write_gz(self.logs / "elements" / "log" / "2026" / "11" / "17.jsonl.gz",
                 lines=[line("2026-11-17T03:00:00Z", "new", "elements:usgs:1", "elements")])
        self.before = {**digest(self.archive), **digest(self.ledger), **digest(self.logs)}
        self.doc = h.build(self.archive, self.out, self.ledger, self.logs, now="2026-11-19T00:30:00Z")

    def tearDown(self):
        self.tmp.cleanup()

    def test_sources_are_untouched(self):
        self.assertEqual({**digest(self.archive), **digest(self.ledger), **digest(self.logs)}, self.before)

    def test_keys_and_counts(self):
        self.assertEqual(self.doc["days"], 3)
        self.assertEqual(self.doc["keys"], ["date", "country", "zones", "subject_id"])
        # cordon 1 row a day, context 1 (no country), watchfloor 2 (IR, IQ): 4 a day
        self.assertEqual(self.doc["rows"]["readings"], 12)
        self.assertEqual(self.doc["programs"]["cordon"]["days_read"], 3)

    def test_subject_basis_derived_when_missing(self):
        self.assertEqual(h.subject_of({}, "vigil:claim:2026-11-16:x"), ("vigil:claim:x", "derived"))
        self.assertEqual(h.subject_of({"subject_id": "s"}, "x"), ("s", "feed"))
        self.assertEqual(self.doc["programs"]["watchfloor"]["subject_id_from_feed"], 0.0)

    def test_churn_is_marked_not_dropped(self):
        self.assertEqual(self.doc["rows"]["churn_events"], 2)
        self.assertEqual(self.doc["programs"]["vigil"]["churn_events"], 2)
        self.assertEqual(self.doc["programs"]["cordon"]["churn_events"], 0)

    def test_breaks_and_scope_marked(self):
        notes = self.doc["programs"]
        self.assertTrue(any("Iran zone" in n for n in notes["watchfloor"]["notes"]))
        self.assertTrue(any("window fix" in n for n in notes["context"]["notes"]))
        self.assertTrue(any("one snapshot a day" in n for n in notes["vigil"]["notes"]))
        self.assertEqual(notes["cordon"]["notes"], [])

    def test_method_versions_listed(self):
        mv = self.doc["programs"]["cordon"]["method_versions"]
        self.assertEqual(mv, [{"version": "cordon-1.0", "from": "2026-11-16", "to": "2026-11-18"}])

    def test_place_files_and_zones(self):
        ir = json.loads((self.out / "place" / "IR" / "2026-11-16.json").read_text(encoding="utf-8"))
        runs = [dict(zip(ir["runs"]["cols"], r)) for r in ir["runs"]["rows"]]
        cordon = [r for r in runs if r["program"] == "cordon"]
        self.assertEqual(len(cordon), 1)                       # three days, one unchanged reading: one run
        self.assertEqual((cordon[0]["from"], cordon[0]["to"], cordon[0]["days"]), ("2026-11-16", "2026-11-18", 3))
        evs = [dict(zip(ir["events"]["cols"], r)) for r in ir["events"]["rows"]]
        self.assertEqual({e["source"] for e in evs}, {"cop-ledger", "program-log:elements"})
        # the context item names no country, but its subject names the Iran zone's press zone
        iran = json.loads((self.out / "place" / "iran-red-sea" / "2026-11-16.json").read_text(encoding="utf-8"))
        self.assertIn("context", {r[0] for r in iran["runs"]["rows"]})
        gulf = json.loads((self.out / "areas" / "gulf.json").read_text(encoding="utf-8"))
        self.assertEqual(gulf["days"], ["2026-11-16", "2026-11-17", "2026-11-18"])
        self.assertEqual(gulf["changes"]["cols"], h.CHANGE_COLS)

    def test_before_keeps_closed_days_only(self):
        doc = h.build(self.archive, Path(self.tmp.name) / "o2", self.ledger, self.logs, before="2026-11-18")
        self.assertEqual(doc["last_day"], "2026-11-17")

    def test_published_through_the_gate(self):
        self.assertTrue(self.doc["gate"]["may_publish"])
        self.assertEqual(gate.check([self.out]), [])
        self.assertEqual(set(self.doc["join"]["inputs"]), gate.programs() - gate.READ_NOT_DRAWN)

    def test_one_change_in_both_logs_counts_once(self):
        """COP's ledger records a change again, minutes later, that the program's own log already holds. From the log's
        first line the program's events come from its own log only; the ledger still covers the time before it."""
        t = Path(self.tmp.name) / "twice"
        write_gz(t / "ledger" / "2026-11-16.jsonl.gz", lines=[
            line("2026-11-16T09:00:00Z", "new", "elements:usgs:0", "elements", countries=("UA",))])
        write_gz(t / "ledger" / "2026-11-17.jsonl.gz", lines=[
            line("2026-11-17T08:20:00Z", "new", "elements:usgs:2", "elements", countries=("UA",)),
            line("2026-11-17T16:41:23Z", "new", "elements:usgs:1", "elements", countries=("UA",)),
            line("2026-11-17T16:41:23Z", "new", "cordon:alert:ua-1", "cordon", countries=("UA",))])
        write_gz(t / "logs" / "elements" / "log" / "2026" / "11" / "17.jsonl.gz", lines=[
            line("2026-11-17T16:30:23Z", "new", "elements:usgs:1", "elements", countries=("UA",))])
        doc = h.build(self.archive, t / "out", t / "ledger", t / "logs", now="2026-11-19T00:30:00Z")
        ua = json.loads((t / "out" / "place" / "UA" / "2026-11-16.json").read_text(encoding="utf-8"))
        evs = [dict(zip(ua["events"]["cols"], r)) for r in ua["events"]["rows"]]
        usgs1 = [e for e in evs if e["item_id"] == "elements:usgs:1"]
        self.assertEqual([(e["at"], e["source"]) for e in usgs1], [("2026-11-17T16:30:23Z", "program-log:elements")])
        self.assertEqual([e["source"] for e in evs if e["item_id"] == "elements:usgs:0"], ["cop-ledger"],
                         "a day before the program's log began still comes from COP's ledger")
        self.assertEqual([(e["at"], e["source"]) for e in evs if e["item_id"] == "elements:usgs:2"],
                         [("2026-11-17T08:20:00Z", "cop-ledger")],
                         "the log began at 16:30 that day: the ledger's line from 08:20 is in no log, so it is kept")
        self.assertEqual([e["source"] for e in evs if e["program"] == "cordon"], ["cop-ledger"], "no own log: ledger")
        self.assertEqual(doc["programs"]["elements"]["events"], 3)
        self.assertEqual(doc["programs"]["elements"]["events_from"],
                         "its own log from 2026-11-17T16:30:23Z, COP's ledger before that")
        self.assertEqual(doc["programs"]["cordon"]["events_from"], "COP's ledger")

    def test_an_edited_line_is_not_an_event(self):
        """Kit 0.6.20's edited lines carry only the changed fields, not the item: the history set skips them."""
        t = Path(self.tmp.name) / "edited"
        write_gz(t / "ledger" / "2026-11-17.jsonl.gz", lines=[])
        edited = {"format": "tic-history/1", "at": "2026-11-17T18:30:23Z", "change": "edited", "id": "elements:usgs:1",
                  "program": "elements", "lane": "elements", "was_hash": "a" * 16, "hash": "b" * 16,
                  "fields": {"title": "M5.1"}}
        write_gz(t / "logs" / "elements" / "log" / "2026" / "11" / "17.jsonl.gz", lines=[
            line("2026-11-17T16:30:23Z", "new", "elements:usgs:1", "elements", countries=("UA",)), edited])
        doc = h.build(self.archive, t / "out", t / "ledger", t / "logs", now="2026-11-19T00:30:00Z")
        ua = json.loads((t / "out" / "place" / "UA" / "2026-11-16.json").read_text(encoding="utf-8"))
        evs = [dict(zip(ua["events"]["cols"], r)) for r in ua["events"]["rows"]]
        self.assertEqual([e["change"] for e in evs if e["item_id"] == "elements:usgs:1"], ["new"])
        self.assertEqual(doc["programs"]["elements"]["events"], 1)

    def test_no_ledger_line_before_a_log_began_is_dropped(self):
        """The stored history: Blackout's log began 22:16Z on 18 Nov, Headwind's 19:31Z on 15 Nov and Vis's 23:33Z on
        23 Nov, after COP's ledger had logged 32, 8 and 64 of their changes earlier those days. Each is kept; a ledger
        line at or after the log's first line is the log's own change again and is left out."""
        rows = [{"program": p, "at": at, "date": at[:10]} for p, at in (
            ("blackout", "2026-11-18T02:20:49Z"), ("blackout", "2026-11-18T22:20:48Z"),
            ("headwind", "2026-11-15T10:20:36Z"), ("headwind", "2026-11-15T19:33:39Z"),
            ("vis", "2026-11-23T10:20:49Z"), ("vis", "2026-11-24T00:20:00Z"),
            ("cordon", "2026-11-18T02:20:49Z"))]
        log_from = {"blackout": "2026-11-18T22:16:14Z", "headwind": "2026-11-15T19:31:44Z",
                    "vis": "2026-11-23T23:33:30Z"}
        kept = [(r["program"], r["at"]) for r in h.ledger_events(rows, log_from)]
        self.assertEqual(kept, [("blackout", "2026-11-18T02:20:49Z"), ("headwind", "2026-11-15T10:20:36Z"),
                                ("vis", "2026-11-23T10:20:49Z"), ("cordon", "2026-11-18T02:20:49Z")])
        self.assertEqual(h.log_start([{"at": "2026-11-18T22:16:14Z"}, {"at": "2026-11-18T23:00:00+00:00"}],
                                     ["2026-11-18"]), "2026-11-18T22:16:14Z")
        self.assertEqual(h.log_start([{"at": None}], ["2026-11-19", "2026-11-18"]), "2026-11-18T00:00:00Z",
                         "no times: the start of the first day file")
        self.assertEqual(h.ledger_events([{"program": "vis", "at": None, "date": "2026-11-23"}], log_from),
                         [{"program": "vis", "at": None, "date": "2026-11-23"}], "a line with no time is kept")

    def test_a_worldwide_problem_holds_only_its_own_layers(self):
        """Internet shutdowns is worldwide with one layer, outages: it holds Blackout's outages and nothing else."""
        areas = h.load_areas()
        out = h.zones_of("blackout:radar-outage:1755", "blackout:radar-outage:1755", ["MM"], [96.1, 19.7], areas)
        self.assertIn("shutdowns", out)
        for subject, countries, xy in (("cordon:alert:mm", ["MM"], [96.1, 19.7]),
                                       ("elements:usgs:9", ["JP"], [140.0, 36.0]),
                                       ("blackout:ooni:IR", ["IR"], [53.0, 32.0]),
                                       ("relief:RL-HAPI-1", ["UA"], [31.0, 49.0])):
            self.assertNotIn("shutdowns", h.zones_of(subject, subject, countries, xy, areas), subject)
        shut = json.loads((self.out / "areas" / "shutdowns.json").read_text(encoding="utf-8"))
        self.assertEqual(shut["layers"], {}, "the fixture's Cordon, Context and Watchfloor items are not shutdowns")
        self.assertFalse((self.out / "place" / "shutdowns").exists())

    def test_a_country_outage_is_placed_by_country_as_on_the_direction_board(self):
        """Blackout's country outages are placed by the countries they name, like direction in_area(..., "outages"):
        an outage for Iraq or Saudi Arabia counts for the Gulf even with its point outside the circle."""
        gulf = next(a for a in h.load_areas() if a["area"] == "gulf")
        import direction as dr
        for k, c, xy in (("blackout:radar-outage:1", "IQ", [43.7, 33.2]), ("blackout:netblocks:2", "SA", [45.1, 23.9])):
            r = {"c": [c], "xy": xy}
            self.assertTrue(dr.in_area(k, r, gulf, "outages"))
            self.assertIn("gulf", h.zones_of(k, k, [c], xy, [gulf]), k)
        # Not an outage: the circle still decides.
        self.assertNotIn("gulf", h.zones_of("noisefloor:event:x", "noisefloor:event:x", ["IQ"], [43.7, 33.2], [gulf]))

    def test_only_feed_logs_are_read(self):
        self.assertTrue(all(k.startswith("metacog-osint/") for k in h.json.loads(h.CONFIG.read_text())
                            ["program_logs"].values()))
        (self.logs / "elements" / "meteoalarm").mkdir(parents=True)
        files = [str(f) for _, f in h.log_files(self.logs / "elements" / "log")]
        self.assertTrue(all("meteoalarm" not in f for f in files))


class AreaChanges(unittest.TestCase):
    """The enter/leave log per area: only read days count, a stale copy moves nothing, the start is not a coming-in."""

    def row(self, day, subject, program="cordon", tier="routine", stale=False):
        return {"date": day, "program": program, "subject_id": subject, "item_id": f"{subject}:{day}", "tier": tier,
                "title": subject.upper(), "link": "https://example.org/x", "stale": stale}

    def changes(self, rows, read, keep=30):
        days = sorted({d for ds in read.values() for d in ds})
        doc = h.area_changes(rows, days, read, keep)
        return doc, [dict(zip(doc["cols"], r)) for r in doc["rows"]]

    def test_in_and_out_on_read_days(self):
        read = {"cordon": ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]}
        rows = [self.row("2026-11-01", "a"), self.row("2026-11-02", "a"),            # a is there from the start
                self.row("2026-11-02", "b"), self.row("2026-11-03", "b")]            # b comes in, then goes out
        doc, ch = self.changes(rows, read)
        got = {(c["date"], c["change"], c["subject_id"]) for c in ch}
        self.assertEqual(got, {("2026-11-03", "out", "a"), ("2026-11-02", "in", "b"), ("2026-11-04", "out", "b")})
        out_b = next(c for c in ch if c["subject_id"] == "b" and c["change"] == "out")
        self.assertEqual(out_b["item_id"], "b:2026-11-03", "an out row describes the item as last seen here")
        self.assertEqual([c["date"] for c in ch], sorted([c["date"] for c in ch], reverse=True), "newest first")

    def test_an_unread_day_and_a_stale_copy_move_nothing(self):
        read = {"cordon": ["2026-11-01", "2026-11-03", "2026-11-04"]}               # 2 Nov not read
        rows = [self.row("2026-11-01", "a"), self.row("2026-11-03", "a"),
                self.row("2026-11-04", "a", stale=True)]                           # last good copy only
        self.assertEqual(self.changes(rows, read)[1], [])

    def test_only_the_last_days_are_kept(self):
        days = [f"2026-11-{d:02d}" for d in range(1, 11)]
        read = {"cordon": days}
        rows = [self.row(d, "a") for d in days[1:3]] + [self.row(d, "b") for d in days[8:]]
        doc, ch = self.changes(rows, read, keep=5)
        self.assertEqual(doc["since"], "2026-11-06")
        self.assertEqual({(c["date"], c["subject_id"]) for c in ch}, {("2026-11-09", "b")})


if __name__ == "__main__":
    unittest.main()
