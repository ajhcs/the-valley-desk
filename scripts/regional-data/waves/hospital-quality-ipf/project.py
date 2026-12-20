#!/usr/bin/env python3
"""Project pinned CMS IPF API snapshots onto already-reviewed reporting CCNs."""

import datetime
import hashlib
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROSTER = HERE.parents[1] / "hospital-coverage" / "roster"
SOURCE = "cms-ipf-quality-2026-11"
URL = "https://data.cms.gov/provider-data/dataset/q9vs-r7wp"
# value, label, denominator, footnote, date prefix, unit
SPECS = [
    (
        "hbips2_overall_rate_per_1000",
        "hbips2_measure_description",
        "hbips2_overall_den",
        "hbips2_overall_footnote",
        "",
        "hours per 1,000 hours of patient care",
    ),
    (
        "hbips3_overall_rate_per_1000",
        "hbips3_measure_description",
        "hbips3_overall_den",
        "hbips3_overall_footnote",
        "",
        "hours per 1,000 hours of patient care",
    ),
]
for k, desc in [
    ("smd", "smd"),
    ("sub2", "sub22a"),
    ("sub2a", "sub22a"),
    ("sub3", "sub33a"),
    ("sub3a", "sub33a"),
    ("tob3", "tob33a"),
    ("tob3a", "tob33a"),
    ("tr1", "tr1"),
    ("faph30", "faph"),
    ("faph7", "faph"),
    ("medcont", "medcont"),
    ("readm30ipf_rate", "readm30ipf"),
    ("imm2", "imm2"),
]:
    prefix = k.removesuffix("_rate")
    date = {
        "faph": "faph_measure_",
        "medcont": "medcont_measure_",
        "readm30ipf": "readm30ipf_",
        "imm2": "flu_season_",
    }.get(desc, "")
    label = desc + "_measure_desc" if desc in ("medcont", "readm30ipf") else desc + "_measure_description"
    SPECS.append((k, label, prefix + "_denominator", prefix + "_footnote", date, "percent"))


def measure_label(value, publisher):
    # CMS pairs the offered/received and 7/30-day columns under shared descriptions.
    names = {
        "faph7": "Follow-up care within 7 days of psychiatric hospitalization",
        "faph30": "Follow-up care within 30 days of psychiatric hospitalization",
        "sub2": "Alcohol use brief intervention provided or offered",
        "sub2a": "Alcohol use brief intervention provided",
        "sub3": "Alcohol or drug treatment provided or offered at discharge",
        "sub3a": "Alcohol or drug treatment provided at discharge",
        "tob3": "Tobacco treatment provided or offered at discharge",
        "tob3a": "Tobacco treatment provided at discharge",
    }
    return names[value] + " (" + value.upper() + ")" if value in names else publisher


def date(v):
    return datetime.datetime.strptime(v, "%m/%d/%Y").date().isoformat() if v else None


def project(cache):
    pins = json.loads((HERE / "inputs.json").read_text())
    identities = {}
    for l in (ROSTER / "identities.jsonl").read_text().splitlines():
        r = json.loads(l)
        if r["namespace"] == "cms-ccn" and r["relationship"] == "reporting-facility":
            identities.setdefault(r["identifier"], []).append(r["site_id"])
    sites = {r["site_id"]: r for r in map(json.loads, (ROSTER / "sites.jsonl").read_text().splitlines())}
    output = []
    for pin in pins:
        raw = (cache / pin["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != pin["sha256"]:
            raise ValueError("source snapshot hash mismatch")
        obj = json.loads(raw)
        if obj["count"] != len(obj["results"]):
            raise ValueError("incomplete source snapshot")
        for r in obj["results"]:
            ccn = r["facility_id"]
            matches = [
                sites[s]
                for s in identities.get(ccn, [])
                if sites[s]["state"] == r["state"] and sites[s]["county_fips"]
            ]
            if not matches:
                continue
            counties = {s["county_fips"] for s in matches}
            county = next(iter(counties)) if len(counties) == 1 else None
            for value, label, den, foot, prefix, unit in SPECS:
                rawval = r[value]
                numeric = bool(re.fullmatch(r"-?\d+(?:\.\d+)?", rawval or ""))
                start = date(r[prefix + "start_date"])
                end = date(r[prefix + "end_date"])
                output.append(
                    dict(
                        id=f"hospital-quality-ipf:{ccn}:{value}",
                        source_id=SOURCE,
                        subject_id="facility:" + ccn,
                        subject_type="facility",
                        record_type="inpatient-psychiatric-quality",
                        period_start=start,
                        period_end=end,
                        county_fips=county,
                        status="reported" if numeric else "suppressed" if r[foot] == "1" else "unavailable",
                        source_record_id=ccn + "|" + value,
                        source_url=URL,
                        source_locator=f"CMS q9vs-r7wp facility {ccn}, column {value}",
                        fields={
                            "facility_id": ccn,
                            "facility_name_as_reported": r["facility_name"],
                            "address_as_reported": r["address"],
                            "city_as_reported": r["citytown"],
                            "state_as_reported": r["state"],
                            "measure_id": value,
                            "measure_label": measure_label(value, r[label]),
                            "value": float(rawval) if numeric else None,
                            "source_value": rawval,
                            "unit": unit,
                            "denominator_as_reported": r[den],
                            "numerator_as_reported": r.get(
                                value.replace("_overall_rate_per_1000", "_overall_num")
                            )
                            if value.startswith("hbips")
                            else None,
                            "footnote": r[foot],
                            "publisher_release": "2026-11-12",
                            "source_details": r,
                        },
                    )
                )
    return sorted(output, key=lambda x: x["id"])


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: project.py CACHE_DIR")
    rows = project(pathlib.Path(sys.argv[1]))
    (HERE / "records.jsonl").write_text("".join(json.dumps(r, separators=(",", ":")) + "\n" for r in rows))
    print(len(rows))
