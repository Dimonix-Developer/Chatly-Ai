#!/usr/bin/env python3
"""Convert the shared CHT-1 seed CSV into Mistral Instruct SFT format."""
import csv
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "cht1_seed.csv"
DEST = HERE / "train.csv"
PATTERN = re.compile(r"^### Human:\\s*(.*?)\\s*### Assistant:\\s*(.*)$", re.DOTALL)

def main():
    with SOURCE.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != ["text"]:
            raise SystemExit(f"Expected a single 'text' column, got {reader.fieldnames!r}")
        rows = list(reader)

    converted = []
    seen = set()
    for line_no, row in enumerate(rows, start=2):
        raw = (row.get("text") or "").strip()
        match = PATTERN.match(raw)
        if not match:
            raise SystemExit(f"Could not parse Human/Assistant pair at source CSV line {line_no}")
        user, assistant = (part.strip() for part in match.groups())
        if not user or not assistant:
            raise SystemExit(f"Empty prompt or answer at source CSV line {line_no}")
        sample = f"<s>[INST] {user} [/INST] {assistant}</s>"
        if sample in seen:
            continue
        seen.add(sample)
        converted.append(sample)

    if not converted:
        raise SystemExit("No usable examples found.")

    with DEST.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["text"], quoting=csv.QUOTE_ALL)
        writer.writeheader()
        writer.writerows({"text": sample} for sample in converted)

    print(f"Prepared {len(converted)} Mistral-format examples: {DEST}")
    print("This validates formatting only; it does not train model weights.")

if __name__ == "__main__":
    main()
