import unittest
from unittest.mock import Mock, patch

from live import RecordingMissing, recording_for, previously_verified_appointment, booked_return, spoken_sequence, TailReview, guest_channel, IdentityHold, Reconcile, run, Ineligible, process, shared_intervals, verified_input


class LiveTrackerTest(unittest.TestCase):
    def test_spoken_order_needs_live_first_and_prospective_third(self):
        es = [dict(speaker="Rep", text="You mentioned on our first interview that timing mattered."),
              dict(speaker="Guest", text="Yes, that was important."),
              dict(speaker="Rep", text="We cannot book, you know, a third call.")]
        self.assertTrue(spoken_sequence(es, "Rep", "guest"))
        self.assertFalse(spoken_sequence(es[:1], "Rep", "guest"))
        self.assertFalse(spoken_sequence([es[0], es[1], dict(es[2], speaker="Audio shared by Rep")], "Rep", "guest"))
        self.assertFalse(spoken_sequence(es + [dict(speaker="Rep", text="On the second call we had you agreed.")], "Rep", "guest"))

    def test_paired_audition_requires_the_promised_day_and_both_actual_speakers(self):
        row = {"Client Name": "Test Guest", "Rep Name": "Actual Rep", "Zoom Meeting UUID": "today",
               "Meeting Start Date": "2026-11-30T15:30:00Z"}
        prior = dict(row, **{"Zoom Meeting UUID": "yesterday", "Rep Name": "Scheduling Team",
                             "Meeting Start Date": "2026-11-29T22:30:00Z", "Call #": "Call 1",
                             "AI Decision Reason": "attendance_status=normal", "Automation Key": "k",
                             "Recording File ID": "file"})
        history = {"records": [{"fields": prior}]}
        es = [dict(speaker="Actual Rep", text="You were approved!"), dict(speaker="Test Guest", text="Great.")]
        recording = {"uuid": "yesterday", "files": [dict(id="file", type="TRANSCRIPT")],
                     "transcript": "00:00:01.000 --> 00:00:02.000\nActual Rep: Your second call is tomorrow.\n\n"
                                   "00:00:03.000 --> 00:00:04.000\nTest Guest: Yes, see you then."}
        with patch("live.recording_for", return_value=recording):
            self.assertTrue(booked_return(row, history, es))
            self.assertFalse(booked_return(dict(row, **{"Meeting Start Date": "2026-12-01T15:30:00Z"}), history, es))
            self.assertFalse(booked_return(row, dict(history, offset="more"), es))
            self.assertFalse(booked_return(row, history, es[:1]))
            self.assertFalse(booked_return(row, {"records": history["records"] + [{"fields": dict(
                prior, **{"Zoom Meeting UUID": "other", "Call #": "Call 2+"})}]}, es))

    def test_first_name_booking_needs_prior_receipt_and_matching_full_speakers(self):
        row = {"Client Name": "Alex Smith", "Rep Name": "Rep", "Meeting Title": "Alex - Followup",
               "Meeting Start Date": "2026-11-30", "Zoom Meeting UUID": "later"}
        prior = dict(row, **{"Meeting Start Date": "2026-11-26", "Zoom Meeting UUID": "original",
                             "Call #": "Call 2+", "Recording File ID": "file"})
        es = [{"speaker": "Alex Smith"}, {"speaker": "Rep"}]
        zoom = {"uuid": "original", "transcript": "00:00:01.000 --> 00:00:02.000\nAlex Smith: Hi.\n\n"
                                                   "00:00:03.000 --> 00:00:04.000\nRep: Welcome back."}
        db = Mock()
        with patch("live.source_read", return_value={"records": [{"id": "prior", "fields": prior}]}), patch(
                "live.recording_for", return_value=zoom):
            db.execute.return_value.fetchone.return_value = None
            self.assertFalse(previously_verified_appointment(db, row, {"entries": es}))
            db.execute.return_value.fetchone.return_value = (1,)
            self.assertTrue(previously_verified_appointment(db, row, {"entries": es}))
            self.assertFalse(previously_verified_appointment(db, row, {"entries": [{"speaker": "Alex"}, es[1]]}))

    def test_first_calls_and_prelaunch_calls_never_reach_zoom_or_luna(self):
        db = Mock()
        source = "record"
        for label, floor in [("Call 1", 0), ("Call 2+", 1800000000)]:
            row = {"id": source, "fields": {"Call #": label, "Meeting Start Date": "2026-11-25T00:00:00Z"}}
            with patch("live.source_read", return_value={"records": [row]}) as reader, patch("live.publish") as publish:
                self.assertEqual(process(db, source, floor), "outside")
                reader.assert_called_once_with("source", {"id": source})
                publish.assert_not_called()

    def test_source_outcome_must_match_transcript_before_model_spend(self):
        db = Mock()
        db.execute.return_value.fetchall.return_value = [("other transcript", "Closed")]
        row = {"id": "record", "fields": {"Call #": "Call 2+", "Meeting Start Date": "2026-11-25T00:00:00Z",
               "Processing Status": "Processed", "AI Decision Reason": "attendance_status=normal",
               "Meeting Transcript Link": "current transcript"}}
        with patch("live.source_read", return_value={"records": [row]}) as reader, patch("live.publish") as publish:
            with self.assertRaisesRegex(ValueError, "Outcome pending"):
                process(db, "record", 0)
            reader.assert_called_once()
            publish.assert_not_called()

    def test_call_two_label_alone_is_insufficient(self):
        row = {"Client Name": "Test Guest", "Meeting Start Date": "2026-11-25", "Rep Name": "Rep"}
        with self.assertRaises(Ineligible):
            verified_input(dict(row, **{"Zoom Meeting UUID": "m"}), {}, self.zoom(), "Follow-up")

    def test_backfill_rejects_another_followup_even_with_second_call_language(self):
        row = {"Client Name": "Test Guest", "Rep Name": "Rep", "Meeting Start Date": "2026-11-25",
               "Zoom Meeting UUID": "new"}
        older = dict(row, **{"Meeting Start Date": "2026-11-24", "Zoom Meeting UUID": "older",
                             "Call #": "Call 2+", "AI Decision Reason": "attendance_status=normal"})
        with self.assertRaises(Ineligible):
            verified_input(row, {"records": [{"fields": older}]}, {}, "Follow-up", True)

    def test_attendance_unions_duplicate_devices_and_excludes_rep_absences(self):
        c = {"rep": "Rep", "castSpeakers": ["Cast"], "castIntervals": [[10, 50], [20, 70]], "meetingStart": 0}
        sessions = [{"name": "Rep", "join": a, "leave": b} for a,b in [(0, 30), (40, 100)]]
        with patch("live.seconds", side_effect=lambda x: x):
            self.assertEqual(shared_intervals(c, sessions, {})[0], [[10, 30], [40, 70]])

    @staticmethod
    def zoom():
        return {"uuid": "m", "sessions": [{"name": "Test Guest"}],
                "transcript": "00:00:01.000 --> 00:00:02.000\nTest Guest: Hello"}

    def test_recording_lookup_confirms_not_found_and_preserves_service_failures(self):
        row = {"Automation Key":"main", "Zoom Meeting UUID":"occ", "Recording File ID":"file"}
        for results, expected in [([RecordingMissing(), {"uuid":"occ"}], None),
                                  ([RecordingMissing(), RecordingMissing()], RecordingMissing),
                                  ([RecordingMissing(), TimeoutError()], TimeoutError),
                                  ([PermissionError()], PermissionError)]:
            with self.subTest(results=results), patch("live.source_read", side_effect=results) as read:
                if expected:
                    with self.assertRaises(expected):
                        recording_for(row)
                else:
                    self.assertEqual(recording_for(row), {"uuid":"occ"})
                self.assertEqual([c.args[0] for c in read.call_args_list], ["main","legacy"][:len(results)])

    def test_source_vs_identity_failures(self):
        row = {"Client Name": "Test Guest", "Rep Name": "Rep", "Meeting Start Date": "today",
               "Zoom Meeting UUID": "m"}
        with patch("live.confirmed_history", return_value=True), patch("live.normalize") as normalize:
            for update, expected in [
                ({"transcript": ""}, ValueError), ({"sessions": []}, ValueError),
                ({"uuid": "wrong"}, ValueError),
                ({"transcript": self.zoom()["transcript"].replace("Test Guest", "unknown")}, IdentityHold),
                ({"sessions": [{"name": "alias"}]}, IdentityHold),
                ({"sessions": [{"name": "Test Guest", "email": e} for e in ("a@x", "b@x")]}, IdentityHold),
            ]:
                with self.subTest(update=update), self.assertRaises(expected) as error:
                    verified_input(row, {}, dict(self.zoom(), **update), "Follow-up")
                self.assertIs(type(error.exception), expected)
            normalize.assert_not_called()

    def test_missing_and_overlapping_rep_identity(self):
        c = {"rep": "Rep", "castSpeakers": ["Guest"]}
        for sessions in ([], [{"name": "GUEST", "email": "rep@example.org"}]):
            with self.assertRaises(IdentityHold):
                shared_intervals(c, sessions, {"Rep Email": "rep@example.org"})

    def test_identity_hold_continues_sweep_and_real_failures_alert(self):
        from datetime import datetime, timezone
        for failure, status in [(None, "published"), (RecordingMissing(), "recording_missing"), (TailReview(), "tail_review"), (ValueError("source"), "retry"),
                                (TimeoutError(), "retry"), (Reconcile(), "reconcile")]:
            connect = Mock()
            connect.return_value = unittest.mock.MagicMock()
            with self.subTest(status=status), patch.dict("sys.modules", {"psycopg": Mock(connect=connect, Error=ConnectionError)}), patch.dict(
                "os.environ", {"CALL2_DATABASE_URL": "test"}
            ), patch("live.process", side_effect=[IdentityHold(), failure or status]):
                db = connect.return_value.__enter__.return_value
                db.execute.return_value.fetchone.return_value = (datetime.now(timezone.utc),)
                db.execute.return_value.fetchall.return_value = [("held", False, None, None), ("other", False, None, None)]
                if status in ("retry", "reconcile"):
                    with self.assertRaises(SystemExit) as exit_status:
                        run()
                    self.assertEqual(exit_status.exception.code, 1)
                else:
                    run()
                writes = [args.args[1] for args in db.execute.call_args_list if "INSERT" in args.args[0]]
                self.assertEqual(writes, [("held", "identity_hold", None, None, False, False, False), ("other", status, None, None, status == "recording_missing", status == "retry", status == "tail_review")])

    def test_only_new_unresolved_sources_alert(self):
        import os
        from datetime import datetime, timezone
        import psycopg
        for previous, failure, alerts in [
            ("retry", TimeoutError(), False), ("retry", Reconcile(), False),
            ("published", TimeoutError(), True), (None, TimeoutError(), True),
            ("retry", psycopg.OperationalError(), True),
        ]:
            with self.subTest(previous=previous, failure=failure), patch.dict(os.environ, CALL2_DATABASE_URL="test"), patch(
                    "psycopg.connect") as connect, patch("live.process", side_effect=failure):
                db = connect.return_value.__enter__.return_value
                db.execute.return_value.fetchall.return_value = [("source", False, None, None)]
                db.execute.return_value.fetchone.side_effect = [(datetime.now(timezone.utc),),
                                                               (previous,) if previous else None]
                if alerts:
                    with self.assertRaises((SystemExit, psycopg.OperationalError)):
                        run()
                else:
                    run()

    def test_reader_502_grace_and_escalation(self):
        from datetime import datetime, timezone
        from urllib.error import HTTPError
        reader = HTTPError("redacted", 502, "", {}, None)
        reader.add_note("source reader")
        provider = HTTPError("redacted", 502, "", {}, None)
        cases = [
            (None, reader, "retry_502", False),
            ("unconfirmed", reader, "retry_502", False),
            ("retry_502", reader, "retry", True),
            ("retry_502", TimeoutError(), "retry", True),
            ("retry_502", Reconcile(), "reconcile", True),
            ("retry_502", "published", "published", False),
            ("retry", reader, "retry", False),
            (None, provider, "retry", True),
        ]
        for prior, result, expected, alert in cases:
            with self.subTest(prior=prior, result=result), patch.dict(
                "os.environ", CALL2_DATABASE_URL="test"
            ), patch("psycopg.connect") as connect, patch("live.process", side_effect=[result]):
                db = connect.return_value.__enter__.return_value
                db.execute.return_value.fetchall.return_value = [("source", False, None, None)]
                db.execute.return_value.fetchone.side_effect = [
                    (datetime.now(timezone.utc),), (prior,) if prior else None,
                ]
                if alert:
                    with self.assertRaises(SystemExit):
                        run()
                else:
                    run()
                writes = [call.args[1] for call in db.execute.call_args_list if "INSERT" in call.args[0]]
                self.assertEqual(writes, [("source", expected, None, None, False, expected in ("retry", "retry_502"), False)])

    def test_existing_retry_does_not_hide_another_call_or_reader_auth_failure(self):
        from datetime import datetime, timezone
        from urllib.error import HTTPError
        import os
        auth = HTTPError("redacted", 401, "", {}, None)
        auth.add_note("source reader")
        for failures, expected in [([TimeoutError(), TimeoutError()], SystemExit),
                                   ([auth], RuntimeError)]:
            with patch.dict(os.environ, CALL2_DATABASE_URL="test"), patch("psycopg.connect") as connect, patch(
                    "live.process", side_effect=failures):
                db = connect.return_value.__enter__.return_value
                db.execute.return_value.fetchall.return_value = [("old", False, None, None), ("new", False, None, None)]
                db.execute.return_value.fetchone.side_effect = [(datetime.now(timezone.utc),), ("retry",), None]
                with self.assertRaises(expected):
                    run()

    def test_device_greeting_requires_a_live_reciprocal_exchange(self):
        row = {"Rep Name": "Rep", "Client Name": "Alex Smith", "Meeting Title": "Alex Smith - appointment"}
        sessions = [{"name": "Rep"}, {"name": "iPhone"}]
        es = [dict(speaker="Rep", text="Hello, Alex!", end="00:01:02"),
              dict(speaker="iPhone", text="I'm good, how are you?", start="00:01:03"),
              dict(speaker="Rep", text="Glad to hear it."), dict(speaker="iPhone", text="Thanks.")]
        self.assertEqual(guest_channel(row, sessions, es), ({"iPhone"}, {"iPhone"}))
        for turns in [es[:2], [es[0], dict(es[1], start="00:02:05"), *es[2:]],
                      [es[0], dict(es[1], text="He's not here."), *es[2:]]]:
            with self.assertRaises(IdentityHold):
                guest_channel(row, sessions, turns)
        with self.assertRaises(IdentityHold):
            guest_channel(row, sessions + [sessions[1]], es)

    def test_tail_stops_at_shared_exit_and_handles_a_guest_return(self):
        from normalize import normalize
        from datetime import datetime, timezone
        def iso(s):
            return datetime.fromtimestamp(s, timezone.utc).isoformat()
        sessions = [dict(name=n, join=iso(a), leave=iso(b))
                    for n,a,b in [("Rep",0,900), ("Guest",0,200)]]
        files = [dict(id=t, type=t, start=iso(0), end=iso(900), url="url") for t in ["TRANSCRIPT","MP4"]]
        z = dict(uuid="u", files=files, sessions=sessions, transcript=(
            "00:03:14.000 --> 00:03:16.000\nGuest: Yes.\n\n"
            "00:14:30.000 --> 00:14:35.000\nRep: Just me now."))
        row = {"Call #":"Call 2+", "Processing Status":"Processed", "Zoom Meeting UUID":"u",
               "Recording File ID":"TRANSCRIPT", "Rep Name":"Rep", "Meeting Start Date":iso(0)}
        verify = Mock()
        def run_check():
            return normalize(row,z,None,["Guest"],["Guest"],"Guest",sequence_verified=True,
                             shared_bounds=shared_intervals,tail_check=verify)
        run_check()
        verify.assert_not_called()
        sessions.append(dict(name="Guest",join=iso(400),leave=iso(600)))
        run_check()
        verify.assert_called_once_with(files, files[0], 196, 600)

    def test_guest_channel_requires_independent_evidence(self):
        row = {"Rep Name": "Rep", "Rep Email": "rep@x", "Client Name": "Alex Smith",
               "Meeting Title": "Followup - Alex Smith"}
        sessions = [{"name": "Rep", "email": "rep@x"}, {"name": "Tablet"}]
        es = [{"speaker": "Rep", "text": "Hi, Alex!"},
              {"speaker": "Tablet", "text": "The invitation says Dear Alex."},
              {"speaker": "Audio shared by Rep", "text": "Welcome back."}]
        expected = ({"Tablet"}, {"Tablet"})
        self.assertEqual(guest_channel(row, sessions, es), expected)
        self.assertEqual(guest_channel(dict(row, **{"Client Email": "a@x"}),
                         [sessions[0], dict(sessions[1], email="a@x")], es[1:] + [dict(es[0], text="Welcome")]), expected)
        for r, ss, ee in [
            (dict(row, **{"Meeting Title": "Alex Smithson"}), sessions, es),
            (row, sessions, [es[0], dict(es[1], text="Hello")]),
            (row, sessions + [{"name": "Observer"}], es),
            (row, sessions, es + [{"speaker": "Observer", "text": "Hi"}]),
            (row, sessions[1:], es),
            (row, [dict(sessions[0], email="wrong@x"), sessions[1]], es),
            (dict(row, **{"Client Email": "a@x"}), [sessions[0],dict(sessions[1], email="other@x")], es),
        ]:
            with self.subTest(r=r, ss=ss, ee=ee), self.assertRaises(IdentityHold):
                guest_channel(r, ss, ee)

    def test_apparent_handoff_checks_prior_recording_and_rejects_namesakes(self):
        from live import verified_handoff

        booking = {"Client Name": "Pat Example", "Meeting Title": "Pat Example - Followup"}
        previous = dict(booking, **{"Rep Name": "Assigned Rep", "Call #": "Call 1",
                        "Zoom Meeting UUID": "first", "Recording File ID": "captions",
                        "Automation Key": "source", "Meeting Start Date": "2026-12-07T16:00:00Z"})
        row = dict(booking, **{"Rep Name": "Actual Rep", "Meeting Start Date": "2026-12-07T20:00:00Z"})
        cues = [{"speaker": "Actual Rep", "text": "We're trying to avoid scheduling a third call."}]
        recording = {
            "uuid": "first", "files": [{"id": "captions", "type": "TRANSCRIPT"}],
            "sessions": [{"name": "Actual Rep"}, {"name": "Pat Example"}],
            "transcript": "00:01.000 --> 00:02.000\nActual Rep: Hello.\n\n00:02.000 --> 00:03.000\nPat Example: Hi.",
        }
        with patch("live.recording_for", return_value=recording):
            self.assertTrue(verified_handoff(row, {"first": previous}, cues, {"actual rep"}))
            self.assertFalse(verified_handoff(row, {"first": previous}, cues, {"unrelated"}))
            self.assertFalse(verified_handoff(dict(row, **{"Meeting Title": "Other Guest - Followup"}),
                                              {"first": previous}, cues, {"actual rep"}))
            self.assertFalse(verified_handoff(row, {"first": previous, "other": previous}, cues, {"actual rep"}))

    def test_rep_alias_requires_matching_account_email(self):
        from live import rep_sessions

        row = {"Rep Name": "Assigned Rep", "Rep Email": "rep@example.org"}
        verified = {"name": "Display Alias", "email": "REP@example.org"}
        self.assertEqual(rep_sessions(row, [verified, {"name": "Unverified Alias"}]), [verified])
        with self.assertRaises(IdentityHold):
            rep_sessions(row, [{"name": "Assigned Rep", "email": "other@example.org"}])

    def test_batch_keeps_successful_items_and_falls_back_for_only_the_failed_read(self):
        from live import batch_results, fetch_batch, source_read
        bodies = [{"id": "first"}, {"id": "second"}]
        cache = {}
        first = {"records": [{"id": "first"}]}
        second = {"records": [{"id": "second"}]}
        response = {"results": [{"index": 1, "value": None}, {"index": 0, "value": first}]}
        with patch("live.reader_request", side_effect=[response, second]) as request:
            fetch_batch(cache, "source", bodies, "batch_airtable_records")
            token = batch_results.set(cache)
            try:
                self.assertEqual(source_read("source", bodies[0]), first)
                self.assertEqual(source_read("source", bodies[1]), second)
            finally:
                batch_results.reset(token)
            self.assertEqual(request.call_count, 2)
            self.assertEqual(request.call_args.args[1], bodies[1])

    def test_batch_rejects_incomplete_duplicate_and_mismatched_results(self):
        from live import fetch_batch
        bodies = [{"id": "first"}, {"id": "second"}]
        wrong = {"records": [{"id": "unrelated"}]}
        for results in [
            [None, {"index": 0, "value": wrong}],
            [{"index": 0, "value": wrong}, {"index": 0, "value": wrong}],
            [{"index": 0, "value": wrong}, {"index": 1, "value": wrong}],
        ]:
            cache = {}
            with patch("live.reader_request", return_value={"results": results}):
                fetch_batch(cache, "source", bodies, "batch_airtable_records")
            self.assertEqual(cache, {})
