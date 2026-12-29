"""How late each source usually is: what counts, what is left out and counted apart, and when no figure is given."""
import gzip
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import delays as d  # noqa: E402
import gate  # noqa: E402

T0 = datetime(2026, 11, 1, 12, tzinfo=timezone.utc)
KINDS = {"wake:ukmto:ukmto-278": "wake:ukmto", "watchfloor:2026-12-28:country:CU:violence": "watchfloor:country",
         "noisefloor-event-2026-12-28-1": "noisefloor-event", "RL-IFRC-7": "RL-IFRC", "context:2026-12-29_1200Z:15_Cuba": "context",
         "vigil:2026-12-05:actor:0dc216cd": "vigil:actor", "elements:firms:CU": "elements:firms", "launch:upcoming:ll2:1": "launch:upcoming"}


def z(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def line(i, at, event=None, dated=None, program="wake", kind="ukmto", change="new", **props):
    p = {"program": program, "event_start": event and z(event), "data_as_of": dated and z(dated), "published_at": z(at - timedelta(hours=1)),
         "sources": [{"id": "s1", "publisher": "Publisher One"}], **props}
    return {"format": "tic-history/1", "at": z(at), "change": change, "id": f"{program}:{kind}:{i}", "subject_id": f"{program}:{kind}:{i}",
            "program": program, "item": {"properties": p}}


class Delays(unittest.TestCase):
    def run_on(self, lines, before=None):
        with tempfile.TemporaryDirectory() as tmp:
            led, out = Path(tmp) / "ledger", Path(tmp) / "out"
            led.mkdir()
            days = {}
            for x in lines:
                days.setdefault(x["at"][:10], []).append(json.dumps(x))
            for day, rows in days.items():
                with gzip.open(led / f"{day}.jsonl.gz", "wt", encoding="utf-8") as fh:
                    fh.write("\n".join(rows) + "\n")
            doc = d.build(led, out, before, "2026-12-01T00:00:00Z")
            self.assertEqual(json.loads((out / "delays.json").read_text(encoding="utf-8")), doc)
            return doc

    def many(self, n=30, **kw):
        """A first item that opens the source, then n items a day apart in hours of delay 1..n."""
        out = [line("first", T0, T0 - timedelta(days=900), T0 - timedelta(days=900), **kw)]
        for i in range(1, n + 1):
            at = T0 + timedelta(days=5, hours=i)
            out.append(line(i, at, at - timedelta(hours=i), at - timedelta(hours=i / 2, minutes=30), **kw))
        return out

    def test_kinds(self):
        for item_id, kind in KINDS.items():
            self.assertEqual(d.kind_of(item_id), kind)

    def test_median_and_slow_case_and_what_was_there_before(self):
        s = self.run_on(self.many())["sources"][0]
        self.assertEqual((s["program"], s["kind"], s["source"], s["publisher"], s["rows"]), ("wake", "wake:ukmto", "s1", "Publisher One", 31))
        self.assertEqual((s["event"]["n"], s["event"]["median_hours"], s["event"]["slow_hours"]), (30, 15.0, 27.0))
        self.assertEqual(s["event"]["found_late"], 1)
        self.assertEqual(s["dated"]["median_hours"], 8.0)
        self.assertNotIn("day_precision", s["event"])

    def test_too_few_rows_give_no_figure(self):
        s = self.run_on(self.many(d.MIN_ROWS - 1))["sources"][0]
        self.assertEqual(s["event"], {"n": d.MIN_ROWS - 1, "too_few": True, "found_late": 1})

    def test_ahead_months_and_missing_dates_are_counted_apart(self):
        at = T0 + timedelta(days=6)
        rows = self.many() + [line("a", at, at + timedelta(days=2), at - timedelta(hours=1)),
                              line("m", at, at - timedelta(hours=9), at - timedelta(hours=1), event_time_precision="month"),
                              line("n", at, None, at - timedelta(hours=1))]
        s = self.run_on(rows)["sources"][0]
        self.assertEqual((s["event"]["n"], s["event"]["ahead"], s["event"]["no_time"]), (30, 1, 2))

    def test_a_date_that_is_only_the_build_time_gives_no_dated_figure(self):
        rows = self.many()
        for x in rows:
            x["item"]["properties"]["data_as_of"] = x["item"]["properties"]["published_at"]
        s = self.run_on(rows)["sources"][0]
        self.assertTrue(s["build_time_only"])
        self.assertNotIn("dated", s)
        self.assertEqual(s["event"]["n"], 30)

    def test_the_publishers_own_date_is_used_where_the_source_gives_one(self):
        rows = self.many()
        for x in rows[1:]:
            at, _ = d.instant(x["at"])
            x["item"]["properties"]["sources"][0]["published_at"] = z(at - timedelta(hours=4))
        self.assertEqual(self.run_on(rows)["sources"][0]["dated"]["median_hours"], 4.0)

    def test_dates_with_no_time_say_so(self):
        rows = self.many()
        for x in rows[1:]:
            at, _ = d.instant(x["at"])
            x["item"]["properties"]["event_start"] = f"{at:%Y-%m-%d}T00:00:00Z"
        self.assertTrue(self.run_on(rows)["sources"][0]["event"]["day_precision"])

    def test_churn_a_repeat_and_a_later_day_count_for_nothing(self):
        at = T0 + timedelta(days=7)
        churn = line("c", at, at - timedelta(hours=3), at - timedelta(hours=3))
        again = line(1, at, at - timedelta(hours=400), at)
        late = line("z", T0 + timedelta(days=20), T0 + timedelta(days=19), T0 + timedelta(days=19))
        doc = self.run_on(self.many() + [dict(churn, change="ended"), churn, again, late], before="2026-11-15")
        self.assertEqual(doc["sources"][0]["event"]["n"], 30)
        self.assertEqual(doc["window"]["to"], "2026-11-08")

    def test_the_window_is_the_last_closed_days_but_the_first_line_is_the_ledgers(self):
        lines = [(d.instant(x["at"])[0], x["program"], x["id"], x["item"]["properties"], False) for x in self.many()]
        out = d.measure(lines, date(2026, 11, 7), window=2)[0]
        self.assertEqual(out["from_day"], "2026-11-01")
        self.assertEqual(out["rows"], 30)
        self.assertNotIn("found_late", out["event"])

    def test_it_publishes_through_the_gate(self):
        doc = self.run_on(self.many())
        self.assertTrue(gate.review(doc["join"], doc)["may_publish"])
        self.assertRegex(doc["note"], "does not promise")


if __name__ == "__main__":
    unittest.main()
