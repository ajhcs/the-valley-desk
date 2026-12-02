#!/usr/bin/env python3
"""Project the reviewed research funding pilot onto reusable structured facts."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

ENVELOPE = {
    "id", "source_id", "subject_id", "subject_type", "record_type", "period_start", "period_end",
    "county_fips", "status", "source_record_id", "source_url", "source_locator", "fields",
}
FIELDS = {
    "nih-reporter-awards": (
        "application_id", "core_project_number", "project_number", "fiscal_year", "subproject_id",
        "agency_code", "administering_ic", "award_amount_usd", "direct_cost_usd", "indirect_cost_usd",
        "dollars_basis", "award_notice_date", "project_start_date", "project_end_date",
        "recipient_name", "recipient_city", "recipient_state", "recipient_primary_uei",
        "recipient_rePORTER_org_id", "recipient_county_evidence_url", "geography_basis",
    ),
    "nih-reporter-publication-links": (
        "core_project_number", "pmid", "reported_latest_application_ids",
        "pubmed_url", "directory_publication_ids",
    ),
    "nih-exporter-clinical-study-links": (
        "core_project_number", "nct_id", "trial_url", "directory_study_id",
    ),
    "nsf-ncses-herd": (
        "institution_as_reported", "institution_fiscal_year", "source_unit",
        "total_rd_expenditures_thousand_usd", "federally_financed_rd_expenditures_thousand_usd",
        "total_rd_expenditures_usd", "federally_financed_rd_expenditures_usd",
    ),
}
EXPECTED = {
    "nih-reporter-awards": 33,
    "nih-reporter-publication-links": 168,
    "nih-exporter-clinical-study-links": 1,
    "nsf-ncses-herd": 3,
}


def project(pilot):
    counts = Counter()
    ids = set()
    projected = []
    with pilot.open(encoding="utf-8") as source:
        for line in source:
            row = json.loads(line)
            if row.keys() != ENVELOPE:
                raise ValueError("Pilot row does not match the record envelope")
            if row["id"] in ids:
                raise ValueError(f'Duplicate record ID {row["id"]}')
            ids.add(row["id"])
            source_id = row["source_id"]
            fields = {key: row["fields"][key] for key in FIELDS[source_id]}
            projected.append({**row, "fields": fields})
            counts[source_id] += 1
    if counts != EXPECTED:
        raise ValueError(f"Expected reviewed counts {EXPECTED}, got {dict(counts)}")
    return projected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="Path to the previously verified pilot records.jsonl")
    args = parser.parse_args()
    for record in project(args.pilot):
        sys.stdout.write(json.dumps(record, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
