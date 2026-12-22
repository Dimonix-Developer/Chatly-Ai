#!/usr/bin/env python3
"""Validate the starter CHT-1 AutoTrain CSV without external dependencies."""
import csv
from pathlib import Path

path = Path(__file__).with_name("cht1_seed.csv")
with path.open("r", encoding="utf-8-sig", newline="") as handle:
    reader = csv.DictReader(handle)
    if reader.fieldnames != ["text"]:
        raise SystemExit(f"Expected exactly one 'text' column; got {reader.fieldnames!r}")
    rows = list(reader)

if not rows:
    raise SystemExit("Dataset is empty")
empty = [i + 2 for i, row in enumerate(rows) if not (row.get("text") or "").strip()]
if empty:
    raise SystemExit(f"Empty training rows at CSV lines: {empty}")
print(f"OK: {len(rows)} training examples; one non-empty 'text' column.")
print("Reminder: this is a seed set for pipeline testing, not a production training corpus.")
