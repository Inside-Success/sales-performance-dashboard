"""Materialize an unedited Luna run as a dated manual report and Sheet review ledger."""
import argparse
import json
import math
import re
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit
from zoneinfo import ZoneInfo


def seconds(value):
    return sum(float(n) * 60**i for i, n in enumerate(reversed(value.split(":"))))


def clock(value):
    return f"{value // 60}:{value % 60:02}"


def prepare(inputs, results, day, sheet):
    picks, rows = [], []
    for source in sorted(inputs.glob("*.json")):
        data = json.loads(source.read_text())
        call = data["call"]
        result = json.loads((results / source.name).read_text())["result"]
        date = datetime.fromisoformat(call["date"]).astimezone(ZoneInfo("America/New_York")).date().isoformat()
        row = dict(date=date, rep=call["rep"], show=result["show"], title=data["title"],
                   decision="No clip", reason=result["review_reason"], range="", source=source.stem)
        rows.append(row)
        if not result["candidate"]:
            continue
        first, last = result["opening_cue"], result["closing_cue"]
        entries = call["entries"]
        if not 0 <= first < last < len(entries):
            raise ValueError("Invalid clip boundaries")
        if re.search(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?:\d[ -]?){10,}|(?:routing number|security code|card number is)",
                     " ".join(entry["text"] for entry in entries[first:last + 1]), re.I):
            row["decision"] = "Privacy hold"
            continue
        start, end = seconds(entries[first]["start"]), seconds(entries[last]["end"])
        if end <= start:
            raise ValueError("Nonpositive clip duration")
        lo, hi = math.floor(start), math.ceil(end)
        ident = str(uuid.uuid5(uuid.NAMESPACE_URL, f"training-clips/v1/{call['uuid']}/{start}/{end}"))
        link = urlsplit(call["recording"])
        args = [(k,v) for k,v in parse_qsl(link.query, keep_blank_values=True) if k != "startTime"]
        args.append(("startTime", str(round((call["recordingStart"] + start) * 1000))))
        rng = clock(lo) + "–" + clock(hi)
        row.update(decision="Candidate", id=ident, range=rng, zoom=link._replace(query=urlencode(args)).geturl())
        picks.append(dict(id=ident, rep=call["rep"], show=result["show"], topic=result["topic"],
                          moment=result["training_moment"], date=date, duration=clock(hi-lo), range=rng))
    if len({p["id"] for p in picks}) != len(picks):
        raise ValueError("Duplicate clip")
    return dict(date=day, sheet=sheet, picks=sorted(picks, key=lambda p: (p["rep"], p["date"], p["id"]))), rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("inputs", "results", "output"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("date")
    parser.add_argument("sheet")
    args = parser.parse_args()
    manifest, ledger = prepare(args.inputs, args.results, args.date, args.sheet)
    args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name, data in (("manifest", manifest), ("ledger", ledger)):
        (args.output / (name + ".json")).write_text(json.dumps(data))
