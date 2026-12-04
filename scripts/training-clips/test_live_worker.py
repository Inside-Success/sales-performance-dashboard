import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

import live_worker

from live_worker import eligible


class TrackerEvidenceTests(unittest.TestCase):
    def test_published_main_recording_can_be_its_own_segment(self):
        self.assertTrue(eligible({"intro", "segment", "duration"}))

    def test_withdrawn_source_overrides_both_trackers(self):
        self.assertFalse(eligible({"withdrawn", "intro", "duration"}))

    def test_secondary_segment_does_not_create_a_second_clip(self):
        self.assertFalse(eligible({"segment", "duration"}))

    def test_duration_proof_can_resolve_uncertainty_but_not_an_exclusion(self):
        self.assertTrue(eligible({"duration", "unclear"}))
        self.assertFalse(eligible({"duration", "excluded"}))
        self.assertFalse(eligible({"unclear"}))


class SheetRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.db = MagicMock()
        self.pick = dict(id="12345678-abcd-1234-abcd-123456789012", topic="Topic",
                         rep="Rep", show="Show", moment=["Moment"], date="Date",
                         duration="1m", range="0–1")
        self.db.execute.side_effect = lambda sql, *args: (
            [(self.pick,)] if "SELECT pick FROM (" in sql else []
        )
        self.sheet = [live_worker.HEADER]
        self.steps = []
        self.faults = {}

        def bridge(tag, body):
            self.steps.append(tag)
            fault = self.faults.get(len(self.steps))
            if tag == "sheetWrite" and fault != "before":
                self.sheet = body["values"]
            if fault:
                if isinstance(fault, BaseException):
                    raise fault
                raise self.http_error(502)
            return {"values": self.sheet}

        self.enterContext(patch.object(live_worker, "bridge", bridge))
        self.sleep = self.enterContext(patch.object(live_worker.time, "sleep"))
        self.enterContext(patch.object(live_worker.model, "review", side_effect=AssertionError))

    def sync(self):
        live_worker.sync_sheet(self.db)

    @staticmethod
    def http_error(code):
        return HTTPError("masked", code, "test", {}, None)

    def published(self):
        return any("SET status='published'" in c.args[0] for c in self.db.execute.call_args_list)

    def test_initial_gateway_failure(self):
        self.faults = {1: self.http_error(502)}
        self.sync()
        self.assertEqual(self.steps, ["sheetRead", "sheetRead", "sheetWrite", "sheetRead"])
        self.assertTrue(self.published())

    def test_write_failed_before_delivery(self):
        self.faults = {2: "before"}
        self.sync()
        self.assertEqual(self.steps.count("sheetWrite"), 2)
        self.assertTrue(self.published())

    def test_lost_write_ack_or_readback(self):
        for step in (2, 3):
            with self.subTest(step=step):
                self.steps.clear()
                self.sheet = self.sheet[:1]
                self.db.execute.reset_mock()
                self.faults = {step: TimeoutError()}
                self.sync()
                self.assertEqual(self.steps.count("sheetWrite"), 1)
                self.assertEqual(self.steps[-1], "sheetRead")
                self.assertTrue(self.published())

    def test_exhaustion_leaves_ready_for_next_run(self):
        self.faults = dict.fromkeys(range(1, 5), self.http_error(503))
        with self.assertRaises(OSError):
            self.sync()
        self.assertEqual(len(self.steps), 4)
        self.assertEqual(self.sleep.call_count, 3)
        self.assertFalse(self.published())

    def test_access_error_and_foreign_rows_stop(self):
        self.faults = {1: self.http_error(403)}
        with self.assertRaises(OSError):
            self.sync()
        self.faults.clear()
        self.sheet.append(["foreign row"])
        with self.assertRaisesRegex(ValueError, "Unexpected row"):
            self.sync()
        self.sleep.assert_not_called()
        self.assertNotIn("sheetWrite", self.steps)
        self.assertFalse(self.published())

    def test_readback_disagreement_stays_unpublished(self):
        with patch.object(live_worker, "bridge", side_effect=[
            {"values": self.sheet}, {}, {"values": self.sheet}
        ]):
            with self.assertRaisesRegex(ValueError, "readback"):
                self.sync()
        self.sleep.assert_not_called()
        self.assertFalse(self.published())

    def test_rate_limit_respects_retry_after(self):
        error = HTTPError("masked", 429, "test", {"Retry-After": "42"}, None)
        self.faults = {1: error}
        self.sync()
        self.sleep.assert_called_once_with(42)
        self.assertTrue(self.published())
