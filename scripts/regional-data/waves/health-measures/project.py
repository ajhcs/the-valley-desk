"""Reproduce the cleared snapshot from the verified pilot envelope."""
import argparse
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
PILOT_SHA256 = "67f1b8a64d8c034d11fc1d2564753903cc4c475a494d448ac237e158165001f2"
KEYS = {
    "id", "source_id", "subject_id", "subject_type", "record_type", "period_start", "period_end",
    "county_fips", "status", "source_record_id", "source_url", "source_locator", "fields",
}
FIELDS = {
    "facility_id", "ccn", "facility_name_as_reported", "state_as_reported", "county_as_reported",
    "measure_family_id", "measure_label", "national_comparison_as_reported", "baseline_year", "components",
}
COMPONENTS = {"sir", "observed_cases", "predicted_cases", "exposure", "confidence_lower", "confidence_upper"}
COMPONENT_FIELDS = {"value", "unit", "source_score", "status", "measure_id", "measure_label", "footnotes"}


def project(raw):
    if hashlib.sha256(raw).hexdigest() != PILOT_SHA256:
        raise ValueError("Pilot differs from approved CMS HAI snapshot")
    records = [json.loads(line) for line in raw.splitlines()]
    for record in records:
        fields = record["fields"]
        components = fields["components"]
        if set(record) != KEYS or set(fields) != FIELDS or set(components) != COMPONENTS:
            raise ValueError(f"Unexpected record fields: {record['id']}")
        if any(set(value) != COMPONENT_FIELDS for value in components.values()) or fields["baseline_year"] is not None:
            raise ValueError(f"Unexpected component fields or baseline: {record['id']}")
    if len(records) != 312 or len({record["id"] for record in records}) != 312:
        raise ValueError("Expected 312 distinct released records")
    return raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="Verified pilot JSONL")
    args = parser.parse_args()
    (HERE / "records.jsonl").write_bytes(project(args.pilot.read_bytes()))


if __name__ == "__main__":
    main()
