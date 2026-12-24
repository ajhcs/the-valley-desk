#!/usr/bin/env python3
"""Project every CMS IRF provider measure for the reviewed local rehabilitation hospitals."""

import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from post_acute import project_all

SITES = {
    "313027": ("nj:NJ21126", "34021"),
    "313032": ("nj:NJ313032", "34005"),
    "393025": ("pa:540201", "42029"),
    "393038": ("pa:135301", "42101"),
    "393055": ("pa:23760101", "42017"),
}
# Titles from the CMS IRF QRP Data Dictionary v7.0 (September 2026), Table 9.
LABELS = {
    "I_006_01": "Catheter-associated urinary tract infections (CAUTI)",
    "I_011_05": "Percentage of patients who are at or above an expected ability to care for themselves at discharge",
    "I_012_06": "Percentage of patients who are at or above an expected ability to move around at discharge",
    "I_013_01": "Patients with one or more falls with major injury during an inpatient rehabilitation stay",
    "I_015_01": "Clostridium difficile Infection (CDI)",
    "I_016_01": "Percentage of health care personnel who got a flu shot for the current season",
    "I_017_01": "Rate of potentially preventable hospital readmissions 30 days after discharge from an IRF",
    "I_018_01": "Rate of potentially preventable hospital readmissions during the IRF stay",
    "I_019_02": "Rate of successful return to home or community from an IRF",
    "I_020_01": "Medicare Spending Per Beneficiary (MSPB) for patients in IRFs",
    "I_021_01": "Percentage of patients whose medications were reviewed and who received follow-up care when medication issues were identified",
    "I_022_01": "Percentage of patients with pressure ulcers/pressure injuries that are new or worsened",
    "I_024_01": "Percentage of patients where the IRF provided a current medication list to the next health care setting",
    "I_025_02": "Percentage of patients where the IRF provided a current medication list to the patient, family, and/or caregiver at final discharge",
    "I_026_01": "Percentage of patients who are at or above an expected ability to care for themselves and move around at discharge",
}


def project(cache):
    return project_all(
        cache, HERE, SITES, program="irf", dataset="v9e4-nwhh", kind="inpatient-rehabilitation-quality",
        labels=LABELS, release="2026-09-23",
        dictionary_url="https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/inpatient/IRF_Data_Dictionary.pdf",
        label_note="CMS IRF measure")


if __name__ == "__main__":
    rows = project(pathlib.Path(sys.argv[1]))
    (HERE / "records.jsonl").write_text("".join(json.dumps(x, separators=(",", ":")) + "\n" for x in rows))
    print(len(rows))
