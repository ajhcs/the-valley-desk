"""Project a provider's published falls rate with counts from the exact same period."""

import datetime
import hashlib
import json
from pathlib import Path

ROSTER = Path(__file__).parent / "roster"


def dt(s):
    return datetime.datetime.strptime(s, "%m/%d/%Y").date().isoformat() if s and s != "-" else None


def project_falls(cache, folder, sites, *, program, dataset, prefix, kind, label):
    roster = {r["site_id"]: r for r in map(json.loads, (ROSTER / "sites.jsonl").read_text().splitlines())}
    ids = {
        (r["identifier"], r["site_id"])
        for r in map(json.loads, (ROSTER / "identities.jsonl").read_text().splitlines())
        if r["namespace"] == "cms-ccn" and r["relationship"] == "reporting-facility"
    }
    measure = prefix + "OBS_RATE"
    rows = []
    for pin in json.loads((folder / "inputs.json").read_text()):
        raw = (cache / pin["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != pin["sha256"]:
            raise ValueError("source snapshot hash mismatch")
        data = json.loads(raw)
        if len(data["results"]) != data["count"]:
            raise ValueError("incomplete source snapshot")
        rows.extend(data["results"])
    indexed = {
        (r["cms_certification_number_ccn"], r["measure_code"], r["start_date"], r["end_date"]): r
        for r in rows
    }
    out = []
    for ccn, (site, county) in sites.items():
        if (ccn, site) not in ids or roster[site]["county_fips"] != county:
            raise ValueError("Unverified CMS provider or county " + ccn)
        candidates = [
            r for r in rows if r["cms_certification_number_ccn"] == ccn and r["measure_code"] == measure
        ]
        if len(candidates) != 1:
            raise ValueError("expected exactly one measure per reviewed provider " + ccn)
        r = candidates[0]
        score = r["score"]
        try:
            value = float(score)
        except ValueError:
            value = None
        if value is not None and not 0 <= value <= 100:
            raise ValueError("Invalid CMS percentage for " + ccn)
        related = {}
        for suffix in ("NUMERATOR", "DENOMINATOR"):
            found = indexed.get((ccn, prefix + suffix, r["start_date"], r["end_date"]))
            related[suffix.lower()] = found["score"] if found else None
        out.append(
            dict(
                id=f"hospital-quality-{program}:{ccn}:{measure}",
                source_id=f"cms-{program}-quality-2026-09",
                subject_id="facility:" + ccn,
                subject_type="facility",
                record_type=kind,
                period_start=dt(r["start_date"]),
                period_end=dt(r["end_date"]),
                county_fips=county,
                status="reported" if value is not None else "unavailable",
                source_record_id=ccn + "|" + measure,
                source_url=f"https://data.cms.gov/provider-data/dataset/{dataset}",
                source_locator=f"CMS {dataset} {ccn} / {measure}",
                fields={
                    "facility_id": ccn,
                    "facility_name_as_reported": r["provider_name"],
                    "address_as_reported": r["address_line_1"],
                    "city_as_reported": r["citytown"],
                    "measure_id": r["measure_code"],
                    "measure_label": label,
                    "value": value,
                    "source_value": score,
                    "unit": "percent",
                    "numerator_as_reported": related["numerator"],
                    "denominator_as_reported": related["denominator"],
                    "footnote": r["footnote"],
                    "publisher_release": "2026-09-23",
                    "source_details": r,
                    "dictionary_url": f"https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/inpatient/{program.upper()}_Data_Dictionary.pdf",
                },
            )
        )
    return out
