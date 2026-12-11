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

    def test_duration_proof_cannot_substitute_for_appointment_confirmation(self):
        self.assertFalse(eligible({"duration", "unclear"}))
        self.assertFalse(eligible({"duration"}))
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

    def test_removes_known_eligibility_hold_from_sheet(self):
        self.sync()
        previous_row = self.sheet[1]
        self.steps.clear()
        self.db.execute.side_effect = lambda sql, *args: (
            [(self.pick["id"],)] if "status IN ('withdrawn','eligibility_hold')" in sql else []
        )
        original_bridge = live_worker.bridge

        def bridge(tag, body):
            response = original_bridge(tag, body)
            if tag == "sheetWrite":
                self.assertEqual(body["values"][-1], [""] * 5)
                self.sheet = self.sheet[:1]  # Sheets omits the cleared trailing row.
            return response

        with patch.object(live_worker, "bridge", bridge):
            self.sync()
        self.assertIn(self.pick["id"], previous_row[2])
        self.assertEqual(self.sheet, [live_worker.HEADER])
        self.assertEqual(self.steps, ["sheetRead", "sheetWrite", "sheetRead"])

    def test_rate_limit_respects_retry_after(self):
        error = HTTPError("masked", 429, "test", {"Retry-After": "42"}, None)
        self.faults = {1: error}
        self.sync()
        self.sleep.assert_called_once_with(42)
        self.assertTrue(self.published())


class InventoryRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(live_worker.os.environ, {"TRAINING_CLIPS_INVENTORY_BATCH": "0"}))
        self.calls = ["first", "cached", "last"]
        self.db = MagicMock()
        self.db.__enter__.return_value = self.db
        self.enterContext(patch.object(live_worker, "connect", return_value=self.db))
        self.enterContext(patch.dict(live_worker.os.environ, {"TRAINING_CLIPS_OPENAI_API_KEY": "test"}))
        self.sleep = self.enterContext(patch.object(live_worker.time, "sleep"))
        self.bridge = self.enterContext(patch.object(live_worker, "bridge"))
        self.sync = self.enterContext(patch.object(live_worker, "sync_sheet"))
        self.enterContext(patch.object(live_worker, "source_for", side_effect=lambda row: {
            "call": {"uuid": row["Zoom Meeting UUID"], "entries": []}
        }))
        self.review = self.enterContext(patch.object(live_worker.model, "review", side_effect=lambda *args: {}))
        self.result = self.enterContext(patch.object(live_worker.model, "result", return_value={"candidate": False}))
        self.db.execute.side_effect = self.query

    def query(self, sql, args=()):
        cursor = MagicMock()
        cursor.fetchall.return_value = []
        if "pg_try_advisory_lock" in sql:
            cursor.fetchone.return_value = (True,)
        elif "SELECT * FROM training_clip_tracker_evidence" in sql:
            return [(live_worker.hashlib.sha256(uid.encode()).hexdigest()[:24], "intro")
                    for uid in self.calls]
        elif "SELECT occurrence FROM" in sql:
            cursor.fetchall.return_value = [(uid,) for uid in self.calls]
        elif "SELECT receipt FROM" in sql:
            cursor.fetchone.return_value = ({"id": "saved"} if args == ("cached",) else None,)
        elif "SET status='claimed'" in sql:
            cursor.fetchone.return_value = args
        return cursor

    @staticmethod
    def page(ids, offset=None):
        records = [
            {"id": uid, "fields": {"Zoom Meeting UUID": uid, "Recording File ID": uid,
                                   "Processing Status": "Processed",
                                   "Meeting Start Date": "2026-12-05T12:00:00+00:00"}}
            for uid in ids
        ]
        return {"records": records, "offset": offset}

    def offsets(self):
        return [c.args[1]["offset"] for c in self.bridge.call_args_list]

    def test_middle_page_recovers_with_all_calls_and_single_paid_reviews(self):
        self.bridge.side_effect = [
            self.page(["first"], "p2"), HTTPError("masked", 502, "test", {}, None),
            self.page(["first", "cached"], "p3"), self.page(["last"]),
        ]
        live_worker.main()
        self.assertEqual(self.offsets(), ["", "p2", "p2", "p3"])
        inserts = self.db.cursor.return_value.__enter__.return_value.executemany.call_args_list[0]
        self.assertCountEqual([row[0] for row in inserts.args[1]], self.calls)
        self.assertCountEqual([c.args[1]["uuid"] for c in self.result.call_args_list], self.calls)
        self.assertCountEqual([c.args[0]["call"]["uuid"] for c in self.review.call_args_list],
                              ["first", "last"])
        self.sync.assert_called_once_with(self.db)

    def test_pending_appointment_is_visible_without_a_paid_review(self):
        from contextlib import redirect_stdout
        from io import StringIO

        pending = live_worker.hashlib.sha256(b"pending").hexdigest()[:24]
        query = self.db.execute.side_effect

        def execute(sql, args=()):
            result = query(sql, args)
            if "SELECT * FROM training_clip_tracker_evidence" in sql:
                return result + [(pending, "duration")]
            return result

        self.db.execute.side_effect = execute
        self.bridge.side_effect = [self.page(self.calls + ["pending"], "p2"),
                                   self.page(["pending"])]
        output = StringIO()
        with redirect_stdout(output):
            live_worker.main()
        self.assertIn("Awaiting Money Minute confirmation: 1", output.getvalue())
        self.assertIn(pending, output.getvalue())
        self.assertCountEqual([c.args[1]["uuid"] for c in self.result.call_args_list], self.calls)

    def test_exhaustion_fails_job_before_intake_or_paid_work(self):
        failure = HTTPError("masked", 502, "test", {}, None)
        self.bridge.side_effect = [self.page(["first"], "p2")] + [failure] * 4
        with self.assertRaises(HTTPError) as raised:
            live_worker.main()
        self.assertIs(raised.exception, failure)
        self.assertEqual(self.offsets(), ["", "p2", "p2", "p2", "p2"])
        self.assertEqual([c.args[0] for c in self.sleep.call_args_list], [5, 20, 60])
        self.db.transaction.assert_not_called()
        self.review.assert_not_called()
        self.sync.assert_not_called()

    def test_access_denied_fails_immediately(self):
        self.bridge.side_effect = HTTPError("masked", 403, "test", {}, None)
        with self.assertRaises(HTTPError):
            live_worker.main()
        self.sleep.assert_not_called()
        self.review.assert_not_called()


class ReviewedInventoryTests(unittest.TestCase):
    def test_only_exact_reviewed_call_one_reaches_intake(self):
        db = MagicMock()
        file_id = "1ab00000-0000-0000-0000-000000000000"
        doc_id = "verified-source-document"
        proof = f"reviewed:{file_id}:{doc_id}"

        def tags(uid, *kinds):
            digest = live_worker.hashlib.sha256(uid.encode()).hexdigest()[:24]
            return [(digest, kind) for kind in kinds]

        db.execute.return_value = (
            tags("verified", "intro", proof)
            + tags("wrong-document", "intro", proof)
            + tags("withdrawn", "intro", "withdrawn", proof)
        )
        records = InventoryRecoveryTests.page(
            ["verified", "wrong-document", "withdrawn", "unverified"]
        )["records"]
        for record in records:
            record["fields"].update({"Call #": "Call 1", "Recording File ID": file_id,
                                     "Transcript Google Doc ID": doc_id})
        records[1]["fields"]["Transcript Google Doc ID"] = "different-document"
        with patch.dict(live_worker.os.environ, {"TRAINING_CLIPS_INVENTORY_BATCH": "1"}), patch.object(
            live_worker, "bridge", side_effect=[
                {"batch": True, "pages": 1, "records": []},
                {"batch": True, "pages": 1, "records": records},
            ],
        ) as bridge:
            self.assertEqual(list(live_worker.discover(db)), ["verified"])
        self.assertEqual(bridge.call_args.args, ("inventory", {"batch": True, "reviewedGroups": [[file_id]]}))


    def test_incomplete_batch_keeps_intake_untouched(self):
        db = MagicMock()
        with patch.dict(live_worker.os.environ, {"TRAINING_CLIPS_INVENTORY_BATCH": "1"}), patch.object(
            live_worker, "bridge", return_value={"records": [], "offset": "next-page"}
        ):
            with self.assertRaisesRegex(ValueError, "Incomplete inventory batch"):
                live_worker.discover(db)
        db.transaction.assert_not_called()
