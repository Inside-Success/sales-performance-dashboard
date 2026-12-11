"""Hourly TrainingTube intake, bounded playback and verified Sheet delivery."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
import http.client
import importlib.util
import json
import os
import re
from pathlib import Path
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

import psycopg
from psycopg.types.json import Jsonb

DIR = Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


model = load("training_model", DIR / "review.py")
prepare = load("clip_report", DIR / "prepare-report.py").prepare
publisher = load("clip_publish", DIR / "publish.py")
sys.path.insert(0, str(DIR.parent / "call2-duration"))
from review import timestamp
from live import recording_for
from normalize import entries, seconds
from stream_clip import render

HEADER = ["Rep", "Show", "Topic", "Training moment", "Call date / clip"]
HOME = "https://magicmike.insidesuccess.ai/manager/trainingtube"
START = datetime.fromisoformat("2026-11-30T00:00:00-05:00")


def connect():
    return psycopg.connect(os.environ["TRAINING_CLIPS_DATABASE_URL"], autocommit=True)


def bridge(tag, body):
    cfg = json.loads(os.environ["TRAINING_CLIPS_BRIDGE"])
    req = urllib.request.Request(
        cfg[tag],
        json.dumps(body).encode(),
        {"X-Training-Access": cfg["key"], "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=100) as response:
        return json.load(response)


def eligible(tags):
    # The Money Minute owns appointment order. Duration measures the conversation.
    return "intro" in tags and "withdrawn" not in tags


def inventory_request(stats, tag, payload):
    stats["webhook_requests"] += 1
    return bridge(tag, payload)


def inventory_pages(stats, **scope):
    offsets = set()
    offset = ""
    while True:
        page = with_bridge_retries(
            "Inventory page", inventory_request, stats, "inventory", {"offset": offset, **scope}
        )
        stats["airtable_pages"] += 1
        yield from page["records"]
        offset = page.get("offset")
        if not offset:
            return
        if offset in offsets:
            raise ValueError("Repeated inventory page")
        offsets.add(offset)


def inventory_records(stats, batched, reviewed_groups=None):
    if not batched:
        if reviewed_groups is None:
            yield from inventory_pages(stats)
        else:
            for files in reviewed_groups:
                yield from inventory_pages(stats, reviewedFiles=files)
        return
    batches = [None] if reviewed_groups is None else [
        reviewed_groups[i:i + 20] for i in range(0, len(reviewed_groups), 20)
    ]
    for groups in batches:
        scope = {} if groups is None else {"reviewedGroups": groups}
        result = with_bridge_retries(
            "Inventory batch", inventory_request, stats, "inventory", {"batch": True, **scope}
        )
        if (result.get("batch") is not True or not isinstance(result.get("records"), list)
                or type(result.get("pages")) is not int or result["pages"] < (len(groups) if groups else 1)):
            raise ValueError("Incomplete inventory batch")
        stats["airtable_pages"] += result["pages"]
        yield from result["records"]


def discover(db):
    proofs = defaultdict(set)
    for key, kind in db.execute("SELECT * FROM training_clip_tracker_evidence"):
        proofs[key].add(kind)
    rows, conflicts, inventory = {}, set(), set()
    awaiting_confirmation = set()
    stats = Counter()
    batched = os.environ.get("TRAINING_CLIPS_INVENTORY_BATCH") != "0"
    for record in inventory_records(stats, batched):
        row = record["fields"]
        uid = row.get("Zoom Meeting UUID")
        if not uid or datetime.fromisoformat(row["Meeting Start Date"]) < START:
            continue
        inventory.add(uid)
        if (
            not row.get("Recording File ID")
            or row.get("Processing Status") != "Processed"
        ):
            continue
        occurrence_hash = hashlib.sha256(uid.encode()).hexdigest()[:24]
        tags = proofs[occurrence_hash]
        if not eligible(tags):
            if "duration" in tags and not tags.intersection({"withdrawn", "segment", "excluded"}):
                awaiting_confirmation.add(occurrence_hash)
            continue
        if (
            uid in rows
            and rows[uid]["Recording File ID"] != row["Recording File ID"]
        ):
            conflicts.add(uid)
        rows[uid] = dict(row, source_id=record["id"])
    # An operator-confirmed Call 1 enters only by its exact published recording evidence.
    seen = {hashlib.sha256(uid.encode()).hexdigest()[:24] for uid in rows}
    matches = {
        (key, file_id, doc_id)
        for key, tags in proofs.items() if key not in seen and eligible(tags)
        for tag in tags if tag.startswith("reviewed:")
        for _, file_id, doc_id in [tag.split(":", 2)]
    }
    files = sorted({file_id for _, file_id, _ in matches})
    groups = [files[start:start + 25] for start in range(0, len(files), 25)]
    for record in inventory_records(stats, batched, groups):
        row = record["fields"]
        uid = row.get("Zoom Meeting UUID")
        file_id = row.get("Recording File ID")
        doc_id = row.get("Transcript Google Doc ID")
        if (not uid or row.get("Call #") != "Call 1" or row.get("Processing Status") != "Processed"
                or datetime.fromisoformat(row["Meeting Start Date"]) < START):
            continue
        key = hashlib.sha256(uid.encode()).hexdigest()[:24]
        if (key, file_id, doc_id) in matches:
            if uid in rows and rows[uid]["Recording File ID"] != file_id:
                conflicts.add(uid)
            inventory.add(uid)
            rows[uid] = dict(row, source_id=record["id"])
    with db.transaction(), db.cursor() as cur:
        cur.executemany(
            """INSERT INTO training_clip_live(occurrence,source_id,file_id,started_at)
          VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
            [
                (uid, r["source_id"], r["Recording File ID"], r["Meeting Start Date"])
                for uid, r in rows.items()
            ],
        )
        cur.executemany(
            """UPDATE training_clip_live SET status='source_hold',detail='Conflicting recording'
          WHERE occurrence=%s AND (file_id<>%s OR %s) AND status<>'published'""",
            [
                (uid, r["Recording File ID"], uid in conflicts)
                for uid, r in rows.items()
            ],
        )
    print(
        "Classified occurrences:",
        len(inventory),
        "with tracker proof:",
        len(rows),
        "conflicting files:",
        len(conflicts),
        flush=True,
    )
    print("Awaiting Money Minute confirmation:", len(awaiting_confirmation), flush=True)
    if awaiting_confirmation:
        print("Pending appointment references:", ", ".join(sorted(awaiting_confirmation)), flush=True)
    print(
        "Inventory webhook requests:", stats["webhook_requests"],
        "Airtable pages:", stats["airtable_pages"],
        flush=True,
    )
    return rows


def source_for(row):
    zoom = recording_for(row)
    uid, fid = row["Zoom Meeting UUID"], row["Recording File ID"]
    if zoom["uuid"] != uid:
        raise ValueError("Zoom identity mismatch")
    transcript = next(
        f for f in zoom["files"] if f["id"] == fid and f["type"] == "TRANSCRIPT"
    )
    bounds = (transcript["start"], transcript["end"])
    videos = [
        f
        for f in zoom["files"]
        if f["type"] == "MP4" and (f["start"], f["end"]) == bounds
    ]
    video = next(
        iter(
            sorted(
                videos,
                key=lambda f: (
                    f.get("kind") != "shared_screen_with_speaker_view",
                    f["id"],
                ),
            )
        )
    )
    es = entries(zoom["transcript"])
    duration = seconds(bounds[1]) - seconds(bounds[0])
    if not es or any(
        not 0 <= timestamp(e["start"]) <= timestamp(e["end"]) <= duration + 1
        for e in es
    ):
        raise ValueError("Invalid transcript timestamps")
    return dict(
        video=video,
        title=row.get("Meeting Title", ""),
        call=dict(
            uuid=uid,
            date=row["Meeting Start Date"],
            entries=es,
            rep=row["Rep Name"],
            cast=row.get("Client Name", ""),
            show=row.get("Show Name", ""),
            recording=video["url"],
            recordingStart=seconds(bounds[0]),
        ),
    )


def handle(task):
    uid, row = task
    with connect() as db, tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp)
        try:
            source = source_for(row)
            source_digest = hashlib.sha256(
                json.dumps(source["call"]["entries"], sort_keys=True).encode()
            ).hexdigest()
            (receipt,) = db.execute(
                "SELECT receipt FROM training_clip_live WHERE occurrence=%s",
                (uid,),
            ).fetchone()
            if not receipt:
                if not db.execute(
                    """UPDATE training_clip_live SET status='claimed',updated_at=now()
                   WHERE occurrence=%s AND status IN ('queued','retry') AND receipt IS NULL RETURNING occurrence""",
                    (uid,),
                ).fetchone():
                    return
                receipt = model.review(
                    source, "gpt-6-luna", p, os.environ["TRAINING_CLIPS_OPENAI_API_KEY"]
                )
                receipt["training_source_digest"] = source_digest
                db.execute(
                    "UPDATE training_clip_live SET receipt=%s,status='reviewed' WHERE occurrence=%s",
                    (Jsonb(receipt), uid),
                )
            if receipt.get("training_source_digest", source_digest) != source_digest:
                db.execute(
                    "UPDATE training_clip_live SET status='source_hold',detail='Transcript changed' WHERE occurrence=%s",
                    (uid,),
                )
                return
            result = model.result(receipt, source["call"])
            decision = "no_clip"
            pick = None
            if result["candidate"]:
                try:
                    model.validate_topic(result["topic"], source)
                except ValueError:
                    db.execute(
                        "UPDATE training_clip_live SET status='headline_hold' WHERE occurrence=%s",
                        (uid,),
                    )
                    return
                for folder, data in (
                    ("inputs", source),
                    ("results", {"result": result}),
                ):
                    (p / folder).mkdir()
                    (p / folder / "call.json").write_text(json.dumps(data))
                report, _ = prepare(p / "inputs", p / "results", "", "")
                decision = "privacy_hold"
                if report["picks"]:
                    (pick,) = report["picks"]
                    f = render(source, result, p)
                    with db.transaction():
                        publisher.store_video(db, pick["id"], f)
                        publisher.store_poster(db, pick["id"], f)
                        db.execute(
                            """UPDATE training_clip_live SET status='ready',pick=%s,detail=NULL,
                          retry_at=NULL,alerted_at=NULL,updated_at=now() WHERE occurrence=%s""",
                            (Jsonb(pick), uid),
                        )
                    return
            db.execute(
                "UPDATE training_clip_live SET status=%s,pick=%s,detail=NULL,retry_at=NULL,updated_at=now() WHERE occurrence=%s",
                (decision, Jsonb(pick) if pick else None, uid),
            )
        except Exception as exc:
            db.execute(
                """UPDATE training_clip_live SET status=CASE WHEN status='claimed' THEN 'payment_hold' ELSE 'retry' END,
              attempts=attempts+1, retry_at=now()+interval '1 hour',detail=%s,updated_at=now() WHERE occurrence=%s""",
                (type(exc).__name__ + ": " + str(getattr(exc, "code", "")), uid),
            )
            print("Held or retry:", type(exc).__name__, flush=True)


def apply_withdrawals(db):
    db.execute(
        """UPDATE training_clip_live l SET status='withdrawn',detail='Upstream appointment withdrawn',updated_at=now()
      WHERE status<>'withdrawn' AND EXISTS(SELECT 1 FROM training_clip_tracker_evidence e
      WHERE proof='withdrawn' AND occurrence_hash=left(encode(sha256(convert_to(l.occurrence,'UTF8')),'hex'),24))"""
    )


def reconcile_eligibility(db):
    # Keep the paid receipt, clip and media so an approval restores the same link.
    changes = list(db.execute("""
        WITH clip_eligibility AS (
          SELECT l.occurrence, EXISTS (
            SELECT 1 FROM training_clip_tracker_evidence e
            WHERE e.proof='intro'
              AND e.occurrence_hash=left(encode(sha256(convert_to(l.occurrence,'UTF8')),'hex'),24)
          ) AS confirmed
          FROM training_clip_live l
          WHERE l.status IN ('ready','published','eligibility_hold')
        )
        UPDATE training_clip_live l
        SET status=CASE WHEN e.confirmed THEN 'ready' ELSE 'eligibility_hold' END,
            detail=CASE WHEN e.confirmed THEN NULL ELSE 'Awaiting Money Minute appointment confirmation' END,
            updated_at=now()
        FROM clip_eligibility e
        WHERE l.occurrence=e.occurrence AND (
          (l.status='eligibility_hold' AND e.confirmed) OR
          (l.status IN ('ready','published') AND NOT e.confirmed)
        )
        RETURNING l.status
    """))
    if changes:
        print("Clip eligibility changes:", dict(Counter(status for status, in changes)), flush=True)


def sync_sheet(db):
    apply_withdrawals(db)
    reconcile_eligibility(db)
    picks = [
        r[0]
        for r in db.execute(
            """SELECT pick FROM (SELECT pick,started_at FROM training_clip_browse UNION ALL
            SELECT pick,started_at FROM training_clip_live WHERE status='ready') library
            ORDER BY started_at DESC,pick->>'id'"""
        )
    ]

    def literal(s):
        return "'" + s if s and s[0] in "=+-@'" else s

    values = [HEADER]
    for p in picks:
        topic = p["topic"].replace('"', '""')
        pinned = "report=" + p["report"] + "&" if p.get("report") else ""
        link = HOME + "?" + pinned + "clip=" + p["id"] + "#" + p["id"]
        values.append(
            [
                literal(p["rep"]),
                literal(p["show"]),
                f'=HYPERLINK("{link}","{topic}")',
                literal("\n".join("• " + s for s in p["moment"])),
                p["date"] + "\n(" + p["duration"] + ") " + p["range"],
            ]
        )
    with_bridge_retries("Sheet sync", reconcile_sheet, db, values, {p["id"] for p in picks})
    if picks:
        db.execute(
            """UPDATE training_clip_live SET status='published',updated_at=now()
          WHERE status='ready' AND pick->>'id'=ANY(%s)""",
            ([p["id"] for p in picks],),
        )
    print("Verified Sheet links:", len(picks), flush=True)


def transient_bridge_error(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in {408, 429, 500, 502, 503, 504}
    if isinstance(exc, urllib.error.URLError):
        return transient_bridge_error(exc.reason)
    if isinstance(exc, socket.gaierror):
        return exc.errno == socket.EAI_AGAIN
    return isinstance(exc, (TimeoutError, ConnectionError, http.client.IncompleteRead))


def with_bridge_retries(operation, fn, *args):
    delays = (5, 20, 60)
    for attempt in range(len(delays) + 1):
        try:
            return fn(*args)
        except (OSError, http.client.HTTPException) as exc:
            if attempt == len(delays) or not transient_bridge_error(exc):
                raise
            delay = delays[attempt]
            if isinstance(exc, urllib.error.HTTPError):
                hint = (exc.headers or {}).get("Retry-After", "")
                if hint and not (hint.isascii() and hint.isdecimal()):
                    raise  # Defer date-based cooldowns to a later scheduled run.
                if hint:
                    if int(hint) > 120:
                        raise
                    delay = max(delay, int(hint))
            print(f"Transient {operation} failure; retrying in {delay}s", flush=True)
            time.sleep(delay)


def reconcile_sheet(db, values, pick_ids):
    # Re-read the tab on every attempt. A timed-out PUT may have succeeded.
    snapshot = bridge("sheetRead", {})
    current = snapshot.get("values")
    if current is None and snapshot.get("range", "").startswith("Live!A1:E"):
        current = []  # Google omits values for an empty range.
    if not isinstance(current, list):
        raise ValueError("Invalid Live Sheet response")
    if current == values:
        return
    withdrawn = {
        row[0]
        for row in db.execute(
            "SELECT pick->>'id' FROM training_clip_live WHERE status IN ('withdrawn','eligibility_hold') AND pick IS NOT NULL"
        )
    }
    allowed = withdrawn | pick_ids
    for old in current[1:]:
        match = re.search(
            r"[?&]clip=([0-9a-f-]{36})#", old[2] if len(old) > 2 else ""
        )
        if not match or match[1] not in allowed:
            raise ValueError("Unexpected row in the generated Live tab")
    padding = [
        [""] * len(HEADER) for _ in range(max(0, len(current) - len(values)))
    ]
    bridge("sheetWrite", {"values": values + padding})
    if bridge("sheetRead", {}).get("values") != values:
        raise ValueError("Sheet readback failed")


def main():
    os.umask(0o077)
    with connect() as db:
        if not db.execute("SELECT pg_try_advisory_lock(7449302241)").fetchone()[0]:
            print("Worker already active")
            return
        rows = discover(db)
        due = db.execute(
            """SELECT occurrence FROM training_clip_live WHERE
          status IN ('queued','retry','reviewed') AND (retry_at IS NULL OR retry_at<=now()) ORDER BY started_at"""
        ).fetchall()
        tasks = [(u, rows[u]) for u, in due if u in rows]
        print("Verified inventory:", len(rows), "due:", len(tasks), flush=True)
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(handle, tasks))
        sync_sheet(db)
        print(
            "Review states:",
            db.execute(
                "SELECT status,count(*) FROM training_clip_live GROUP BY status"
            ).fetchall(),
            flush=True,
        )
        if db.execute(
            """UPDATE training_clip_live SET alerted_at=now() WHERE alerted_at IS NULL AND
          (status IN ('claimed','payment_hold') OR (status='retry' AND attempts>=2)) RETURNING occurrence"""
        ).fetchall():
            raise RuntimeError("Review outstanding operational holds")


if __name__ == "__main__":
    main()
