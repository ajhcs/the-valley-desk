"""Reviewed hospital environmental sources. Large source workbooks require openpyxl."""

import csv
import hashlib
import io
import re
from urllib.request import urlopen
from zipfile import ZipFile

from openpyxl import load_workbook


NEI = "epa-nei-hospital-emissions-2023"
DOE = "doe-hospital-onsite-installations"
GHGRP = "epa-ghgrp-hospital-direct-emissions"
EIA = "eia-hospital-plant-operation"
MLH = "main-line-hospital-sustainability-2025"
CITY_PROPERTY = "philadelphia-hospital-property-links-2024"
COUNTIES = {"PA": {"Bucks": "42017", "Chester": "42029", "Delaware": "42045",
                   "Montgomery": "42091", "Philadelphia": "42101"},
            "NJ": {"Burlington": "34005", "Camden": "34007", "Gloucester": "34015", "Mercer": "34021"}}
ALL_FIPS = {code for state in COUNTIES.values() for code in state.values()}
ARCHIVES = {
    "nei2023.zip": ("https://gaftp.epa.gov/air/nei/2023/data_summaries/eis_report_38234_2023NEI_facility_summary_21jul2026.zip",
                    "b938b10ecb83acfac37ebefc1a4d86b383144ee6f473cd0902d6b0343d6cffcd"),
    "onsite.xlsx": ("https://onsite-energy-installations.ornl.gov/content/dl/xlsx/onsite_energy_installations.xlsx",
                    "f91355cbed793aab346b644ef658c9802e34f5dbaecfb0bef65c7e93fd7d8d38"),
    "ghgrp.zip": ("https://www.epa.gov/system/files/other-files/2024-10/2023_data_summary_spreadsheets.zip",
                  "895349c8008b7962dba68659c8187cec6b340d68be84ccb3f0e7fb6037bf8345"),
    "eia860-2024.zip": ("https://www.eia.gov/electricity/data/eia860/archive/xls/eia8602024.zip",
                        "0aaae04812cd4ab87a3e346bdf93848a3cc15053fd4dc2a4cf82d2aeac95f12b"),
    "eia860-2025.zip": ("https://www.eia.gov/electricity/data/eia860/xls/eia8602025.zip",
                        "2b27929d26cc1da9ad6a530da1cac6718cd8496098ee560c4d47cfffd96d08ba"),
    "eia923-2024.zip": ("https://www.eia.gov/electricity/data/eia923/archive/xls/f923_2024.zip",
                        "272055f2d748f6486fc3076abd5a40ec736dbff45458bdb4c895761278c50f2b"),
    "eia923-2025.zip": ("https://www.eia.gov/electricity/data/eia923/xls/f923_2025.zip",
                        "1bff7092a86f6678c069c986829da5a23104048fc1aafb65b0776e3c904284de"),
    "mainline-25.pdf": ("https://www.mainlinehealth.org/-/media/files/pdf/basic-content/about/sustainability/fy25-sustainability-report.pdf",
                        "302e04c5358ea36f50d34ab3503b6e00ba4a104c57f67bb7a3b544bc75ad8af3"),
}


def original(cache, name):
    url, expected = ARCHIVES[name]
    path = cache / name if cache else None
    if path and path.is_file():
        content = path.read_bytes()
    else:
        with urlopen(url, timeout=100) as response:
            content = response.read()
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError(f"Review changed source {name}")
    if path and not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return content


def record(source, kind, key, subject, county, year, url, locator, fields, subject_type="property", status="reported"):
    return {"id": f"hospital-energy:{source}:{key}", "source_id": source, "subject_id": subject,
            "subject_type": subject_type, "record_type": kind, "period_start": str(year) if year else None,
            "period_end": str(year) if year else None, "county_fips": county, "status": status,
            "source_record_id": key, "source_url": url, "source_locator": locator, "fields": fields}


def nei(cache):
    # These three hospital-coded facilities are identified by the publisher as a school, nursing
    # center, and veterans residential center. Exclude them from the hospital-property scope.
    excluded_ids = {"4725311", "3690911", "2979911"}
    reporters = {"2023Philly", "2023PADEP", "2023NJDEP"}
    member = "emis_sum_fac_38234.csv"
    with ZipFile(io.BytesIO(original(cache, "nei2023.zip"))) as archive, archive.open(member) as stream:
        for row in csv.DictReader(io.TextIOWrapper(stream, encoding="cp1252")):
            facility, pollutant = row["eis facility id"], row["pollutant code"]
            if (row["fips code"] not in ALL_FIPS or not row["primary naics code"].startswith("622")
                    or facility in excluded_ids or row["source data set list"] not in reporters):
                continue
            if (row["reporting period"], row["emissions operating type"]) != ("A", "R"):
                raise ValueError("Review NEI reporting period and operating type")
            fields = {
                "property_name": row["site name"], "street_address": row["address"], "state": row["state"],
                "city": row["city"], "postal_code": row["zip code"], "eis_facility_id": facility,
                "agency_facility_id": row["agency facility id"], "primary_naics_code": row["primary naics code"],
                "submitting_inventory": row["source data set list"], "pollutant_code": pollutant,
                "pollutant": row["pollutant desc"], "measure_label": f"Emissions inventory estimate: {row['pollutant desc']}",
                "value": float(row["total emissions"]), "unit": row["emissions uom"],
                "reporting_unit": "annual facility pollutant inventory",
            }
            yield record(NEI, "facility-air-emissions-inventory", f"{facility}:2023:{pollutant}", f"epa-eis:{facility}",
                         row["fips code"], 2023, ARCHIVES["nei2023.zip"][0],
                         f"{member}, EIS facility {facility}, pollutant {pollutant}, {row['source data set list']}", fields)


# Public DOE workbook has city and ZIP, but no county. Resolve only reviewed clinical properties.
# Plainsboro's Princeton hospital is in Middlesex, and Vineland is in Cumberland County.
# The Abington and Holy Redeemer rows have inconsistent ZIP/city fields; use their state roster evidence.
DOE_PROJECTS = {
    ("Inspira Medical Center Mullica Hill", 2018): ("34015", "nj:NJ310069"),
    ("Cooper University Hospital", 2019): ("34007", "nj:NJ10402"),
    ("Cooper University Hospital", 2024): ("34007", "nj:NJ10402"),
    ("Crozer-Chester Medical Center", 1988): ("42045", None),
    ("Children's Hospital", 1996): ("42101", "pa:550401"),
    ("Abington Memorial Hospital", 2012): ("42091", "pa:270501"),
    ("Holy Redeemer Hospital", 2013): ("42091", "pa:083901"),
    ("Doylestown Hospital", 2016): ("42017", "pa:300401"),
    ("Eastern Regional Medical Center", 2016): ("42101", None),
    ("Jefferson Torresdale Hospital", 2016): ("42101", "pa:061801"),
}


def onsite(cache):
    workbook = load_workbook(io.BytesIO(original(cache, "onsite.xlsx")), read_only=True, data_only=True)
    rows = iter(workbook.active.values)
    header = next(rows)
    seen = set()
    for rowno, values in enumerate(rows, 2):
        r = dict(zip(header, values))
        key = r["Project/Facility Name"], r["First Install"]
        if r["State"] not in COUNTIES or r["Market Sector"] != "Hospital/Healthcare" or key not in DOE_PROJECTS:
            continue
        if key in seen:
            raise ValueError(f"Duplicate installation {key}")
        seen.add(key)
        county, site = DOE_PROJECTS[key]
        # DOE's total for a project is an installed capacity. First/recent installation years
        # describe the project history; the associated last verification year can be absent.
        name, first = key
        identifier = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") + f"-{first}"
        fields = {"property_name": name, "organization_as_reported": r["Organization"], "city": r["City"],
                  "state": r["State"], "postal_code_as_reported": str(r["Zip Code"]).zfill(5),
                  "first_install_year": first, "most_recent_install_year": r["Most Recent Install"],
                  "last_verified_year": r["Last Verified Year"], "database_release_date": "2026-08-25",
                  "reporting_unit": "onsite energy installation project", "measure_label": "Installed capacity",
                  "value": r["Total Capacity (kW)"], "unit": "kW"}
        if site:
            fields["reviewed_state_site_id"] = site
        yield record(DOE, "onsite-energy-installation", identifier, f"doe-onsite:{identifier}", county, None,
                     ARCHIVES["onsite.xlsx"][0], f"onsite_energy_installations.csv worksheet row {rowno}, {name}, first install {first}",
                     fields)
    if seen != set(DOE_PROJECTS):
        raise ValueError("DOE project roster changed")


def workbook_rows(cache, archive_name, match, sheet, header_first):
    with ZipFile(io.BytesIO(original(cache, archive_name))) as archive:
        [member] = [name for name in archive.namelist() if match in name and name.endswith(".xlsx")]
        workbook = load_workbook(io.BytesIO(archive.read(member)), read_only=True, data_only=True)
    rows = iter(workbook[sheet].values)
    header = next(row for row in rows if row[0] == header_first)
    for values in rows:
        yield member, dict(zip(header, values))


def ghgrp(cache):
    for member, row in workbook_rows(cache, "ghgrp.zip", "ghgp_data_by_year_2023", "Direct Point Emitters", "Facility Id"):
        state = row["State"]
        county = COUNTIES.get(state, {}).get(str(row["County"]).upper().removesuffix(" COUNTY").title())
        if not county or not str(row["Primary NAICS Code"]).startswith("622"):
            continue
        facility = row["Facility Id"]
        for header, raw in row.items():
            year = re.fullmatch(r"(\d{4}) Total reported direct emissions", str(header))
            if not year or raw is None:
                continue
            year = year[1]
            fields = {"property_name": row["Facility Name"], "state": state, "street_address": row["Address"],
                      "postal_code": row["Zip Code"], "city": row["City"], "ghgrp_facility_id": facility,
                      "measure_label": "Reported direct greenhouse gas emissions", "value": raw, "unit": "metric tons CO2e",
                      "reporting_unit": "GHGRP direct point emitter", "quantification_basis": "As reported to EPA; IPCC AR4 global warming potentials"}
            yield record(GHGRP, "reported-direct-greenhouse-gas-emissions", f"{facility}:{year}", f"epa-ghgrp:{facility}",
                         county, year, ARCHIVES["ghgrp.zip"][0], f"{member}, Direct Point Emitters, facility {facility}, {header}", fields)


def generation(cache):
    for year in (2024, 2025):
        plant_file, operation_file = f"eia860-{year}.zip", f"eia923-{year}.zip"
        roster = {}
        for _, row in workbook_rows(cache, plant_file, "2___Plant", "Plant", "Utility ID"):
            county = COUNTIES.get(row["State"], {}).get(row["County"])
            if county and str(row["Primary Purpose (NAICS Code)"]).startswith("622"):
                roster[row["Plant Code"]] = county, row
        for member, row in workbook_rows(cache, operation_file, "2_3_4_5", "Page 1 Generation and Fuel Data", "Plant Id"):
            plant_id = row["Plant Id"]
            if plant_id not in roster:
                continue
            county, plant = roster[plant_id]
            fuel, mover = row["Reported\nFuel Type Code"], row["Reported\nPrime Mover"]
            if row["YEAR"] != year or plant["State"] != row["Plant State"]:
                raise ValueError("EIA plant reporting year or state differs")
            fields = {"property_name": row["Plant Name"], "street_address": plant["Street Address"], "state": plant["State"],
                      "postal_code": str(plant["Zip"]).zfill(5), "city": plant["City"], "plant_id": plant_id,
                      "fuel_type_code": fuel, "total_fuel_consumed_mmbtu": row["Total Fuel Consumption\nMMBtu"],
                      "measure_label": "Annual plant net generation", "value": row["Net Generation\n(Megawatthours)"],
                      "unit": "MWh", "reporting_unit": "electric plant by reported fuel and prime mover",
                      "plant_location_source_url": ARCHIVES[plant_file][0]}
            yield record(EIA, "hospital-plant-generation", f"{plant_id}:{year}:{fuel}:{mover}", f"eia-plant:{plant_id}",
                         county, year, ARCHIVES[operation_file][0], f"{member}, Page 1 Generation and Fuel Data, plant {plant_id}, {fuel}/{mover}", fields)


def main_line(cache):
    original(cache, "mainline-25.pdf")  # Reviewed transcription from the pinned page, using the stated units.
    sites = [
        ("bryn-mawr-rehab", "Bryn Mawr Rehab Hospital", "42029", [("Energy use index reduction", 3.5), ("Water use index reduction", 3.7)]),
        ("riddle", "Riddle Hospital", "42045", [("Energy use reduction", 1.6), ("Water reduction as reported", 1.53)]),
        ("paoli", "Paoli Hospital", "42029", [("Water reduction as reported", 6.5)]),
    ]
    for subject, name, county, measures in sites:
        for measure, value in measures:
            fields = {"property_name": name, "measure_label": measure, "value": value, "unit": "% reduction",
                      "reporting_unit": "facility change reported by the hospital system", "fiscal_year": 2025,
                      "absolute_use": None, "comparison_period": None}
            key = f"{subject}:fy2025:{measure.lower().replace(' ', '-')}"
            yield record(MLH, "facility-sustainability-change", key, f"main-line-property:{subject}", county, 2025,
                         ARCHIVES["mainline-25.pdf"][0] + "#page=7", f"FY2025 publication, PDF page 7, printed page 6, {name}", fields)


def extra_records(cache=None):
    for collector in (nei, onsite, ghgrp, generation, main_line):
        yield from collector(cache)
