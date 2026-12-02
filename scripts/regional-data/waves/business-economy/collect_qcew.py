#!/usr/bin/env python3
"""Emit the scoped 2024–2025 BLS annual QCEW rows."""

from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import timezone
from decimal import Decimal, ROUND_HALF_UP
from email.utils import parsedate_to_datetime
import io
import json
from urllib.request import HTTPRedirectHandler, Request, build_opener

SOURCE = "bls-qcew-annual"
BASE = "https://data.bls.gov/cew/data/api"
YEARS = ("2024", "2025")
COUNTIES = ("42017", "42029", "42045", "42091", "42101", "34005", "34007", "34015", "34021")
INDUSTRIES = {
    "10": "Total, all industries",
    "62": "Health care and social assistance",
    "621": "Ambulatory health care services",
    "622": "Hospitals",
    "623": "Nursing and residential care facilities",
    "624": "Social assistance",
    "3254": "Pharmaceutical and medicine manufacturing",
    "3391": "Medical equipment and supplies manufacturing",
    "334510": "Electromedical and electrotherapeutic apparatus manufacturing",
    "334517": "Irradiation apparatus manufacturing",
    "541714": "Research and development in biotechnology (except nanobiotechnology)",
}
SCOPES = (("0", "10"),) + tuple(("5", industry) for industry in INDUSTRIES)
METRICS = {
    "establishments_annual_average": ("annual_avg_estabs", "establishments"),
    "employment_annual_average": ("annual_avg_emplvl", "jobs"),
    "total_annual_wages": ("total_annual_wages", "current USD"),
    "average_annual_pay": ("avg_annual_pay", "current USD per job"),
}
REQUIRED_COLUMNS = {
    "area_fips", "own_code", "industry_code", "agglvl_code", "size_code",
    "year", "qtr", "disclosure_code", *(column for column, _ in METRICS.values()),
}
OPTIONAL_IRRADIATION = {"42029", "42045", "34005", "34007", "34015", "34021"}


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_last_modified(header):
    if not header:
        return None
    modified = parsedate_to_datetime(header)
    if modified.tzinfo is None:
        raise ValueError("Source Last-Modified has no timezone")
    return modified.astimezone(timezone.utc).isoformat(timespec="seconds")


def fetch(url, limit):
    request = Request(url, headers={"User-Agent": "TheValleyDesk/1.0 public-data-evidence"})
    with build_opener(NoRedirects).open(request, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/csv":
            raise ValueError(f"Unexpected BLS CSV response from {url}")
        body = response.read(limit + 1)
        if len(body) > limit:
            raise ValueError(f"Oversized BLS CSV from {url}")
        return body, response.headers.get("Last-Modified")


def validate_slice(data, year, counties):
    source = csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
    columns = source.fieldnames or []
    if len(columns) != len(set(columns)) or not REQUIRED_COLUMNS.issubset(columns):
        raise ValueError("Unexpected BLS annual CSV columns")
    rows = {}
    for row in source:
        if None in row or any(row[column] is None for column in REQUIRED_COLUMNS):
            raise ValueError("Malformed BLS annual CSV row")
        county, owner, industry = (row[key] for key in ("area_fips", "own_code", "industry_code"))
        if county not in counties or (owner, industry) not in SCOPES or row["size_code"] != "0":
            continue
        aggregation = {"0": "70", "5": "71"}[owner] if industry == "10" else str(72 + len(industry))
        if (row["year"], row["qtr"], row["agglvl_code"]) != (year, "A", aggregation):
            raise ValueError(f"Unexpected BLS annual series {county}/{year}/{owner}/{industry}")
        key = county, owner, industry
        if key in rows:
            raise ValueError(f"Duplicate BLS annual series {key}")
        rows[key] = row
    return rows


def measure(row, column, unit):
    flag = row["disclosure_code"].strip()
    if flag not in {"", "N"}:
        raise ValueError(f"Unknown BLS disclosure flag {flag!r}")
    value = int(row[column])
    suppressed = flag == "N" and column != "annual_avg_estabs"
    if value < 0 or suppressed and value != 0:
        raise ValueError(f"Invalid BLS annual value for {column}")
    result = {
        "value": None if suppressed else value,
        "unit": unit,
        "status": "suppressed" if suppressed else "reported",
        "source_field": column,
    }
    if unit.startswith("current USD"):
        result["dollar_basis"] = "current"
    return result


def project_row(row, denominator, url, modified):
    county, industry, owner, year = (row[key] for key in ("area_fips", "industry_code", "own_code", "year"))
    metrics = {name: measure(row, *spec) for name, spec in METRICS.items()}
    jobs = metrics["employment_annual_average"]["value"]
    if owner == "5" and industry != "10" and jobs is not None:
        if not 0 <= jobs <= denominator:
            raise ValueError(f"Invalid BLS matched denominator for {county}/{year}/{industry}")
        percentage = (Decimal(jobs) * 100 / denominator).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        metrics["share_of_private_qcew_jobs"] = {
            "value": float(percentage),
            "unit": "percent",
            "status": "reported",
            "numerator_jobs": jobs,
            "denominator_jobs": denominator,
            "denominator_record_id": f"business-economy:qcew:{county}:{year}:5:10",
        }
    return {
        "id": f"business-economy:qcew:{county}:{year}:{owner}:{industry}",
        "source_id": SOURCE,
        "subject_id": f"county:{county}",
        "subject_type": "county",
        "record_type": "employment_and_wages",
        "period_start": f"{year}-01-01",
        "period_end": f"{year}-12-31",
        "county_fips": county,
        "status": "reported",
        "source_record_id": f"{county}/{year}/{owner}/{industry}/0",
        "source_url": url,
        "source_locator": f"area_fips={county}; year={year}; qtr=A; own_code={owner}; industry_code={industry}; size_code=0",
        "fields": {
            "industry_code": industry,
            "industry_title": INDUSTRIES[industry],
            "industry_classification": "QCEW aggregate" if industry == "10" else "2022 NAICS",
            "ownership_code": owner,
            "ownership": "Total Covered" if owner == "0" else "Private",
            "aggregation_level_code": row["agglvl_code"],
            "disclosure_code": row["disclosure_code"].strip() or None,
            "source_last_modified": modified,
            **metrics,
        },
    }


def requests():
    return [
        (f"{BASE}/{year}/a/area/{county}.csv", 1_000_000)
        for year in YEARS
        for county in COUNTIES
    ] + [
        (f"{BASE}/{year}/a/industry/62.csv", 6_000_000) for year in YEARS
    ]


def collect(fetcher=fetch):
    with ThreadPoolExecutor(max_workers=6) as executor:
        inputs = dict(zip(
            (url for url, _ in requests()),
            executor.map(lambda request: fetcher(*request), requests()),
            strict=True,
        ))
    records = []
    for year in YEARS:
        industry, _ = inputs[f"{BASE}/{year}/a/industry/62.csv"]
        verified = validate_slice(industry, year, COUNTIES)
        for county in COUNTIES:
            url = f"{BASE}/{year}/a/area/{county}.csv"
            data, header = inputs[url]
            rows = validate_slice(data, year, (county,))
            sector_key = (county, "5", "62")
            if rows.get(sector_key) is None or rows[sector_key] != verified.get(sector_key):
                raise ValueError(f"BLS sector 62 readback mismatch for {county}/{year}")
            benchmark = rows.get((county, "5", "10"))
            if benchmark is None or benchmark["disclosure_code"].strip():
                raise ValueError(f"Missing BLS private jobs benchmark for {county}/{year}")
            denominator = int(benchmark["annual_avg_emplvl"])
            if denominator <= 0:
                raise ValueError(f"Invalid BLS private jobs benchmark for {county}/{year}")
            modified = source_last_modified(header)
            for owner, industry in SCOPES:
                row = rows.get((county, owner, industry))
                if row is None:
                    if owner == "5" and industry == "334517" and county in OPTIONAL_IRRADIATION:
                        continue
                    raise ValueError(f"Missing BLS annual series {county}/{year}/{owner}/{industry}")
                records.append(project_row(row, denominator, url, modified))
    return records


if __name__ == "__main__":
    for record in collect():
        print(json.dumps(record, ensure_ascii=False, allow_nan=False))
