#!/usr/bin/env python3
"""County index-crime records from the FBI UCR Return A master files, 2021-2025 (standard library only).

usage: build_return_a.py RAW_FOLDER [OUT_JSONL]
RAW_FOLDER/cde/ holds master_files__reta__reta-YYYY.zip and additional-datasets__law-enforcement__lee_1960_2025.csv, downloaded from
the FBI Crime Data Explorer download store (https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key=master_files/reta/reta-YYYY.zip and
additional-datasets/law-enforcement/lee_1960_2025.csv). The Return A record layout is not published with the file; it was recovered by
matching field sums to the agency totals of CIUS 2025 Table 8 (about 2,960 of 2,975 agencies match for each offense) and is checked
against the New Jersey State Police county totals for 2023 (see the README).

Layout (0-based, ASCII fixed width, one 7,385-character record per agency and year): ORI in characters 3-9; twelve month blocks, month m
(0 = January) starting at P = 318 + 590*m. Characters P-5..P-1 are the month's reporting flag ("55555" = data reported, "44444" = month
not reported, zero filled). From P+4 on come 117 five-digit fields; the field numbers used here (actual offenses) are
28 murder and nonnegligent manslaughter, 30 rape, 33 robbery, 39-42 aggravated assault (gun, knife, other weapon, hands/fists/feet),
44 burglary, 48 larceny-theft, 49 motor vehicle theft.
Unreported months are never filled in or scaled up.
"""
import csv
import io
import json
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

COUNTIES = {"BUCKS": "42017", "CHESTER": "42029", "DELAWARE": "42045", "MONTGOMERY": "42091", "PHILADELPHIA": "42101"}
NJ_COUNTIES = {"BURLINGTON": "34005", "CAMDEN": "34007", "GLOUCESTER": "34015", "MERCER": "34021"}
OFFENSES = {"Murder": (28,), "Rape": (30,), "Robbery": (33,), "Aggravated assault": (39, 40, 41, 42),
            "Burglary": (44,), "Larceny-theft": (48,), "Motor vehicle theft": (49,)}
SOURCE = "fbi-return-a-county-index-crime"
YEARS = (2021, 2022, 2023, 2024, 2025)


def field(record, month, k):
    p = 318 + 590 * month + 4 + 5 * k
    text = record[p:p + 5]
    return int(text) if text.isdigit() else None


def month_reported(record, month):
    p = 318 + 590 * month
    flag = record[p - 5:p]
    return {"55555": True, "44444": False}.get(flag)


def build(raw, years=YEARS):
    cde = Path(raw) / "cde"
    lee = defaultdict(list)
    for r in csv.DictReader(open(cde / "additional-datasets__law-enforcement__lee_1960_2025.csv", encoding="utf-8-sig", newline="")):
        if int(r["data_year"]) in years and r["state_abbr"] in ("PA", "NJ"):
            lee[int(r["data_year"])].append(r)
    out = []
    for year in years:
        zf = zipfile.ZipFile(cde / f"master_files__reta__reta-{year}.zip")
        records = {}
        with zf.open(zf.namelist()[0]) as fh:
            for line in io.TextIOWrapper(fh, encoding="latin-1"):
                records[line[3:10]] = line.rstrip("\n")
        agencies = lee[year]
        shared = Counter(a["ori"][:7] for a in agencies)
        for state, table in (("PA", COUNTIES), ("NJ", NJ_COUNTIES)):
            for county, fips in table.items():
                mine = [a for a in agencies if a["state_abbr"] == state and a["county_name"] == county]
                multi = [a for a in agencies if a["state_abbr"] == state and "," in a["county_name"] and county in [x.strip() for x in a["county_name"].split(",")]]
                totals = Counter()
                hist = Counter()
                no_record = []
                ambiguous = 0
                months_total = 0
                unreadable = 0
                for a in mine:
                    key = a["ori"][:7]
                    if shared[key] > 1:
                        ambiguous += 1
                        continue
                    rec = records.get(key)
                    if rec is None:
                        no_record.append(a["ori"])
                        continue
                    flags = [month_reported(rec, m) for m in range(12)]
                    if None in flags:
                        unreadable += 1
                        continue
                    n = sum(flags)
                    hist[n] += 1
                    months_total += n
                    for m in range(12):
                        if not flags[m]:
                            continue
                        for name, ks in OFFENSES.items():
                            vals = [field(rec, m, k) for k in ks]
                            if None in vals:
                                unreadable += 1
                                continue
                            totals[name] += sum(vals)
                counts = {name: totals[name] for name in OFFENSES}
                violent = sum(counts[n] for n in ("Murder", "Rape", "Robbery", "Aggravated assault"))
                prop = sum(counts[n] for n in ("Burglary", "Larceny-theft", "Motor vehicle theft"))
                partial = 0 < months_total < 6 * (len(mine) - len(no_record) - ambiguous)
                out.append({
                    "id": f"public-safety:fbi-return-a-{fips}-{year}", "source_id": SOURCE, "subject_id": f"county:{fips}",
                    "subject_type": "county", "record_type": "police_reported_index_offenses_return_a",
                    "period_start": f"{year}-01-01", "period_end": f"{year}-12-31", "county_fips": fips, "status": "reported" if months_total else "unavailable",
                    "source_record_id": f"{county.title()}-county-return-a-{year}",
                    "source_url": "https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads",
                    "source_locator": f"Return A master file {year} (key master_files/reta/reta-{year}.zip) joined to the Law Enforcement Employees file by ORI first 7 characters; county from that file's county_name = {county}",
                    "fields": {
                        # Under half the agency-months is not a county count, so it never sits in the field other views read.
                        "counts" if not partial else "partial_counts": {**counts, "Violent crime": violent, "Property crime": prop, "Total": violent + prop} if months_total else None,
                        "coverage_note": "No listed agency has a reported month in the file for this year, so no county figure exists." if not months_total else ("Agency-months reported are under 50% of agency-months possible: the figures are partial and must not be compared with a full year." if partial else "Figures cover only the agency-months shown; they are not scaled up for missing agencies or months."),
                        "agency_month_coverage": round(months_total / (12 * (len(mine) - len(no_record) - ambiguous)), 3) if (len(mine) - len(no_record) - ambiguous) else None,
                        "count_unit": "offenses actually reported (actual offenses, not unfounded), only for agency-months flagged as reported; never scaled for missing agencies or months",
                        "definition": "Summary Reporting System index offenses; rape is the revised definition (legacy and revised combined in the file field); arson and human trafficking excluded",
                        "agencies_listed_in_county": len(mine),
                        "agencies_with_return_a_record": len(mine) - len(no_record) - ambiguous,
                        "agencies_reporting_12_months": hist[12],
                        "agencies_reporting_1_to_11_months": sum(v for k, v in hist.items() if 1 <= k <= 11),
                        "agencies_reporting_0_months": hist[0],
                        "agencies_without_return_a_record": len(no_record),
                        "agencies_not_matched_unique_ori": ambiguous,
                        "agencies_shared_with_another_county_not_counted": len(multi),
                        "months_reported_histogram": {str(k): hist[k] for k in sorted(hist)},
                        "agency_months_reported": months_total,
                        "agency_months_possible": 12 * (len(mine) - len(no_record) - ambiguous),
                        "fields_unreadable": unreadable,
                        "master_file_release": f"Return A {year}, as published by the FBI Crime Data Explorer (data as of December 2026)",
                    },
                })
    return out


def main():
    raw = sys.argv[1]
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).with_name("records-fbi-return-a-county-index-crime.jsonl")
    rows = build(raw)
    out.write_text("".join(json.dumps(r, ensure_ascii=False, allow_nan=False) + "\n" for r in rows), encoding="utf-8")
    print(len(rows), "records", out)


if __name__ == "__main__":
    main()
