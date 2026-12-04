"""Render from a verified Zoom playback session with HTTP range seeking."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import http.cookiejar
import json
import re
import secrets
import shutil
import subprocess
import threading
import urllib.request
from urllib.parse import quote, urljoin
from review import timestamp
from recording_tail import ZoomRedirect, zoom_url


@contextmanager
def recording(video):
    page = video["url"]
    if not zoom_url(page):
        raise ValueError("Unexpected playback host")
    opener = urllib.request.build_opener(
        ZoomRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )
    with opener.open(page, timeout=40) as res:
        match = re.search(rb"fileId: '([^']+)'", res.read(4_000_000))
    if not match:
        raise ValueError("Missing playback file")
    info = urljoin(
        page, "/nws/recording/1.0/play/info/" + quote(match[1].decode(), safe="")
    )
    with opener.open(
        urllib.request.Request(info, headers={"Referer": page}), timeout=40
    ) as res:
        data = json.load(res)["result"]
    url = data["viewMp4Url"]
    if data["recording"]["id"] != video["id"] or not zoom_url(url):
        raise ValueError("Wrong media")
    path = "/" + secrets.token_urlsafe(28)

    class Reader(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path != path:
                return self.send_error(404)
            headers = {"Referer": page, "User-Agent": "Mozilla/5.0"}
            if self.headers.get("Range"):
                headers["Range"] = self.headers["Range"]
            try:
                with opener.open(
                    urllib.request.Request(url, headers=headers), timeout=60
                ) as res:
                    self.send_response(res.status)
                    for k in (
                        "Content-Length",
                        "Content-Range",
                        "Accept-Ranges",
                        "Content-Type",
                    ):
                        if res.headers.get(k):
                            self.send_header(k, res.headers[k])
                    self.end_headers()
                    shutil.copyfileobj(res, self.wfile, 65536)
            except (OSError, ValueError):
                self.close_connection = True

    with ThreadingHTTPServer(("127.0.0.1", 0), Reader) as server:
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            yield "http://127.0.0.1:" + str(server.server_port) + path
        finally:
            server.shutdown()
            t.join()


def render(source, result, directory):
    es = source["call"]["entries"]
    start = timestamp(es[result["opening_cue"]]["start"])
    end = timestamp(es[result["closing_cue"]]["end"])
    out = directory / "clip.mp4"
    with recording(source["video"]) as url:
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-loglevel",
                "error",
                "-threads",
                "2",
                "-ss",
                str(start),
                "-i",
                url,
                "-t",
                str(end - start),
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                "-map_metadata",
                "-1",
                "-map_chapters",
                "-1",
                "-vf",
                "scale=640:-2,fps=15",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "veryfast",
                "-crf",
                "32",
                "-maxrate",
                "400k",
                "-bufsize",
                "800k",
                "-c:a",
                "aac",
                "-b:a",
                "56k",
                "-movflags",
                "+faststart",
                str(out),
            ],
            timeout=420,
            check=True,
            stderr=subprocess.DEVNULL,
        )
    meta = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type:format=duration",
                "-of",
                "json",
                str(out),
            ]
        )
    )
    if {s["codec_type"] for s in meta["streams"]} != {"audio", "video"} or abs(
        float(meta["format"]["duration"]) - (end - start)
    ) > 0.3:
        raise ValueError("Clip failed duration/track check")
    return out
