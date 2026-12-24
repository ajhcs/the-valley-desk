#!/usr/bin/env python3
"""Rebuild records.jsonl with county rows for 2015-2025 from the raw downloads (standard library only).

usage: build_trends.py RAW_FOLDER [--check]
Replaces the 2024-2025 pilot projection (build_projection.py) with one build for every year.
QCEW comes from the BLS annual area slices, BEA from the 2026-12-02 CAGDP1 and CAINC1 zips, and
business applications from the Census BFS county workbook (release 2026-06-10) with its week calendar.
"""
import argparse
import json
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import collect_qcew as q
import trends_source as t

OUT = Path(__file__).resolve().with_name("records.jsonl")
BEA = {
    "CAGDP1": ("bea-county-gdp", "county_gdp", "CAGDP1_{st}_2001_2025.csv"),
    "CAINC1": ("bea-county-personal-income", "county_personal_income", "CAINC1_{st}_1969_2025.csv"),
}
STATE_FILE = {"42": "PA", "34": "NJ"}


def classification(year):
    return "2012 NAICS" if year <= 2016 else "2017 NAICS" if year <= 2021 else "2022 NAICS"


def qcew_records(raw, files):
    out, skipped = [], []
    for year in t.YEARS:
        for county in t.COUNTIES:
            url = f"{q.BASE}/{year}/a/area/{county}.csv"
            data = (Path(raw) / "qcew" / f"{year}_{county}.csv").read_bytes()
            rows = q.validate_slice(data, str(year), (county,))
            benchmark = rows.get((county, "5", "10"))
            if benchmark is None or benchmark["disclosure_code"].strip():
                raise ValueError(f"Missing BLS private jobs benchmark for {county}/{year}")
            denominator = int(benchmark["annual_avg_emplvl"])
            modified = q.source_last_modified(files[f"qcew/{year}_{county}.csv"]["last_modified"])
            for owner, industry in q.SCOPES:
                row = rows.get((county, owner, industry))
                if row is None:
                    skipped.append(f"{county}/{year}/{owner}/{industry}")
                    continue
                record = q.project_row(row, denominator, url, modified)
                if industry != "10":
                    record["fields"]["industry_classification"] = classification(year)
                out.append(record)
    return out, skipped


def cell(text, unit, field, **extra):
    if text in ("(NA)", "(NM)", ""):
        return {"value": None, "unit": unit, "status": "unavailable", "source_field": field, "publisher_text": text or None, **extra}
    if text == "(D)":
        return {"value": None, "unit": unit, "status": "suppressed", "source_field": field, **extra}
    number = float(text)
    return {"value": int(number) if number == int(number) and "." not in text else number,
            "unit": unit, "status": "reported", "source_field": field, **extra}


def bea_records(raw, files):
    out = []
    for table, (source, kind, name) in BEA.items():
        data, _ = t.read_bea(raw, table)
        capture = files[f"bea/{table}.zip"]
        vintage = q.source_last_modified(capture["last_modified"])
        for county in t.COUNTIES:
            for year in t.YEARS:
                col = f"column={year}"
                loc = f"{name.format(st=STATE_FILE[county[:2]])}; GeoFIPS={county}; LineCode=1,2,3; {col}"
                lines = {n: data[(county, n)][year] for n in "123"}
                if table == "CAGDP1":
                    fields = {
                        "table": table, "release_vintage": vintage[:10],
                        "real_gross_domestic_product": cell(lines["1"], "Thousands of chained 2017 dollars", f"LineCode=1; {col}", reference_year=2017, dollar_basis="chained"),
                        "real_gdp_quantity_index": cell(lines["2"], "Quantity index", f"LineCode=2; {col}", reference_year=2017),
                        "current_dollar_gross_domestic_product": cell(lines["3"], "Thousands of dollars", f"LineCode=3; {col}", dollar_basis="current"),
                    }
                else:
                    fields = {
                        "table": table, "release_vintage": vintage[:10],
                        "personal_income": cell(lines["1"], "Thousands of dollars", f"LineCode=1; {col}", dollar_basis="current"),
                        "population": cell(lines["2"], "Number of persons", f"LineCode=2; {col}"),
                        "per_capita_personal_income": cell(lines["3"], "Dollars", f"LineCode=3; {col}", dollar_basis="current"),
                    }
                    if fields["population"]["value"] is not None:
                        fields["per_capita_personal_income"]["denominator_people"] = fields["population"]["value"]
                fields["source_last_modified"] = vintage
                out.append({
                    "id": f"business-economy:bea:{table.lower()}:{county}:{year}", "source_id": source,
                    "subject_id": f"county:{county}", "subject_type": "county", "record_type": kind,
                    "period_start": f"{year}-01-01", "period_end": f"{year}-12-31", "county_fips": county,
                    "status": "reported", "source_record_id": f"{table}/{county}/{year}",
                    "source_url": capture["url"], "source_locator": loc, "fields": fields,
                })
    return out


def bfs_records(raw, files):
    county_data = t.read_bfs_county(raw)
    weeks = t.bfs_weeks(raw)
    capture = files["bfs/bfs_county_apps_annual.xlsx"]
    modified = q.source_last_modified(capture["last_modified"])
    out = []
    for county in t.COUNTIES:
        for year in t.YEARS:
            text, where = county_data[county][year]
            start, end, count = weeks[year]
            if count not in (52, 53):
                raise ValueError(f"BFS year {year} has {count} weeks")
            col = "".join(c for c in where if c.isalpha())
            fields = {
                "source_year_label": str(year), "weeks_in_period": count, "release_date": modified[:10],
                "business_applications": cell(text or "", "applications", f"BA{year}"),
                "disclosure_treatment": "differentially private geometric noise",
                "source_last_modified": modified,
            }
            if note := t.week_conflict(start, end, count):
                fields["period_note"] = note + ", so this year is left out of county rankings."
            value = fields["business_applications"]["value"]
            if value is not None:
                fields["applications_per_week"] = {
                    "value": float((Decimal(value) / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                    "unit": "applications per week", "status": "reported", "kind": "calculated",
                    "numerator": value, "denominator_weeks": count,
                }
            out.append({
                "id": f"business-economy:bfs:{county}:{year}", "source_id": "census-bfs-county-applications",
                "subject_id": f"county:{county}", "subject_type": "county", "record_type": "business_applications",
                "period_start": start, "period_end": end, "county_fips": county,
                "status": "reported" if value is not None else "unavailable",
                "source_record_id": f"{county}/BA{year}", "source_url": capture["url"],
                "source_locator": f"County Data!{where}; County Code={county}", "fields": fields,
            })
    return out


def build(raw):
    files = t.manifest(raw)
    qcew, skipped = qcew_records(raw, files)
    rows = qcew + bea_records(raw, files) + bfs_records(raw, files)
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("duplicate ids")
    body = "".join(json.dumps(r, ensure_ascii=False, allow_nan=False) + "\n" for r in rows)
    return body, skipped, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    body, skipped, rows = build(args.raw)
    if skipped:
        print("series absent from the publisher file:", len(skipped), skipped[:20])
    if args.check:
        if OUT.read_text(encoding="utf-8") != body:
            raise ValueError("snapshot differs from its projection")
    else:
        OUT.write_text(body, encoding="utf-8")
        print(len(rows), "records")


if __name__ == "__main__":
    main()
