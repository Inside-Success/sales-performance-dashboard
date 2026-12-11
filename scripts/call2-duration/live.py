"""Scheduled single-pass Call 2 tracker. Public runner logs contain counts only."""
import hashlib
import json
import os
import re
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from collections import Counter
from contextvars import ContextVar
from urllib.parse import urlparse


from normalize import confirmed_history, entries, normalize, seconds
from recording_tail import RecordingError, TailReview, verify_silence
from review import NoSharedGuestSpeech, VERSION, prepare, request_model, review, timestamp


class Ineligible(ValueError):
    pass


class IdentityHold(ValueError):
    """Complete source evidence cannot uniquely identify the people on the call."""


class RecordingMissing(ValueError):
    """Zoom returned an occurrence-level recording 404."""


class Reconcile(RuntimeError):
    pass


reader_counts = ContextVar("reader_counts", default=None)


def count_reader(label):
    counts = reader_counts.get()
    if counts is not None:
        counts[label] += 1


batch_results = ContextVar("batch_results", default=None)
BATCH_SIZE = 4


def read_key(tag, body):
    return tag, json.dumps(body, sort_keys=True)


def reader_request(tag, body, operation, *, batch=False):
    readers = json.loads(os.environ["CALL2_READERS"])
    request = urllib.request.Request(readers[tag] + ("-batch-v1" if batch else ""), json.dumps(body).encode(), {
        "Content-Type": "application/json", "X-Tracker-Access": readers["key"],
    })
    count_reader(operation)
    try:
        with urllib.request.urlopen(request, timeout=45 if batch else 70) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        count_reader(f"{operation}_http_{error.code}")
        error.add_note("source reader")
        raise


def source_read(tag, body):
    operation = ("airtable_record" if "id" in body else "airtable_history") if tag == "source" else f"zoom_{tag}"
    cached = batch_results.get()
    value = cached.get(read_key(tag, body)) if cached is not None else None
    if value is None:
        value = reader_request(tag, body, operation)
    if tag in ("legacy", "main") and value == {"problem": "meetings Request failed with status code 404"}:
        raise RecordingMissing("Zoom recording unavailable")
    if not value or "problem" in value:
        raise ValueError("Source unavailable")
    return value


def fetch_batch(cache, tag, bodies, operation):
    requests = list({read_key(tag, body): body for body in bodies}.items())
    counts = reader_counts.get()
    if len(requests) < 2 or (counts is not None and counts["batch_fallback"]):
        return
    payload = {"requests": [{"index": index, **body} for index, (_, body) in enumerate(requests)]}
    try:
        response = reader_request(tag, payload, operation, batch=True)
        results = response["results"]
        if (not isinstance(results, list) or len(results) != len(requests)
                or not all(isinstance(item, dict) and type(item.get("index")) is int for item in results)
                or {item["index"] for item in results} != set(range(len(requests)))):
            raise ValueError("Batch does not account for every request")
        for item in results:
            value = item.get("value")
            if not isinstance(value, dict):
                continue
            key, body = requests[item["index"]]
            if tag == "source":
                valid = isinstance(value.get("records"), list) and "problem" not in value
                if valid and "id" in body:
                    valid = all(isinstance(record, dict) and record.get("id") == body["id"] for record in value["records"])
            else:
                valid = value == {"problem": "meetings Request failed with status code 404"} or (
                    value.get("uuid") == body["uuid"] and isinstance(value.get("sessions"), list)
                    and isinstance(value.get("files"), list)
                )
            if valid:
                cache[key] = value
    except (OSError, KeyError, TypeError, ValueError):
        count_reader("batch_fallback")


def zoom_request(row):
    tag = "legacy" if "ELrPkucySZ2nxcs4fpyAaA" in row["Automation Key"] else "main"
    return tag, {"uuid": row["Zoom Meeting UUID"], "file": row["Recording File ID"]}


def history_request(row):
    return {"name": row["Client Name"], "email": row.get("Client Email")}


def preload_batch(db, sources, start):
    cache = {}
    fetch_batch(cache, "source", [{"id": source} for source, *_ in sources], "batch_airtable_records")
    candidates = []
    for source, backfill, *_ in sources:
        value = cache.get(read_key("source", {"id": source}))
        if value is None:
            continue
        try:
            candidate = source_candidate(db, source, start, backfill, value)
            if not isinstance(candidate, str):
                candidates.append(candidate[0])
        except (ValueError, KeyError, TypeError):
            # The ordinary worker will classify or retry this candidate.
            continue
    fetch_batch(cache, "source", [history_request(row) for row in candidates], "batch_airtable_history")
    zoom_requests = [zoom_request(row) for row in candidates if row.get("Automation Key") and row.get("Recording File ID")]
    for tag in ("main", "legacy"):
        fetch_batch(cache, tag, [body for account, body in zoom_requests if account == tag], f"batch_zoom_{tag}")
    return cache


def rep_sessions(row, sessions, rep=None):
    name = (rep or row["Rep Name"]).strip().casefold()
    email = (row.get("Rep Email") or "").strip().casefold()
    matches = []
    for participant in sessions:
        display = participant["name"].strip().casefold()
        account = (participant.get("email") or "").strip().casefold()
        if display == name and account and email and account != email:
            raise IdentityHold("Conflicting rep account")
        if (name and display == name) or (email and email == account):
            matches.append(participant)
    return matches


def shared_intervals(c, sessions, row):
    reps = rep_sessions(row, sessions, c["rep"])
    cast_labels = {name.strip().casefold() for name in c["castSpeakers"]}
    if not reps or any(p["name"].strip().casefold() in cast_labels for p in reps):
        raise IdentityHold("Rep identity unavailable or overlaps cast")
    spans = sorted((round(max(a, seconds(p["join"])) - c["meetingStart"]),
                    round(min(b, seconds(p["leave"])) - c["meetingStart"]))
                   for a, b in c["castIntervals"] for p in reps)
    merged = []
    for a, b in spans:
        if b <= a:
            continue
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(b, merged[-1][1])
        else:
            merged.append([a, b])
    if not merged:
        raise ValueError("Missing shared attendance")
    return merged, {p["name"] for p in reps} | {c["rep"]}


def guest_channel(row, sessions, es, *, history=None):
    """Verify the prospect side of a two-endpoint meeting, without naming its voice."""
    def label(value):
        return (value or "").strip().casefold()

    rep = label(row["Rep Name"])
    rep_email = label(row.get("Rep Email"))
    rep_labels = set()
    guests = []
    for session in sessions:
        display, email = label(session["name"]), label(session.get("email"))
        if display == rep or (rep_email and email == rep_email):
            if display == rep and email and rep_email and email != rep_email:
                raise IdentityHold("Conflicting rep account")
            rep_labels.add(display)
        else:
            guests.append(session)
    labels = {label(p["name"]) for p in guests}
    if not rep_labels or len(labels) != 1 or labels & rep_labels:
        raise IdentityHold("Guest channel is ambiguous")
    guest = next(iter(labels))
    live_labels = {label(e["speaker"]) for e in es if not label(e["speaker"]).startswith("audio shared by ")}
    if (not guest or guest in {"unknown", "unidentified"} or guest.startswith("audio shared by ")
            or guest not in live_labels or not live_labels & rep_labels or live_labels - rep_labels - labels):
        raise IdentityHold("Transcript channels do not match attendance")
    emails = {label(p.get("email")) for p in guests if label(p.get("email"))}
    client_email = label(row.get("Client Email"))
    if len(emails) > 1 or (emails and client_email and emails != {client_email}):
        raise IdentityHold("Conflicting guest account")
    if not (client_email and all(label(p.get("email")) == client_email for p in guests)):
        full = label(row["Client Name"])
        first = re.escape(full.split()[0])
        title_matches = len(full.split()) >= 2 and re.search(
            rf"(?<!\w){re.escape(full)}(?!\w)", label(row.get("Meeting Title")))
        greeting = rf"^\s*(?:hey|hi|hello|good (?:morning|afternoon|evening))[, ]+{first}\b"
        greeted = any(label(a["speaker"]) in rep_labels and label(b["speaker"]) == guest
                      and re.search(greeting, a["text"], re.I) for a, b in zip(es[:80], es[1:81]))
        guest_confirmation = any(label(e["speaker"]) == guest and re.search(
            rf"\b(?:my name is|this is|dear)\s+{first}\b", e["text"], re.I) for e in es[:80])
        # Accept a live guest endpoint without attributing a device to a named individual.
        # Require a prompt response to the booked name, followed by another exchange.
        device = re.fullmatch(r"(?:iphone|ipad|android|tablet|galaxy)(?:[ (][-\w ()]+)?", guest)
        response = re.compile(r"^\s*(?:hi|hey|hello|good (?:morning|afternoon|evening)|"
                              r"(?:i(?:.m| am) |doing |very |pretty )?(?:good|great|well|fine)|how are you)\b", re.I)
        dialogue = [label(e["speaker"]) for e in es[:80]]
        answered = any(
            label(a["speaker"]) in rep_labels and re.search(greeting, a["text"], re.I)
            and label(b["speaker"]) == guest and response.search(b["text"])
            and 0 <= timestamp(b["start"]) - timestamp(a["end"]) <= 8
            and any(x in rep_labels and y == guest for x, y in zip(dialogue[i+2:], dialogue[i+3:]))
            for i, (a, b) in enumerate(zip(es[:80], es[1:81]))
            if device and len(guests) == 1 and "end" in a and "start" in b
        )
        short_name_verified = (
            not (guest_confirmation or answered) and greeted and guest == full.split()[0]
            and label(row.get("Meeting Title")).split(" - ", 1)[0] == full
            and confirmed_history(row, history)
            and verified_prior_guest(row, history, full)
        )
        if not (title_matches and greeted and (guest_confirmation or answered or short_name_verified)):
            raise IdentityHold("Guest channel has insufficient corroboration")
    return ({e["speaker"] for e in es if label(e["speaker"]) == guest},
            {p["name"] for p in guests})


def verified_prior_guest(row, history, name):
    previous = next(record["fields"] for record in history["records"]
                    if record["fields"]["Meeting Start Date"] < row["Meeting Start Date"]
                    and record["fields"].get("Zoom Meeting UUID") != row["Zoom Meeting UUID"])
    if not all(previous.get(key) for key in ("Automation Key", "Recording File ID")):
        return False
    try:
        earlier = recording_for(previous)
    except RecordingMissing:
        return False
    if (earlier.get("uuid") != previous["Zoom Meeting UUID"] or not any(
            f["id"] == previous["Recording File ID"] and f["type"] == "TRANSCRIPT" for f in earlier["files"])):
        raise Reconcile("Prior guest recording mismatch")
    speakers = {e["speaker"].strip().casefold() for e in entries(earlier.get("transcript") or "")}
    attendees = {p["name"].strip().casefold() for p in earlier["sessions"]}
    return name in attendees & speakers and any(
        p["name"].strip().casefold() in speakers for p in rep_sessions(previous, earlier["sessions"])
    )


def spoken_sequence(es, rep, guest):
    # The previous first appointment and a proposed third must both refer to this
    # conversation. Video narration or the word "follow-up" conveys neither.
    live = [(i, re.sub(r",\s*(?:like|you know|um|uh)\s*,", "", e["text"], flags=re.I))
            for i, e in enumerate(es) if e["speaker"] == rep]
    first_reference = re.compile(
        r"\b(?:you (?:said|mentioned)|we (?:discussed|covered|talked about)) on "
        r"(?:our |the )?first (?:call|interview|audition)\b", re.I)
    third_proposal = re.compile(
        r"\b(?:schedule|scheduling|book|booking|get on) (?:a |another )?third "
        r"(?:call|interview|audition)\b", re.I)
    previous_second = re.compile(
        r"\b(?:on|during|since|after) (?:our |the )?second (?:call|interview|audition) "
        r"(?:we had|we did|yesterday|last week)\b", re.I)
    first = next((i for i, t in live if first_reference.search(t)), None)
    last = next((i for i, t in reversed(live) if third_proposal.search(t)), None)
    return (first is not None and last is not None and first < last
            and any(e["speaker"].strip().casefold() == guest for e in es[first + 1:last])
            and not any(previous_second.search(t) for _, t in live))


def recording_for(row):
    tag, request = zoom_request(row)
    try:
        return source_read(tag, request)
    except RecordingMissing:
        count_reader("zoom_account_fallback")
        return source_read("main" if tag == "legacy" else "legacy", request)


def previously_verified_appointment(db, row, current):
    """A callback may use a full client name after an earlier first-name booking."""
    full = row["Client Name"].strip().casefold()
    booked = row.get("Meeting Title", "").split(" - ", 1)[0].strip().casefold()
    rep = row["Rep Name"].strip().casefold()
    if len(full.split()) < 2 or booked != full.split()[0]:
        return False
    def has_pair(es):
        speakers = {e["speaker"].strip().casefold() for e in es}
        return full in speakers and rep in speakers
    if not has_pair(current["entries"]):
        return False
    aliases = source_read("source", {"name": booked})
    for record in aliases.get("records", []):
        f = record["fields"]
        if (f.get("Call #") != "Call 2+" or f.get("Rep Name", "").strip().casefold() != rep
                or f.get("Meeting Start Date", "") >= row["Meeting Start Date"]
                or f.get("Zoom Meeting UUID") == row["Zoom Meeting UUID"]):
            continue
        proof = db.execute("""SELECT 1 FROM call2_tracker_sequence_proofs
            WHERE source=%s AND occurrence=%s AND file_id=%s""",
            (record["id"], f.get("Zoom Meeting UUID"), f.get("Recording File ID"))).fetchone()
        if proof:
            zoom = recording_for(f)
            if zoom["uuid"] == f["Zoom Meeting UUID"] and has_pair(entries(zoom.get("transcript") or "")):
                return True
    return False


def booked_return(row, history, es):
    """Check the previous recording when its assigned rep differs from the live rep."""
    name = row["Client Name"].strip().casefold()
    rep = row["Rep Name"].strip().casefold()
    if len(name.split()) < 2 or not re.fullmatch(r"[^\W\d_]+(?:[ ’'-][^\W\d_]+)+", name):
        return False
    prior = {}
    for record in history.get("records", []):
        f = record["fields"]
        if f.get("Meeting Start Date", "") >= row["Meeting Start Date"] or f.get("Zoom Meeting UUID") == row["Zoom Meeting UUID"]:
            continue
        reason = f.get("AI Decision Reason", "").lower()
        if reason.startswith(("sales_no_show:", "sales_rep_no_show:")) and "attendance_status=normal" not in reason:
            continue
        if (f.get("Call #") != "Call 1" or "attendance_status=normal" not in reason
                or (f.get("Client Name") or "").strip().casefold() != name
                or not all(f.get(k) for k in ("Zoom Meeting UUID", "Automation Key", "Recording File ID"))):
            return False
        prior[(f["Zoom Meeting UUID"], f["Recording File ID"])] = f
    if history.get("offset") or len(prior) != 1:
        return False
    previous = next(iter(prior.values()))
    zone = ZoneInfo("America/New_York")
    def local_date(f):
        return datetime.fromtimestamp(seconds(f["Meeting Start Date"]), zone).date()
    if local_date(previous) + timedelta(days=1) != local_date(row):
        return False
    def speech(cues, speaker):
        return " ".join(e["text"] for e in cues if e["speaker"].strip().casefold() == speaker)
    if not speech(es, name) or not re.search(
            r"\b(?:green[ -]?lit|green light (?:letter|team|approval)|(?:were|been|got) (?:selected|approved|accepted))\b",
            speech(es, rep), re.I):
        return False
    earlier = recording_for(previous)
    if earlier.get("uuid") != previous["Zoom Meeting UUID"] or not any(
            f["id"] == previous["Recording File ID"] and f["type"] == "TRANSCRIPT" for f in earlier["files"]):
        raise Reconcile("Prior audition recording mismatch")
    cues = entries(earlier.get("transcript") or "")
    # The same two speakers must actually arrange the return, on the promised day.
    rep_turns = speech(cues, rep)
    booking = re.search(r"\b(?:second|next|follow[ -]?up) (?:call|interview|audition)\b", rep_turns, re.I)
    tomorrow = re.search(r"\b(?:see you|talk to you|speak to you|call (?:is|will be)|call) tomorrow\b", rep_turns, re.I)
    return bool(booking and tomorrow and speech(cues, name))


def verified_handoff(row, prior, es, rep_labels):
    """Corroborate an apparent cross-rep return using the preceding recording."""
    if len(prior) != 1:
        return False
    previous = next(iter(prior.values()))
    name = row["Client Name"].strip().casefold()
    if (previous.get("Call #") != "Call 1" or len(name.split()) < 2
            or previous.get("Rep Name") == row["Rep Name"]
            or not all(previous.get(key) for key in ("Automation Key", "Recording File ID"))
            or not all((item.get("Meeting Title") or "").split(" - ", 1)[0].strip().casefold() == name
                       for item in (row, previous))
            or not 0 < seconds(row["Meeting Start Date"]) - seconds(previous["Meeting Start Date"]) <= 86400):
        return False
    if not any(e["speaker"].strip().casefold() in rep_labels and re.search(
            r"\b(?:avoid|schedule|book)(?: scheduling| booking)? (?:a |the )?third (?:call|interview|audition)\b",
            e["text"], re.I) for e in es):
        return False
    try:
        earlier = recording_for(previous)
    except RecordingMissing:
        return False
    if (earlier.get("uuid") != previous["Zoom Meeting UUID"] or not any(
            f["id"] == previous["Recording File ID"] and f["type"] == "TRANSCRIPT" for f in earlier["files"])):
        raise Reconcile("Prior handoff recording mismatch")
    attendees = {p["name"].strip().casefold() for p in earlier["sessions"]}
    speakers = {e["speaker"].strip().casefold() for e in entries(earlier.get("transcript") or "")}
    if name not in attendees & speakers:
        return False
    # A source may list a scheduled owner different from the rep who actually spoke.
    # A genuine rep change also needs the same guest account on both bookings.
    prior_email = (previous.get("Client Email") or "").strip().casefold()
    current_email = (row.get("Client Email") or "").strip().casefold()
    prior_rep = (previous.get("Rep Name") or "").strip().casefold()
    return bool(rep_labels & attendees & speakers or (
        current_email and current_email == prior_email and prior_rep in attendees & speakers
    ))


def verified_input(row, history, zoom, outcome, require_history=False, *, sequence_verified=False):
    name = (row.get("Client Name") or "").strip()
    prior = {f.get("Zoom Meeting UUID"): f for record in history.get("records", [])
             if (f := record["fields"]).get("Meeting Start Date", "") < row["Meeting Start Date"]
             and f.get("Zoom Meeting UUID") != row["Zoom Meeting UUID"]
             and "attendance_status=normal" in f.get("AI Decision Reason", "")
             and (f.get("Client Name") or "").strip().casefold() == name.casefold()}
    if not sequence_verified and (history.get("offset") or any(f.get("Call #") == "Call 2+" for f in prior.values())):
        raise Ineligible("Prior second or ambiguous history")
    es = entries(zoom.get("transcript") or "")
    if zoom["uuid"] != row["Zoom Meeting UUID"]:
        raise ValueError("Wrong recording occurrence")
    if not es or not zoom["sessions"]:
        raise ValueError("Missing transcript or attendance")
    rep_labels = {p["name"].strip().casefold() for p in rep_sessions(row, zoom["sessions"])}
    rep_turns = [e for e in es if e["speaker"].strip().casefold() in rep_labels]
    second = next((e["text"] for e in es[:110] if e["speaker"].strip().casefold() in rep_labels and
                   re.search(r"\b(?:(?:welcome (?:back )?to|this is|we(?: are|.re) here for) (?:the |your |our )?second (?:call|interview|audition)|on this second (?:call|interview|audition) here)\b", e["text"], re.I)), None)
    if not sequence_verified and not require_history and len(prior) <= 1:
        sequence_verified = any(spoken_sequence(es, speaker, name.casefold()) for speaker in {e["speaker"] for e in rep_turns})
    if not sequence_verified and not confirmed_history(row, history) and (require_history or not second):
        sequence_verified = (not require_history and verified_handoff(row, prior, es, rep_labels)) or booked_return(row, history, es)
        if not sequence_verified:
            raise Ineligible("Second call unconfirmed")
    speakers = {e["speaker"] for e in es if e["speaker"].strip().casefold() == name.casefold()}
    cast_sessions = [p for p in zoom["sessions"] if p["name"].strip().casefold() == name.casefold()]
    participants = {p["name"] for p in cast_sessions}
    emails = {p["email"].strip().casefold() for p in cast_sessions if p.get("email")}
    if len(emails) > 1:
        raise IdentityHold("Cast display name shared by different accounts")
    channel_only = not speakers and not participants
    if channel_only and name and name.casefold() != row["Rep Name"].strip().casefold():
        speakers, participants = guest_channel(row, zoom["sessions"], es, history=history)
    if not name or not speakers or (not channel_only and len(speakers) != 1) or not participants or name.casefold() == row["Rep Name"].strip().casefold():
        raise IdentityHold("Cast identity unavailable")
    c = normalize(row, zoom, second, sorted(speakers), sorted(participants), name, history, tail_check=verify_silence, sequence_verified=sequence_verified, shared_bounds=shared_intervals)
    if channel_only:
        c["guestChannel"] = True
    c["officialOutcome"] = outcome
    shared, rep_names = shared_intervals(c, zoom["sessions"], row)
    c["sharedIntervals"] = shared
    prepare(c)
    rec = urlparse(c["recording"])
    zoom_host = rec.hostname == "zoom.us" or (rec.hostname or "").endswith(".zoom.us")
    if rec.scheme != "https" or not zoom_host or not rec.path.startswith(("/rec/play/", "/rec/share/")):
        raise ValueError("Recording link unavailable")
    doc = row.get("Transcript Google Doc ID", "")
    if not re.fullmatch(r"[\w-]+", doc) or not row["Meeting Transcript Link"].startswith("https://docs.google.com/document/d/" + doc + "/"):
        raise ValueError("Transcript link mismatch")
    return c, shared, rep_names, doc


def pg_receipt(occurrence, payload, db, key):
    from psycopg.types.json import Jsonb

    digest = hashlib.sha256(json.dumps([VERSION, payload], sort_keys=True).encode()).hexdigest()
    claimed = db.execute("""INSERT INTO call2_tracker_requests(occurrence,digest) VALUES(%s,%s)
        ON CONFLICT DO NOTHING RETURNING occurrence""", (occurrence, digest)).fetchone()
    if claimed:
        receipt = request_model(payload, key)
        db.execute("UPDATE call2_tracker_requests SET receipt=%s WHERE occurrence=%s AND digest=%s",
                   (Jsonb(receipt), occurrence, digest))
    else:
        saved, receipt = db.execute("SELECT digest,receipt FROM call2_tracker_requests WHERE occurrence=%s", (occurrence,)).fetchone()
        if saved != digest or not receipt:
            raise Reconcile("Unresolved provider request")
    return receipt, digest


def publish(db, c, shared, reps, doc):
    from psycopg.types.json import Jsonb

    if db.execute("SELECT 1 FROM call2_duration_pilot WHERE occurrence=%s", (c["uuid"],)).fetchone():
        return "existing"
    result = review(c, db, os.environ["CALL2_DURATION_OPENAI_API_KEY"], receipt_store=pg_receipt, retry_length=False)
    if c.get("guestChannel"):
        result["summary"]["guestChannel"] = True
    cue = result["summary"]["signal"]
    if cue and not any(a <= cue["at"] <= b for a, b in shared):
        raise TailReview("Objection outside verified shared attendance")
    if "verifiedTail" in c:
        result["summary"]["verifiedTail"] = c["verifiedTail"]
    replies = {}
    if cue:
        i = cue["id"] + 1
        es = c["entries"]
        while i < len(es) and es[i]["speaker"] in c["castSpeakers"]:
            i += 1
        turn = []
        while i < len(es) and es[i]["speaker"] in reps:
            turn.append(es[i]["text"])
            i += 1
        if turn:
            replies[str(cue["id"])] = " ".join(turn)
    values = (c["uuid"], result["digest"], c["date"], Jsonb(result["summary"]), Jsonb(result["cues"]),
              Jsonb(replies), doc, c["recording"], Jsonb(shared))
    db.execute("""INSERT INTO call2_duration_pilot(occurrence,digest,started_at,summary,cast_cues,
        rep_replies,transcript_doc_id,verified_recording_url,shared_intervals)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""", values)
    stored = db.execute("""SELECT digest,summary,shared_intervals,transcript_doc_id,verified_recording_url,rep_replies
        FROM call2_duration_pilot WHERE occurrence=%s""", (c["uuid"],)).fetchone()
    if stored != (result["digest"], result["summary"], shared, doc, c["recording"], replies):
        raise Reconcile("Stored source mismatch")
    return "published"


def source_candidate(db, source, start, backfill, value):
    reports = db.execute("SELECT transcript_link,outcome FROM call2_tracker_reports WHERE source=%s AND outcome IS NOT NULL", (source,)).fetchall()
    records = value.get("records", [])
    if len(records) != 1 or records[0]["id"] != source:
        raise ValueError("Source unavailable")
    row = records[0]["fields"]
    if row.get("Call #") != "Call 2+" or (not backfill and seconds(row["Meeting Start Date"]) < start):
        return "outside"
    if row.get("Processing Status") != "Processed" or not row.get("AI Decision Reason"):
        raise ValueError("Source pending")
    if "attendance_status=normal" not in row["AI Decision Reason"]:
        return "outside"
    match = [o for link, o in reports if o and link == row.get("Meeting Transcript Link")]
    if len(match) != 1:
        raise ValueError("Outcome pending")
    uuid = row["Zoom Meeting UUID"]
    if db.execute("SELECT 1 FROM call2_duration_pilot WHERE occurrence=%s", (uuid,)).fetchone():
        return "existing"
    if not (row.get("Client Name") or "").strip() or not (row.get("Rep Name") or "").strip():
        raise IdentityHold("Missing cast or rep identity")
    return row, match[0]


def process(db, source, start, *, backfill=False):
    candidate = source_candidate(db, source, start, backfill, source_read("source", {"id": source}))
    if isinstance(candidate, str):
        return candidate
    row, outcome = candidate
    uuid = row["Zoom Meeting UUID"]
    history = source_read("source", history_request(row))
    zoom = recording_for(row)
    receipt = db.execute("SELECT occurrence,file_id FROM call2_tracker_sequence_proofs WHERE source=%s",
                         (source,)).fetchall()
    if receipt and receipt != [(uuid, row["Recording File ID"])]:
        raise Reconcile("Appointment evidence belongs to a different recording")
    args = verified_input(row, history, zoom, outcome, require_history=backfill,
                          sequence_verified=bool(receipt))
    if previously_verified_appointment(db, row, args[0]):
        return "later_call"
    return publish(db, *args)


def run():
    counts = Counter()
    token = reader_counts.set(counts)
    batch_token = batch_results.set(None)
    try:
        sweep()
    finally:
        batch_results.reset(batch_token)
        print("Quitter Clock reader requests", json.dumps(counts, sort_keys=True), flush=True)
        reader_counts.reset(token)


def sweep():
    import psycopg
    with psycopg.connect(os.environ["CALL2_DATABASE_URL"], autocommit=True) as db:
        start = db.execute("SELECT started_at FROM call2_tracker_start").fetchone()[0]
        sources = db.execute("""WITH proofs AS (
          SELECT source, jsonb_agg(jsonb_build_array(occurrence,file_id) ORDER BY occurrence,file_id)::text AS fingerprint
          FROM call2_tracker_sequence_proofs GROUP BY source
        ), reports AS (
          SELECT source,max(created_at) AS latest FROM call2_tracker_reports WHERE outcome IS NOT NULL GROUP BY source
        ), candidates AS (
          SELECT DISTINCT r.source, false AS backfill FROM call2_tracker_reports r
          LEFT JOIN call2_tracker_intake i ON i.source=r.source
          WHERE r.created_at >= %s AND r.outcome IS NOT NULL AND
          (i.source IS NULL OR (NOT i.backfill AND
            ((i.status <> 'tail_review' AND i.retry_at <= now()) OR
             (i.status = 'tail_review' AND r.created_at > i.retry_at))))
          UNION (SELECT i.source, i.backfill FROM call2_tracker_intake i
          LEFT JOIN proofs p USING(source) LEFT JOIN reports r USING(source)
          WHERE i.status='unconfirmed' AND (
            NOT i.sequence_checked OR p.fingerprint IS DISTINCT FROM i.checked_sequence
            OR r.latest > i.checked_report_at
            OR (p.fingerprint IS NOT NULL AND i.checked_at < now()-interval '7 days')
          )
          ORDER BY i.checked_at NULLS FIRST, i.source LIMIT 24)
          UNION SELECT source, true FROM call2_tracker_intake
          WHERE backfill AND ((status <> 'tail_review' AND retry_at <= now()) OR
            (status = 'tail_review' AND EXISTS (SELECT 1 FROM call2_tracker_reports r
             WHERE r.source=call2_tracker_intake.source AND r.created_at > retry_at AND r.outcome IS NOT NULL))) ORDER BY backfill DESC, source LIMIT 150
        ) SELECT c.source,c.backfill,p.fingerprint,r.latest FROM candidates c
        LEFT JOIN proofs p USING(source) LEFT JOIN reports r USING(source)
        ORDER BY c.backfill DESC,c.source""", (start,)).fetchall()
        counts = Counter()
        new_failures = []
        batching = os.environ.get("CALL2_BATCH_READERS") == "1"
        for index, (source, backfill, checked_sequence, checked_report_at) in enumerate(sources):
            if batching and index % BATCH_SIZE == 0:
                batch_results.set(preload_batch(db, sources[index:index + BATCH_SIZE], start.timestamp()))
            prior = db.execute("SELECT status FROM call2_tracker_intake WHERE source=%s", (source,)).fetchone()
            already_alerted = bool(prior and prior[0] in ("retry", "reconcile"))
            quiet_retry_used = bool(prior and prior[0] == "retry_502")
            diagnostic = ""
            try:
                status = process(db, source, start.timestamp(), backfill=backfill)
            except RecordingMissing:
                status = "recording_missing"
            except TailReview:
                status = "tail_review"
            except (IdentityHold, NoSharedGuestSpeech):
                status = "identity_hold"
            except Ineligible:
                status = "unconfirmed"
            except Reconcile:
                status = "reconcile"
            except Exception as error:
                status = "retry"
                # Database and credential failures are operational incidents even
                # when the particular source was already waiting on a retry.
                if isinstance(error, psycopg.Error):
                    raise
                diagnostic = type(error).__name__
                if isinstance(error, urllib.error.HTTPError):
                    stage = next((note for note in getattr(error, "__notes__", [])
                                  if note in ("playback page", "playback metadata", "media download", "source reader")), "provider")
                    diagnostic = f"{stage} HTTP {error.code}"
                    if stage == "source reader" and error.code == 502 and not (already_alerted or quiet_retry_used):
                        status = "retry_502"
                    if error.code in (401, 403) and stage in ("source reader", "provider"):
                        raise RuntimeError(f"Tracker access failed (HTTP {error.code})") from None
                elif isinstance(error, RecordingError):
                    diagnostic = str(error)
            if status in ("retry", "retry_502", "reconcile"):
                if status != "retry_502" and not already_alerted:
                    new_failures.append(source)
                print("Unresolved source", source, status, diagnostic, flush=True)

            db.execute("""INSERT INTO call2_tracker_intake(source,status,sequence_checked,checked_sequence,checked_report_at,checked_at,retry_at)
                VALUES(%s,%s,true,%s,%s,now(),
                CASE WHEN %s THEN now()+interval '1 day' WHEN %s THEN now()+interval '2 hours' WHEN %s THEN now() END)
                ON CONFLICT(source) DO UPDATE SET attempts=CASE WHEN call2_tracker_intake.status NOT IN ('retry','retry_502','reconcile') AND excluded.status IN ('retry','retry_502') THEN 1 ELSE call2_tracker_intake.attempts+1 END,status=excluded.status,sequence_checked=true,
                checked_sequence=excluded.checked_sequence,checked_report_at=excluded.checked_report_at,checked_at=excluded.checked_at,
                retry_at=CASE WHEN excluded.status IN ('tail_review','recording_missing') OR call2_tracker_intake.status NOT IN ('retry','retry_502','reconcile') OR call2_tracker_intake.attempts<8 THEN excluded.retry_at END""",
                (source, status, checked_sequence, checked_report_at, status == "recording_missing", status in ("retry", "retry_502"), status == "tail_review"))
            counts[status] += 1
        print("Tracker sweep", dict(counts), flush=True)
        if new_failures:
            print("New unresolved sources:", ", ".join(new_failures), flush=True)
            raise SystemExit(1)


if __name__ == "__main__":
    run()
