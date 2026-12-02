"""Rebuild reviewed regional hospital energy and environmental disclosures."""

import argparse
from collections import Counter
import csv
import io
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


TRACK = "hospital-energy"
CITY = "philadelphia-hospital-energy"
EPA = "epa-hospital-energy-certifications"
ARCGIS = "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services"
CARTO = "https://phl.carto.com/api/v2/sql"
REGISTRY = "https://www.energystar.gov/buildings/certified_buildings_and_plants"
EPA_EXPORT = REGISTRY + "/results/export.csv?" + urlencode({
    "q": "index_id:rr", "fq": "is_BUILDING_TYPE_ID:34", "wt": "json", "rows": 50000,
})
HOSPITAL_TYPES = {"Hospital (General Medical & Surgical)", "Other - Specialty Hospital", "Other/Specialty Hospital"}
EARLY_FILES = {
    2013: CARTO + "?q=SELECT+*,+ST_Y(the_geom)+AS+lat,+ST_X(the_geom)+AS+lng+FROM+energy_usage_large_commercial_buildings_reported_2013&filename=energy_usage_large_commercial_buildings_reported_2013&format=csv&skipfields=cartodb_id",
    2014: CARTO + "?q=select+*+from+energy_usage_large_commercial_buildings_reported_2014&format=csv&filename=energy_usage_large_commercial_buildings_reported_2014&skipfields=cartodb_id,the_geom,the_geom_webmercator",
}

# Column names changed across city releases. Missing values include explicit source placeholders.
CITY_NUMBERS = {
    "number_of_buildings": ("num_of_buildings", "number_of_buildings"),
    "floor_area_including_parking_sq_ft": ("total_floor_area_bld_pk_ft2", "property_floor_area_buildings_and_parking_ft"),
    "opa_square_footage_sq_ft": ("opa_square_footage",),
    "electricity_kbtu": ("electric_use_kbtu", "electricity_use_kbtu"),
    "natural_gas_kbtu": ("natural_gas_use_kbtu",),
    "fuel_oil_no_2_kbtu": ("fuel_oil_02_use_kbtu", "fuel_oil_o2_use_kbtu", "fuel_oil_2_use_kbtu"),
    "district_steam_kbtu": ("steam_use_kbtu", "district_steam_use_kbtu"),
    "site_eui_kbtu_per_sq_ft": ("site_eui_kbtuft2", "site_eui_kbtu_ft", "site_eui_kbtu_ft2"),
    "source_eui_kbtu_per_sq_ft": ("source_eui_kbtuft2", "source_eui_kbtu_ft", "source_eui_kbtu_ft2"),
    "weather_normalized_site_eui_kbtu_per_sq_ft": ("weather_norm_site_eui_kbtuft2",),
    "weather_normalized_source_eui_kbtu_per_sq_ft": (
        "weather_norm_source_eui_kbtuf", "weather_norm_sour_eui_kbtuft2",
    ),
    "water_use_thousand_gallons": ("water_use_all_kgal", "water_use_all_water_sources_kgal"),
    "total_ghg_emissions_metric_tons_co2e": ("total_ghg_emissions_mtco2e",),
    "energy_star_score": ("energy_star_score",),
    "water_score": ("water_score",),
}


def fetch(url):
    request = Request(url, headers={"User-Agent": "TheValleyDesk-DataCommons/1.0"})
    with urlopen(request, timeout=30) as response:
        return response.read().decode("utf-8-sig")


def first(row, *keys):
    return next((row[k] for k in keys if k in row), None)


def number(raw):
    if raw is None or str(raw).strip().casefold() in {"", "none", "-", "not available", "n/a"}:
        return None
    normalized = str(raw).strip().replace(",", "")
    value = float(normalized)
    if not math.isfinite(value):
        raise ValueError(f"Invalid number {raw!r}")
    return int(normalized) if normalized.isdigit() else value


def city_release(year):
    if year in EARLY_FILES:
        url = EARLY_FILES[year]
        rows = [r for r in csv.DictReader(io.StringIO(fetch(url)))
                if "hospital" in r["primary_property_type_epa_calculated"].lower()]
    else:
        layer = f"{ARCGIS}/Properties_Reported_{year}/FeatureServer/0"
        url = layer + "/query?" + urlencode({"f": "json", "where": "UPPER(primary_prop_type_epa_calc) LIKE '%HOSPITAL%'",
                                             "outFields": "*", "returnGeometry": "false"})
        data = json.loads(fetch(url))
        if data.get("exceededTransferLimit"):
            raise ValueError(f"{year} layer exceeded its page limit")
        rows = [{k.lower(): v for k, v in f["attributes"].items()} for f in data["features"]]
        expected = json.loads(fetch(layer + "/query?" + urlencode({
            "f": "json", "where": "UPPER(primary_prop_type_epa_calc) LIKE '%HOSPITAL%'", "returnCountOnly": "true",
        })))["count"]
        if expected != len(rows):
            raise ValueError(f"{year} layer has an incomplete response")
    if not rows:
        raise ValueError(f"No hospital filings for {year}")
    counts = Counter(str(row["portfolio_manager_id"]) for row in rows)
    for row in rows:
        pm = str(row["portfolio_manager_id"])
        category = first(row, "primary_prop_type_epa_calc", "primary_property_type_epa_calculated")
        if not pm.isdigit() or category not in HOSPITAL_TYPES or int(row.get("data_year", year)) != year:
            raise ValueError(f"Unreviewed property identity, category or year in {year}")
        fields = {
            "property_name": row["property_name"], "portfolio_manager_id": pm,
            "street_address": first(row, "street_address", "address", "geom_address", "location_1_address"),
            "postal_code": first(row, "postal_code", "zip_code"),
            "philadelphia_building_id": row.get("philadelphia_building_id"),
            "opa_account_as_reported": first(row, "opa_account_num", "opa_number"),
            "primary_property_type": category, "submissions_for_property_in_year": counts[pm],
            "compliance_type": row.get("compliance_type"), "benchmarking_status": row.get("benchmarking_status"),
            "energy_star_certified_as_reported": row.get("estar_certified"), "source_note": row.get("notes") or None,
        }
        fields.update({name: number(first(row, *keys)) for name, keys in CITY_NUMBERS.items()})
        fields.update(measure_label="Site energy use intensity", value=fields["site_eui_kbtu_per_sq_ft"],
                      unit="kBtu/ft²")
        if year in EARLY_FILES:
            source_id = f"{year}:property:{pm}"
            row_url = url
            locator = f"{year} reported properties CSV, Portfolio Manager ID {pm}"
        else:
            object_id = row["objectid"]
            source_id = f"{year}:object:{object_id}"
            row_url = layer + f"/{object_id}"
            locator = f"{year} reported properties, OBJECTID {object_id}, Portfolio Manager ID {pm}"
        yield {
            "id": f"{TRACK}:phl:{source_id}", "source_id": CITY,
            "subject_id": f"portfolio-manager:{pm}", "subject_type": "property",
            "record_type": "building-energy-benchmark", "period_start": f"{year}-01-01", "period_end": f"{year}-12-31",
            "county_fips": "42101", "status": "reported", "source_record_id": source_id,
            "source_url": row_url, "source_locator": locator, "fields": fields,
        }


# Reviewed PA/NJ registry property addresses. A new PA/NJ address requires geographic review.
# PA and NJ entries outside the nine counties are checked for changes but not projected.
REGISTRY_ADDRESSES = {
    "3824648": ("2601 Holme Ave", "Philadelphia", "42101"),
    "41101992": ("5800 Ridge Ave", "Philadelphia", "42101"),
    "3198873": ("1500 Lansdowne Avenue", "Darby", "42045"),
    "2492942": ("501 South 54th Street", "Philadelphia", "42101"),
    "26708335": ("501 S 54th Street", "Philadelphia", "42101"),
    "20329": ("University & Woodland Avenues", "Philadelphia", "42101"),
    "21529135": ("5301 CEDAR AVE", "Philadelphia", "42101"),
    "29275321": ("97 West Pkwy", "Pompton Plains", None),
    "30141148": ("100 Madison Ave", "Morristown", None),
    "30286184": ("99 Beauvoir Ave", "Summit", None),
    "30555249": ("651 Willow Grove Street", "Hackettstown", None),
    "30599592": ("175 High Street", "Newton", None),
    "2594277": ("100 Fairfield", "Seneca", None),
    "20342": ("University Drive", "Pittsburgh", None),
    "2042828": ("100 North Academy Avenue", "Danville", None),
    "1725184": ("555 N Duke", "Lancaster", None),
}


def certifications():
    seen = set()
    rows = list(csv.DictReader(io.StringIO(fetch(EPA_EXPORT))))
    if len(rows) >= 50000:
        raise ValueError("EPA export reached its row cap")
    for row in rows:
        if row["State"] not in {"PA", "NJ"}:
            continue
        pm = row["Property/Plant ID"]
        street, city, county = REGISTRY_ADDRESSES[pm]
        if (street, city) != (row["Address1"].strip(), row["City"].strip()) or pm in seen:
            raise ValueError(f"Review EPA registry location for {pm}")
        seen.add(pm)
        if county is None:
            continue
        if row["State"] != "PA" or row["Property Type"] != "Hospital (General Medical & Surgical)":
            raise ValueError(f"Review EPA property type/state for {pm}")
        years = [x.strip() for x in row["Certification Years"].split(",")]
        scores = [int(x.strip()) for x in row["Score(s)"].split(",")]
        if len(set(years)) != len(scores) or len(years) != int(row["Number of Years Certified"]):
            raise ValueError(f"EPA year/score mismatch in {pm}")
        address = ", ".join([street, city, row["State"], row["Zip"]])
        if pm == "20329":
            address = "3900 Woodland Avenue, Philadelphia, PA 19104"  # VA's street address for the intersection.
        county_reference = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?" + urlencode({
            "address": address, "benchmark": "Public_AR_Current", "vintage": "Current_Current", "format": "json",
        })
        for year, score in zip(years, scores, strict=True):
            if not year.isdigit() or len(year) != 4 or not 1 <= score <= 100:
                raise ValueError(f"Review EPA year/score for {pm}")
            fields = {
                "property_name": row["Building Name"].strip(), "property_plant_id": pm,
                "street_address": street, "city": city, "state": row["State"], "postal_code": row["Zip"],
                "county_evidence_url": county_reference, "primary_property_type": row["Property Type"],
                "measure_label": "Certified ENERGY STAR score", "value": score, "unit": "score (1–100)",
            }
            if pm == "20329":
                fields["address_evidence_url"] = "https://www.va.gov/philadelphia-health-care/contact-us/"
            yield {
                "id": f"{TRACK}:epa:{pm}:{year}", "source_id": EPA,
                "subject_id": f"epa-certified-property:{pm}", "subject_type": "property",
                "record_type": "energy-star-building-certification", "period_start": year, "period_end": year,
                "county_fips": county, "status": "reported", "source_record_id": f"{pm}:{year}",
                "source_url": EPA_EXPORT, "source_locator": f"Property/Plant ID {pm}, Certification Years and Score(s), {year}",
                "fields": fields,
            }
    if seen != set(REGISTRY_ADDRESSES):
        raise ValueError("EPA PA/NJ roster has changed")


def associated_properties():
    from environment import CITY_PROPERTY, record
    # City hospital classification omits these two properties with verified hospital-site addresses.
    # The remaining three are in the city's separate register of properties that did not report.
    sites = [
        (1082, True, "3879811", "333 Cottman Ave", "pa:012901"),
        (1334, True, "7553908", "801 W Girard Ave", "pa:24500101"),
        (77, False, "773010000", "1930 South Broad Street", "pa:24810101"),
        (139, False, "774012010", "4200 MONUMENT RD", "pa:16340100"),
        (337, False, "778009005", "2601 HOLME AVE", "pa:400301"),
    ]
    for oid, reported, identifier, address, state_id in sites:
        layer = "properties_reported_2024" if reported else "properties_not_reported_2024"
        url = f"{ARCGIS}/{layer}/FeatureServer/0/{oid}"
        row = json.loads(fetch(url + "?f=json"))["feature"]["attributes"]
        actual_id = row.get("portfolio_manager_id") if reported else row.get("opa_number")
        if (str(actual_id) != identifier or row["data_year"] != 2024
                or first(row, "street_address", "address_line_1") != address):
            raise ValueError(f"Review {layer} feature {oid}")
        fields = {"street_address": address, "state": "PA", "postal_code": first(row, "postal_code", "zip_code"),
                  "reviewed_state_site_id": state_id, "primary_property_type": row.get("primary_prop_type_epa_calc"),
                  "compliance_type": row["compliance_type"], "benchmarking_status": row["benchmarking_status"],
                  "reporting_unit": "city property at the state-listed site address",
                  "measure_label": "Site energy use intensity", "value": number(row.get("site_eui_kbtuft2")), "unit": "kBtu/ft²"}
        if reported:
            fields.update(property_name=row["property_name"], portfolio_manager_id=identifier)
            fields.update({name: number(first(row, *keys)) for name, keys in CITY_NUMBERS.items()})
        else:
            fields.update(opa_number=identifier, property_name=address)
        subject = f"portfolio-manager:{identifier}" if reported else f"phila-opa:{identifier}"
        yield record(CITY_PROPERTY, "hospital-address-energy-filing" if reported else "hospital-address-energy-nonreport",
                     f"{layer}:{oid}", subject, "42101", 2024, url, f"{layer}, OBJECTID {oid}, city property at {address}",
                     fields, status="reported" if reported else "unavailable")


def main():
    from environment import extra_records
    from femp import records as federal_facility_use
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Directory for the verified publisher archives")
    args = parser.parse_args()
    rows = [r for year in range(2013, 2025) for r in city_release(year)]
    rows.extend(certifications())
    rows.extend(associated_properties())
    rows.extend(extra_records(args.cache))
    rows.extend(federal_facility_use())
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Duplicate record identifier in energy projection")
    for row in sorted(rows, key=lambda r: r["id"]):
        print(json.dumps(row, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
