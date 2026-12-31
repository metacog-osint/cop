"""The suite watchdog: python tests/test_suite_watch.py"""

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import suite_watch as watch  # noqa: E402

NOW = datetime(2026, 11, 14, 21, 0, tzinfo=timezone.utc)


def snap(generated="2026-11-14T20:20:00Z", **programs):
    progs = {"vis": {"name": "Vis", "state": "fresh", "data_as_of": "2026-11-14T20:00:00Z"}}
    progs.update(programs)
    return {"generated_at": generated, "cop_programs": progs}


def health(**counts):
    """health.json as snapshot.py writes it: a list of programs, each with dropped {count, examples}."""
    progs = [{"id": "vis", "name": "Vis", "dropped": {"count": 0, "examples": []}}]
    for pid, (n, examples) in counts.items():
        progs.append({"id": pid, "name": pid.capitalize(), "dropped": {"count": n, "examples": examples}})
    return {"generated_at": "2026-11-14T20:20:00Z", "programs": progs}


def run(tmp, snapshot, health_doc=None, extra=()):
    """main() on files in tmp; returns (exit code, printed text). health_doc None writes no health.json."""
    import contextlib
    import io
    import json
    (tmp / "today.geojson").write_text(json.dumps(snapshot), encoding="utf-8")
    if health_doc is not None:
        (tmp / "health.json").write_text(json.dumps(health_doc), encoding="utf-8")
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = watch.main(["--snapshot", str(tmp / "today.geojson"), "--cop-hours", "1e9", *extra])
    return code, out.getvalue()


class Watch(unittest.TestCase):
    def test_no_current_space_weather_reading_is_held_six_hours(self):
        h = health()
        self.assertEqual(watch.check_health(h), [], "a health.json with no swx block is not checked")
        h["swx"] = {"state": "current", "why": None, "fetch": {"ok": True}}
        self.assertEqual(watch.check_health(h), [])
        h["swx"] = {"state": "none", "why": "space weather is not read in an offline build", "fetch": None}
        self.assertEqual(watch.check_health(h), [], "an offline build reads none")
        h["swx"] = {"state": "none", "why": "the file was last made 4.2 hours ago", "fetch": {"ok": True}}
        problems = watch.check_health(h)
        self.assertEqual([p.id for p in problems], ["swx-none"])
        self.assertIn("no current space weather reading (the file was last made 4.2 hours ago)", problems[0])
        self.assertEqual((watch.hold_hours("swx-none"), watch.hold_hours("unread:vis:x"), watch.hold_hours("lint:vis")),
                         (watch.SWX_HOURS, watch.PUBLISHER_HOURS, None))
        record, failed = {}, []
        for n in range(5):                                   # runs 3 hours apart
            new, held, _, record = watch.sort_alerts(problems, problems, record, NOW + timedelta(hours=3 * n))
            failed.append((len(new), len(held)))
        self.assertEqual(failed, [(0, 1), (0, 1), (1, 0), (0, 0), (0, 0)], "held under 6 h, fails once, then still open")
        self.assertIn("swx-none", watch.NOT_LOOKED["health-unreadable"])

    def test_a_current_picture_has_no_problems(self):
        self.assertEqual(watch.check(snap(), NOW), [])

    def test_an_old_snapshot_means_the_build_stopped(self):
        problems = watch.check(snap(generated="2026-11-14T10:00:00Z"), NOW)
        self.assertEqual(len(problems), 1)
        self.assertIn("COP: snapshot is 11.0 h old", problems[0])

    def test_a_program_that_is_not_fresh_is_named(self):
        problems = watch.check(snap(vigil={"name": "Vigil", "state": "stale",
                                           "data_as_of": "2026-11-12T00:00:00Z"}), NOW)
        self.assertEqual(len(problems), 1)
        self.assertIn('Vigil: state is "stale"', problems[0])

    def test_a_data_time_in_the_future_is_caught_though_it_reads_fresh(self):
        problems = watch.check(snap(elements={"name": "Elements", "state": "fresh",
                                              "data_as_of": "2026-11-14T23:00:00Z"}), NOW)
        self.assertEqual(len(problems), 1)
        self.assertIn("Elements", problems[0])
        self.assertIn("2.0 h in the future", problems[0])

    def test_a_few_minutes_ahead_is_allowed(self):
        self.assertEqual(watch.check(snap(elements={"name": "Elements", "state": "fresh",
                                                    "data_as_of": "2026-11-14T21:20:00Z"}), NOW), [])

    def test_no_build_time_and_no_programs_are_problems_not_quiet(self):
        problems = watch.check({"features": []}, NOW)
        self.assertEqual(len(problems), 2)

    def test_an_unreadable_snapshot_exits_1(self):
        self.assertEqual(watch.main(["--snapshot", str(ROOT / "tests" / "no-such-file.geojson")]), 1)

    def test_a_test_failure_exits_1_and_says_it_is_a_test(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(run(Path(d), snap(), health())[0], 0, "the fixture alone must pass")
            code, out = run(Path(d), snap(), health(), ["--test-failure"])
        self.assertEqual(code, 1)
        self.assertIn("TEST:", out)

    # health.json (15 Nov 2026): the build leaves a malformed item out instead of stopping, so the watchdog says so.
    def test_a_clean_health_file_has_no_problems(self):
        self.assertEqual(watch.check_health(health()), [])

    def test_a_malformed_item_left_out_is_named_with_its_program_and_reason(self):
        problems = watch.check_health(health(vigil=(2, ["vigil:x: sources is not a list", "item 4 of the feed: id"])))
        self.assertEqual(len(problems), 1)
        self.assertIn("Vigil: 2 malformed items left out of the picture", problems[0])
        self.assertIn("vigil:x: sources is not a list", problems[0])

    def test_one_item_reads_singular_and_each_program_is_its_own_line(self):
        problems = watch.check_health(health(vigil=(1, []), orbit=(3, ["orbit:y: NaN"])))
        self.assertEqual(problems, ["Vigil: 1 malformed item left out of the picture",
                                    "Orbit: 3 malformed items left out of the picture (orbit:y: NaN)"])

    def test_a_listed_source_not_read_twice_is_named_and_once_is_left_to_the_next_run(self):
        h = health()
        h["programs"].append({"id": "context", "name": "Context", "sources": {"total": 4, "not_read": [
            {"id": "google-news", "state": "failing", "detail": "none answered", "failures": 1},
            {"id": "gdelt-gkg", "state": "failing", "detail": "timeout", "failures": 3},
            {"id": "cop-bus", "state": None, "detail": None, "failures": None}]}})
        self.assertEqual(watch.check_health(h), [
            "Context: source gdelt-gkg is listed but was not read (failing, 3 runs in a row, timeout)",
            "Context: source cop-bus is listed but was not read"])
        h["programs"][-1]["sources"] = {"total": 4, "not_read": []}
        self.assertEqual(watch.check_health(h), [])

    def _vigil(self, state="stale", detail="Last run read 8 rows, under its floor of 500", failures=None):
        h = health()
        h["programs"].append({"id": "vigil", "name": "Vigil", "sources": {"total": 40, "not_read": [
            {"id": "threatcluster", "state": state, "detail": detail, "failures": failures}]}})
        return h

    ENTRY = {"program": "vigil", "source": "threatcluster", "state": "stale", "detail_has": "under its floor",
             "until": "2026-12-31", "reason": "a capped free file, kept on purpose"}

    def test_a_documented_degraded_source_passes_and_is_named(self):
        notes = []
        self.assertEqual(watch.check_health(self._vigil(), [self.ENTRY], NOW, notes), [])
        self.assertEqual(len(notes), 1)
        self.assertIn("accepted: Vigil: source threatcluster (stale, Last run read 8 rows, under its floor of 500)", notes[0])
        self.assertIn("until 2026-12-31: a capped free file, kept on purpose", notes[0])

    def test_a_source_reading_differently_from_its_documentation_is_a_problem_again(self):
        for h in (self._vigil(state="failing"), self._vigil(detail="HTTP 503 from the file"),
                  self._vigil(state="failing", detail="HTTP 503", failures=3)):
            notes = []
            problems = watch.check_health(h, [self.ENTRY], NOW, notes)
            self.assertEqual(len(problems), 1, problems)
            self.assertEqual(notes, [])
        other = dict(self.ENTRY, source="threatfox")
        self.assertEqual(len(watch.check_health(self._vigil(), [other], NOW)), 1, "another source is not covered")
        other = dict(self.ENTRY, program="orbit")
        self.assertEqual(len(watch.check_health(self._vigil(), [other], NOW)), 1, "another program is not covered")

    def test_the_documentation_lapses_on_its_date(self):
        last = datetime(2026, 12, 31, 23, 0, tzinfo=timezone.utc)
        self.assertEqual(watch.check_health(self._vigil(), [self.ENTRY], last), [])
        late = datetime(2027, 1, 1, 0, 1, tzinfo=timezone.utc)
        self.assertEqual(len(watch.check_health(self._vigil(), [self.ENTRY], late)), 1)
        self.assertEqual(len(watch.check_health(self._vigil(), [self.ENTRY])), 1, "no clock, no acceptance")

    def test_an_incomplete_entry_accepts_nothing_and_says_so(self):
        good, problems = watch.load_accepted({"accepted": [dict(self.ENTRY, reason=""), dict(self.ENTRY, until="soon"),
                                                          {"program": "vigil"}, self.ENTRY]})
        self.assertEqual(good, [self.ENTRY])
        self.assertEqual(len(problems), 3)
        self.assertEqual(len(watch.load_accepted({})[1]), 1)
        self.assertEqual(len(watch.load_accepted([])[1]), 1)

    def test_an_entry_without_a_state_accepts_nothing(self):
        """An entry holds only while its source reads in the state it names: one naming none would accept the source
        in any state, a source gone from stale to failing included."""
        no_state = {k: v for k, v in self.ENTRY.items() if k != "state"}
        good, problems = watch.load_accepted({"accepted": [no_state]})
        self.assertEqual((good, len(problems)), ([], 1))
        self.assertEqual(len(watch.check_health(self._vigil(state="failing"), good, NOW)), 1)

    def test_run_passes_with_a_documented_source_and_fails_without_the_file(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            # main() reads the real clock, so this entry must not lapse; the lapse itself is tested above against NOW.
            entry = dict(self.ENTRY, until="2099-12-31")
            (tmp / "acc.json").write_text(json.dumps({"accepted": [entry]}), encoding="utf-8")
            code, text = run(tmp, snap(), self._vigil(), ["--accepted", str(tmp / "acc.json"), "--sitecheck", "", "--verdict", ""])
            self.assertEqual((code, text.splitlines()[0][:22]), (0, "all programs current a"), text)
            self.assertIn("accepted: Vigil: source threatcluster", text)
            code, text = run(tmp, snap(), self._vigil(), ["--accepted", str(tmp / "missing.json"), "--sitecheck", "", "--verdict", ""])
            self.assertEqual(code, 1)
            self.assertIn("watch_accepted.json could not be read", text)
            self.assertIn("source threatcluster is listed but was not read", text)

    def test_the_shipped_list_is_complete_and_names_only_documented_sources(self):
        import json
        doc = json.loads((ROOT / "config" / "watch_accepted.json").read_text(encoding="utf-8"))
        good, problems = watch.load_accepted(doc)
        self.assertEqual(problems, [])
        self.assertEqual([(e["program"], e["source"]) for e in good if "problem" not in e], [("vigil", "threatcluster")])
        self.assertEqual([e["problem"] for e in good if "problem" in e], ["unread:headwind:dgtresor-gels", "fault:launch:read:A1694/26-NTTT"])

    def test_a_health_file_of_the_wrong_shape_is_a_problem_not_quiet(self):
        for bad in ({}, {"programs": []}, {"programs": {"vis": {}}}, [], "x"):
            self.assertEqual(len(watch.check_health(bad)), 1, bad)
        self.assertEqual(watch.check_health({"programs": [None, {"id": "vis", "dropped": "x"}]}), [])

    def test_dropped_items_fail_the_run(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            code, out = run(Path(d), snap(), health(cordon=(1, ["cordon:z: geometry has no rings"])))
        self.assertEqual(code, 1)
        self.assertIn("Cordon: 1 malformed item", out)

    def test_a_missing_health_file_fails_the_run_and_says_what_was_not_checked(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            code, out = run(Path(d), snap())
        self.assertEqual(code, 1)
        self.assertIn("health.json could not be read", out)
        self.assertIn("malformed items were not checked", out)

    def test_health_json_is_read_beside_the_snapshot_on_the_site(self):
        self.assertEqual(watch.beside(watch.SNAPSHOT, "health.json"), "https://cop.theintelligence.company/data/health.json")

    def test_dispatched_runs_never_test(self):
        text = (ROOT / ".github" / "workflows" / "watch.yml").read_text(encoding="utf-8")
        self.assertIn("default: false", text)
        self.assertIn("inputs.test_failure", text)

    def test_the_workflow_runs_apart_from_the_build_and_keeps_the_ping_address_secret(self):
        text = (ROOT / ".github" / "workflows" / "watch.yml").read_text(encoding="utf-8")
        self.assertIn("python tools/suite_watch.py", text)
        self.assertIn("secrets.HC_PING_URL", text)
        self.assertNotIn("hc-ping.com", text, "the address lives in the secret, never in the file")
        self.assertNotIn("push:", text, "a push to main must not start the watchdog")


def sitecheck(finished="2026-11-14T17:11:00Z", **bad):
    """The hub's site check as tic-sitecheck/1 writes it: one result per page, ok or with its problems."""
    results = [{"id": "hub", "url": "https://theintelligence.company/", "ok": True, "problems": [],
                "failed_requests": ["404 https://theintelligence.company/favicon.ico"]}]
    for pid, problems in bad.items():
        results.append({"id": pid, "url": f"https://{pid}.theintelligence.company/", "ok": False,
                        "problems": problems})
    return {"contract": "tic-sitecheck/1", "finished_at": finished, "sites": len(results),
            "ok": sum(r["ok"] for r in results), "results": results}


class VerdictAge(unittest.TestCase):
    def sync(self, *runs, jobs=None):
        """check_verdict_sync on runs given as (event, updated_at); jobs is the sync job's conclusion by run."""
        listed = [{"event": e, "updated_at": t, "conclusion": "success", "jobs_url": str(n)}
                  for n, (e, t) in enumerate(runs)]

        def read(url):
            return {"jobs": [{"name": "gate", "conclusion": "success"},
                             {"name": "sync", "conclusion": (jobs or {})[int(url)]}]}
        return watch.check_verdict_sync({"workflow_runs": listed}, NOW, read)

    def test_an_old_scorecard_is_no_problem_and_one_with_no_time_is(self):
        self.assertEqual(watch.check_verdict({"generated_at": "2026-11-01T00:00:00Z"}), [])
        self.assertEqual(len(watch.check_verdict({})), 1)
        self.assertEqual(len(watch.check_verdict([])), 1)

    def test_a_recent_sync_has_no_problems(self):
        self.assertEqual(self.sync(("workflow_dispatch", "2026-11-14T13:21:00Z")), [])

    def test_a_sync_over_48_hours_ago_is_named(self):
        [p] = self.sync(("workflow_dispatch", "2026-11-12T20:00:00Z"))
        self.assertEqual((p.id, p.waits), ("verdict-sync-age", False))
        self.assertIn("49.0 h", p)

    def test_a_scheduled_run_counts_only_when_its_sync_job_ran(self):
        old, skipped = ("workflow_dispatch", "2026-11-12T13:21:00Z"), ("schedule", "2026-11-14T04:00:00Z")
        self.assertEqual([p.id for p in self.sync(skipped, old, jobs={0: "skipped"})], ["verdict-sync-age"])
        self.assertEqual(self.sync(skipped, old, jobs={0: "success"}), [])

    def test_no_runs_or_a_wrong_shape_is_a_problem_not_quiet(self):
        for bad in ({}, [], {"workflow_runs": []}, {"workflow_runs": [None]}):
            self.assertEqual([p.id for p in watch.check_verdict_sync(bad, NOW, None)], ["verdict-sync-none"], bad)


class SiteCheck(unittest.TestCase):
    def test_every_page_passing_has_no_problems_and_failed_requests_are_evidence_only(self):
        self.assertEqual(watch.check_sitecheck(sitecheck(), NOW), [])

    def test_a_failed_page_is_named_with_its_reasons_and_address(self):
        problems = watch.check_sitecheck(sitecheck(cordon=["no house bar", "map did not draw"]), NOW)
        self.assertEqual(problems, ["Site check: cordon page failed (no house bar; map did not draw), "
                                    "https://cordon.theintelligence.company/"])

    def test_an_old_run_means_the_site_check_stopped(self):
        problems = watch.check_sitecheck(sitecheck(finished="2026-11-14T05:11:00Z"), NOW)
        self.assertEqual(len(problems), 1)
        self.assertIn("last run finished 15.8 h ago (limit 14 h)", problems[0])
        self.assertEqual(watch.check_sitecheck(sitecheck(finished="2026-11-14T08:00:00Z"), NOW), [])

    def test_a_document_of_the_wrong_shape_is_a_problem_not_quiet(self):
        for bad in ({}, [], "x", {"contract": "tic-sitecheck/1", "finished_at": "2026-11-14T17:11:00Z"},
                    {"contract": "tic-sitecheck/1", "finished_at": "2026-11-14T17:11:00Z", "results": []}):
            self.assertTrue(watch.check_sitecheck(bad, NOW), bad)

    def test_a_failed_page_fails_the_run_when_a_site_check_is_given(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            sc = Path(d) / "sitecheck.json"
            sc.write_text(json.dumps(sitecheck(finished=datetime.now(timezone.utc).isoformat(),
                                               elements=["HTTP 503"])), encoding="utf-8")
            code, out = run(Path(d), snap(), health(), ["--sitecheck", str(sc)])
            self.assertEqual(code, 1)
            self.assertIn("Site check: elements page failed (HTTP 503)", out)
            code, out = run(Path(d), snap(), health(), ["--sitecheck", str(Path(d) / "missing.json")])
            self.assertEqual(code, 1)
            self.assertIn("pages were not checked", out)

    def test_a_local_snapshot_reads_no_site_check_unless_asked(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(run(Path(d), snap(), health())[0], 0)
        self.assertEqual(watch.SITECHECK, "https://tic-sitecheck.metacog.workers.dev/")


def build(n):
    """The snapshot time of build n: each run that reads a new build gets a later one."""
    return f"2026-11-14T{n:02d}:20:00Z"


LATE = {"name": "Vigil", "state": "late", "data_as_of": "2026-11-14T00:00:00Z"}
STALE = {"name": "Vigil", "state": "stale", "data_as_of": "2026-11-13T00:00:00Z"}


class TwoInARow(unittest.TestCase):
    """With --state, a problem one bad read can cause is confirmed only when the run before saw it too; every other
    problem at once. A confirmed problem fails one run. Each test drives main() through a sequence of runs."""

    def setUp(self):
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.state = self.dir / "state.json"

    def tearDown(self):
        self._tmp.cleanup()

    def go(self, snapshot, health_doc=None, extra=(), snapshot_error=None):
        """One run with the record kept in self.state; snapshot_error makes the snapshot unreadable with it."""
        from unittest import mock
        args = ["--state", str(self.state), *extra]
        if snapshot_error is None:
            return run(self.dir, snapshot, health_doc or health(), args)
        real = watch.read_json

        def read(where):
            if where.endswith("today.geojson"):
                raise snapshot_error
            return real(where)
        with mock.patch.object(watch, "read_json", read):
            return run(self.dir, snapshot, health_doc or health(), args)

    def codes(self, runs):
        return [self.go(*r)[0] for r in runs]

    def write_record(self, hours_ago, seen=(), generated_at=None):
        import json
        at = datetime.now(timezone.utc) - timedelta(hours=hours_ago)
        self.state.write_text(json.dumps({"format": watch.STATE_FORMAT, "at": f"{at:%Y-%m-%dT%H:%M:%SZ}",
                                          "generated_at": generated_at, "seen": list(seen)}), encoding="utf-8")

    # 1. A problem's identity is its id, not its wording.
    def test_each_problem_carries_a_stable_id(self):
        p = watch.check(snap(vigil=STALE), NOW)[0]
        self.assertEqual((p.id, p.waits), ("state:vigil", True))
        self.assertEqual(watch.check(snap(vigil=LATE), NOW)[0].id, "state:vigil")
        h = health(elements=(4, ["elements:a: no time"]))
        self.assertEqual([(p.id, p.waits) for p in watch.check_health(h)], [("dropped:elements", False)])
        h["programs"].append({"id": "blackout", "name": "Blackout", "sources": {"not_read": [
            {"id": "ioda-gatech", "state": "failing", "detail": "HTTP 503", "failures": 2}]}})
        self.assertEqual(watch.check_health(h)[-1].id, "unread:blackout:ioda-gatech")
        self.assertEqual(watch.check_sitecheck(sitecheck(orbit=["map did not draw"]), NOW)[0].id,
                         "sitecheck-page:orbit")

    def test_malformed_items_with_other_counts_and_ids_are_one_problem(self):
        runs = [(snap(generated=build(0)),)]
        for n, (count, item) in enumerate(((4, "a"), (5, "b"), (3, "c"), (6, "d")), start=1):
            runs.append((snap(generated=build(n)), health(elements=(count, [f"elements:{item}: no time"]))))
        self.assertEqual(self.codes(runs), [0, 1, 0, 0, 0])

    def test_an_unreadable_snapshot_with_other_errors_fails_the_second_run(self):
        import urllib.error
        errors = [urllib.error.HTTPError(watch.SNAPSHOT, 502, "Bad Gateway", {}, None),
                  urllib.error.HTTPError(watch.SNAPSHOT, 503, "Service Unavailable", {}, None),
                  TimeoutError("timed out")]
        codes = [self.go(snap(generated=build(0)))[0]] + [self.go(snap(), snapshot_error=e)[0] for e in errors]
        self.assertEqual(codes, [0, 0, 1, 0])

    def test_late_then_stale_is_one_problem_and_fails_once(self):
        runs = [(snap(generated=build(0)),)] + [(snap(generated=build(n), vigil=v),)
                                                for n, v in enumerate((LATE, LATE, STALE, STALE), start=1)]
        self.assertEqual(self.codes(runs), [0, 0, 1, 0, 0])

    def test_first_sighting_warns_second_fails_and_a_clear_run_forgets(self):
        self.assertEqual(self.go(snap(generated=build(0)))[0], 0)
        code, out = self.go(snap(generated=build(1), vigil=STALE))
        self.assertEqual(code, 0)
        self.assertIn("first sighting", out)
        self.assertIn("::warning::", out)
        code, out = self.go(snap(generated=build(2), vigil=STALE))
        self.assertEqual(code, 1)
        self.assertIn('::error::Vigil: state is "stale"', out)
        self.assertEqual(self.go(snap(generated=build(3)))[0], 0)
        self.assertEqual(self.go(snap(generated=build(4), vigil=STALE))[0], 0, "cleared in between: first again")

    def test_a_blip_between_good_runs_never_fails(self):
        late = {"name": "Noisefloor", "state": "late", "data_as_of": "2026-11-13T00:00:00Z"}
        runs = [(snap(generated=build(0)),), (snap(generated=build(1), noisefloor=late),),
                (snap(generated=build(2)),)]
        self.assertEqual(self.codes(runs), [0, 0, 0])

    # 2. No usable record fails at once, as without --state.
    def test_no_record_on_every_run_fails_every_run(self):
        codes = []
        for n in range(3):
            if self.state.exists():
                self.state.unlink()
            codes.append(self.go(snap(generated=build(n), vigil=STALE))[0])
        self.assertEqual(codes, [1, 1, 1])

    def test_unreadable_state_is_no_record_and_fails_at_once(self):
        self.state.write_text("not json", encoding="utf-8")
        code, out = self.go(snap(generated=build(1), vigil=STALE))
        self.assertEqual(code, 1)
        self.assertIn("no usable record of the last run", out)

    def test_a_record_of_another_format_is_no_record(self):
        self.state.write_text('{"at": "2026-11-27T00:00:00Z", "seen": []}', encoding="utf-8")
        self.assertEqual(self.go(snap(generated=build(1), vigil=STALE))[0], 1)

    def test_an_old_record_does_not_turn_a_first_sighting_into_a_wait(self):
        self.write_record(13, generated_at=build(0))
        self.assertEqual(self.go(snap(generated=build(1), vigil=STALE))[0], 1)
        self.write_record(1, generated_at=build(1))
        self.assertEqual(self.go(snap(generated=build(2), vigil=STALE))[0], 0, "a recent empty record is a record")

    def test_the_same_old_record_coming_back_each_run_fails_each_run(self):
        codes = []
        for n in range(3):
            self.write_record(watch.STATE_HOURS + 1, generated_at=build(0))
            codes.append(self.go(snap(generated=build(n + 1), vigil=STALE))[0])
        self.assertEqual(codes, [1, 1, 1])

    def test_the_record_is_written_with_its_build_and_ids(self):
        import json
        self.go(snap(generated=build(1), vigil=STALE))
        doc = json.loads(self.state.read_text(encoding="utf-8"))
        self.assertEqual((doc["format"], doc["generated_at"], doc["seen"]),
                         (watch.STATE_FORMAT, build(1), ["state:vigil"]))

    # 3. Only checks that can blip wait.
    def test_checks_that_cannot_blip_fail_on_their_first_run(self):
        import json
        now = datetime.now(timezone.utc)
        sc = self.dir / "sitecheck.json"
        vd = self.dir / "sync.json"
        ahead = f"{now + timedelta(hours=2):%Y-%m-%dT%H:%M:%SZ}"
        cases = {
            "snapshot age": dict(snapshot=snap(generated=f"{now - timedelta(hours=6.5):%Y-%m-%dT%H:%M:%SZ}"),
                                 extra=["--cop-hours", "6"]),
            "future data time": dict(snapshot=snap(elements={"name": "Elements", "state": "fresh",
                                                             "data_as_of": ahead})),
            "malformed items": dict(snapshot=snap(), health_doc=health(elements=(1, []))),
            "failed page": dict(snapshot=snap(), extra=["--sitecheck", str(sc)]),
            "old site check": dict(snapshot=snap(), extra=["--sitecheck", str(sc), "--sitecheck-hours", "0.0001"]),
            "old Verdict sync": dict(snapshot=snap(), extra=["--verdict-sync", str(vd)]),
            "accepted list": dict(snapshot=snap(), extra=["--accepted", str(self.dir / "accepted.json")]),
        }
        sc.write_text(json.dumps(sitecheck(finished=f"{now:%Y-%m-%dT%H:%M:%SZ}", orbit=["map did not draw"])),
                      encoding="utf-8")
        vd.write_text(json.dumps({"workflow_runs": [{"event": "workflow_dispatch", "conclusion": "success",
                                                     "updated_at": "2026-11-01T00:00:00Z"}]}), encoding="utf-8")
        (self.dir / "accepted.json").write_text("{}", encoding="utf-8")
        for name, case in cases.items():
            with self.subTest(name):
                self.write_record(0, generated_at=build(0))
                code, out = self.go(case["snapshot"], case.get("health_doc"), case.get("extra", ()))
                self.assertEqual(code, 1, out)
                self.assertIn("::error::", out)
                self.assertNotIn("first sighting", out)

    # 4. A second sighting needs a newer build.
    def test_one_bad_build_read_twice_then_a_good_build_never_fails(self):
        runs = [(snap(generated=build(0)),), (snap(generated=build(1), vigil=STALE),),
                (snap(generated=build(1), vigil=STALE),), (snap(generated=build(2)),)]
        self.assertEqual(self.codes(runs), [0, 0, 0, 0])

    def test_the_same_build_carries_the_sighting_to_the_next_build(self):
        self.go(snap(generated=build(0)))
        self.go(snap(generated=build(1), vigil=STALE))
        code, out = self.go(snap(generated=build(1), vigil=STALE))
        self.assertEqual(code, 0)
        self.assertIn("same build as the last run", out)
        self.assertEqual(self.go(snap(generated=build(2), vigil=STALE))[0], 1)

    # 5. A run that could not read the snapshot does not wipe the programs' sightings.
    def test_a_run_that_could_not_look_is_not_a_clear_run(self):
        codes = [self.go(snap(generated=build(0)))[0], self.go(snap(generated=build(1), vigil=STALE))[0],
                 self.go(snap(), snapshot_error=TimeoutError("timed out"))[0],
                 self.go(snap(generated=build(2), vigil=STALE))[0]]
        self.assertEqual(codes, [0, 0, 0, 1])

    # 6. A failed run names what failed it.
    def test_a_failed_run_annotates_its_confirmed_problems_as_errors(self):
        late = {"name": "Noisefloor", "state": "late", "data_as_of": "2026-11-13T00:00:00Z"}
        self.go(snap(generated=build(0)))
        self.go(snap(generated=build(1), vigil=STALE))
        code, out = self.go(snap(generated=build(2), vigil=STALE, noisefloor=late))
        self.assertEqual(code, 1)
        self.assertIn('::error::Vigil: state is "stale"', out)
        self.assertIn('::warning::first sighting (fails if still there next run): Noisefloor: state is "late"', out)
        self.assertNotIn("::error::Noisefloor", out)

    def test_without_state_a_problem_fails_at_once(self):
        self.assertEqual(run(self.dir, snap(vigil=STALE), health())[0], 1)

    def test_a_test_failure_fails_on_its_first_run_and_is_never_remembered(self):
        import json
        self.write_record(0, generated_at=build(0))
        code, out = self.go(snap(generated=build(1)), extra=["--test-failure"])
        self.assertEqual(code, 1)
        self.assertIn("TEST:", out)
        self.assertEqual(json.loads(self.state.read_text(encoding="utf-8"))["seen"], [])

    def test_the_workflow_keeps_the_record_in_the_cache_and_its_schedule(self):
        text = (ROOT / ".github" / "workflows" / "watch.yml").read_text(encoding="utf-8")
        self.assertIn("python tools/suite_watch.py --state watch-state.json", text)
        self.assertIn('cron: "47 */3 * * *"', text)
        self.assertNotIn("at worst an alert comes one run late", text)
        self.assertIn("--open watch-open.json", text)
        self.assertIn("cancel-in-progress: false", text, "a run stopped after it recorded an alert would lose it")


class OneAlertAProblem(unittest.TestCase):
    """sort_alerts over runs 3 hours apart: which runs a problem fails."""
    LINT = watch.Problem("Orbit: 15 contract lint errors in its feed", "lint:orbit")
    PAGE = watch.Problem("Site check: cop page failed", "sitecheck-page:cop")
    SOURCE = watch.Problem("Blackout: source odin-ornl is listed but was not read", "unread:blackout:odin-ornl")

    def fails(self, runs, opened=()):
        """The run numbers that fail, given each run's problems; `opened` is the record before the first run."""
        record, out = (None if opened is None else dict(opened)), []
        for n, problems in enumerate(runs):
            new, _, _, record = watch.sort_alerts(problems, problems, record, NOW + timedelta(hours=3 * n))
            if new:
                out.append(n)
        return out

    def test_a_lasting_problem_fails_one_run(self):
        self.assertEqual(self.fails([[self.PAGE]] * 20), [0])

    def test_a_new_problem_fails_a_run_while_an_old_one_lasts(self):
        self.assertEqual(self.fails([[self.PAGE], [self.PAGE], [self.PAGE, self.LINT], [self.PAGE, self.LINT]]), [0, 2])

    def test_a_source_not_read_fails_a_run_at_24_hours_and_only_then(self):
        self.assertEqual(self.fails([[self.SOURCE]] * 20), [8])
        self.assertEqual(self.fails([[self.SOURCE]] * 7 + [[]] + [[self.SOURCE]] * 7), [], "each outage was shorter")

    def test_a_cleared_problem_that_returns_fails_again(self):
        self.assertEqual(self.fails([[self.PAGE], [], [self.PAGE]]), [0, 2])

    def test_a_lint_error_back_within_a_day_is_the_same_problem(self):
        self.assertEqual(self.fails([[self.LINT], [], [self.LINT], [], [], [self.LINT]]), [0])
        self.assertEqual(self.fails([[self.LINT]] + [[]] * 10 + [[self.LINT]]), [0, 11])

    def test_no_record_fails_the_run_for_everything_and_then_remembers(self):
        self.assertEqual(self.fails([[self.PAGE, self.SOURCE]] * 12, opened=None), [0])

    def test_a_run_that_could_not_look_neither_clears_nor_repeats(self):
        blind = watch.Problem("Site check: the latest run could not be read", "sitecheck-unreadable", waits=True)
        record = watch.sort_alerts([self.PAGE], [self.PAGE], {}, NOW)[3]
        record = watch.sort_alerts([], [blind], record, NOW + timedelta(hours=3))[3]
        new, _, still, _ = watch.sort_alerts([self.PAGE], [self.PAGE], record, NOW + timedelta(hours=6))
        self.assertEqual((new, still), ([], [self.PAGE]))

    def test_every_document_check_is_covered_by_its_unreadable_problem(self):
        import re
        ids = set(re.findall(r'"([a-z-]+-unreadable)"', (ROOT / "tools" / "suite_watch.py").read_text(encoding="utf-8")))
        self.assertEqual(ids - set(watch.NOT_LOOKED), {"accepted-unreadable"})

    def test_main_lists_open_problems_and_pings_fail_only_for_a_test(self):
        import json
        import os
        import tempfile
        from unittest import mock
        with tempfile.TemporaryDirectory() as d:
            tmp, pings = Path(d), []
            bad = health(elements=(2, ["elements:a: no time"]))
            args = ["--state", str(tmp / "state.json"), "--open", str(tmp / "open.json")]
            env = {"HC_PING_URL": "https://ping.example/x", "GITHUB_STEP_SUMMARY": str(tmp / "summary.md")}
            with mock.patch.object(watch, "ping", lambda url, body: pings.append(url)), mock.patch.dict(os.environ, env):
                codes = [run(tmp, snap(), h, [*args, *more])[0]
                         for h, more in ((health(), ()), (bad, ()), (bad, ()), (bad, ["--test-failure"]))]
            doc = json.loads((tmp / "open.json").read_text(encoding="utf-8"))
            table = (tmp / "summary.md").read_text(encoding="utf-8")
        self.assertEqual(codes, [0, 1, 0, 1])
        self.assertEqual(pings, ["https://ping.example/x"] * 3 + ["https://ping.example/x/fail"])
        self.assertEqual(doc["format"], "suite-watch-open/1")
        [row] = [r for r in doc["problems"] if r["id"] == "dropped:elements"]
        self.assertEqual(row["status"], "still open")
        self.assertTrue(row["since"] and row["alerted"])
        self.assertIn("| still open |", table)


class MoreChecks(unittest.TestCase):
    def prog(self, **extra):
        return {"programs": [{"id": "launch", "name": "Launch", "state": "fresh", "items": 5,
                              "lint": {"errors": 0, "warnings": 3, "examples": []}, **extra}]}

    def test_lint_warnings_pass_and_lint_errors_wait_for_a_newer_build(self):
        self.assertEqual(watch.check_health(self.prog()), [])
        [p] = watch.check_health(self.prog(lint={"errors": 2, "examples": ["a: bad date"]}))
        self.assertEqual((p.id, p.waits), ("lint:launch", True))
        seen = {"seen": {"lint:launch"}, "generated_at": "g1"}
        self.assertEqual(watch.confirm([p], {"seen": set(), "generated_at": "g0"}, "g1"), ([], [p], []))
        self.assertEqual(watch.confirm([p], seen, "g1"), ([], [], [p]), "the same build confirms nothing")
        self.assertEqual(watch.confirm([p], seen, "g2"), ([p], [], []), "still there in the next build: it fails")
        self.assertEqual(watch.confirm([p], None, "g1"), ([p], [], []), "with no record it fails at once")
        self.assertIn("2 contract lint errors", p)
        self.assertIn("a: bad date", p)

    def test_a_fresh_program_with_no_items_waits_for_a_newer_build(self):
        [p] = watch.check_health(self.prog(items=0))
        self.assertEqual((p.id, p.waits), ("empty:launch", True))
        self.assertEqual(watch.check_health(self.prog(items=0, state="stale")), [])
        seen = {"seen": {"empty:launch"}, "generated_at": "g1"}
        self.assertEqual(watch.confirm([p], seen, "g1"), ([], [], [p]))
        self.assertEqual(watch.confirm([p], seen, "g2"), ([p], [], []))

    def test_triage_must_come_from_the_snapshot_read(self):
        gen = "2026-11-14T20:20:00Z"
        self.assertEqual(watch.check_triage({"snapshot_generated_at": gen}, gen), [])
        old = watch.check_triage({"snapshot_generated_at": "2026-11-14T18:20:00Z"}, gen)
        self.assertEqual([p.id for p in old], ["triage-stale"])
        self.assertEqual([p.id for p in watch.check_triage({}, gen)], ["triage-no-time"])

    def test_a_stopped_or_missing_ledger_is_a_problem(self):
        def doc(at):
            return {"assets": [{"name": "2026-11-14.jsonl.gz", "updated_at": "2026-11-14T20:00:00Z"},
                               {"name": "state.json.gz", "updated_at": at}]}
        self.assertEqual(watch.check_ledger(doc("2026-11-14T20:00:00Z"), NOW), [])
        self.assertEqual([p.id for p in watch.check_ledger(doc("2026-11-14T10:00:00Z"), NOW)], ["ledger-age"])
        self.assertEqual([p.id for p in watch.check_ledger({"assets": []}, NOW)], ["ledger-no-state"])

    def test_a_stopped_triage_log_is_a_problem(self):
        doc = {"assets": [{"name": "state.json.gz", "updated_at": "2026-11-14T10:00:00Z"}]}
        got = watch.check_ledger(doc, NOW, name="triage log", key="triage-log")
        self.assertEqual([p.id for p in got], ["triage-log-age"])
        self.assertIn("triage log", got[0])
        self.assertEqual([p.id for p in watch.check_ledger({}, NOW, name="triage log", key="triage-log")],
                         ["triage-log-no-state"])

    def test_a_missing_daily_brief_is_a_waiting_problem(self):
        day = datetime(2026, 12, 7, 15, 0, tzinfo=timezone.utc)
        has = {"briefs": [{"day": "2026-12-07"}, {"day": "2026-12-06"}]}
        old = {"briefs": [{"day": "2026-12-06"}]}
        self.assertEqual(watch.check_brief(has, day), [])
        got = watch.check_brief(old, day)
        self.assertEqual([(p.id, p.waits) for p in got], [("brief-late", True)])
        self.assertEqual(watch.check_brief(old, day.replace(hour=13)), [], "not due before 14:00 UTC")
        self.assertEqual([p.id for p in watch.check_brief({}, day)], ["brief-late"])

    def test_a_server_that_does_not_answer_is_a_waiting_problem(self):
        [p] = watch.check_mcp("http://127.0.0.1:1/mcp")
        self.assertEqual((p.id, p.waits), ("mcp-down", True))

    def test_the_registry_listing_is_compared_with_the_server_and_the_repository(self):
        listing = {"server": {"name": "io.github.metacog-osint/cop", "version": "0.2.3"}}
        ids = lambda *a: [p.id for p in watch.check_registry(*a)]  # noqa: E731
        self.assertEqual(ids(listing, "0.2.3", "0.2.3"), [])
        self.assertEqual(ids(listing, None, "0.2.3"), [], "a server that did not answer is mcp-down, not this")
        self.assertEqual(ids(listing, "0.3.0", "0.3.0"), ["registry-behind"])
        self.assertEqual(ids(listing, "0.2.3", "0.3.0"), ["registry-behind"])
        [p] = watch.check_registry(listing, "0.3.0", None)
        self.assertIn("lists version 0.2.3; the live server is 0.3.0 and server.json is not known", p)
        for bad in ({}, {"server": {}}, []):
            self.assertEqual(ids(bad, "0.2.3", "0.2.3"), ["registry-unreadable"])

    def test_a_listing_behind_is_held_a_day_then_fails_one_run(self):
        self.assertEqual(watch.hold_hours("registry-behind"), watch.REGISTRY_HOURS)
        self.assertEqual(watch.hold_hours("registry-unreadable"), watch.REGISTRY_HOURS)

    def test_the_live_version_is_read_from_initialize(self):
        from unittest import mock
        good = '{"result": {"serverInfo": {"name": "cop", "version": "0.3.0"}}}'
        with mock.patch.object(watch, "ask_mcp", return_value=good):
            self.assertEqual(watch.live_version("u"), "0.3.0")
        with mock.patch.object(watch, "ask_mcp", side_effect=OSError("down")):
            self.assertIsNone(watch.live_version("u"))

    def test_the_new_files_are_read_when_named(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            code, out = run(Path(d), snap(), health(), ["--triage", str(Path(d) / "none.json")])
            self.assertEqual(code, 1)
            self.assertIn("triage.json could not be read", out)


class WhatTheWatchMissed(unittest.TestCase):
    GEN = "2026-11-14T20:20:00Z"

    def test_a_configured_program_missing_from_the_snapshot_is_named(self):
        [p] = watch.check_missing({"cop_programs": {"vigil": {}}}, ["vigil", "relief"])
        self.assertEqual((p.id, p.waits), ("missing:relief", True))

    def test_a_join_file_must_come_from_the_picture(self):
        self.assertEqual(watch.check_join("direction", {"generated_at": self.GEN}, self.GEN), [])
        self.assertEqual(watch.check_join("lanes", {"generated_at": "2026-11-14T20:25:00Z"}, self.GEN), [])
        for doc in ({}, {"snapshot_generated_at": "2026-11-14T18:20:00Z"}):
            self.assertEqual([p.id for p in watch.check_join("three-signal", doc, self.GEN)], ["join:three-signal"])

    def test_empty_picks_are_a_problem(self):
        self.assertEqual(watch.check_picks({"picks": [1]}), [])
        self.assertEqual([p.id for p in watch.check_picks({"picks": []})], ["picks-empty"])

    def test_a_removed_join_file_fails_the_run(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            code, out = run(Path(d), snap(), health(), ["--joins", str(Path(d) / "nowhere")])
        self.assertEqual(code, 1)
        self.assertIn("direction.json could not be read", out)

    def test_a_tool_that_errors_is_a_problem_though_initialize_answers(self):
        from unittest import mock
        answers = ['{"result":{"serverInfo":{}}}', '{"result":{"content":[],"isError":true}}']
        with mock.patch.object(watch, "ask_mcp", side_effect=answers):
            self.assertEqual([p.id for p in watch.check_mcp("u")], ["mcp-tools"])

    def test_the_answers_are_parsed_whatever_their_spacing_or_framing(self):
        from unittest import mock
        init = 'event: message\ndata: {"result": {"serverInfo": {"name": "cop"}}, "jsonrpc": "2.0", "id": 1}\n\n'
        good = 'event: message\ndata: {"result": {"content": [{"type": "text", "text": "{}"}]}, "id": 1}\n\n'

        def ids(*answers):
            with mock.patch.object(watch, "ask_mcp", side_effect=list(answers)):
                return [p.id for p in watch.check_mcp("u")]
        self.assertEqual(ids(init, good), [])
        self.assertEqual(ids('{"result":{"serverInfo":{}}}', '{"result":{"content":[]}}'), [])
        # an error result with a space after the colon, in a stream and as a plain body
        self.assertEqual(ids(init, 'data: {"result": {"content": [], "isError": true}, "id": 1}\n\n'), ["mcp-tools"])
        self.assertEqual(ids(init, '{"result": {"content": [], "isError": true}}'), ["mcp-tools"])
        # a JSON-RPC error, and a result whose text only mentions the words
        self.assertEqual(ids(init, '{"error": {"code": -32602, "message": "no \\"content\\" here"}, "id": 1}'),
                         ["mcp-tools"])
        self.assertEqual(ids(init, "<html>bad gateway</html>"), ["mcp-tools"])
        self.assertEqual(ids('{"error": {"message": "no \\"serverInfo\\""}}', good), ["mcp-down"])
        self.assertEqual(ids("<html>\"serverInfo\"</html>", good), ["mcp-down"])


class AcceptProblem(unittest.TestCase):
    """A standing problem can be accepted by its id, with a reason and an until date."""
    NOW = datetime(2026, 12, 7, 20, 0, tzinfo=timezone.utc)

    def entries(self, **extra):
        e = {"problem": "lint:wake", "reason": "Wake is fixing its data_as_of order", "until": "2026-12-14", **extra}
        good, bad = watch.load_accepted({"accepted": [e]})
        self.assertEqual(bad, [])
        return good

    def test_a_named_problem_is_accepted_until_its_date(self):
        p = watch.Problem("Wake: 7 contract lint errors in its feed", "lint:wake")
        notes = []
        self.assertEqual(watch.accept_problems([p], self.entries(), self.NOW, notes), [])
        self.assertTrue(notes[0].startswith("accepted: Wake: 7 contract lint errors"))
        later = self.NOW + timedelta(days=8)
        self.assertEqual(watch.accept_problems([p], self.entries(), later), [p])

    def test_another_id_or_text_is_still_a_problem(self):
        other = watch.Problem("Headwind: 1 contract lint error in its feed", "lint:headwind")
        self.assertEqual(watch.accept_problems([other], self.entries(), self.NOW), [other])
        p = watch.Problem("Wake: 7 contract lint errors (first: geometry)", "lint:wake")
        self.assertEqual(watch.accept_problems([p], self.entries(detail_has="later than published_at"), self.NOW), [p])

    def test_a_problem_entry_without_a_reason_accepts_nothing(self):
        good, bad = watch.load_accepted({"accepted": [{"problem": "lint:wake", "until": "2026-12-14"}]})
        self.assertEqual((good, [b.id for b in bad]), ([], ["accepted-entry:0"]))


def faults(*entries, generated="2026-11-14T20:00:00Z", schema="launch-faults/1"):
    """A launch-faults/1 document as Launch publishes it (data/faults.json)."""
    return {"schema": schema, "generated_at": generated, "faults": list(entries)}


PARTIAL = {"id": "read:A6508/26 ZLHW", "kind": "partial-read", "program": "launch", "opened": "2026-11-14T06:00:00Z",
           "deadline": "2026-11-16T13:00:00Z", "subject": "A6508/26 ZLHW Jiuquan closure read in part",
           "detail": "D) 0220-0438 ON 18 left over", "link": "https://launch.theintelligence.company/#A6508"}


class ProgramFaults(unittest.TestCase):
    """A program's own faults file: each fault is a problem that carries its deadline into --open."""

    def test_each_fault_is_a_problem_with_its_deadline(self):
        [p] = watch.check_faults("launch", faults(PARTIAL), NOW)
        self.assertEqual((p.id, p.waits), ("fault:launch:read:A6508/26-ZLHW", False))
        self.assertEqual(p.fault["deadline"], watch.when("2026-11-16T13:00:00Z"))
        self.assertIn("partial-read: A6508/26 ZLHW Jiuquan closure read in part", p)
        self.assertIn("deadline 2026-11-16T13:00:00Z", p)

    def test_no_faults_is_no_problem(self):
        self.assertEqual(watch.check_faults("launch", faults(), NOW), [])

    def test_a_file_of_the_wrong_shape_old_or_with_bad_entries_is_a_problem_not_quiet(self):
        def ids(doc):
            return [p.id for p in watch.check_faults("launch", doc, NOW)]
        self.assertEqual(ids(faults(schema="orbit-faults/1")), ["faults-shape:launch"])
        self.assertEqual(ids({"schema": "launch-faults/1"}), ["faults-shape:launch"])
        self.assertEqual(ids(["x"]), ["faults-shape:launch"])
        self.assertEqual(ids(faults(generated=None)), ["faults-no-time:launch"])
        self.assertEqual(ids(faults(generated="2026-11-13T10:00:00Z")), ["faults-age:launch"])
        self.assertEqual(ids(faults({"id": "x"}, "y", {**PARTIAL, "deadline": "soon"})),
                         ["fault:launch:read:A6508/26-ZLHW", "faults-entries:launch"])

    def test_a_missing_faults_file_is_a_waiting_problem_not_a_crash(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            code, out = run(Path(d), snap(), health(), ["--faults", f"launch={Path(d) / 'faults.json'}"])
        self.assertEqual(code, 1)
        self.assertIn("Launch: faults.json could not be read", out)
        self.assertIn("faults-unreadable:launch", watch.NOT_LOOKED)

    def test_a_local_snapshot_reads_no_faults_file_unless_asked(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(run(Path(d), snap(), health())[0], 0)

    def test_the_open_document_carries_each_fault_with_its_deadline(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            fresh = watch.stamp(datetime.now(timezone.utc))  # main() reads the clock
            (tmp / "faults.json").write_text(json.dumps(faults(PARTIAL, generated=fresh)), encoding="utf-8")
            args = ["--faults", f"launch={tmp / 'faults.json'}", "--open", str(tmp / "open.json")]
            code, out = run(tmp, snap(), health(), args)
            doc = json.loads((tmp / "open.json").read_text(encoding="utf-8"))
        self.assertEqual(code, 1)
        [row] = doc["problems"]
        self.assertEqual({k: row[k] for k in ("id", "program", "deadline", "since", "link")},
                         {"id": "fault:launch:read:A6508/26-ZLHW", "program": "launch",
                          "deadline": "2026-11-16T13:00:00Z", "since": "2026-11-14T06:00:00Z",
                          "link": "https://launch.theintelligence.company/#A6508"})

    def test_a_run_that_could_not_read_the_faults_file_neither_clears_nor_repeats_them(self):
        [fault] = watch.check_faults("launch", faults(PARTIAL), NOW)
        blind = watch.Problem("Launch: faults.json could not be read", "faults-unreadable:launch", waits=True)
        record = watch.sort_alerts([fault], [fault], {}, NOW)[3]
        record = watch.sort_alerts([], [blind], record, NOW + timedelta(hours=3))[3]
        new, _, still, _ = watch.sort_alerts([fault], [fault], record, NOW + timedelta(hours=6))
        self.assertEqual((new, still), ([], [fault]))


class FrozenItems(unittest.TestCase):
    NOW = watch.when("2026-12-07T12:00:00Z")

    def prog(self, **extra):
        return {"programs": [{"id": "cordon", "name": "Cordon", "state": "fresh", "items": 3,
                              "items_max_hours": 72, "newest_item": "2026-12-01T00:00:00Z", **extra}]}

    def ids(self, **extra):
        return [p.id for p in watch.check_health(self.prog(**extra), now=self.NOW)]

    def test_old_items_behind_a_fresh_feed_are_reported(self):
        self.assertEqual(self.ids(), ["frozen:cordon"])

    def test_recent_items_and_grey_programs_are_not(self):
        self.assertEqual(self.ids(newest_item="2026-12-06T00:00:00Z"), [])
        self.assertEqual(self.ids(state="stale"), [])

if __name__ == "__main__":
    unittest.main()
