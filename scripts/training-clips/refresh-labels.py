"""Refresh only the topic and show of existing clips using their original transcript cues."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path

from review import review, validate_topic


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("inputs", "original_results", "state"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    receipts = args.state / "receipts"
    receipts.mkdir(parents=True, exist_ok=True)
    key = os.environ["TRAINING_CLIPS_OPENAI_API_KEY"]

    def refresh(path):
        source = json.loads(path.read_text())
        original = json.loads((args.original_results / path.name).read_text())["result"]
        if not original["candidate"]:
            return
        receipt = review(source, "gpt-6-luna", receipts, key,
                         selected_cues=(original["opening_cue"], original["closing_cue"]))
        choice = receipt["choices"][0]
        if choice["finish_reason"] != "stop":
            raise ValueError("Incomplete response")
        labels = json.loads(choice["message"]["content"])
        validate_topic(labels["topic"], source)
        output = {"result": {**original, **labels}, "usage": receipt["usage"], "response": receipt["id"]}
        target = args.state / path.name
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(output))
        tmp.replace(target)

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(refresh, sorted(args.inputs.glob("*.json"))))


if __name__ == "__main__":
    main()
