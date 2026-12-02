#!/usr/bin/env python3
"""Project the previously verified business-economy pilot into the release envelope."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

import collect_qcew

OUT = Path(__file__).resolve().with_name("records.jsonl")
PILOT_COUNTS = {
    "bls-qcew-annual": 204,
    "census-bfs-county-applications": 18,
    "bea-county-gdp": 18,
    "bea-county-personal-income": 18,
}
FIELDS = {
    "census-bfs-county-applications": (
        "source_year_label", "weeks_in_period", "release_date", "business_applications", "disclosure_treatment",
    ),
    "bea-county-gdp": (
        "table", "release_vintage", "real_gross_domestic_product", "real_gdp_quantity_index",
        "current_dollar_gross_domestic_product",
    ),
    "bea-county-personal-income": (
        "table", "release_vintage", "personal_income", "population", "per_capita_personal_income",
    ),
}
CURRENT_DOLLARS = (
    "current_dollar_gross_domestic_product", "personal_income", "per_capita_personal_income",
)


def verified_input(capture, path):
    data = (path / capture["file"]).read_bytes()
    if hashlib.sha256(data).hexdigest() != capture["sha256"] or len(data) != capture["bytes"]:
        raise ValueError(f"Source capture checksum mismatch for {capture['file']}")
    return data


def documented_record(row, capture):
    source = row["source_id"]
    if row["source_url"] != capture["url"]:
        raise ValueError(f"Pilot source mismatch for {row['id']}")
    fields = {key: row["fields"][key] for key in FIELDS[source]}
    fields["source_last_modified"] = collect_qcew.source_last_modified(capture.get("last_modified"))
    for key in CURRENT_DOLLARS:
        if key in fields:
            fields[key]["dollar_basis"] = "current"
    for key in ("real_gross_domestic_product", "real_gdp_quantity_index"):
        if key in fields:
            fields[key]["reference_year"] = 2017
    if "real_gross_domestic_product" in fields:
        fields["real_gross_domestic_product"]["dollar_basis"] = "chained"
    return {**row, "fields": fields}


def assert_qcew_numerics_match(rows, previous):
    previous = {row["id"]: row for row in previous if row["source_id"] == collect_qcew.SOURCE}
    if set(previous) != {row["id"] for row in rows}:
        raise ValueError("BLS release and pilot series keys differ")
    for row in rows:
        before = previous[row["id"]]
        fields = row["fields"]
        if any(row[key] != before[key] for key in row.keys() - {"fields"}):
            raise ValueError(f"BLS publisher provenance differs from the pilot for {row['id']}")
        for key in collect_qcew.METRICS.keys() | {"share_of_private_qcew_jobs", "disclosure_code"}:
            after = fields.get(key)
            if isinstance(after, dict):
                after = {key: value for key, value in after.items() if key != "dollar_basis"}
            if after != before["fields"].get(key):
                raise ValueError(f"BLS value differs from the pilot for {row['id']} {key}")


def project(pilot):
    source_files = pilot / "source-inputs"
    before = [json.loads(line) for line in (pilot / "records.jsonl").read_text().splitlines()]
    if Counter(row["source_id"] for row in before) != PILOT_COUNTS:
        raise ValueError("Unexpected business-economy pilot coverage")
    receipt = json.loads((pilot / "receipt.json").read_text())
    captured_qcew = {
        item["url"]: item for item in receipt[collect_qcew.SOURCE]["source_files"]
    }

    def replay(url, limit):
        capture = captured_qcew[url]
        data = verified_input(capture, source_files)
        if len(data) > limit:
            raise ValueError(f"Retained BLS input exceeds scoped limit: {capture['file']}")
        return data, capture["last_modified"]

    result = collect_qcew.collect(replay)
    assert_qcew_numerics_match(result, before)
    for source in FIELDS:
        capture = receipt[source]["source_file"]
        verified_input(capture, source_files)
        result.extend(
            documented_record(row, capture) for row in before if row["source_id"] == source
        )
    if len(result) != len({row["id"] for row in result}) or Counter(row["source_id"] for row in result) != PILOT_COUNTS:
        raise ValueError("Projected business-economy records have invalid coverage")
    return "".join(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n" for row in result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    body = project(args.pilot)
    if args.check:
        if OUT.read_text(encoding="utf-8") != body:
            raise ValueError("Business-economy snapshot differs from its verified projection")
    else:
        OUT.write_text(body, encoding="utf-8")


if __name__ == "__main__":
    main()
