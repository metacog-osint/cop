"""Space weather on the picture (tools/swx.py, contract nf-swx/1): python tests/test_swx.py"""
import copy
import html
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import snapshot  # noqa: E402
import swx as X  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "swx" / "current.json"
DOC = json.loads(FIXTURE.read_text(encoding="utf-8"))
NOW = X.utc("2026-12-10T20:30:00Z")
OK = {"ok": True, "status": 200, "seconds": 0, "bytes": 1}


def status(doc=DOC, rep=OK, now=NOW):
    return X.status(doc, rep, now)


def item(iid, program, **props):
    return {"id": iid, "cop_program": program, "tier": "anomaly", "title": "x", **props}


def read(props, doc=DOC, now=NOW):
    rule = X.rule_for(props)
    return X.reading(props, rule, doc, status(doc, now=now), now)


class Scale(unittest.TestCase):
    def test_noaa_kp_thresholds(self):
        self.assertEqual([X.g_from_kp(k) for k in (0, 4.67, 5, 5.67, 6, 7.33, 8, 8.67, 9)], [0, 0, 1, 1, 2, 3, 4, 4, 5])
        self.assertIsNone(X.g_from_kp(None))


class Status(unittest.TestCase):
    def test_current(self):
        st = status()
        self.assertEqual(st["state"], "current")
        self.assertEqual([st["scales"][s]["now"] for s in "GRS"], [0, 1, 0])
        self.assertEqual(st["scales"]["G"]["forecast"][0], {"day": "2026-12-11", "max": 1, "kp_max": 5.0})
        self.assertEqual(st["scales"]["R"]["forecast"][0], {"day": "2026-12-11", "p_r1_r2": 55, "p_r3_plus": 10})
        # only the advisory whose period holds now; the one that ended on the 9th is not in force
        self.assertEqual([a["centre"] for a in st["advisories"]["in_force"]], ["ACFJ"])
        self.assertIn("NOAA Space Weather Prediction Center", [c["publisher"] for c in st["credits"]])
        self.assertEqual(st["effects"], {k: DOC["effects"][k]["text"] for k in ("gnss", "hf", "satcom", "spacecraft")})
        self.assertEqual(st["effects_reference"], "https://www.swpc.noaa.gov/noaa-scales-explanation")   # not a line
        self.assertEqual(status(DOC | {"effects": DOC["effects"] | {"stale": True}})["effects"], {})

    def test_the_line_names_the_sources_it_rests_on(self):
        self.assertEqual([c["id"] for c in status()["credits"]], ["noaa-swpc", "icao-swx-advisories"])
        doc = copy.deepcopy(DOC)
        for s in doc["sources"]:
            s["id"] = "x-" + s["id"]                        # none of the ids COP knows: every source is named
        self.assertEqual(len(status(doc)["credits"]), len(DOC["sources"]))

    def test_a_stale_source_of_another_part_leaves_the_advisories_read(self):
        doc = copy.deepcopy(DOC)
        doc["sources"][0]["stale"] = True                   # NOAA's own products, not the centres' advisories
        self.assertIn("in_force", status(doc)["advisories"])
        doc["sources"][0]["stale"], doc["sources"][1]["stale"] = False, True
        st = status(doc)
        self.assertIn("unread", st["advisories"])
        self.assertEqual([st["scales"][s]["now"] for s in "GRS"], [0, 1, 0])

    def test_an_advisory_is_what_the_centre_stated(self):
        doc = copy.deepcopy(DOC)
        doc["advisories"] += [
            # forecast by the centre, none observed, on two effects at once
            {"id": "SWPC-2026/0031", "centre": "SWPC", "effect": "HF COM and GNSS", "level": None,
             "forecast_level": "MOD", "observed": False, "status": "in force", "area": None,
             "valid_from": "2026-12-10T18:00:00Z", "valid_to": None, "updated": "2026-12-10T18:00:00Z"},
            # the next advisory was due and is not on file: neither in force nor ended
            {"id": "CRC-2026/0009", "centre": "CRC", "effect": "GNSS", "level": "SEV", "observed": True,
             "status": "no later advisory on file", "area": "the dayside", "valid_from": "2026-12-10T03:00:00Z",
             "valid_to": None, "updated": "2026-12-10T09:00:00Z"}]
        st = status(doc)
        self.assertEqual([a["centre"] for a in st["advisories"]["in_force"]], ["ACFJ", "SWPC"])
        self.assertEqual([a["centre"] for a in st["advisories"]["no_later"]], ["CRC"])
        self.assertEqual(st["advisories"]["in_force"][0]["centre_name"], DOC["advisories"][1]["centre_name"])
        self.assertIn("HF COM AND GNSS MOD (SWPC), a forecast", st["summary"])
        self.assertIn("not known to be in force or ended: GNSS SEV (CRC)", st["summary"])
        late = read(item("noisefloor-event-2026-12-10-1", "noisefloor", event_start="2026-12-10T19:00:00Z",
                         event_end="2026-12-10T20:00:00Z", data_as_of="2026-12-10T20:00:00Z"), doc)
        self.assertEqual([a["centre"] for a in late["advisories"]], ["SWPC"])       # HF COM alone is not listed
        self.assertIn("HF COM AND GNSS MOD (SWPC), issued as a forecast", late["text"])
        early = read(item("noisefloor-event-2026-12-10-2", "noisefloor", event_start="2026-12-10T04:00:00Z",
                          event_end="2026-12-10T05:00:00Z", data_as_of="2026-12-10T05:00:00Z"), doc)
        self.assertEqual([a["centre"] for a in early["advisories"]], ["CRC"])       # to its newest advisory, 09:00

    def test_an_empty_advisory_list_is_not_no_advisory_while_the_file_says_so(self):
        st = status(DOC | {"advisories": [], "advisories_state": "not collected yet"})
        self.assertEqual(st["advisories"], {"unread": "the file says of the ICAO advisories: not collected yet"})
        self.assertIn("ICAO space weather advisories were not read", st["summary"])
        self.assertNotIn("No ICAO", st["summary"])

    def test_a_stale_source_the_scales_do_not_rest_on_leaves_them_read(self):
        doc = copy.deepcopy(DOC)
        doc["sources"][2]["stale"] = True                   # the scintillation source
        st = status(doc)
        self.assertEqual([st["scales"][s]["now"] for s in "GRS"], [0, 1, 0])
        self.assertEqual(st["stale_sources"], ["esa-swe-scint"])
        self.assertIn("NOAA", st["summary"])
        self.assertIn("forecast", st["summary"])

    def test_old_file_is_no_current_reading_never_quiet(self):
        st = status(now=X.utc("2026-12-10T23:30:00Z"))      # 3 h 20 min after `generated`
        self.assertEqual(st["state"], "none")
        self.assertIn("no current reading", st["why"])
        self.assertNotIn("scales", st)
        self.assertTrue(st["summary"].startswith("No current space weather reading"))
        self.assertEqual(status(now=X.utc("2026-12-10T23:00:00Z"))["state"], "current")      # 2 h 50 min: still read

    def test_failed_read_wrong_contract_no_time(self):
        self.assertEqual(status(None, {"ok": False, "error": "HTTPError: 404"})["state"], "none")
        self.assertIn("404", status(None, {"ok": False, "error": "HTTPError: 404"})["why"])
        self.assertIn("contract", status(DOC | {"contract": "nf-swx/2"})["why"])
        self.assertEqual(status({k: v for k, v in DOC.items() if k != "generated"})["state"], "none")
        self.assertIn("future", status(DOC | {"generated": "2026-12-11T09:00:00Z"})["why"])

    def test_a_stale_source_is_not_a_reading(self):
        doc = copy.deepcopy(DOC)
        doc["sources"][0]["stale"] = True                   # NOAA SWPC and the ICAO centres' source stale, and no
        doc["sources"][1]["stale"] = True                   # block says what rests on them
        st = status(doc)
        self.assertTrue(all("unread" in st["scales"][s] for s in "GRS"))
        self.assertIn("unread", st["advisories"])
        self.assertIn("G not read", st["summary"])
        self.assertEqual(X.health(st)["not_read"], ["G", "R", "S", "advisories"])
        for s in "GRS":                                     # blocks that name their sources: only those on it go
            doc["scales"][s]["sources"] = ["noaa-swpc"] if s == "G" else ["other"]
        doc["advisory_sources"] = ["other"]
        st = status(doc)
        self.assertIn("unread", st["scales"]["G"])
        self.assertEqual(st["scales"]["R"]["now"], 1)
        self.assertIn("in_force", st["advisories"])

    def test_missing_keys_are_tolerated(self):
        st = status({"contract": "nf-swx/1", "generated": DOC["generated"]})
        self.assertEqual(st["state"], "current")
        self.assertTrue(all("unread" in st["scales"][s] for s in "GRS"))
        self.assertIn("unread", st["advisories"])


class Reading(unittest.TestCase):
    def test_the_storm_hours_beside_an_interference_event(self):
        p = item("noisefloor-event-2026-12-09-1", "noisefloor", event_start="2026-12-09T00:00:00Z",
                 event_end="2026-12-09T07:00:00Z", data_as_of="2026-12-09T08:00:00Z")
        r = read(p)
        self.assertEqual((r["basis"], r["kp_max"], r["g"], r["g_name"], r["effect"]), ("observed", 7.33, 3, "strong", "gnss"))
        self.assertEqual([a["centre"] for a in r["advisories"]], ["PECASUS"])
        self.assertIn("G3 (strong) on NOAA's geomagnetic storm scale", r["text"])
        self.assertIn("does not give it as the cause", r["text"])
        self.assertFalse(r["partial"])

    def test_r_and_s_for_the_same_windows(self):
        p = item("noisefloor-event-2026-12-09-1", "noisefloor", event_start="2026-12-09T00:00:00Z",
                 event_end="2026-12-09T07:00:00Z", data_as_of="2026-12-09T08:00:00Z")
        doc = copy.deepcopy(DOC)
        doc["indices"]["r_3h"] = [
            {"start": "2026-12-08T21:00:00Z", "max": 3, "flux_max": 1.2e-4, "class_max": "X1.2"},     # before the item
            {"start": "2026-12-09T00:00:00Z", "max": 0, "flux_max": 2.0e-6, "class_max": "C2.0"},
            {"start": "2026-12-09T03:00:00Z", "max": 2, "flux_max": 5.4e-5, "class_max": "M5.4"},
            {"start": "2026-12-09T06:00:00Z", "max": 1, "flux_max": 1.1e-5, "class_max": "M1.1"},
            {"start": "2026-12-09T09:00:00Z", "max": 4, "flux_max": 1.1e-3, "class_max": "X11"}]      # after it
        doc["indices"]["s_3h"] = [{"start": "2026-12-09T03:00:00Z", "max": 0, "pfu_max": 0.4},
                                  {"start": "2026-12-09T06:00:00Z", "pfu_max": 900.0}]                # no level: left out
        r = read(p, doc)
        self.assertEqual((r["r"], r["r_name"], r["flare_max"], r["r_at"]), (2, "moderate", "M5.4", "2026-12-09T03:00:00Z"))
        self.assertEqual((r["s"], r["s_name"], r["pfu_max"]), (0, None, 0.4))
        self.assertIn("Solar flares in the same windows: R2 (moderate) on NOAA's radio blackout scale; the strongest "
                      "flare was class M5.4.", r["text"])
        self.assertIn("Solar protons in the same windows: below S1, the lowest level of NOAA's solar radiation storm "
                      "scale.", r["text"])
        self.assertTrue(r["text"].endswith(X.NOT_CAUSE))
        self.assertEqual((r["kp_max"], r["g"]), (7.33, 3))                    # the Kp reading is as before

    def test_r_and_s_not_read_are_left_out_never_shown_as_below(self):
        p = item("noisefloor-event-2026-12-09-1", "noisefloor", event_start="2026-12-09T00:00:00Z",
                 event_end="2026-12-09T07:00:00Z", data_as_of="2026-12-09T08:00:00Z")
        plain = read(p)                                                       # the file carries no r_3h or s_3h
        self.assertFalse({"r", "s", "flare_max", "pfu_max"} & set(plain))
        self.assertNotIn("Solar", plain["text"])
        doc = copy.deepcopy(DOC)
        doc["indices"]["r_3h"] = [{"start": "2026-12-09T03:00:00Z", "max": 2, "class_max": "M5.4"}]
        doc["indices"]["s_3h"] = [{"start": "2026-12-01T03:00:00Z", "max": 1, "pfu_max": 12.0}]      # outside the hours
        doc["scales"]["R"]["stale"] = True
        r = read(p, doc)
        self.assertFalse({"r", "s"} & set(r))
        self.assertNotIn("Solar", r["text"])

    def test_a_whole_day_item_covers_its_utc_day(self):
        p = item("noisefloor-new-824217fffffffff-2026-12-08", "noisefloor", data_as_of="2026-12-08T00:00:00Z",
                 data_as_of_precision="day", event_start="2026-12-08T00:00:00Z", event_end="2026-12-08T00:00:00Z")
        r = read(p)
        self.assertEqual((r["to"], r["kp_max"], r["g"]), ("2026-12-08T23:59:59Z", 5.33, 1))    # the 21-24Z window

    def test_below_storm_level_is_said_as_measured(self):
        r = read(item("wake:ais-gap:1:2", "wake", event_start="2026-12-06T02:00:00Z", event_end="2026-12-06T09:00:00Z"))
        self.assertEqual(r["g"], 0)
        self.assertIn("below G1", r["text"])
        self.assertNotIn("quiet", r["text"].lower())

    def test_estimated_values_say_so(self):
        r = read(item("blackout:outage:xx:2026-12-10T19", "blackout", event_start="2026-12-10T19:00:00Z",
                      data_as_of="2026-12-10T19:00:00Z"))
        self.assertEqual(r["basis"], "estimated")
        self.assertIn("estimates", r["text"])
        self.assertEqual(r["advisories"], [])               # outages carry no advisory effect

    def test_outside_the_record_and_no_time(self):
        self.assertEqual(read(item("orbit:maneuver:1:2026-11-01", "orbit", event_start="2026-11-01T00:00:00Z",
                                   event_end="2026-11-02T00:00:00Z"))["basis"], "none")
        self.assertEqual(read(item("orbit:maneuver:1:x", "orbit"))["basis"], "none")
        long = read(item("orbit:relocation:1:2026-08-31", "orbit", event_start="2026-08-31T00:00:00Z",
                         data_as_of="2026-12-09T12:00:00Z"))
        self.assertTrue(long["partial"])
        self.assertIn("the part of this item's period that the 7-day record covers", long["text"])

    def test_a_launch_ahead_gets_the_forecast_labelled(self):
        r = read(item("launch:upcoming:ll2:abc", "launch", event_start="2026-12-11T03:10:00Z",
                      data_as_of="2026-12-10T20:00:00Z"))
        self.assertEqual((r["basis"], r["g"], r["day"]), ("forecast", 1, "2026-12-11"))
        self.assertIn("A forecast, not an observation", r["text"])
        self.assertIn("up to G1 (minor)", r["text"])
        calm = read(item("launch:upcoming:ll2:abf", "launch", event_start="2026-12-12T03:10:00Z"))
        self.assertIn("geomagnetic activity below G1", calm["text"])      # no level forecast: said as NOAA's forecast
        far = read(item("launch:upcoming:ll2:abd", "launch", event_start="2026-12-20T03:10:00Z"))
        self.assertEqual(far["basis"], "none")
        flown = read(item("launch:flown:ll2:abe", "launch", event_start="2026-12-09T04:00:00Z",
                          data_as_of="2026-12-10T20:00:00Z"))
        self.assertEqual((flown["to"], flown["kp_max"]), ("2026-12-09T04:00:00Z", 7.33))    # the launch hour only

    def test_which_kinds_carry_it(self):
        yes = [item("blackout:provider-status:starlink:1", "blackout", title="Starlink: degraded service"),
               item("noisefloor-roti-2026-12-09-x", "noisefloor"), item("orbit:reentries:2026-12-11", "orbit")]
        no = [item("blackout:provider-status:aws:1", "blackout", title="AWS: Increased Error Rates"),
              item("noisefloor-milair-gulf-2026-12-09", "noisefloor"), item("wake:chokepoint:x", "wake"),
              item("noisefloor-event-1", "vigil"), item("orbit:launch:2026-278", "orbit")]
        self.assertTrue(all(X.rule_for(p) for p in yes))
        self.assertFalse(any(X.rule_for(p) for p in no))

    def test_no_file_marks_every_covered_item_not_read(self):
        feats = [{"properties": item("noisefloor-event-1", "noisefloor", event_start="2026-12-09T00:00:00Z")},
                 {"properties": item("vigil:x", "vigil")}]
        st = status(None, {"ok": False, "error": "timeout"})
        self.assertEqual(X.add(feats, None, st, NOW), {"none": 1})
        self.assertIn("could not be read", feats[0]["properties"]["cop_swx"]["text"])
        self.assertNotIn("cop_swx", feats[1]["properties"])
        offline = [{"properties": item("noisefloor-event-1", "noisefloor") | {"cop_swx": {"old": 1}}}]
        self.assertEqual(X.add(offline, None, X.status(None, None, NOW), NOW), {})
        self.assertEqual(offline[0]["properties"]["cop_swx"], {"old": 1})       # an offline build touches nothing


class InTheBuild(unittest.TestCase):
    def build(self, tmp, *extra):
        out = Path(tmp) / ("b" + str(len(extra)))
        snapshot.main(["--fixtures", str(ROOT / "tests" / "fixtures"), "--now", "2026-10-31T20:30:00Z",
                       "--out", str(out), "--ended-out", str(out / "ended"), *extra])
        return {n: json.loads((out / n).read_text(encoding="utf-8")) for n in ("today.geojson", "picks.json", "health.json", "swx.json")}

    def test_the_reading_changes_nothing_else(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc = Path(tmp) / "current.json"
            doc.write_text(json.dumps(DOC | {"generated": "2026-10-31T20:10:00Z"}), encoding="utf-8")
            plain, with_swx = self.build(tmp), self.build(tmp, "--swx", str(doc))
        self.assertEqual(plain["swx.json"]["state"], "none")
        self.assertNotIn("cop_swx", plain["today.geojson"])
        self.assertEqual(with_swx["swx.json"]["state"], "current")
        self.assertEqual(with_swx["health.json"]["swx"]["state"], "current")
        self.assertEqual(with_swx["today.geojson"]["cop_swx"]["file"], "swx.json")
        self.assertEqual(plain["picks.json"], with_swx["picks.json"])
        marked = 0
        for a, b in zip(plain["today.geojson"]["features"], with_swx["today.geojson"]["features"]):
            pb = dict(b["properties"])
            marked += pb.pop("cop_swx", None) is not None
            self.assertEqual(a["properties"], pb)            # tier, strength, staleness, pick: all as before
        self.assertGreater(marked, 0)
        self.assertEqual([h for h in plain["health.json"]["programs"]], [h for h in with_swx["health.json"]["programs"]])

    def test_space_weather_items_do_not_set_noisefloors_freshness(self):
        now = X.utc("2026-12-13T12:00:00Z")
        base = {"kind": "observation", "tier": "routine", "title": "x", "countries": [], "sources": []}
        feed = {"type": "FeatureCollection", "generated_at": "2026-12-13T11:50:00Z", "features": [
            {"type": "Feature", "geometry": None, "properties": base | {"id": "noisefloor-event-2026-12-12-1", "data_as_of": "2026-12-12T02:00:00Z"}},
            {"type": "Feature", "geometry": None, "properties": base | {"id": "noisefloor-swx-status-2026-12-13", "data_as_of": "2026-12-13T11:00:00Z"}}]}
        feeds = {p["id"]: None for p in snapshot.CONFIG["programs"]} | {"noisefloor": feed}
        reports = {p["id"]: {"ok": p["id"] == "noisefloor"} for p in snapshot.CONFIG["programs"]}
        today, _, health, _ = snapshot.build(feeds, reports, None, now)
        nf = next(h for h in health["programs"] if h["id"] == "noisefloor")
        self.assertEqual((nf["items"], nf["age_hours"], nf["data_as_of"]), (2, 34.0, "2026-12-12T02:00:00Z"))
        self.assertEqual(len(today["features"]), 2)          # the item is still stored and shown


class MethodPage(unittest.TestCase):
    def test_scoring_page_states_the_rules(self):
        page = html.unescape(re.sub(r"<[^>]+>", "", (ROOT / "site" / "scoring.html").read_text(encoding="utf-8")))
        page = re.sub(r"\s+", " ", page)
        for rule in X.CONFIG["context"]:
            self.assertIn(rule["label"], page)
            self.assertIn(rule["why"], page)
        self.assertIn(X.CONFIG["not_carried"], page)
        self.assertIn(f"over {X.CONFIG['max_age_hours']} hours", page)
        self.assertIn("never as quiet", page)
        self.assertIn("radio blackout (R) and solar radiation storm (S) levels for the same windows", page)
        self.assertIn("again when the page is opened", page)

    def test_the_page_applies_the_age_rule_when_it_is_drawn(self):
        js = (ROOT / "site" / "cop.js").read_text(encoding="utf-8")
        self.assertIn("Date.now() - made > maxAge * 3600e3", js)
        self.assertEqual(status()["max_age_hours"], X.CONFIG["max_age_hours"])
        self.assertEqual(status(None, {"ok": False, "error": "timeout"})["max_age_hours"], X.CONFIG["max_age_hours"])


if __name__ == "__main__":
    unittest.main()
