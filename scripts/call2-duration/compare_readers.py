"""Compare live reader data without publishing, charging the model, or exposing records."""
import argparse
from collections import Counter
import json
import os
import re
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import live


class SameServiceRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old, new = urlsplit(req.full_url), urlsplit(newurl)
        zoom = old.hostname and old.hostname.endswith(".zoom.us") and new.hostname and new.hostname.endswith(".zoom.us")
        if new.scheme != "https" or new.username or new.password or not (new.netloc == old.netloc or zoom):
            raise ValueError("Unexpected reader redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def get(url, token, *, raw=False):
    request = Request(url, headers={"Authorization": "Bearer " + token})
    with build_opener(SameServiceRedirect()).open(request, timeout=70) as response:
        if raw:
            return response.read().decode("utf-8")
        return json.load(response)


def airtable(body):
    endpoint = os.environ["CALL2_DIRECT_AIRTABLE_TABLE"]
    if not re.fullmatch(r"https://api\.airtable\.com/v0/app\w+/tbl\w+", endpoint):
        raise ValueError("Unexpected Airtable table URL")
    if re.fullmatch(r"rec[A-Za-z0-9]{14}", body.get("id") or ""):
        formula = "RECORD_ID()=" + json.dumps(body["id"])
    elif isinstance(name := body.get("name"), str) and 0 < len(name) <= 160:
        parts = ["LOWER(TRIM({Client Name}))=" + json.dumps(name.strip().lower(), ensure_ascii=False)]
        if isinstance(email := body.get("email"), str) and 0 < len(email) <= 254:
            parts.append("LOWER(TRIM({Client Email}))=" + json.dumps(email.strip().lower(), ensure_ascii=False))
        formula = "AND({Processing Status}='Processed',OR(" + ",".join(parts) + "))"
    else:
        formula = "FALSE()"
    # Match the current contract. An offset is evidence of ambiguous history.
    return get(endpoint + "?" + urlencode({"filterByFormula": formula, "pageSize": 100}),
               os.environ["CALL2_DIRECT_AIRTABLE_TOKEN"])


def zoom(tag, body):
    token = os.environ["CALL2_DIRECT_ZOOM_" + tag.upper() + "_TOKEN"]
    uuid = body["uuid"]
    if not re.fullmatch(r"[a-zA-Z0-9+/=]{16,40}", uuid):
        raise ValueError("Invalid occurrence")
    key = quote(uuid, safe="")
    if uuid.startswith("/") or "//" in uuid:
        key = quote(key, safe="")
    root = "https://api.zoom.us/v2/"
    meeting = {}
    for prefix in ("report/meetings/", "past_meetings/"):
        try:
            meeting = get(root + prefix + key, token)
            break
        except HTTPError as error:
            if error.code != 404:
                raise
    try:
        listing = get(root + "meetings/" + key + "/recordings", token)
    except HTTPError as error:
        if error.code == 404:
            raise live.RecordingMissing("Zoom recording unavailable") from None
        raise
    if (meeting and meeting.get("uuid") != uuid) or listing.get("uuid") != uuid:
        raise ValueError("Recording occurrence mismatch")
    sessions = []
    seen = set()
    cursor = ""
    while True:
        query = {"page_size": 300}
        if cursor:
            query["next_page_token"] = cursor
        page = get(root + "report/meetings/" + key + "/participants?" + urlencode(query), token)
        sessions.extend({"name": p["name"], "email": p.get("user_email", ""),
                         "join": p["join_time"], "leave": p["leave_time"]} for p in page["participants"])
        cursor = page.get("next_page_token")
        if not cursor:
            break
        if cursor in seen:
            raise ValueError("Zoom repeated a participant cursor")
        seen.add(cursor)
    files = listing["recording_files"]
    caption = next((f for f in files if f["id"] == body["file"] and f["file_type"] == "TRANSCRIPT"), None)
    result = {"uuid": uuid, "sessions": sessions,
              "files": [{"id": f["id"], "type": f["file_type"], "start": f["recording_start"],
                         "end": f["recording_end"], "url": f.get("play_url"),
                         "kind": f.get("recording_type")} for f in files]}
    if caption:
        download = urlsplit(caption["download_url"])
        if download.scheme != "https" or not download.hostname or not download.hostname.endswith(".zoom.us") or download.username:
            raise ValueError("Unexpected transcript location")
        result["transcript"] = get(caption["download_url"], token, raw=True)
    if meeting:
        result.update(start=meeting.get("start_time"), end=meeting.get("end_time"))
    return result


def comparison(db, source, start, backfill, *, compare_zoom):
    bridge = live.source_read
    checked = Counter()
    requests = {}

    def read(tag, body):
        key = (tag, json.dumps(body, sort_keys=True))
        if key not in requests:
            try:
                requests[key] = bridge(tag, body)
            except live.RecordingMissing as error:
                requests[key] = error
        if check_direct and (tag == "source" or compare_zoom):
            try:
                observed = airtable(body) if tag == "source" else zoom(tag, body)
            except live.RecordingMissing as error:
                observed = error
            expected = requests[key]
            if tag == "source":
                # Offsets need not be byte-identical, but both readers must detect truncation.
                def shape(value):
                    return bool(value.get("offset")), sorted(value["records"], key=lambda row: row["id"])
            else:
                def shape(value):
                    if isinstance(value, live.RecordingMissing):
                        return "missing"
                    return {
                        **value,
                        "sessions": sorted(value["sessions"], key=lambda s: (s["join"], s["leave"], s["name"])),
                        "files": sorted(value["files"], key=lambda f: f["id"]),
                    }
            if shape(observed) != shape(expected):
                raise RuntimeError(f"{tag} evidence differs")
            checked[tag] += 1
            if isinstance(observed, live.RecordingMissing):
                raise observed
            return observed
        result = requests[key]
        if isinstance(result, live.RecordingMissing):
            raise result
        return result

    class ReadOnlyReplay:
        def execute(self, statement, params):
            # Let published occurrences reach validation without invoking the publisher.
            if statement.startswith("SELECT 1 FROM call2_duration_pilot WHERE occurrence="):
                return db.execute("SELECT 1 WHERE false", ())
            return db.execute(statement, params)

    def capture(_, evidence, shared, reps, doc):
        saved = db.execute("""SELECT shared_intervals,
            COALESCE(review,summary)->'signal' FROM call2_duration_pilot
            WHERE occurrence=%s AND exclusion_reason IS NULL""", (evidence["uuid"],)).fetchone()
        measured_seconds = None
        if saved:
            saved_intervals, cue = saved
            if saved_intervals != shared:
                raise RuntimeError("Replayed shared attendance differs from saved card")
            if cue:
                measured_seconds = sum(max(0, end - max(start, cue["at"])) for start, end in shared)
        return ("ready", evidence["uuid"], evidence["entries"], shared, reps, doc, measured_seconds,
                [evidence.get(key) for key in ("recordingStart", "meetingStart", "meetingEnd")])

    def run():
        try:
            return live.process(ReadOnlyReplay(), source, start, backfill=backfill)
        except (live.Ineligible, live.IdentityHold, live.TailReview, live.RecordingMissing) as error:
            return type(error).__name__, str(error)

    with patch.object(live, "source_read", read), patch.object(live, "publish", capture):
        check_direct = False
        old = run()
        check_direct = True
        new = run()
    return old == new, old[0] if isinstance(old, tuple) else old, checked


def main():
    import psycopg

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="+")
    parser.add_argument("--airtable-only", action="store_true")
    args = parser.parse_args()
    with psycopg.connect(os.environ["CALL2_DATABASE_URL"], options="-c default_transaction_read_only=on") as db:
        start = db.execute("SELECT started_at FROM call2_tracker_start").fetchone()[0].timestamp()
        differences = 0
        for source in args.source:
            row = db.execute("SELECT backfill FROM call2_tracker_intake WHERE source=%s", (source,)).fetchone()
            try:
                match, disposition, counts = comparison(db, source, start, bool(row and row[0]), compare_zoom=not args.airtable_only)
                print("MATCH" if match else "DIFFERENT", disposition, dict(counts), flush=True)
                differences += not match
            except (KeyError, HTTPError, RuntimeError, ValueError) as error:
                stage = error.args[0] if isinstance(error, RuntimeError) else type(error).__name__
                print("INCOMPLETE", stage, getattr(error, "code", ""), flush=True)
                differences += 1
    raise SystemExit(bool(differences))


if __name__ == "__main__":
    main()
