#!/usr/bin/env python3
"""Project the CMS LTCH falls-with-major-injury measure for reviewed local CCNs."""

import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "hospital-coverage"))
from cms_falls import project_falls

SITES = {
    "312022": ("nj:NJ23471A", "34005"),
    "392027": ("pa:120101", "42101"),
    "392050": ("pa:22460101", "42101"),
}


def project(cache):
    return project_falls(
        cache,
        HERE,
        SITES,
        program="ltch",
        dataset="fp6g-2gsn",
        prefix="L_012_01_",
        kind="long-term-care-hospital-quality",
        label="Patients with one or more falls with major injury during a long-term care hospital stay",
    )


if __name__ == "__main__":
    rows = project(pathlib.Path(sys.argv[1]))
    (HERE / "records.jsonl").write_text("".join(json.dumps(x, separators=(",", ":")) + "\n" for x in rows))
    print(len(rows))
