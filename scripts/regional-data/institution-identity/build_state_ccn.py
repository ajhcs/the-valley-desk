#!/usr/bin/env python3
"""Rebuild state-facility-ccn.csv: each state hospital facility number with its Medicare number, checked by address.

    python3 -B build_state_ccn.py PLACES_JSON [OUT]

PLACES_JSON holds the rows of the two state lists as the Commons loads them (dataset, id, name, category, address,
city, zip, county_fips): regional:pa-hospitals-2025 (Pennsylvania hospital list) and regional:nj-acute-care-facilities
(New Jersey licensed acute care list, hospital-type rows only). Links come from the reviewed roster
(../hospital-coverage/roster/sites.jsonl and identities.jsonl): a roster site carries its state facility number and,
where Medicare's Provider of Services lists the site, a `cms-ccn` identity whose locator quotes the POS street address.
A pair is `address_match` when the street number and ZIP of the state row equal the POS row. When the roster ties the
site to a number but the addresses differ it is `street_match_zip_differs` (the state's ZIP differs) or `different_address`
(the state lists another building of the same hospital). `none` carries a written reason when no Medicare number exists.
"""
import csv
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROSTER = HERE.parent / "hospital-coverage/roster"
OUT = HERE / "state-facility-ccn.csv"
HOSPITAL_NJ = re.compile(r"HOSPITAL|CENTER ST", re.I)
# Why a state hospital has no Medicare number of its own, from the roster and its sources.
NO_CCN = {
    "pa:14650101": "No CMS hospital enrollment: the roster's December 9 check found one NPPES record and no Medicare hospital enrollment (roster README); it stays unresolved.",
    "pa:24500101": "No CMS hospital enrollment: the roster's December 9 check found one NPPES record and no Medicare hospital enrollment (roster README); it stays unresolved.",
    "pa:51290101": "No CMS hospital enrollment: the roster's December 9 check found one NPPES record and no Medicare hospital enrollment (roster README); it stays unresolved.",
    "pa:39520100": "No Medicare number: the roster holds its state licence, 2025 state questionnaire, NPI (a Type 2 NPPES record) and its own price file, and no CMS hospital enrollment or Provider of Services row at this address.",
}


def street(text):
    m = re.search(r"\b(\d{1,6})\b", text or "")
    return m.group(1) if m else ""


def zip5(text):
    m = re.search(r"\b(\d{5})(?:-?\d{4})?\b", text or "")
    return m.group(1) if m else ""


def roster_site(state, facility_id, sites):
    """The state list drops leading zeros and spaces from facility numbers (12901 for 012901, '7404 VA' for 7404VA)."""
    raw = facility_id.replace(" ", "")
    for candidate in (raw, raw.zfill(6), raw.zfill(8)):
        if f"{state.lower()}:{candidate}" in sites:
            return f"{state.lower()}:{candidate}"
    return f"{state.lower()}:{raw}"


def main(places_path, out_path):
    places = json.load(open(places_path, encoding="utf-8"))
    sites = {}
    for line in open(ROSTER / "sites.jsonl", encoding="utf-8"):
        s = json.loads(line)
        sites[s["site_id"]] = s
    ccn_of = {}
    for line in open(ROSTER / "identities.jsonl", encoding="utf-8"):
        r = json.loads(line)
        if r.get("namespace") == "cms-ccn":
            ccn_of.setdefault(r["site_id"], []).append(r)
    rows = []
    for p in sorted(places, key=lambda x: (x["dataset"], x["id"])):
        if p["dataset"].endswith("nj-acute-care-facilities") and not (
                "HOSPITAL" in (p["category"] or "") and "OFF-SITE" not in (p["category"] or "")):
            continue
        state = "PA" if p["dataset"].endswith("pa-hospitals-2025") else "NJ"
        site_id = roster_site(state, p["id"], sites)
        site = sites.get(site_id)
        ids = ccn_of.get(site_id, [])
        ccn = method = check = note = ""
        if ids:
            best = ids[0]
            ccn = best["identifier"]
            pos_text = best.get("source_locator", "")
            pos_tail = pos_text.split(ccn, 1)[-1]
            same_street = bool(street(p["address"])) and street(p["address"]) == street(pos_tail.split(",", 2)[-1] if pos_tail.count(",") > 2 else pos_tail)
            same_zip = zip5(p["zip"] or p["address"]) == zip5(pos_text)
            same = same_street and same_zip
            method = f"roster:{best['relationship']}"
            check = "address_match" if same else "street_match_zip_differs" if same_street else "different_address"
            if not same:
                note = "POS lists: " + pos_text.split(ccn, 1)[-1].lstrip(", ")[:120]
            others = sorted({i["identifier"] for i in ids} - {ccn})
            if others:
                note = (note + "; " if note else "") + "also " + ",".join(others)
        elif site is None:
            method, check, note = "none", "none", "Not in the reviewed roster."
        else:
            method, check = "none", "none"
            note = NO_CCN.get(site_id) or f"The roster ties this site to no Medicare number (roster status {site.get('status')}; kind {site.get('site_kind')})."
        rows.append({"state": state, "dataset": p["dataset"].removeprefix("regional:"), "facility_id": p["id"], "name": p["name"],
                     "address": p["address"], "county_fips": p["county_fips"], "site_id": site_id, "ccn": ccn,
                     "method": method, "address_check": check, "note": note})
    with open(out_path, "w", newline="", encoding="utf-8") as handle:
        w = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    by = {}
    for r in rows:
        by[(r["dataset"], r["address_check"])] = by.get((r["dataset"], r["address_check"]), 0) + 1
    print(len(rows), "rows", by)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else OUT)
