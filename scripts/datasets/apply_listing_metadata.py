#!/usr/bin/env python3
"""Add the collected license, size and registration date to dataset and software listings.

    python3 apply_listing_metadata.py LISTINGS.jsonl OUT

LISTINGS holds one {"kind": ..., "record": {...}} per current listing, exported from the directory. OUT gets
datasets.jsonl and projects.json with only the listings that change, for ops/load-research.py --datasets and
--project-upserts. listing-metadata.jsonl.gz was read from each repository on 2026-12-23. A value the listing
already has is never replaced. A software license is named only when the file is the standard text with nothing
added; a file with other or extra terms says to read it.
"""
import gzip
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHECKED = "2026-12-23"


def metadata():
    with gzip.open(HERE / "listing-metadata.jsonl.gz", "rt", encoding="utf-8") as source:
        return {(r["kind"], r["id"]): r for r in map(json.loads, source)}


def size_text(count):
    """1234567 -> '1.2 MB', in decimal units as the repositories print them."""
    for unit, scale in (("TB", 1e12), ("GB", 1e9), ("MB", 1e6), ("KB", 1e3)):
        if count >= scale:
            value = count / scale
            return f"{value:.1f} {unit}" if value < 100 else f"{value:,.0f} {unit}"
    return f"{count:,} bytes"


def dataset(record, found):
    result = dict(record)
    if not result.get("license") and found.get("license"):
        result["license"] = found["license"]
    if found.get("size_bytes") and (not result.get("size") or result["size"].endswith((" sample", " samples"))):
        result["size"] = "; ".join(filter(None, [result.get("size"), size_text(found["size_bytes"])]))
    if not result.get("released") and found.get("registered"):
        result["registered"] = found["registered"]
    return result


def project(record, found):
    if record.get("license"):
        return record
    return {**record, **{k: found[k] for k in ("license", "license_note") if k in found}}


def apply(listings, found):
    changed = {"dataset": [], "project": []}
    for row in listings:
        kind, record = row["kind"], row["record"]
        if kind not in changed or not (extra := found.get((kind, record["id"]))):
            continue
        result = (dataset if kind == "dataset" else project)(record, extra)
        if result != record:
            changed[kind].append({**result, "checked": max(record.get("checked") or CHECKED, CHECKED)})
    return changed


def main():
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    with source.open(encoding="utf-8") as stream:
        changed = apply(map(json.loads, stream), metadata())
    out.mkdir(parents=True, exist_ok=True)
    (out / "datasets.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in changed["dataset"]))
    (out / "projects.json").write_text(json.dumps(changed["project"], ensure_ascii=False) + "\n")
    print(json.dumps({kind: len(rows) for kind, rows in changed.items()}))


if __name__ == "__main__":
    main()
