"""Offline tests for the MCP server's data files (tools/agent_index.py). Run as a plain script:
python tests/test_agent_index.py"""

import importlib.util
import io
import copy
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIX = ROOT / "tests" / "fixtures"
spec = importlib.util.spec_from_file_location("agent_index", ROOT / "tools" / "agent_index.py")
ai = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ai)
snap = ai.snap

NOW = datetime(2026, 11, 6, 15, 0, tzinfo=timezone.utc)
IDS = [p["id"] for p in snap.CONFIG["programs"]]


def bus():
    feeds, reps = {}, {}
    for pid in IDS:
        feeds[pid], reps[pid] = snap.read_local(FIX / f"{pid}.geojson")
    today, _picks, health, _countries = snap.build(feeds, reps, None, NOW)
    return today, health


def verdict_docs():
    return {part: json.loads((FIX / "verdict" / name).read_text(encoding="utf-8"))
            for part, name in ai.VERDICT_FILES.items()}


class AgentIndex(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.today, cls.health = bus()
        cls.index, cls.shards = ai.build_index(cls.today, NOW)

    def test_every_item_once_in_the_index_and_once_in_its_shard(self):
        ids = [f["properties"]["id"] for f in self.today["features"]]
        rows = self.index["rows"]
        col = self.index["fields"].index
        self.assertEqual([r[col("id")] for r in rows], ids)
        in_shards = [i for s in self.shards for i in s["items"]]
        self.assertEqual(sorted(in_shards), sorted(ids))
        for r in rows:
            self.assertIn(r[col("id")], self.shards[r[col("shard")]]["items"])

    def test_an_item_with_only_a_visual_url_still_has_a_link(self):
        feature = {"geometry": None, "properties": {"id": "x:1", "visual": {"url": "https://example.org/v"}}}
        self.assertEqual(ai.row(feature, 0)["link"], "https://example.org/v")
        feature["properties"]["link"] = "https://example.org/l"
        self.assertEqual(ai.row(feature, 0)["link"], "https://example.org/l")
        self.assertIsNone(ai.row({"geometry": None, "properties": {"id": "x:2"}}, 0)["link"])

    def test_a_cordon_notice_without_a_link_gets_its_source_page(self):
        p = {"id": "cordon:navwarn:1", "program": "cordon", "sources": [{"url": "https://example.org/s"}]}
        self.assertEqual(ai.row({"geometry": None, "properties": p}, 0)["link"], "https://example.org/s")
        p["program"] = "noisefloor"
        self.assertIsNone(ai.row({"geometry": None, "properties": p}, 0)["link"])

    def test_a_volcano_alert_carries_the_date_its_level_changed(self):
        """The date of the latest notice is not the date of the raise: Great Sitkin was raised in July 2021."""
        p = {"id": "elements:usgs-volcano:311120", "program": "elements", "data_as_of": "2026-12-25T19:49:56Z",
             "measures": {"change": "raised", "changed_at": "2021-07-23T22:25:55Z"}}
        r = ai.row({"properties": p}, 0)
        self.assertEqual((r["data_as_of"], r["level_changed_at"]), ("2026-12-25T19:49:56Z", "2021-07-23T22:25:55Z"))
        for other in (p | {"id": "cordon:cdc:x"}, p | {"measures": None}, p | {"measures": {"changed_at": "July"}}):
            self.assertIsNone(ai.row({"properties": other}, 0)["level_changed_at"])

    def test_a_notice_says_what_changed(self):
        """Read from the state before it, since last_change is "new" for advice that has stood for years."""
        def change(id_, measures, last_change="new", tier="routine", at="2026-12-28T12:00:00Z"):
            r = ai.row({"properties": {"id": id_, "program": "cordon", "tier": tier, "data_as_of": at, "last_change": last_change,
                                       "last_change_at": "2026-12-28T11:10:48Z", "measures": measures}}, 0)
            return r["change"], r["changed_at"]
        at, day = {"changed_at": "2026-12-18T13:10:40Z"}, "2026-12-28T12:00:00Z"
        self.assertEqual(change("cordon:netherlands:XX", at | {"from_advice": "Orange: travel only if essential", "new": True}, "raised"),
                         ("raised from Orange: travel only if essential", at["changed_at"]))
        self.assertEqual(change("cordon:advisory:XX", at | {"from_level": 3}, "lowered")[0], "lowered from Level 3")
        self.assertEqual(change("cordon:cdc:x", at | {"from_level": 1, "change": "level"}, "raised")[0], "raised from Level 1")
        self.assertEqual(change("cordon:fcdo:x", at | {"from_advice": "advises against all travel to parts"}, "changed")[0],
                         "changed from advises against all travel to parts")
        self.assertEqual(change("cordon:cdc:x", at | {"from_level": None, "change": "new"}), ("new notice", at["changed_at"]))
        self.assertEqual(change("cordon:canada:XX", {"regional_changed_at": at["changed_at"], "from_regional": True}, "changed"),
                         ("advice for parts of the country changed", at["changed_at"]))
        self.assertEqual(change("cordon:fcdo:x", {"new": True}, "changed"), ("text updated, no change of level on record", day))
        self.assertEqual(change("cordon:canada:XX", {"new": True}, tier="anomaly"), ("updated", day))
        self.assertEqual(change("cordon:faaprn:x", at | {"added": ["SFAR 1", "SFAR 2"], "removed": ["SFAR 3"]}, "changed")[0],
                         "added SFAR 1, SFAR 2; removed SFAR 3")
        self.assertEqual(change("cordon:czib:x", {"alert_reason": "new"}), ("new notice", "2026-12-28T11:10:48Z"))
        self.assertEqual(change("cordon:czib:x", {"alert_reason": "strengthened"}, "raised")[0], "strengthened")
        self.assertEqual(change("cordon:czib:x", {}, "changed")[0], "revised")
        self.assertEqual(change("cordon:alert:XX:1", {"type": "security"}), ("new notice", day))
        self.assertEqual(change("cordon:tfr:1", {"new": True}), ("new notice", day))
        self.assertEqual(change("cordon:tfr:1", {"new": True, "reissue_of": "6/0091", "enlarged": True})[0], "re-issue of 6/0091, enlarged")
        for id_, m in (("cordon:netherlands:XX", {"new": False}), ("cordon:safetravel:XX", {}), ("cordon:faaprn:x", {"new": True}),
                       ("cordon:czib:x", {}), ("cordon:tfr:1", {"new": False}), ("cordon:navwarn:1", {"new": True})):
            self.assertEqual(change(id_, m), (None, None), id_)
        self.assertEqual(ai.notice_change({"id": "elements:usgs-volcano:1", "program": "elements", "measures": at}), (None, None))

    def test_the_index_names_the_countries_with_no_aircraft_data(self):
        def summary(day, **c):
            return {"properties": {"id": f"noisefloor-summary-{day}", "coverage": {"day": day, **c}}}
        feats = [summary("2026-12-26", not_covered_countries=["PK"]),
                 summary("2026-12-27", not_covered_countries=["ET"], thin_countries=["UA"]), {"properties": None}]
        self.assertEqual(ai.gps_coverage(feats), {"day": "2026-12-27", "not_covered": ["ET"], "thin": ["UA"]})
        self.assertIsNone(ai.gps_coverage([{"properties": {"id": "noisefloor-event-1"}}]))
        self.assertIn("gps_coverage", self.index)

    def test_an_item_at_sea_names_the_countries_near_it(self):
        def row(id_, lon, lat, countries=()):
            return ai.row({"geometry": {"type": "Point", "coordinates": [lon, lat]},
                           "properties": {"id": id_, "countries": list(countries)}}, 0)
        hormuz = row("wake:ukmto:ukmto-275", 56.567, 26.3)
        self.assertEqual((hormuz["countries"], hormuz["near_countries"]), ([], ["AE", "IR", "OM"]))
        self.assertEqual(row("wake:ukmto:x", 56.567, 26.3, ["IR"])["near_countries"], [], "a named country is enough")
        self.assertEqual(row("wake:ukmto:x", -30.0, 0.0)["near_countries"], [], "nothing within 200 km in mid-Atlantic")
        # UKMTO report 248 of Dec 2026 reads "Northern Arabian Gulf" and is placed at 5.0 E, in Algeria.
        self.assertEqual(row("wake:ukmto:ukmto-248", 5.039, 28.25)["near_countries"], [])
        self.assertEqual(row("elements:x:1", 5.039, 28.25)["near_countries"], ["DZ"], "an item on land keeps its country")
        self.assertEqual(ai.near_countries([0, 0], [-20, -20, 20, 20]), [], "a wide box has no centre to measure from")
        self.assertEqual(ai.near_countries(None, None), [])

    def test_every_program_gives_its_site(self):
        for pid in IDS:
            self.assertTrue(str(self.index["programs"][pid]["site"]).startswith("https://"), pid)

    def test_shards_keep_every_field(self):
        by_id = {i: f for s in self.shards for i, f in s["items"].items()}
        for f in self.today["features"]:
            self.assertEqual(by_id[f["properties"]["id"]], f)

    def test_rows_match_the_columns(self):
        self.assertEqual(self.index["fields"], list(ai.FIELDS))
        for r in self.index["rows"]:
            self.assertEqual(len(r), len(ai.FIELDS))
        self.assertEqual(self.index["shards"], ai.SHARDS)
        self.assertEqual(len(self.shards), ai.SHARDS)

    def test_coded_columns_decode_to_the_items_own_values(self):
        codes = self.index["codes"]
        self.assertEqual(sorted(codes), sorted(ai.CODED))
        col = self.index["fields"].index
        for k in ai.CODED:
            self.assertEqual(len({json.dumps(v) for v in codes[k]}), len(codes[k]), k)  # each value once
            for r in self.index["rows"]:
                self.assertIsInstance(r[col(k)], int, k)
        feats = [f for f in self.today["features"] if f["properties"].get("id")]
        self.assertEqual(ai.decoded(self.index), [ai.row(f, n % ai.SHARDS) for n, f in enumerate(feats)])
        self.assertIn(False, codes["stale"])  # a boolean stays a boolean, not 0
        self.assertIn("anomaly", codes["tier"])

    def test_date_precision_is_a_coded_column(self):
        # kit 0.5.6: a date-only item says so; the index carries it so search_items can (16 Nov 2026)
        def item(i, prec):
            p = {"id": i, "cop_program": "undertow", "kind": "observation", "tier": "routine",
                 "data_as_of": "2026-06-01T00:00:00Z"}
            if prec:
                p["data_as_of_precision"] = prec
            return {"type": "Feature", "geometry": None, "properties": p}
        today = {"generated_at": "2026-11-16T00:00:00Z", "features": [item("a", "month"), item("b", None),
                                                                        item("c", "day"), item("d", "month")]}
        index, _ = ai.build_index(today, NOW)
        self.assertEqual(index["codes"]["data_as_of_precision"], ["month", None, "day"])
        self.assertEqual([r["data_as_of_precision"] for r in ai.decoded(index)], ["month", None, "day", "month"])

    def test_rows_stay_small(self):
        # The real 6 Nov bus made 278-290 KB for 956-996 items, about 300 bytes a row. A row that grows much past
        # that eats into the MCP server's CPU budget (see INDEX_WARN_BYTES in tools/agent_index.py).
        size = len(json.dumps(self.index, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        self.assertLess(size / len(self.index["rows"]), 330)

    def test_index_carries_the_bus_time_and_attribution(self):
        self.assertEqual(self.index["bus_generated_at"], self.today["generated_at"])
        for pid in IDS:
            self.assertTrue(self.index["programs"][pid]["attribution"], pid)

    def test_place(self):
        self.assertEqual(ai.place(None), (None, None))
        self.assertEqual(ai.place({"type": "Point", "coordinates": [10.12345, -2.5]}),
                         ([10.123, -2.5], [10.123, -2.5, 10.123, -2.5]))
        poly = {"type": "Polygon", "coordinates": [[[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]]]}
        self.assertEqual(ai.place(poly), ([2.0, 1.0], [0, 0, 4, 2]))
        self.assertEqual(ai.place({"type": "MultiPoint", "coordinates": [[1, 1], [3, 5]]}), ([2.0, 3.0], [1, 1, 3, 5]))
        gc = {"type": "GeometryCollection", "geometries": [{"type": "Point", "coordinates": [1, 1]},
                                                           {"type": "Point", "coordinates": [3, 3]}]}
        self.assertEqual(ai.place(gc), ([2.0, 2.0], [1, 1, 3, 3]))
        self.assertEqual(ai.place({"type": "Point", "coordinates": []}), (None, None))

    def test_a_point_has_no_separate_box(self):
        col = self.index["fields"].index
        pts = [r for r in self.index["rows"] if r[col("point")] and not r[col("bbox")]]
        self.assertTrue(pts)


class Programs(unittest.TestCase):
    def test_every_registry_program_in_order_with_health_for_cop_layers(self):
        today, health = bus()
        reg = snap.kittips.registry()
        doc = ai.build_programs(reg, health, today, NOW)
        self.assertEqual([p["id"] for p in doc["programs"]], [p["id"] for p in reg["programs"]])
        by = {p["id"]: p for p in doc["programs"]}
        for pid in IDS:
            self.assertIsNotNone(by[pid]["cop"], pid)
            self.assertIn(by[pid]["cop"]["state"], ("fresh", "late", "stale", "failed", "unknown"), pid)
        planned = [p for p in doc["programs"] if p["status"] == "planned"]
        self.assertTrue(planned)
        for p in planned:
            self.assertIsNone(p["cop"], p["id"])
        self.assertIsNone(doc["page_check"], "no site check given, none invented")
        self.assertTrue(all(p["page_check"] is None for p in doc["programs"]))

    def test_the_hub_site_check_is_carried_per_program_and_pages_outside_the_registry_only_in_the_summary(self):
        today, health = bus()
        reg = snap.kittips.registry()
        sc = {"contract": "tic-sitecheck/1", "finished_at": "2026-11-18T05:11:27.747Z", "results": [
            {"id": "hub", "url": "https://theintelligence.company/", "ok": False, "problems": ["HTTP 502"]},
            {"id": "cordon", "url": "https://cordon.theintelligence.company/", "ok": True, "problems": [],
             "failed_requests": ["404 https://cordon.theintelligence.company/favicon.ico"]},
            {"id": "elements", "url": "https://elements.theintelligence.company/", "ok": False,
             "problems": ["map did not draw", 7]}]}
        doc = ai.build_programs(reg, health, today, NOW, sc)
        self.assertEqual(doc["page_check"], {"source": ai.SITECHECK, "finished_at": "2026-11-18T05:11:27.747Z",
                                             "pages": 3, "passed": 1, "failed": ["hub", "elements"]})
        by = {p["id"]: p for p in doc["programs"]}
        self.assertEqual(by["cordon"]["page_check"], {"ok": True, "checked_at": "2026-11-18T05:11:27.747Z",
                                                      "url": "https://cordon.theintelligence.company/",
                                                      "problems": []})
        self.assertEqual(by["elements"]["page_check"]["problems"], ["map did not draw"])
        self.assertFalse(by["elements"]["page_check"]["ok"])
        self.assertIsNone(by["vigil"]["page_check"], "a page the run did not open")
        for bad in (None, {}, [], {"contract": "other/1", "results": sc["results"]}):
            self.assertIsNone(ai.build_programs(reg, health, today, NOW, bad)["page_check"], bad)
        self.assertEqual(doc["bus_generated_at"], today["generated_at"])


class LayerFreshness(unittest.TestCase):
    """Noisefloor's board.json freshness_layers: layers not ok are named; the program's own state is untouched."""
    BOARD = json.loads((FIX / "noisefloor_board_stale_layer.json").read_text(encoding="utf-8"))

    def test_a_stale_layer_is_named_with_its_newest_day(self):
        today, health = bus()
        reg = snap.kittips.registry()
        plain = {p["id"]: p for p in ai.build_programs(reg, health, today, NOW)["programs"]}
        doc = ai.build_programs(reg, health, today, NOW, None, None, self.BOARD)
        nf = {p["id"]: p for p in doc["programs"]}["noisefloor"]
        lf = nf["layer_freshness"]
        self.assertTrue(lf["read"])
        self.assertEqual(lf["layers"], 3)
        self.assertEqual(lf["not_ok"], [{"key": "events", "name": "Graded events", "state": "stale",
                                         "newest": "2026-12-17", "unit": "days", "allowed": 3, "age": 5}])
        self.assertEqual(nf["cop"], plain["noisefloor"]["cop"], "the feed's verdict is unchanged")
        self.assertNotIn("layer_freshness", {p["id"]: p for p in doc["programs"]}["vigil"])

    def test_an_unread_board_is_not_every_layer_fine(self):
        for bad in (None, {}, [], {"freshness_layers": "x"}):
            lf = ai.build_layers(bad)
            self.assertFalse(lf["read"], bad)
            self.assertEqual(lf["not_ok"], [])
            self.assertIn("not read", lf["why"])

    def test_main_reads_a_saved_board(self):
        with tempfile.TemporaryDirectory() as tmp:
            now = "2026-11-06T15:00:00Z"
            self.assertEqual(snap.main(["--fixtures", str(FIX), "--out", tmp, "--now", now]), 0)
            board = str(FIX / "noisefloor_board_stale_layer.json")
            self.assertEqual(ai.main(["--data", tmp, "--verdict", str(FIX / "verdict"), "--now", now,
                                      "--board", board]), 0)
            programs = json.loads((Path(tmp) / "agent" / "programs.json").read_text(encoding="utf-8"))
            nf = {p["id"]: p for p in programs["programs"]}["noisefloor"]
            self.assertEqual([r["key"] for r in nf["layer_freshness"]["not_ok"]], ["events"])


class SpaceWeather(unittest.TestCase):
    """programs.json carries the space weather status of the same build (tools/swx.py) for suite_status."""
    X = snap.swx_tool
    DOC = json.loads((FIX / "swx" / "current.json").read_text(encoding="utf-8"))
    AT = snap.utc("2026-12-10T20:30:00Z")
    OK = {"ok": True, "status": 200, "seconds": 0, "bytes": 1}

    def status(self, doc=None):
        return self.X.status(self.DOC if doc is None else doc, self.OK, self.AT)

    def test_a_current_status_is_carried_with_each_level_in_words(self):
        st = self.status()
        sw = ai.build_swx(st)
        self.assertEqual((sw["state"], sw["as_of"], sw["age_hours"]), ("current", "2026-12-10T20:10:00Z", 0.3))
        self.assertEqual(sw["max_age_hours"], self.X.CONFIG["max_age_hours"])
        for k in ("summary", "voice", "collected_by", "source"):
            self.assertEqual(sw[k], st[k], k)
        self.assertEqual([sw["scales"][s]["now"] for s in "GRS"], [0, 1, 0])
        self.assertEqual(sw["scales"]["G"]["text"], "below G1, the lowest level of NOAA's geomagnetic storm scale")
        self.assertEqual(sw["scales"]["R"]["text"], "R1 (minor) on NOAA's radio blackout scale")
        self.assertEqual(sw["scales"]["S"]["scale"], "solar radiation storm")
        self.assertEqual(sw["scales"]["G"]["forecast"], st["scales"]["G"]["forecast"])
        self.assertEqual(sw["advisories"], st["advisories"])
        self.assertEqual([a["centre"] for a in sw["advisories"]["in_force"]], ["ACFJ"])
        # quoted, never rewritten: each line is the text the file gives
        self.assertEqual(sw["effects"], {k: self.DOC["effects"][k]["text"] for k in ("gnss", "hf", "satcom", "spacecraft")})
        self.assertEqual(sw["credits"], st["credits"])
        self.assertNotIn("fetch", sw)

    def test_a_part_not_read_stays_not_read(self):
        doc = json.loads(json.dumps(self.DOC))
        doc["sources"][0]["stale"] = True                   # NOAA's products and the ICAO centres' advisories
        doc["sources"][1]["stale"] = True
        sw = ai.build_swx(self.status(doc))
        self.assertTrue(all(set(sw["scales"][s]) == {"unread"} for s in "GRS"))
        self.assertEqual(set(sw["advisories"]), {"unread"})
        self.assertEqual(sw["stale_sources"], ["icao-swx-advisories", "noaa-swpc"])

    def test_no_reading_carries_the_reason_and_no_levels(self):
        sw = ai.build_swx(self.X.status(None, {"ok": False, "error": "HTTPError: 404"}, self.AT))
        self.assertEqual(sw["state"], "none")
        self.assertIn("404", sw["why"])
        self.assertTrue(sw["summary"].startswith("No current space weather reading"))
        for k in ("scales", "advisories", "effects", "credits"):
            self.assertNotIn(k, sw)
        self.assertIsNone(sw["as_of"])
        self.assertIsNone(sw["age_hours"])

    def test_a_build_with_no_status_says_it_was_not_read(self):
        for missing in (None, {}, [], "x", {"state": "quiet"}):
            sw = ai.build_swx(missing)
            self.assertEqual((sw["state"], sw["why"]), ("none", ai.SWX_NOT_BUILT), missing)
            self.assertEqual(sw["summary"], f"No current space weather reading: {ai.SWX_NOT_BUILT}.")
            self.assertNotIn("scales", sw)
        today, health = bus()
        reg = snap.kittips.registry()
        self.assertEqual(ai.build_programs(reg, health, today, NOW)["space_weather"]["state"], "none")
        self.assertEqual(ai.build_programs(reg, health, today, NOW, None, self.status())["space_weather"]["state"],
                         "current")

    def test_main_carries_the_status_and_each_items_reading(self):
        with tempfile.TemporaryDirectory() as tmp:
            now, out = "2026-10-31T20:30:00Z", Path(tmp) / "out"
            swx = Path(tmp) / "current.json"
            swx.write_text(json.dumps(self.DOC | {"generated": "2026-10-31T20:10:00Z"}), encoding="utf-8")
            args = ["--data", str(out), "--verdict", str(FIX / "verdict"), "--now", now]
            with redirect_stdout(io.StringIO()) as said:
                self.assertEqual(snap.main(["--fixtures", str(FIX), "--out", str(out), "--now", now, "--swx", str(swx),
                                            "--ended-out", str(Path(tmp) / "ended")]), 0)
                self.assertEqual(ai.main(args), 0)
            self.assertIn("space weather: current", said.getvalue())
            programs = json.loads((out / "agent" / "programs.json").read_text(encoding="utf-8"))
            status = json.loads((out / "swx.json").read_text(encoding="utf-8"))
            self.assertEqual(programs["space_weather"]["state"], "current")
            self.assertEqual(programs["space_weather"]["summary"], status["summary"])
            self.assertFalse((out / "agent" / "swx.json").exists(), "carried in programs.json, not a file of its own")
            # every reading the build put beside an item is in that item's shard, unchanged, for get_item
            today = json.loads((out / "today.geojson").read_text(encoding="utf-8"))
            beside = {f["properties"]["id"]: f["properties"]["cop_swx"] for f in today["features"]
                      if "cop_swx" in f["properties"]}
            self.assertTrue(beside)
            shards = {}
            for p in (out / "agent" / "items").glob("*.json"):
                shards.update(json.loads(p.read_text(encoding="utf-8"))["items"])
            self.assertEqual({i: f["properties"]["cop_swx"] for i, f in shards.items() if "cop_swx" in f["properties"]},
                             beside)
            # the same data with no status file (as built before space weather was read), or an unreadable one
            for spoil in (lambda p: p.unlink(), lambda p: p.write_text("{not json", encoding="utf-8")):
                (out / "swx.json").write_text(json.dumps(status), encoding="utf-8")
                spoil(out / "swx.json")
                with redirect_stdout(io.StringIO()) as said:
                    self.assertEqual(ai.main(args), 0)
                self.assertIn("space weather: none", said.getvalue())
                programs = json.loads((out / "agent" / "programs.json").read_text(encoding="utf-8"))
                self.assertEqual(programs["space_weather"]["why"], ai.SWX_NOT_BUILT)
                self.assertTrue(programs["programs"])


class Verdict(unittest.TestCase):
    def test_all_parts_fresh(self):
        v = ai.build_verdict(verdict_docs(), {}, None, NOW)
        self.assertEqual(v["missing"], [])
        for part in ai.VERDICT_FILES:
            self.assertFalse(v[part]["stale"], part)
        self.assertEqual(len(v["forecasts"]["data"]["items"]), 8)
        events = v["calendar"]["data"]["events"]
        self.assertEqual([e["date"] for e in events], sorted(e["date"] for e in events))
        self.assertTrue(all(e["origin"] in ("verdict", "cordon") for e in events))

    def test_forecasts_carry_no_approver_and_no_credit_to_a_person(self):
        docs = verdict_docs()
        f = docs["forecasts"]["forecasts"][0]
        before = copy.deepcopy(f)
        f.update({"approved_by": "A. Name", "approval_note": "A. Name agreed", "void_if": "Never (Name, 20 Nov 2026)."})
        f["reference"] = {"probability": 0.5, "basis": "9 of 9 (chosen by A. Name, 20 Nov 2026), (Reuters, 19 Nov 2026)"}
        fresh = ai.build_verdict(docs, {}, None, NOW)
        # A last published copy that still holds them is cleaned too when Verdict cannot be read.
        old = {"forecasts": {"stale": False, "data": {"as_of": None, "items": [f]}}}
        kept = ai.build_verdict({}, {}, old, NOW)
        self.assertTrue(kept["forecasts"]["stale"])
        for v in (fresh, kept):
            got = v["forecasts"]["data"]["items"][0]
            text = json.dumps(got)
            self.assertNotIn("Name", text)
            self.assertFalse(set(ai.PERSON_FIELDS) & set(got))
            self.assertEqual(got["void_if"], "Never (20 Nov 2026).")
            self.assertEqual(got["reference"]["basis"], "9 of 9 (20 Nov 2026), (Reuters, 19 Nov 2026)")
            for k in set(before) - {"approved_by", "void_if", "reference"}:
                self.assertEqual(got[k], before[k], k)

    def test_a_failed_part_keeps_its_last_copy_marked_stale(self):
        good = ai.build_verdict(verdict_docs(), {}, None, NOW)
        docs = verdict_docs()
        docs["calendar"] = None
        v = ai.build_verdict(docs, {"calendar": {"ok": False, "error": "HTTP 503"}}, good, NOW)
        self.assertTrue(v["calendar"]["stale"])
        self.assertEqual(v["calendar"]["error"], "HTTP 503")
        self.assertEqual(v["calendar"]["data"], good["calendar"]["data"])
        self.assertFalse(v["forecasts"]["stale"])
        self.assertEqual(v["missing"], [])

    def test_a_failed_part_with_no_last_copy_is_missing(self):
        docs = verdict_docs()
        docs["scores"] = None
        v = ai.build_verdict(docs, {}, None, NOW)
        self.assertIsNone(v["scores"])
        self.assertEqual(v["missing"], ["scores"])

    def test_a_file_of_the_wrong_shape_counts_as_a_failed_read(self):
        # One malformed Verdict file used to raise here and stop the build (15 Nov 2026).
        good = ai.build_verdict(verdict_docs(), {}, None, NOW)
        docs, reports = verdict_docs(), {}
        docs["forecasts"] = ["not", "an", "object"]
        docs["calendar"] = {"features": ["oops"]}
        self.assertEqual(ai.unreadable_parts(docs, reports), ["forecasts", "calendar"])
        self.assertEqual((docs["forecasts"], docs["calendar"]), (None, None))
        self.assertFalse(reports["calendar"]["ok"])
        v = ai.build_verdict(docs, reports, good, NOW)
        self.assertTrue(v["forecasts"]["stale"] and v["calendar"]["stale"])
        self.assertIn("could not be read", v["calendar"]["error"])
        self.assertEqual(v["calendar"]["data"], good["calendar"]["data"])
        self.assertFalse(v["scores"]["stale"])
        clean, none = verdict_docs(), {}
        self.assertEqual((ai.unreadable_parts(clean, none), none), ([], {}), "sound files are left alone")


class ReentryPredictions(unittest.TestCase):
    ITEM = {"id": "orbit:reentry-forecast:53431", "program": "orbit", "kind": "observation", "tier": "routine",
            "title": "Predicted reentry: Starlink 4548 (payload, US), 2026-12-22 04:31 UTC", "countries": ["US"],
            "event_start": "2026-12-21T12:31:00Z", "event_end": "2026-12-22T20:31:00Z",
            "data_as_of": "2026-12-18T20:22:00Z", "visual": {"url": "https://orbit.example/reentries#decay"},
            "measures": {"record_type": "prediction", "observed": False, "norad": 53431, "object_name": "Starlink 4548",
                         "predicted_at": "2026-12-22T04:31:00Z", "window_min": 960,
                         "window_opens": "2026-12-21T12:31:00Z", "window_closes": "2026-12-22T20:31:00Z"}}

    def test_a_predicted_reentry_is_an_event_marked_as_a_prediction(self):
        today = {"features": [{"properties": self.ITEM}], "cop_programs": {}}
        doc = ai.build_events(today, NOW)
        self.assertEqual(len(doc["events"]), 1)
        e = doc["events"][0]
        self.assertEqual((e["origin"], e["kind"], e["occurred"], e["verified"]), ("orbit", "reentry-prediction", False, False))
        self.assertEqual((e["date"], e["at"], e["window_min"]), ("2026-12-22", "2026-12-22T04:31:00Z", 960))
        self.assertEqual((e["window_opens"], e["window_closes"]), ("2026-12-21T12:31:00Z", "2026-12-22T20:31:00Z"))
        self.assertEqual(e["predicted_by"], "USSPACECOM (TIP)")
        self.assertIn("Predicted by USSPACECOM (TIP)", e["note"])
        self.assertIn("not an observed reentry", e["note"])

    def test_one_without_a_predicted_time_is_skipped_and_counted(self):
        bad = {**self.ITEM, "measures": {"record_type": "prediction", "observed": False}}
        doc = ai.build_events({"features": [{"properties": bad}], "cop_programs": {}}, NOW)
        self.assertEqual((doc["events"], doc["skipped"]), ([], {"reentry prediction without a predicted time": 1}))


class ProgramEvents(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.today, _health = bus()
        cls.doc = ai.build_events(cls.today, NOW)

    @staticmethod
    def launch(title_time="2026-11-14 17:32 UTC", precision="Minute", **extra):
        return {"id": "orbit:upcoming:x", "title": f"Scheduled launch: Rocket | Payload (Go), {title_time}",
                "summary": f"Launch Library 2 lists Rocket | Payload for {title_time} (status Go for Launch; "
                           f"NET precision {precision}) from Pad 1.",
                "countries": ["US"], "sources": [{"url": "https://ll.example/1"}], **extra}

    def test_every_fixture_launch_becomes_an_event(self):
        upcoming = [f for f in self.today["features"]
                    if f["properties"]["id"].startswith(("orbit:upcoming:", "launch:upcoming:"))]
        # One Orbit launch is also in Launch's feed: Launch's copy is kept, Orbit's counted as skipped.
        self.assertEqual(len(self.doc["events"]), len(upcoming) - 1)
        self.assertEqual(self.doc["skipped"], {"also in Launch's feed": 1})
        self.assertEqual(self.doc["programs"]["orbit"]["name"], "Orbit")
        self.assertEqual(self.doc["programs"]["launch"]["name"], "Launch")
        for e in self.doc["events"]:
            self.assertEqual((e["verified"], e["occurred"]), (False, False))
            self.assertEqual(e["origin"], e["id"].split(":")[0])
            self.assertTrue(e["at"] is None or e["at"].startswith(e["date"]), e["id"])
        kinds = {e["id"]: e["kind"] for e in self.doc["events"] if e["origin"] == "launch"}
        self.assertEqual(kinds, {"launch:upcoming:ll2:bff2fc91-eddd-4dfc-af26-ac0674cfab4d": "launch",
                                 "launch:upcoming:closure:A6149/26-ZBPE": "closure"})
        self.assertNotIn("orbit:upcoming:bff2fc91-eddd-4dfc-af26-ac0674cfab4d", [e["id"] for e in self.doc["events"]])
        keys = [(e["date"], e["at"] or "", e["id"]) for e in self.doc["events"]]
        self.assertEqual(keys, sorted(keys))

    def test_time_kept_only_to_the_stated_precision(self):
        e, _ = ai.orbit_event(self.launch(precision="Minute"))
        self.assertEqual((e["date"], e["at"], e["launch_status"]), ("2026-11-14", "2026-11-14T17:32:00Z", "Go for Launch"))
        self.assertEqual(e["source_url"], "https://ll.example/1")
        for day in ("Day", "Morning (local)"):
            e, _ = ai.orbit_event(self.launch("2026-11-14 00:00 UTC", day))
            self.assertEqual((e["date"], e["at"], e["net_precision"]), ("2026-11-14", None, day))
        for coarse in ("Week", "Month", "1st Quarter"):
            e, why = ai.orbit_event(self.launch("2026-12-01 00:00 UTC", coarse))
            self.assertIsNone(e)
            self.assertEqual(why, f"NET precision {coarse}")

    def test_launch_events_listed_and_closure(self):
        by_id = {e["id"]: e for e in self.doc["events"]}
        listed = by_id["launch:upcoming:ll2:bff2fc91-eddd-4dfc-af26-ac0674cfab4d"]
        self.assertEqual((listed["date"], listed["at"], listed["net_precision"], listed["launch_status"]),
                         ("2026-10-31", "2026-10-31T23:16:00Z", "Minute", "Go for Launch"))
        self.assertEqual(listed["evidence"], ["listed"])
        self.assertIn("not Launch's", listed["note"])
        closure = by_id["launch:upcoming:closure:A6149/26-ZBPE"]
        self.assertEqual((closure["date"], closure["at"], closure["net_precision"], closure["launch_status"]),
                         ("2026-11-03", "2026-11-03T04:59:00Z", "closure window", None))
        self.assertEqual(closure["evidence"], ["closure with no listing"])
        self.assertIn("not a finding that a launch is coming", closure["note"])

    def test_a_launch_record_that_joined_an_ll2_listing_replaces_orbits(self):
        orbit = self.launch() | {"id": "orbit:upcoming:u1"}
        joined = self.launch() | {"id": "launch:upcoming:closure:K-1", "event_start": "2026-11-14T17:32:00Z",
                                  "measures": {"evidence": ["closure with no listing", "listed"],
                                               "aliases": ["upcoming:ll2:u1"]}}
        doc = ai.build_events({"features": [{"properties": orbit}, {"properties": joined}],
                               "generated_at": "2026-11-06T14:00:00Z"}, NOW)
        self.assertEqual([(e["id"], e["kind"]) for e in doc["events"]], [("launch:upcoming:closure:K-1", "launch")])
        self.assertEqual(doc["skipped"], {"also in Launch's feed": 1})

    def test_no_time_is_skipped_and_counted(self):
        bad = self.launch()
        bad["title"] = bad["summary"] = "Scheduled launch: Rocket | Payload (Go)"
        today = {"features": [{"properties": bad}], "generated_at": "2026-11-06T14:00:00Z"}
        doc = ai.build_events(today, NOW)
        self.assertEqual(doc["events"], [])
        self.assertEqual(doc["skipped"], {"no time in the title or summary": 1})

    def test_an_items_own_event_object_wins(self):
        e, _ = ai.orbit_event(self.launch(event={"date": "2026-11-15", "at": "2026-11-15T01:00:00Z"}))
        self.assertEqual((e["date"], e["at"]), ("2026-11-15", "2026-11-15T01:00:00Z"))

    def test_an_odd_launch_item_is_skipped_or_read_never_fatal(self):
        # A title, summary, event or visual of the wrong type used to raise here and stop the build (15 Nov 2026).
        self.assertEqual(ai.orbit_event(self.launch() | {"title": 5, "summary": ["x"]}),
                         (None, "no time in the title or summary"))
        e, _ = ai.orbit_event(self.launch(event={"date": 20261115, "at": 5}, visual="x", link=None))
        self.assertEqual((e["date"], e["at"], e["link"]), ("2026-11-14", "2026-11-14T17:32:00Z", None))
        odd = [{"properties": self.launch() | {"id": "orbit:upcoming:a", "event": {"date": 5}}},
               {"properties": self.launch() | {"id": "orbit:upcoming:b", "title": None}},
               {"properties": self.launch() | {"id": "orbit:upcoming:c", "title": {"a": 1}, "summary": 7}}]
        doc = ai.build_events({"features": odd, "generated_at": "2026-11-06T14:00:00Z"}, NOW)
        self.assertEqual([e["id"] for e in doc["events"]], ["orbit:upcoming:a", "orbit:upcoming:b"])
        self.assertEqual(doc["skipped"], {"no time in the title or summary": 1})


class EndToEnd(unittest.TestCase):
    def test_main_writes_every_file_and_nothing_private(self):
        with tempfile.TemporaryDirectory() as tmp:
            now = "2026-11-06T15:00:00Z"
            self.assertEqual(snap.main(["--fixtures", str(FIX), "--out", tmp, "--now", now]), 0)
            self.assertEqual(ai.main(["--data", tmp, "--verdict", str(FIX / "verdict"), "--now", now]), 0)
            agent = Path(tmp) / "agent"
            for name in ("index.json", "programs.json", "verdict.json", "events.json"):
                self.assertTrue((agent / name).exists(), name)
            self.assertEqual(len(list((agent / "items").glob("*.json"))), ai.SHARDS)
            for p in agent.rglob("*.json"):
                self.assertNotIn("commercial_ok", p.read_text(encoding="utf-8"), p.name)

    def test_main_runs_on_a_feed_with_malformed_items(self):
        # Every shape in test_snapshot.BAD in Blackout's feed, and an Orbit launch whose title is not text: both
        # commands finish, the bad items are left out, and every file is JSON a browser will read.
        sys.path.insert(0, str(ROOT / "tests"))
        import test_snapshot
        with tempfile.TemporaryDirectory() as tmp:
            fixtures, out = Path(tmp) / "fixtures", Path(tmp) / "out"
            fixtures.mkdir()
            added = test_snapshot.spoiled_fixtures(fixtures)
            orbit = json.loads((fixtures / "orbit.geojson").read_text(encoding="utf-8"))
            launch = next(f for f in orbit["features"] if f["properties"]["id"].startswith("orbit:upcoming:"))
            launch["properties"].update({"title": 5, "summary": None})
            (fixtures / "orbit.geojson").write_text(json.dumps(orbit), encoding="utf-8")
            now = "2026-11-06T15:00:00Z"
            with redirect_stdout(io.StringIO()):
                self.assertEqual(snap.main(["--fixtures", str(fixtures), "--out", str(out), "--now", now,
                                            "--ended-out", str(Path(tmp) / "ended")]), 0)
                self.assertEqual(ai.main(["--data", str(out), "--verdict", str(FIX / "verdict"), "--now", now]), 0)
            today = json.loads((out / "today.geojson").read_text(encoding="utf-8"))
            self.assertEqual(len(today["dropped"]), added)
            index = json.loads((out / "agent" / "index.json").read_text(encoding="utf-8"), parse_constant=self.fail)
            self.assertEqual(len(index["rows"]), len(today["features"]))
            events = json.loads((out / "agent" / "events.json").read_text(encoding="utf-8"))
            self.assertEqual(events["skipped"], {"no time in the title or summary": 1, "also in Launch's feed": 1})
            for p in (out / "agent" / "items").glob("*.json"):
                json.loads(p.read_text(encoding="utf-8"), parse_constant=self.fail)


if __name__ == "__main__":
    unittest.main()
