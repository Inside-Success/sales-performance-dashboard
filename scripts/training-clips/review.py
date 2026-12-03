"""One paid review per exact source/model/prompt. Local state must be private."""
import hashlib
import json
import re
from pathlib import Path

import urllib.request

PROMPT = Path(__file__).with_name("review-prompt.txt").read_text().strip()
CATALOG = json.loads(Path(__file__).with_name("show-catalog.json").read_text())
MODELS = ("gpt-6-luna", "gpt-6.1-terra")
FIELDS = {"candidate": "boolean", "show": "string", "topic": "string",
          "training_moment": "array", "opening_cue": "string", "closing_cue": "string",
          "review_reason": "string"}
SCHEMA = {"type": "object", "additionalProperties": False, "required": list(FIELDS),
          "properties": {k: ({"type": "array", "items": {"type": "string"}} if t == "array"
                              else {"type": t}) for k, t in FIELDS.items()}}


SCHEMA["properties"]["show"]["enum"] = list(CATALOG) + [name for names in CATALOG.values() for name in names] + ["Unconfirmed"]

for field in ("opening_cue", "closing_cue"):
    SCHEMA["properties"][field].update(description="Exact cue identifier such as C00042 from transcript, or NONE for No clip.", pattern=r"^(C[0-9]{5}|NONE)$")


def review(source, model, directory, key, *, selected_cues=None):
    if model not in MODELS:
        raise ValueError("Unknown pilot model")
    call = source["call"]
    data = {"show_catalog": CATALOG, "title": source["title"], "rep": call["rep"], "show": call["show"],
            "transcript": [[f"C{i:05d}", e["start"], e["end"], e["speaker"], e["text"]]
                           for i, e in enumerate(call["entries"])]}
    prompt, schema = PROMPT, SCHEMA
    if selected_cues is not None:
        first, last = selected_cues
        if not 0 <= first < last < len(call["entries"]):
            raise ValueError("Invalid published cue interval")
        data["selected_exchange"] = [f"C{first:05d}", f"C{last:05d}"]
        prompt += ("\nThis clip is already selected. Apply the Topic and Show instructions to "
                   "the supplied inclusive cue interval. Read the whole call for context. "
                   "Also return show_evidence, a short verbatim quote from the transcript or recording title that supports the offered show. Pick the quote before choosing the label. For Unconfirmed use an empty string.")
        schema = {"type": "object", "additionalProperties": False, "required": ["topic", "show", "show_evidence"],
                  "properties": {"topic": {"type": "string"}, "show": SCHEMA["properties"]["show"],
                                 "show_evidence": {"type": "string"}}}
    payload = dict(model=model, reasoning_effort="medium", max_completion_tokens=6500,
                   messages=[{"role": "system", "content": prompt},
                             {"role": "user", "content": json.dumps(data, ensure_ascii=False)}],
                   response_format={"type": "json_schema", "json_schema": {
                       "name": "training_clip", "strict": True, "schema": schema}})
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    target = directory / (digest + ".json")
    if target.exists():
        return json.loads(target.read_text())
    # An existing claim with no receipt requires reconciliation after an interruption.
    claim = target.with_suffix(".claim")
    with claim.open("x") as handle:
        handle.write(model)
    request = urllib.request.Request("https://api.openai.com/v1/chat/completions", json.dumps(payload).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer " + key})
    with urllib.request.urlopen(request, timeout=240) as response:
        receipt = json.load(response)
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(receipt))
    temporary.replace(target)
    return json.loads(target.read_text())


def validate_topic(topic, source):
    if not re.search(r"\b(?:cast|rep)\b", topic, re.I):
        raise ValueError("Headline is missing a participant role")
    # Check identity tokens on word boundaries so e.g. Ann doesn't match 'annual'.
    call = source["call"]
    cast = call.get("cast")
    if not cast:
        # Some older exports only identify cast in the recording title.
        prefix, sep, _ = source["title"].partition(" - ")
        cast = re.sub(r"^\([^)]*\)\s*", "", prefix) if sep else ""
    for person in (call["rep"], cast):
        for name in re.findall(r"[^\W\d_]+(?:[-’'][^\W\d_]+)*", person):
            if len(name) > 1 and re.search(r"(?<!\w)" + re.escape(name) + r"(?!\w)", topic, re.I):
                raise ValueError("Participant name in headline; hold for review")


def result(receipt, call):
    choice = receipt["choices"][0]
    if choice["finish_reason"] != "stop":
        raise ValueError("Incomplete response")
    clip = json.loads(choice["message"]["content"])
    if clip["candidate"]:
        first, last = (int(clip[k].removeprefix("C")) for k in ("opening_cue", "closing_cue"))
        clip["opening_cue"], clip["closing_cue"] = first, last
        if not (0 <= first < last < len(call["entries"]) and clip["topic"].strip()
                and clip["training_moment"]):
            raise ValueError("Invalid candidate boundaries or description")
    return clip
