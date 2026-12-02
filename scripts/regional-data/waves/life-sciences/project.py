#!/usr/bin/env python3
"""Replay the 13 verified FDA device decisions. Optional live checking is read-only."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
OPENFDA = "https://api.fda.gov/device/510k.json"
CENSUS_GEOCODER = "https://geocoding.geo.census.gov/geocoder/geographies/address?"
SOURCE_COUNTS = {"fda-openfda-device-510k": 12, "fda-de-novo": 1}
COUNTY_COUNTS = {"34021": 1, "42029": 9, "42091": 1, "42101": 2}
SUBMISSIONS = frozenset((
    "DEN240021", "K242175", "K242706", "K242895", "K243881", "K250241",
    "K250660", "K250738", "K250925", "K251401", "K251520", "K251523", "K253040",
))
PROJECTION = (
    "applicant_as_filed",
    "applicant_city_as_filed",
    "applicant_state_as_filed",
    "applicant_zip_as_filed",
    "device_name_as_filed",
    "decision_code",
    "decision_label",
    "decision_date",
    "product_code",
    "fda_decision_page_url",
    "county_evidence_url",
    "applicant_address_corroboration_url",
)
FDA_FIELDS = {
    "applicant_as_filed": "applicant",
    "applicant_city_as_filed": "city",
    "applicant_state_as_filed": "state",
    "applicant_zip_as_filed": "zip_code",
    "device_name_as_filed": "device_name",
    "decision_code": "decision_code",
    "decision_date": "decision_date",
    "product_code": "product_code",
}


def project(row):
    number = row["source_record_id"]
    fields = row["fields"]
    if re.fullmatch(r"K\d{6}", number):
        expected = "fda-openfda-device-510k", "fda-510k-clearance", "SESE", "Substantially Equivalent"
    elif number == "DEN240021":
        expected = "fda-de-novo", "fda-de-novo-grant", "DENG", "granted"
    else:
        raise ValueError(f"Unreviewed submission number {number}")
    observed = row["source_id"], row["record_type"], fields["decision_code"], fields["decision_label"]
    if observed != expected:
        raise ValueError(f"Unexpected decision pathway or label for {number}")
    decision_date = fields["decision_date"]
    if row["period_start"] != decision_date or row["period_end"] != decision_date or date.fromisoformat(decision_date).year != 2025:
        raise ValueError(f"Unexpected reporting period for {number}")
    if row["id"] != f"life-sciences:{number.lower()}" or row["status"] != "reported":
        raise ValueError(f"Unexpected identity or status for {number}")
    if not fields["county_evidence_url"].startswith(CENSUS_GEOCODER):
        raise ValueError(f"Census address evidence missing for {number}")

    return {**row, "fields": {field: fields[field] for field in PROJECTION}}


def read_json(url):
    with urlopen(url, timeout=15) as response:
        return json.load(response)


def check_county(url):
    matches = read_json(url)["result"]["addressMatches"]
    if len(matches) != 1:
        raise ValueError("Census address match changed")
    county = matches[0]["geographies"]["Counties"]
    if len(county) != 1:
        raise ValueError("Census county match changed")
    return county[0]["GEOID"]


def check_address_inputs(verified, proof_url):
    """Tie the retained Census result to the current filed street as well as the ZIP."""
    street = re.split(r",\s*Suite\b", verified["address_1"], maxsplit=1, flags=re.I)[0]
    if verified["k_number"] == "K251401":
        if street != "5th Floor, Franklin Bldg.":
            raise ValueError("Penn applicant building label changed")
        street = verified["address_2"].rstrip(".")
    params = parse_qs(urlsplit(proof_url).query)
    expected = {
        "street": street,
        "city": verified["city"],
        "state": verified["state"],
        "zip": verified["zip_code"][:5],
    }
    if any(params.get(field) != [value] for field, value in expected.items()):
        raise ValueError(f"FDA applicant address changed for {verified['k_number']}")


def verify_live(rows):
    search = " OR ".join(f"k_number:{row['source_record_id']}" for row in rows)
    live = read_json(OPENFDA + "?" + urlencode({"search": search, "limit": len(rows)}))
    returned = live["results"]
    if live["meta"]["results"]["total"] != len(rows) or len(returned) != len(rows):
        raise ValueError("FDA source no longer returns the entire pinned set")
    decisions = {row["k_number"]: row for row in returned}
    proof_urls = sorted({row["fields"]["county_evidence_url"] for row in rows})
    with ThreadPoolExecutor(max_workers=4) as pool:
        counties = dict(zip(proof_urls, pool.map(check_county, proof_urls)))

    for row in rows:
        number = row["source_record_id"]
        fields = row["fields"]
        verified = decisions[number]
        if any(fields[field] != verified.get(published) for field, published in FDA_FIELDS.items()):
            raise ValueError(f"FDA source facts changed for {number}")
        if number.startswith("K") and fields["decision_label"] != verified["decision_description"]:
            raise ValueError(f"FDA decision label changed for {number}")
        check_address_inputs(verified, fields["county_evidence_url"])
        if row["county_fips"] != counties[fields["county_evidence_url"]]:
            raise ValueError(f"Census county evidence changed for {number}")

    return live["meta"]["last_updated"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path, help="The life sciences pilot records.jsonl")
    parser.add_argument("--verify-live", action="store_true", help="Compare retained FDA and Census facts to publisher readbacks")
    args = parser.parse_args()
    with args.pilot.open(encoding="utf-8") as stream:
        rows = [project(json.loads(line)) for line in stream]
    if Counter(row["source_id"] for row in rows) != SOURCE_COUNTS:
        raise ValueError("FDA source counts differ from the verified 2025 pilot")
    if Counter(row["county_fips"] for row in rows) != COUNTY_COUNTS:
        raise ValueError("FDA applicant counties differ from the verified 2025 pilot")
    if {row["source_record_id"] for row in rows} != SUBMISSIONS:
        raise ValueError("FDA submission set differs from the verified 2025 pilot")
    if args.verify_live:
        print(f"Verified {len(rows)} FDA rows and applicant counties. openFDA update {verify_live(rows)}.")

    with (ROOT / "records.jsonl").open("w", encoding="utf-8") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
