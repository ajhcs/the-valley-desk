#!/usr/bin/env python3
"""Project the verified capital-disclosure pilot into the release snapshot."""
import argparse
from collections import Counter
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FORM_D_SOURCE = "sec-form-d-data-sets"
CSIT_SOURCE = "njeda-csit-bridge-awardees"
FORM_D_ACCESSIONS = {
    "0001192482-19-000193",
    "0001192482-20-000029",
    "0001192482-21-000026",
    "0001192482-21-000340",
    "0001192482-21-000497",
    "0001878646-21-000002",
    "0001819114-26-000001",
}
FORM_D_FIELDS = (
    "issuer_cik",
    "issuer_name",
    "reported_city",
    "reported_state",
    "currency",
    "edgar_index_url",
    "edgar_file_number",
    "offering_case_id",
    "filed_date",
    "first_sale_date",
    "filing_type",
    "is_amendment",
    "security_types_as_filed",
    "sector_as_filed",
    "offering_amount_status",
    "reported_offering_amount_usd",
    "reported_amount_sold_usd",
    "reported_remaining_usd",
    "reported_investor_count",
    "geography_basis",
    "geography_evidence_url",
    "project_worksite_county_fips",
    "close_date",
    "venture_round_stage",
)
CSIT_FIELDS = (
    "recipient_name_as_reported",
    "reported_city",
    "reported_state",
    "currency",
    "public_announcement_date",
    "program_as_reported",
    "instrument",
    "event_status",
    "eligible_maximum_grant_usd",
    "approved_grant_amount_usd",
    "disbursed_grant_amount_usd",
    "geography_basis",
    "geography_evidence_url",
    "project_worksite_county_fips",
    "federal_award_id",
)


def form_d(row):
    accession = row["source_record_id"]
    fields = row["fields"]
    cik = fields["issuer_cik"]
    directory = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/"
    if (
        accession not in FORM_D_ACCESSIONS
        or row["source_url"] != directory + "xslFormDX01/primary_doc.xml"
        or row["subject_id"] != f"sec-cik:{cik}"
        or fields["offering_case_id"] != f"sec-offering:{cik}:{fields['edgar_file_number']}"
        or fields["is_amendment"] != (fields["filing_type"] == "D/A")
    ):
        raise ValueError(f"Unexpected Form D evidence: {accession}")
    return {**row, "fields": {key: fields[key] for key in FORM_D_FIELDS}}


def csit(row):
    fields = row["fields"]
    if (
        row["source_record_id"] != "nj-csit-2023-02-16-optimeos"
        or row["county_fips"] != "34021"
        or fields["eligible_maximum_grant_usd"] != 50_000
        or fields["approved_grant_amount_usd"] is not None
        or fields["disbursed_grant_amount_usd"] is not None
    ):
        raise ValueError("Unexpected CSIT award evidence")
    return {**row, "fields": {key: fields[key] for key in CSIT_FIELDS}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="The venture-capital pilot records.jsonl")
    args = parser.parse_args()
    projectors = {FORM_D_SOURCE: form_d, CSIT_SOURCE: csit}
    rows = []
    with args.pilot.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            projector = projectors.get(row["source_id"])
            if projector is not None:
                rows.append(projector(row))
    if Counter(row["source_id"] for row in rows) != {FORM_D_SOURCE: 7, CSIT_SOURCE: 1}:
        raise ValueError("The selected capital disclosure release differs from the verified slice")
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Duplicate capital disclosure IDs")
    output = "".join(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n" for row in rows)
    (ROOT / "records.jsonl").write_text(output, encoding="utf-8")


if __name__ == "__main__":
    main()
