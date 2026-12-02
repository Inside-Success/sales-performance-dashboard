import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from recording_tail import TailReview, verify_silence


class RecordingTailTest(unittest.TestCase):
    file = {"type": "M4A", "start": "a", "end": "b", "id": "audio"}

    def test_download_failure_stays_an_operational_failure(self):
        with patch("recording_tail.download_audio", side_effect=TimeoutError), self.assertRaises(TimeoutError):
            verify_silence([self.file], self.file, 3, 200)

    def test_missing_or_duplicate_aligned_audio(self):
        for files in [[], [self.file, self.file], [dict(self.file, end="other")]]:
            with self.assertRaises(TailReview):
                verify_silence(files, self.file, 3, 200)

    def test_aligned_video_recovers_short_audio_but_never_overrides_speech(self):
        video = dict(self.file, type="MP4", id="video")
        with patch("recording_tail.download_audio"), patch("recording_tail.media_duration", side_effect=[9, 200]), patch(
                "recording_tail.measure", side_effect=[(-15, 3), (-80, 1), (-85, 196)]):
            self.assertEqual(verify_silence([self.file, video], self.file, 3, 200)["audioId"], "video")
        with patch("recording_tail.download_audio") as download, patch("recording_tail.media_duration", return_value=200), patch(
                "recording_tail.measure", side_effect=[(-15, 3), (-80, 1), (-20, 196)]):
            with self.assertRaises(TailReview):
                verify_silence([self.file, video], self.file, 3, 200)
            download.assert_called_once()
        with patch("recording_tail.download_audio"), patch("recording_tail.media_duration", side_effect=[9, 9]):
            with self.assertRaisesRegex(TailReview, "ends before shared attendance"):
                verify_silence([self.file, video], self.file, 3, 200)

    def test_decodes_control_and_entire_tail(self):
        from imageio_ffmpeg import get_ffmpeg_exe
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fixture.m4a"
            for name, expr, duration, accepted in [
                ("silence", "sin(440*2*PI*t)*lt(t,2)", 9, True),
                ("rep alone after exit", "sin(440*2*PI*t)*(lt(t,2)+gt(t,8))", 7, True),
                ("late sound", "sin(440*2*PI*t)*(lt(t,2)+gt(t,8))", 9, False),
                ("missing end", "sin(440*2*PI*t)*lt(t,2)", 14, False),
                ("silent control", "0", 9, False),
                ("sound only in second channel", "0|sin(440*2*PI*t)*(lt(t,2)+gt(t,8))", 9, False),
            ]:
                subprocess.run([get_ffmpeg_exe(), "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                                f"aevalsrc='{expr}':d=9", "-c:a", "aac", str(path)], check=True)
                with self.subTest(name=name), patch("recording_tail.download_audio",
                        side_effect=lambda _, dest: shutil.copyfile(path, dest)):
                    if accepted:
                        self.assertEqual(verify_silence([self.file], self.file, 3, duration)["verifiedSeconds"], duration - 3)
                    else:
                        with self.assertRaises(TailReview):
                            verify_silence([self.file], self.file, 3, duration)
