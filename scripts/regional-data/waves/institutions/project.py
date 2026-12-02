#!/usr/bin/env python3
"""Replay the cleared projection of the reviewed institution pilot to stdout."""
import argparse
import csv
from datetime import datetime
import json
from pathlib import Path
import re

from collect_ror import ORGANIZATIONS, project as project_ror

COST_URL = (
    "https://data.cms.gov/sites/default/files/2026-10/"
    "46b1f5a0-a9dd-4431-beee-2ee7194b4135/CostReport_2024_Final.csv"
)
VISITS_URL = (
    "https://data.cms.gov/provider-data/sites/default/files/resources/"
    "30edc1d0417a34b58affcc2495a02b0a_1792599927/Unplanned_Hospital_Visits-Hospital.csv"
)
COST_COLUMNS = (
    "Provider CCN", "Hospital Name", "City", "State Code", "County",
    "Fiscal Year Begin Date", "Fiscal Year End Date",
)
VISIT_COLUMNS = "Facility ID", "Facility Name", "City/Town", "State", "County/Parish"
IDENTITY_FIELDS = "ccn", "name_as_reported", "city_as_reported", "state_as_reported", "county_as_reported"
# The 2024 network filing already supplied this identity in the reviewed pilot.
TEMPLE_NETWORK = "232825881", "202531329349303338"
IRS_DOWNLOAD = "https://apps.irs.gov/pub/epostcard/990/xml"
CMS_COUNTIES = {
    ("PA", "PHILADELPHIA"): "42101",
    ("PA", "BUCKS"): "42017",
    ("NJ", "CAMDEN"): "34007",
    ("NJ", "GLOUCESTER"): "34015",
}


def iter_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


def unique_rows(path, column, keys, columns):
    matches = {}
    for row in iter_csv(path):
        key = row[column]
        if key in keys:
            values = tuple(row[name] for name in columns)
            if key in matches and matches[key] != values:
                raise ValueError(f"{path.name}: conflicting records for {key}")
            matches[key] = values
    return matches


def read_pilot(directory):
    with (directory / "records.jsonl").open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def use_ror(pilot, snapshot):
    rows = [project_ror(subject, ror, name, host, snapshot[subject])
            for subject, ror, name, host in ORGANIZATIONS]
    prior = {r["id"]: r["source_record_id"] for r in pilot if r["source_id"] == "ror-registry"}
    if {r["id"]: r["source_record_id"] for r in rows} != prior:
        raise ValueError("ROR projection diverges from reviewed storage identities")
    return rows


def use_irs(pilot, indices):
    candidates = {
        r["source_record_id"]: r for r in pilot if r["source_id"] == "irs-990"
    }
    ein, object_id = TEMPLE_NETWORK
    temple = next(r for r in pilot if r["id"] == f"institutions:profile:filing-organization:{ein}")
    candidates[object_id] = temple
    rows = {}
    columns = "EIN", "TAX_PERIOD", "TAXPAYER_NAME", "RETURN_TYPE"
    for year in (2025, 2026):
        matches = unique_rows(indices / f"{year}.csv", "OBJECT_ID", candidates, columns)
        for object_id, (ein, month, name, form) in matches.items():
            previous = candidates[object_id]
            if not re.fullmatch(r"[0-9]{6}", month):
                raise ValueError(f"Invalid IRS tax period for {object_id}")
            period = datetime.strptime(month, "%Y%m").strftime("%Y-%m")
            expected = previous["period_end"]
            if (object_id in rows or previous["subject_id"] != f"filing-organization:{ein}"
                    or form != "990" or not name or (expected and expected[:7] != period)):
                raise ValueError(f"IRS index identity conflict for {object_id}")
            rows[object_id] = {
                **previous,
                "source_id": "irs-990",
                "source_record_id": object_id,
                "source_url": f"{IRS_DOWNLOAD}/{year}/index_{year}.csv",
                "source_locator": f"OBJECT_ID={object_id}",
                "period_start": None,
                "period_end": period,
                "county_fips": None,
                "fields": {"name": name, "ein": ein},
            }
    if set(rows) != set(candidates):
        raise ValueError("IRS index match count changed")
    return [rows[object_id] for object_id in candidates]


def use_cms(pilot, snapshots):
    cost = [r for r in pilot if r["source_id"] == "cms-cost-2024" and r["record_type"] == "provider_identity"]
    visits = [r for r in pilot if r["source_id"] == "cms-visits" and r["record_type"] == "provider_identity"]
    reports = unique_rows(snapshots / "cms-cost-2024.csv", "rpt_rec_num",
                          {r["source_record_id"] for r in cost}, COST_COLUMNS)
    facilities = unique_rows(snapshots / "cms-unplanned-visits.csv", "Facility ID",
                             {r["source_record_id"] for r in visits}, VISIT_COLUMNS)
    metadata = json.loads((snapshots / "cms-unplanned-visits-metadata.json").read_text())
    if metadata["released"] != "2026-11-12" or metadata["distribution"][0]["downloadURL"] != VISITS_URL:
        raise ValueError("CMS visit release changed")
    rows = []
    for previous in cost + visits:
        is_cost = previous["source_id"] == "cms-cost-2024"
        key = previous["source_record_id"]
        values = (reports if is_cost else facilities)[key]
        identity = dict(zip(IDENTITY_FIELDS, values[:5]))
        if any(previous["fields"][field] != value for field, value in identity.items()):
            raise ValueError(f"CMS identity changed for {key}")
        county = CMS_COUNTIES.get((identity["state_as_reported"], identity["county_as_reported"]))
        if previous["county_fips"] != county:
            raise ValueError(f"CMS published geography changed for {key}")
        if is_cost:
            start, end = [datetime.strptime(v, "%m/%d/%Y").date().isoformat() for v in values[5:]]
            if (start, end) != (previous["period_start"], previous["period_end"]):
                raise ValueError(f"CMS fiscal period changed for {key}")
        else:
            identity["publisher_release"] = metadata["released"]
        rows.append({
            **previous,
            "source_url": COST_URL if is_cost else VISITS_URL,
            "source_locator": f"rpt_rec_num={key}" if is_cost else f"Facility ID={key}",
            "fields": identity,
        })
    if len(reports) != 7 or len(facilities) != 2:
        raise ValueError("CMS coverage changed")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="Reviewed institutions track directory")
    parser.add_argument("cms_sources", type=Path, help="Retained official CMS inputs")
    parser.add_argument("irs_indices", type=Path, help="Retained official annual IRS indices")
    args = parser.parse_args()
    pilot = read_pilot(args.pilot)
    ror = json.loads((args.pilot / "ror-snapshot.json").read_text())
    rows = use_ror(pilot, ror) + use_irs(pilot, args.irs_indices) + use_cms(pilot, args.cms_sources)
    if len(rows) != 24 or len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Cleared identity coverage changed")
    print("\n".join(json.dumps(row, ensure_ascii=False) for row in rows))


if __name__ == "__main__":
    main()
