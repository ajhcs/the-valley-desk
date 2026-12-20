#!/usr/bin/env python3
"""Project the CMS IRF falls-with-major-injury measure for reviewed local CCNs."""

import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "hospital-coverage"))
from cms_falls import project_falls

SITES = {
    "313027": ("nj:NJ21126", "34021"),
    "313032": ("nj:NJ313032", "34005"),
    "393025": ("pa:540201", "42029"),
    "393038": ("pa:135301", "42101"),
    "393055": ("pa:23760101", "42017"),
}


def project(cache):
    return project_falls(
        cache,
        HERE,
        SITES,
        program="irf",
        dataset="v9e4-nwhh",
        prefix="I_013_01_",
        kind="inpatient-rehabilitation-quality",
        label="Patients with one or more falls with major injury during an inpatient rehabilitation stay",
    )


if __name__ == "__main__":
    rows = project(pathlib.Path(sys.argv[1]))
    (HERE / "records.jsonl").write_text("".join(json.dumps(x, separators=(",", ":")) + "\n" for x in rows))
    print(len(rows))
