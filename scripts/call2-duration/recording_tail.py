"""Verify a long untranscribed ending against the occurrence's aligned Zoom audio."""
import http.cookiejar
import json
import re
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit


class TailReview(ValueError):
    """Recording evidence is insufficient to publish a duration."""


def zoom_url(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and (parts.hostname or "").endswith(".zoom.us")


class ZoomRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not zoom_url(newurl):
            raise RecordingError("Unexpected playback redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class RecordingError(RuntimeError):
    """Only controlled diagnostics may appear in runner logs."""


def playback_read(opener, request, stage, timeout):
    try:
        return opener.open(request, timeout=timeout)
    except urllib.error.HTTPError as error:
        # Use safe stage labels. Signed playback URLs must stay out of logs.
        error.add_note(stage)
        raise


def download_audio(file, target):
    page = file["url"]
    if not zoom_url(page) or not urlsplit(page).path.startswith("/rec/play/"):
        raise RecordingError("Invalid recording playback URL")
    opener = urllib.request.build_opener(
        ZoomRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    with playback_read(opener, page, "playback page", 45) as response:
        match = re.search(rb"fileId: '([^']+)'", response.read(4_000_000))
    if not match:
        raise RecordingError("Recording playback unavailable")
    info = urljoin(page, "/nws/recording/1.0/play/info/" + quote(match[1].decode(), safe=""))
    with playback_read(opener, urllib.request.Request(info, headers={"Referer": page}), "playback metadata", 45) as response:
        result = json.load(response)["result"]
    if result["recording"]["id"] != file["id"]:
        raise RecordingError("Wrong playback recording")
    stream = result["viewMp4Url"]
    if not zoom_url(stream):
        raise RecordingError("Unexpected audio origin")
    request = urllib.request.Request(stream, headers={"Referer": page, "User-Agent": "Mozilla/5.0"})
    with playback_read(opener, request, "media download", 60) as response, target.open("wb") as out:
        header = response.read(12)
        if header[4:8] != b"ftyp":
            raise RecordingError("Playback returned an unexpected media container")
        out.write(header)
        shutil.copyfileobj(response, out)
        size = response.headers.get("Content-Length")
        if size and out.tell() != int(size):
            raise RecordingError("Incomplete playback download")


def measure(path, start, duration=None):
    # Keep every audio channel. A mono mix can cancel out speech on opposite channels.
    from imageio_ffmpeg import get_ffmpeg_exe

    cmd = [get_ffmpeg_exe(), "-nostdin", "-hide_banner", "-xerror", "-protocol_whitelist", "file",
           "-f", "mov", "-ss", str(start)]
    if duration is not None:
        cmd.extend(["-t", str(duration)])
    cmd.extend(["-i", str(path), "-map", "0:a:0", "-af", "asetpts=N/SR/TB,volumedetect", "-progress", "pipe:1", "-nostats", "-f", "null", "-"])
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=150)
    peaks = re.findall(r"max_volume: ([-.\d]+) dB", result.stderr)
    elapsed = re.findall(r"^out_time_us=(\d+)$", result.stdout, re.M)
    if result.returncode or len(peaks) != 1 or not elapsed:
        raise RecordingError(f"Audio measurement failed at {start:.1f}s (decoder exit {result.returncode})")
    return float(peaks[0]), int(elapsed[-1]) / 1_000_000


def media_duration(path):
    from imageio_ffmpeg import get_ffmpeg_exe

    # Probe the actual downloaded container. Zoom's file timestamps can extend
    # minutes beyond the media itself. An ffmpeg probe without output exits 1.
    probe = subprocess.run([get_ffmpeg_exe(), "-nostdin", "-hide_banner", "-protocol_whitelist",
                            "file", "-f", "mov", "-i", str(path)], capture_output=True,
                           text=True, timeout=30)
    duration = re.search(r"Duration: (\d+):(\d+):([\d.]+)", probe.stderr)
    if not duration or not re.search(r"Stream #.*Audio:", probe.stderr):
        raise RecordingError("Unable to read media duration or audio stream")
    hours, minutes, seconds = map(float, duration.groups())
    return hours * 3600 + minutes * 60 + seconds


def verify_silence(files, transcript, cue_end, coverage_end):
    aligned = [f for f in files if (f["start"], f["end"]) == (transcript["start"], transcript["end"])]
    candidates = []
    for kind in ("M4A", "MP4"):
        matches = [f for f in aligned if f["type"] == kind]
        if len(matches) == 1:
            candidates.extend(matches)
    if not candidates or cue_end < 1:
        raise TailReview("Missing unique aligned media or speech control")
    incomplete = False
    failure = None
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "recording"
        for file in candidates:
            try:
                download_audio(file, path)
                if media_duration(path) + 1 < coverage_end:
                    incomplete = True
                    continue
                control_start = max(0, cue_end - 30)
                control, _ = measure(path, control_start, cue_end - control_start)
                fade, _ = measure(path, cue_end, 1)
                expected = coverage_end - cue_end - 1
                tail, duration = measure(path, cue_end + 1, expected)
                if abs(duration - expected) > 1:
                    incomplete = True
                    continue
            except (RecordingError, OSError, subprocess.TimeoutExpired) as error:
                failure = error
                continue
            if control < -35 or fade > -36 or tail > -78:
                raise TailReview("Unverified silence after the last transcript cue")
            return {"audioId": file["id"], "lastCueEnd": cue_end, "verifiedSeconds": round(duration + 1),
                    "tailPeakDb": tail}
    if failure is not None:
        raise failure
    if incomplete:
        raise TailReview("Recording media ends before shared attendance")
