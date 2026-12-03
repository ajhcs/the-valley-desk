"""Recreate the reviewed regional CSV from FEMP's public Data Download workbook."""

import argparse
import csv
from pathlib import Path
import sys

from openpyxl import load_workbook


SOURCE = "doe-femp-va-facility-use"
DOWNLOAD = "https://ctsedwweb.ee.doe.gov/ctsdataanalysis/DataDownload"
SITES = {2980: ("542 - VAMC Coatesville, PA", "42029"), 2983: ("642 - VAMC Philadelphia, PA", "42101")}
COLUMNS = (
    "FacilityID", "FacilityName", "City", "State", "ZipCode", "DataYear", "AnnualEnergyUse_MBTU",
    "AnnualWaterUse_KUSG", "AnnualEnergyUseIntensity_KBtu_SqFt", "AnnualWaterUseIntensity_Gallons_SqFt",
)


def extract(path):
    with path.open("rb") as f:
        book = load_workbook(f, read_only=True, data_only=True)
        facilities = iter(book["Facility"].values)
        names = next(facilities)
        reviewed = {}
        for data in facilities:
            facility = dict(zip(names, data))
            key = facility["FacilityID"]
            if key in SITES:
                if facility["AgencyID"] != 15 or facility["FacilityName"] != SITES[key][0] or facility["State"] != "PA":
                    raise ValueError(f"Review changed federal facility {key}")
                reviewed[key] = facility
        if set(reviewed) != set(SITES):
            raise ValueError("Review missing federal facilities")
        annual = iter(book["Facility_AnnualData"].values)
        names = next(annual)
        writer = csv.DictWriter(sys.stdout, fieldnames=COLUMNS, lineterminator="\n")
        writer.writeheader()
        for data in annual:
            row = dict(zip(names, data))
            if row["FacilityID"] in reviewed:
                row.update(reviewed[row["FacilityID"]])
                writer.writerow({name: row[name] for name in COLUMNS})


def records():
    from environment import record
    with Path(__file__).with_name("femp-va-annual.csv").open() as f:
        for row in csv.DictReader(f):
            key, year = int(row["FacilityID"]), int(row["DataYear"])
            fields = {
                "property_name": row["FacilityName"], "city": row["City"], "state": row["State"],
                "postal_code": row["ZipCode"], "femp_facility_id": key,
                "measure_label": "Annual covered-facility energy use", "value": float(row["AnnualEnergyUse_MBTU"]),
                "unit": "million Btu", "reporting_unit": "federal covered facility: VAMC campus",
                "annual_water_use_thousand_us_gallons": float(row["AnnualWaterUse_KUSG"]),
                "annual_energy_use_intensity_kbtu_per_sqft": float(row["AnnualEnergyUseIntensity_KBtu_SqFt"]),
                "annual_water_use_intensity_gallons_per_sqft": float(row["AnnualWaterUseIntensity_Gallons_SqFt"]),
                "source_release_status": "provisional",
            }
            yield record(SOURCE, "federal-hospital-facility-energy-use", f"{key}:{year}", f"doe-femp:{key}",
                         SITES[key][1], year, DOWNLOAD,
                         f"DataDownload.xlsx, Facility_AnnualData, FacilityID {key}, DataYear {year}", fields)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    extract(parser.parse_args().workbook)
