#!/usr/bin/env python3
"""Rebuild records-common-service-rates-2026-12.jsonl from the common-service table.

usage: project.py TABLE.json COUNTIES.json
  TABLE.json     written by hospital-full-prices/common_services.py
  COUNTIES.json  {"files": {file id: county fips or null}}; the county of each price file's hospital; null = outside the region
Standard library only. One record per price file and code."""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = "hospital-common-services"
SOURCE = "common-service-rates-2026-12"
# Plan classifications evolve independently of the original filing bytes.
# A changed rollup needs its own reviewed edition, even on the same filings.
ISSUED_SHA256 = "74748e33868a105c635bf8589d658a24af1e30db26720d4d5b158513ccc9305e"
PRICES = HERE.parent / "hospital-prices"


def file_records():
    out = {}
    for line in (PRICES / "records.jsonl").read_text().splitlines():
        r = json.loads(line)
        if r["record_type"] == "hospital-price-file":
            out[hashlib.sha256(r["fields"]["mrf_url"].encode()).hexdigest()[:16]] = r
    return out


def project(table, counties):
    """Validate and project the supplied filings before checking the complete edition."""
    files = file_records()
    rows = []
    for f in table["files"]:
        if counties[f["file"]] is None:  # outside the nine counties: no county, no record
            continue
        base = files[f["file"]]
        updated = base["fields"].get("last_updated_on")
        if f["sha256"] != base["fields"]["sha256"] or f["file_updated"] not in (None, updated):
            raise ValueError("Review the common-service filing " + f["file"])
        for c in f["codes"]:
            key = f"{f['file']}:{c['code']}"
            rows.append({
                "id": f"{TRACK}:{key}", "source_id": SOURCE, "subject_id": base["subject_id"],
                "subject_type": "hospital_price_file", "record_type": "hospital-common-service-rates",
                "period_start": updated, "period_end": updated, "county_fips": counties[f["file"]],
                "status": "reported", "source_record_id": key, "source_url": base["source_url"],
                "source_locator": f"code {c['code']} rows of price file {f['file']} (pinned SHA-256 {f['sha256'][:12]})",
                "fields": {"file_id": f["file"], "code": c["code"], "code_system": c["code_system"],
                           "edition": {"sha256": f["sha256"], "file_updated": updated,
                                       "original": "archived original pinned by the price-file pipeline"},
                           "source_rows": c["source_rows"], "settings": c["settings"]}})
    return sorted(rows, key=lambda r: r["id"])


def main():
    table = json.loads(Path(sys.argv[1]).read_text())
    counties = json.loads(Path(sys.argv[2]).read_text())["files"]
    rows = project(table, counties)
    payload = "".join(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
                      for r in rows).encode("utf-8")
    if hashlib.sha256(payload).hexdigest() != ISSUED_SHA256:
        raise ValueError(f"Output differs from issued {SOURCE}. Review plan groups and publish changes as a new edition.")
    (HERE / f"records-{SOURCE}.jsonl").write_bytes(payload)
    print(len(rows), "records")


if __name__ == "__main__":
    main()
