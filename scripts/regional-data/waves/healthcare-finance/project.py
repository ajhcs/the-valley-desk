#!/usr/bin/env python3
"""Replay cleared healthcare finance rows from the verified local pilot."""

import argparse
from collections import Counter
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CMS_SOURCES = {
    "cms-hospital-cost-report-2022": "2022",
    "cms-hospital-cost-report-2023": "2023",
}
CMS_FIELDS = (
    "hospital_name_as_reported",
    "cms_certification_number",
    "ccn_facility_type",
    "release_year",
    "reporting_scope",
    "net_patient_revenue",
    "less_total_operating_expense",
    "net_income_from_service_to_patients",
    "cost_of_charity_care",
    "cost_of_uncompensated_care",
    "total_assets",
)
IRS_FIELDS = (
    "ein",
    "filing_organization",
    "person_name_as_filed",
    "title_as_filed",
    "roles_as_filed",
    "filing_fiscal_start",
    "filing_fiscal_end",
    "compensation_calendar_year",
    "amended_return_marked",
    "source_object_id",
    "unit",
    "scale",
    "price_basis",
    "timing",
    "denominator",
)
IRS_AMOUNTS = {
    "form-990-part-vii-compensation": (
        "reportable_filer_usd",
        "reportable_related_organizations_usd",
        "other_compensation_usd",
    ),
    "form-990-schedule-j-compensation": (
        "base_filer_usd",
        "base_related_organizations_usd",
        "bonus_filer_usd",
        "bonus_related_organizations_usd",
        "other_reportable_filer_usd",
        "other_reportable_related_organizations_usd",
        "deferred_filer_usd",
        "deferred_related_organizations_usd",
        "nontaxable_benefits_filer_usd",
        "nontaxable_benefits_related_organizations_usd",
        "total_filer_usd",
        "total_related_organizations_usd",
        "reported_in_prior_990_filer_usd",
        "reported_in_prior_990_related_organizations_usd",
    ),
}
BOND_FIELDS = (
    "issuer",
    "borrower",
    "series",
    "event_type",
    "instrument",
    "financing_amount",
    "reporting_scope",
    "project_locations_as_disclosed",
    "refunding_series",
    "county_or_project_allocation",
)


def inspira_closing_fields(fields):
    if (fields["series"] != "2024A" or fields["borrower"] != "Inspira Medical Centers, Inc."
            or fields["financing_amount"]["value"] != 251570000):
        raise ValueError("Unexpected issue in the reviewed Inspira 2024A closing")
    return {
        **{field: fields[field] for field in BOND_FIELDS},
        "ratings_as_of_closing": [
            {"agency": "Fitch Ratings", "rating_as_printed": "AA—", "rating": "AA-"},
            {"agency": "Moody’s Ratings", "rating_as_printed": "A2", "rating": "A2"},
        ],
        "ratings_date_basis": "issuer_report_at_closing",
        "rating_action_date": None,
        "ratings_corroboration": "https://www.nj.gov/njhcffa/documents/AuthorityNotes2025/Spring_2025_Newsletter.pdf#page=2",
    }


def project(row, provenance):
    """Keep the established identifiers and publisher-backed measure fields."""
    source_id = row["source_id"]
    fields = row["fields"]
    if source_id in CMS_SOURCES:
        year = CMS_SOURCES[source_id]
        if fields["release_year"] != int(year) or not row["id"].startswith(f"healthcare-finance:cms-{year}:"):
            raise ValueError(f"Release vintage disagrees with {row['id']}")
        return {**row, "fields": {field: fields[field] for field in CMS_FIELDS}}
    if source_id == "njhcffa-recent-financings":
        return {**row, "fields": inspira_closing_fields(fields)}
    if source_id == "irs-form-990-compensation" and fields["source_object_id"] in provenance:
        original = provenance[fields["source_object_id"]]
        official = original["archive"].startswith("https://apps.irs.gov/pub/epostcard/990/xml/")
        mirror = (
            original["verified_by"] == "irs_index_and_nccs_patch_index_and_xml_sha256"
            and original["archive"] ==
            "https://nccs-efile.s3.us-east-1.amazonaws.com/xml2/v2_3_patch/" + original["member"]
        )
        if (original["sha256"] != fields["filing_sha256"]
                or not (official or mirror)
                or row["source_locator"].split(" / ")[0] != original["member"]):
            raise ValueError(f"IRS provenance disagrees with {row['id']}")
        allowed = (*IRS_FIELDS, *IRS_AMOUNTS[row["record_type"]])
        return {**row, "source_url": original["archive"], "fields": {field: fields[field] for field in allowed}}
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="The healthcare finance pilot records.jsonl")
    parser.add_argument("--irs-provenance", type=Path, help="Verified official IRS ZIP member receipts")
    args = parser.parse_args()
    provenance = json.loads(args.irs_provenance.read_text()) if args.irs_provenance else {}
    with args.pilot.open(encoding="utf-8") as stream:
        rows = [item for line in stream if (item := project(json.loads(line), provenance)) is not None]
    counts = Counter(row["source_id"] for row in rows)
    if any(counts[key] != 70 for key in CMS_SOURCES):
        raise ValueError("The historical CMS slice differs from the verified pilot")
    if provenance and (
        len(provenance) != 23 or counts["irs-form-990-compensation"] != 1151
    ):
        raise ValueError("The published-compensation slice differs from the verified pilot")
    if counts["njhcffa-recent-financings"] != 1:
        raise ValueError("The bond-financing slice differs from the verified pilot")
    catalog_ids = {source["source_id"] for source in json.loads((ROOT / "sources.json").read_text())}
    if counts.keys() != catalog_ids:
        raise ValueError("Projected records and cleared source catalog disagree")
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Duplicate healthcare finance IDs")
    with (ROOT / "records.jsonl").open("w", encoding="utf-8") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
