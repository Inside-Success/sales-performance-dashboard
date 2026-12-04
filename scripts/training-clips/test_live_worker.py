import unittest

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
