#!/usr/bin/env python3
"""Replay cleared healthcare finance rows from the verified local pilot.

The CMS cost-report slice is rebuilt from the retained public use files with the Commons
cost-report mapping, so this track places and selects reports exactly as the Commons does.
"""

import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[3]
CMS_SOURCES = {
    "cms-hospital-cost-report-2022": "2022",
    "cms-hospital-cost-report-2023": "2023",
    "cms-hospital-cost-report-2024": "2024",
}
CMS_AMOUNTS = (
    ("net_patient_revenue", "Net Patient Revenue", "over_reporting_period"),
    ("less_total_operating_expense", "Less Total Operating Expense", "over_reporting_period"),
    ("net_income_from_service_to_patients", "Net Income from Service to Patients", "over_reporting_period"),
    ("cost_of_charity_care", "Cost of Charity Care", "over_reporting_period"),
    ("cost_of_uncompensated_care", "Cost of Uncompensated Care", "over_reporting_period"),
    ("total_assets", "Total Assets", "balance_at_period_end"),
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


def commons_cost_report(year):
    """The Commons mapping and source configuration for one cost-report release."""
    mapping = json.loads((REPO / f"scripts/regional-data/commons/cms-hospital-cost-report-{year}.json").read_text())
    config = json.loads((REPO / "scripts/regional-data/profiles.json").read_text())[mapping["id"]]
    pin = json.loads((ROOT.parent / "hospital-utilization" / "releases.json").read_text())[str(year)]
    if (config["url"], config.get("sha256")) != (pin["url"], pin["sha256"]):
        raise ValueError(f"{year}: Commons and retained CMS releases differ")
    return mapping, config


def amount(value):
    value = value.strip()
    if not value:
        return None
    number = float(value)
    return int(number) if number.is_integer() else number


def iso(value):
    return datetime.strptime(value, "%m/%d/%Y").date().isoformat()


def kept_cost_report_rows(year):
    """The pinned release's kept source lines (hospital-utilization/cost-report-rows.json) as a CSV body."""
    sys.path.insert(0, str(REPO / "scripts/regional-data/waves/hospital-utilization"))
    import cost_report_rows

    return cost_report_rows.body(year)


def cms_records(year, source):
    """Cost reports the Commons places in the region, in this track's record shape.

    `source` is a public use file path, or the bytes of a CSV body such as kept_cost_report_rows(year).
    """
    sys.path.insert(0, str(REPO / "ops"))
    import regional_commons

    mapping, config = commons_cost_report(year)
    body = source if isinstance(source, bytes) else source.read_bytes()
    if isinstance(source, bytes):
        # Only the verified regional extract has its own digest. Paths and all
        # other inputs must match the complete public use file.
        kept = kept_cost_report_rows(str(year))
        if body == kept:
            config = {**config, "sha256": hashlib.sha256(kept).hexdigest()}
    rows, _ = regional_commons.csv_rows(config, lambda url, raw=True, limit=None: body, mapping)
    county_spec = mapping["geography"]["county"]
    records = []
    seen = set()
    for row in rows:
        county = regional_commons.county_fips(county_spec, row)
        if county is None:
            continue
        report, ccn = row["rpt_rec_num"].strip(), row["Provider CCN"].strip()
        if report in seen:
            raise ValueError(f"CMS {year} report {report} appears twice")
        seen.add(report)
        amounts = {key: amount(row[label]) for key, label, _ in CMS_AMOUNTS}
        days = (datetime.strptime(row["Fiscal Year End Date"], "%m/%d/%Y")
                - datetime.strptime(row["Fiscal Year Begin Date"], "%m/%d/%Y")).days + 1
        # Some reports without net patient revenue show a loss equal to expense. Others leave both fields blank.
        no_revenue = amounts["net_patient_revenue"] is None and amounts["net_income_from_service_to_patients"] is not None
        if no_revenue:
            amounts["net_income_from_service_to_patients"] = None
        records.append({
            "id": f"healthcare-finance:cms-{year}:{report}",
            "source_id": f"cms-hospital-cost-report-{year}",
            "subject_id": f"facility:{ccn}",
            "subject_type": "facility",
            "record_type": "hospital-provider-cost-report",
            "period_start": iso(row["Fiscal Year Begin Date"]),
            "period_end": iso(row["Fiscal Year End Date"]),
            "county_fips": county,
            # A filing whose six amounts are all blank stays a record with no reportable value. Zero counts.
            "status": "reported" if any(v is not None for v in amounts.values()) else "unavailable",
            "source_record_id": report,
            "source_url": config["url"],
            "source_locator": f"rpt_rec_num {report}, Provider CCN {ccn}",
            "fields": {
                "hospital_name_as_reported": row["Hospital Name"].strip(),
                "cms_certification_number": ccn,
                "ccn_facility_type": row["CCN Facility Type"].strip(),
                "release_year": int(year),
                "reporting_scope": "medicare_certified_provider_cost_report",
                "days_covered": days,
                "period_length": "short" if days < 350 else "long" if days > 380 else "about twelve months",
                **{key: {"value": amounts[key], "unit": "USD", "scale": 1, "price_basis": "nominal",
                         "timing": timing, "denominator": None, "source_label": label,
                         **({"missing_reason": "Patient revenue not reported; the file's figure is the expense shown as a loss."}
                            if no_revenue and key == "net_income_from_service_to_patients" else {})}
                   for key, label, timing in CMS_AMOUNTS},
            },
        })
    return sorted(records, key=lambda r: int(r["source_record_id"]))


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
        return None  # rebuilt from the public use files by cms_records()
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


def refresh_cost_reports(cost_reports=None):
    """Rebuild only the CMS slice of records.jsonl and keep every other line byte for byte.

    Without a folder of CMS files the slice is rebuilt from the kept source lines."""
    kept = []
    with (ROOT / "records.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            if json.loads(line)["source_id"] not in CMS_SOURCES:
                kept.append(line)
    rows = [record for source, year in CMS_SOURCES.items()
            for record in cms_records(year, cost_reports / f"CostReport_{year}_Final.csv" if cost_reports
                                      else kept_cost_report_rows(year))]
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Duplicate healthcare finance IDs")
    with (ROOT / "records.jsonl").open("w", encoding="utf-8") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n")
        stream.writelines(kept)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, nargs="?", help="The healthcare finance pilot records.jsonl")
    parser.add_argument("--irs-provenance", type=Path, help="Verified official IRS ZIP member receipts")
    parser.add_argument("--cost-reports", type=Path,
                        help="Folder holding the retained CostReport_YYYY_Final.csv files; "
                             "with --cost-reports-only it may be omitted to use the kept source lines")
    parser.add_argument("--cost-reports-only", action="store_true",
                        help="Rebuild only the CMS cost-report records and keep the other records unchanged")
    args = parser.parse_args()
    if args.cost_reports_only:
        return refresh_cost_reports(args.cost_reports)
    if not args.pilot or not args.cost_reports:
        parser.error("the pilot records.jsonl and --cost-reports are required unless --cost-reports-only is given")
    provenance = json.loads(args.irs_provenance.read_text()) if args.irs_provenance else {}
    rows = [record for source, year in CMS_SOURCES.items()
            for record in cms_records(year, args.cost_reports / f"CostReport_{year}_Final.csv")]
    with args.pilot.open(encoding="utf-8") as stream:
        rows += [item for line in stream if (item := project(json.loads(line), provenance)) is not None]
    counts = Counter(row["source_id"] for row in rows)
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
