"""Project the reviewed 2023 county aggregate from the public-safety pilot.

Pass the pilot records.jsonl path. Use --check-workbook to compare the live
publisher file against the checked release before emitting any records.
"""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

SOURCE_ID = "njsp-county-index-crime"
WORKBOOK_URL = "https://nj.gov/njsp/ucr/pdf/current/20250416_2023_Uniform_Crime_Report.xlsx"
WORKBOOK_SHA256 = "fafe5a6a9f75e89d5be1c47f33e5ddea3fd5bd6e2997741fc68e8c362f4b8d45"
MAX_WORKBOOK_BYTES = 300_000
COUNTIES = {"34005", "34007", "34015", "34021"}
RECORD_FIELDS = (
    "id", "source_id", "subject_id", "subject_type", "record_type", "period_start",
    "period_end", "county_fips", "status", "source_record_id", "source_url",
    "source_locator", "fields",
)
COUNT_FIELDS = {"Murder", "Rape", "Robbery", "Assault", "Burglary", "Larceny", "Auto Theft", "Total"}
OBSERVATION_FIELDS = (
    "report_label", "report_snapshot_date", "counts", "count_unit", "rates", "rate_unit",
    "population_denominator", "listed_agency_rows", "listed_agency_rows_with_12_months",
    "listed_agency_rows_with_fewer_than_12_months", "listed_agency_rows_with_missing_months",
    "listed_agency_rows_reporting_months_histogram",
)


def verify_workbook():
    with urlopen(WORKBOOK_URL, timeout=18) as response:
        body = response.read(MAX_WORKBOOK_BYTES + 1)
        if response.url != WORKBOOK_URL or len(body) > MAX_WORKBOOK_BYTES:
            raise ValueError("Unexpected workbook redirect or size")
    if hashlib.sha256(body).hexdigest() != WORKBOOK_SHA256:
        raise ValueError("Publisher workbook bytes changed and need review")


def project(path):
    with path.open(encoding="utf-8") as stream:
        records = [json.loads(line) for line in stream if line.strip()]
    records = sorted(
        (record for record in records if record["source_id"] == SOURCE_ID),
        key=lambda record: record["county_fips"],
    )
    if len(records) != len(COUNTIES) or {record["county_fips"] for record in records} != COUNTIES:
        raise ValueError("Expected one regional record for each of four New Jersey counties")
    for record in records:
        county = record["county_fips"]
        if (
            record["id"] != f"public-safety:{SOURCE_ID}-{county}-2023"
            or record["subject_id"] != f"county:{county}"
            or record["period_start"] != "2023-01-01"
            or record["period_end"] != "2023-12-31"
            or record["source_url"] != WORKBOOK_URL
            or not record["source_locator"]
        ):
            raise ValueError(f"Mismatched 2023 source evidence for county {county}")
        fields = {key: record["fields"][key] for key in OBSERVATION_FIELDS}
        if set(fields["counts"]) != COUNT_FIELDS or set(fields["rates"]) != COUNT_FIELDS:
            raise ValueError(f"Unexpected offense categories for county {county}")
        result = {key: record[key] for key in RECORD_FIELDS}
        result["fields"] = fields
        yield result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot_records", type=Path)
    parser.add_argument("--check-workbook", action="store_true")
    args = parser.parse_args()
    if args.check_workbook:
        verify_workbook()
    records = list(project(args.pilot_records))
    for record in records:
        print(json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
