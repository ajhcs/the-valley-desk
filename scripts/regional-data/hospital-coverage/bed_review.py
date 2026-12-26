#!/usr/bin/env python3
"""Bed counts for each hospital card, from three sources, with a written reason for every large gap.

    python3 -B bed_review.py            # prints the review as JSON
    from bed_review import review       # review(root, site_ccn) -> {ccn: {...}}

Three counts, each with its own meaning:
- certified: beds Medicare certified, CMS Provider of Services (the number on the hospital card).
- licensed: the state licence record. Pennsylvania's 2025 hospital questionnaire gives licensed and staffed beds;
  New Jersey's licence page gives licensed beds by category, summed here.
- cost report: the CMS Hospital Provider Cost Report for the latest year held. "Number of Beds" is the hospital
  total; "with units" adds separately numbered units; "adults and pediatrics" is the general routine count.
  The catalogue note on the cost report says these are not the certified or licensed beds.

A gap is certified minus the cost report's hospital total. For each gap over 50 beds, `reason` says which recorded
figure explains it (`kind`: campuses covered by one cost report, units the cost report numbers separately, or two
records that agree against Medicare's count), or says that the records held do not (`kind` open, `explained` false).
Nothing is estimated and no cause is assumed.
"""
import json
from collections import defaultdict
from pathlib import Path

GAP = 50


def read_lines(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def inputs(root):
    waves = Path(root) / "scripts/regional-data/waves"
    cost = defaultdict(list)
    for r in read_lines(waves / "hospital-utilization/records.jsonl"):
        if r["record_type"] == "hospital-cost-report-utilization":
            s = r["fields"]["statistics"]
            cost[r["subject_id"].removeprefix("facility:")].append({
                "period_end": r["period_end"], "hospital": s.get("Number of Beds"),
                "with_units": s.get("Number of Beds + Total for all Subproviders"),
                "adults_peds": s.get("Hospital Number of Beds For Adults & Peds"),
                "filed_as": r["fields"].get("facility_name_as_reported"), "release_year": r["fields"].get("release_year")})
    matrix = json.loads((Path(root) / "scripts/regional-data/hospital-coverage/matrix.json").read_text(encoding="utf-8"))
    site_of = {}
    for site in matrix["sites"]:
        for m in (site["domains"].get("capacity") or {}).get("matches", []):
            site_of.setdefault(m["subject_id"], site["id"])
    licence = {}
    for r in read_lines(waves / "hospital-capacity/records.jsonl"):
        if r["record_type"] == "hospital-capacity" and r["subject_id"] in site_of:
            f = r["fields"]
            licence[site_of[r["subject_id"]]] = {"licensed": f.get("licensed_beds"), "staffed": f.get("staffed_beds"),
                                                 "period_end": r["period_end"], "source": "pa-hospital-questionnaire-2025"}
    for r in read_lines(waves / "hospital-utilization/records.jsonl"):
        if r["record_type"] == "hospital-license-capacity":
            site = site_of.get(r["subject_id"]) or r["subject_id"]
            licence[site] = {"licensed": sum(r["fields"]["licensed_beds_by_category"].values()), "staffed": None,
                             "observed_on": r["fields"].get("observed_on"), "source": "nj-licensed-hospital-capacity",
                             "categories": r["fields"]["licensed_beds_by_category"]}
    return cost, licence


def close(a, b, slack=5):
    return a is not None and b is not None and abs(a - b) <= slack


def review(root, sites_of_ccn, certified, units_of_ccn=None):
    """{ccn: counts}. sites_of_ccn maps a Medicare number to the roster sites filed under it, certified to its CMS beds."""
    cost, licence = inputs(root)
    out = {}
    for ccn, sites in sorted(sites_of_ccn.items()):
        reports = sorted(cost.get(ccn, []), key=lambda r: r["period_end"])
        last = reports[-1] if reports else None
        cert = certified.get(ccn)
        lic = [licence[s] for s in sites if s in licence]
        lic_total = sum(x["licensed"] or 0 for x in lic) if any(x["licensed"] is not None for x in lic) else None
        staffed = sum(x["staffed"] or 0 for x in lic) if any(x["staffed"] is not None for x in lic) else None
        row = {"certified": cert,
               "licensed": lic_total, "staffed": staffed,
               "licensed_sites": len([x for x in lic if x["licensed"] is not None]),
               "licensed_source": lic[0]["source"] if lic else None,
               "cost_report": None if not last else {k: last[k] for k in ("period_end", "hospital", "with_units", "adults_peds", "filed_as")}}
        hospital = (last or {}).get("hospital")
        if cert is not None and hospital is not None and abs(cert - hospital) > GAP:
            gap = cert - hospital
            facts = [f"The cost report counts {abs(gap):,} {'more' if gap < 0 else 'fewer'} beds than Medicare certified."]
            kind, why = "open", None
            tolerance = max(5, hospital // 30)
            if lic_total is not None and len(lic) > 1 and close(lic_total, hospital, max(5, hospital // 20)):
                kind, why = "campuses", f"The cost report covers all {len(lic)} licensed sites under this number: their licences add to {lic_total:,} beds."
            elif last["with_units"] is not None and last["with_units"] != hospital and abs(cert - last["with_units"]) <= GAP:
                kind, why = "units", (f"It counts {last['with_units'] - hospital:,} more beds in separately numbered units "
                                      f"({last['with_units']:,} with units), within {abs(cert - last['with_units']):,} of the certified count.")
            elif lic_total is not None and close(lic_total, hospital, tolerance) and lic_total != cert:
                kind, why = "records_agree", (f"The state licence ({lic_total:,}) and the cost report ({hospital:,}) agree with each other; "
                                              f"Medicare's certified count is the one that differs.")
            elif lic_total is not None and close(lic_total, cert):
                why = f"The state licence also counts {lic_total:,} beds, so the certified and licensed counts agree; the cost report's hospital total is lower."
            elif lic_total is not None:
                why = f"The state licence counts {lic_total:,} beds."
            else:
                why = "No state licence count is held for this number."
            explained = kind != "open"
            row["gap"] = {"beds": gap, "explained": explained, "kind": kind, "reason": " ".join(facts + [why]) +
                          ("" if explained else " The records we hold do not say why.")}
        out[ccn] = row
    return out


if __name__ == "__main__":
    print("run through ops/unified_hospitals.py; this module needs the card sites")
