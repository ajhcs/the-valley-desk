#!/usr/bin/env python3
"""Project every CMS LTCH provider measure for the reviewed local long-term care hospitals."""

import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "hospital-quality-irf"))
from post_acute import project_all

SITES = {
    "312022": ("nj:NJ23471A", "34005"),
    "392027": ("pa:120101", "42101"),
    "392050": ("pa:22460101", "42101"),
}


# Only the falls measure (L_012_01) has a CMS title verified in this repository. The other LTCH
# titles are in CMS's LTCH data dictionary, which the publisher's host refused to serve to this
# collector, so they are labelled by code until it can be read.
LABELS = {
    "L_012_01": "Patients with one or more falls with major injury during a long-term care hospital stay",
}


def project(cache):
    return project_all(
        cache, HERE, SITES, program="ltch", dataset="fp6g-2gsn", kind="long-term-care-hospital-quality",
        labels=LABELS, release="2026-09-23",
        dictionary_url="https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/inpatient/LTCH_Data_Dictionary.pdf",
        label_note="CMS LTCH measure")


if __name__ == "__main__":
    rows = project(pathlib.Path(sys.argv[1]))
    (HERE / "records.jsonl").write_text("".join(json.dumps(x, separators=(",", ":")) + "\n" for x in rows))
    print(len(rows))
