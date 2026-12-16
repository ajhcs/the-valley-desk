"""Write sources.json from downloaded vocabulary archives.

Usage: python3 -B pin.py RAW_ROOT [--check]

RAW_ROOT holds each archive at the relative path listed below. The script
records byte counts and SHA-256 digests; --check compares them with the
existing sources.json instead of writing it.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
CMS = "https://www.cms.gov/files/zip/"

HCPCS_LICENCE = ("CMS public-use HCPCS file. Level II codes A–V and their descriptors are reused. "
                 "D codes (ADA CDT) and Level I CPT codes and text (AMA) are excluded.")
ASP_LICENCE = ("CMS Medicare Part B payment files. Only HCPCS–NDC pairs, units and payment limits are reused. "
               "Descriptor columns are not read, because CPT rows carry AMA text.")
DRG_LICENCE = "CMS IPPS final rule Table 5, a U.S. government work. MS-DRG numbers, titles, MDC, type and weights are reused."
RXNORM_LICENCE = ("NLM RxNorm Current Prescribable Content (SAB=RXNORM and MTHSPL): no license required. "
                  "Only SAB=RXNORM NDC attributes, names and relations are read.")
RXNORM_NOTICE = ("This product uses publicly available data from the U.S. National Library of Medicine (NLM), "
                 "National Institutes of Health, Department of Health and Human Services; NLM is not responsible "
                 "for the product and does not endorse or recommend this or any other product.")
FDA_LICENCE = "FDA National Drug Code Directory public data."
FDA_NOTICE = "Inclusion in the NDC Directory does not denote FDA approval."
RBCS_LICENCE = "CMS Restructured BETOS Classification System public data. HCPCS/CPT code numbers and RBCS labels only."
PARTB_LICENCE = ("CMS Medicare Part B Spending by Drug public data. HCPCS numbers, brand and generic names and spending "
                 "figures are reused. HCPCS_Desc is not read, because CPT rows carry AMA text.")

QUARTERS = [
    ("2025-01", "2025-03-31", "january-2025-alpha-numeric-hcpcs-file.zip",
     "january-2025-asp-ndc-hcpcps-crosswalks-06/11/25-final-file.zip", "25-final-file.zip",
     "january-2025-asp-pricing-file-03/11/25-final-file.zip", "25-final-file.zip"),
    ("2025-04", "2025-06-30", "april-2025-alpha-numeric-hcpcs-file.zip",
     "april-2025-asp-ndc-hcpcs-crosswalk.zip", None, "april-2025-asp-pricing-file.zip", None),
    ("2025-07", "2025-09-30", "july-2025-alpha-numeric-hcpcs-file.zip",
     "july-2025-asp-ndc-hcpcs-crosswalk-06/30/25-final-file.zip", "25-final-file.zip", "july-2025-asp-pricing-file.zip", None),
    ("2025-10", "2025-12-31", "october-2025-alpha-numeric-hcpcs-file.zip",
     "october-2025-asp-ndc-hcpcs-crosswalk-final-file.zip", None, "october-2025-asp-pricing-final-file.zip", None),
    ("2026-01", "2026-03-31", "january-2026-alpha-numeric-hcpcs-file.zip",
     "january-2026-ndc-hcpcs-crosswalk.zip", None, "january-2026-medicare-part-b-payment-limit-files.zip", None),
    ("2026-04", "2026-06-30", "april-2026-alpha-numeric-hcpcs-file.zip",
     "april-2026-ndc-hcpcs-crosswalk-03-30-2026-final-file.zip", None,
     "april-2026-medicare-part-b-payment-limit-files-final-file.zip", None),
    ("2026-07", "2026-09-30", "july-2026-alpha-numeric-hcpcs-file.zip",
     "july-2026-ndc-hcpcs-crosswalk.zip", None, "july-2026-medicare-part-b-payment-limit-files.zip", None),
    ("2026-10", "2026-12-31", "october-2026-alpha-numeric-hcpcs-file.zip",
     "october-2026-ndc-hcpcs-crosswalk-final.zip", None, "october-2026-medicare-part-b-payment-limit-files-final.zip", None),
    ("2027-01", "2027-03-31", "january-2027-alpha-numeric-hcpcs-file.zip",
     "january-2027-ndc-hcpcs-crosswalk-preliminary-file.zip", None,
     "january-2027-asp-drug-payment-limit-files-preliminary-file.zip", None),
]
MONTHS = {"01": "january", "04": "april", "07": "july", "10": "october"}


def manifest():
    out = []
    for quarter, end, hcpcs, xwalk, xwalk_local, limits, limits_local in QUARTERS:
        start = quarter + "-01"
        out.append({"id": f"hcpcs-{quarter}", "kind": "hcpcs", "effective_from": start, "effective_to": end,
                    "url": CMS + hcpcs, "path": f"hcpcs/{MONTHS[quarter[5:]]}-{quarter[:4]}/{hcpcs}",
                    "license_basis": HCPCS_LICENCE})
        out.append({"id": f"asp-crosswalk-{quarter}", "kind": "asp_crosswalk", "effective_from": start, "effective_to": end,
                    "url": CMS + xwalk, "path": f"asp/{quarter}/crosswalk/{xwalk_local or xwalk}",
                    "license_basis": ASP_LICENCE})
        out.append({"id": f"asp-limits-{quarter}", "kind": "asp_limits", "effective_from": start, "effective_to": end,
                    "url": CMS + limits, "path": f"asp/{quarter}/limits/{limits_local or limits}",
                    "license_basis": ASP_LICENCE})
    for version, fy, url, path in (
        ("42", 2025, CMS + "fy-2025-ipps-final-rule-table-5.zip", "msdrg/fy2025/fy-2025-ipps-final-rule-table-5.zip"),
        ("43", 2026, CMS + "fy2026-ipps-fr-table-5.zip", "msdrg/fy2026/fy2026-ipps-fr-table-5.zip"),
        ("44", 2027, CMS + "fy2027-ipps-fr-table-5.zip", "msdrg/fy2027/fy2027-ipps-fr-table-5.zip"),
    ):
        out.append({"id": f"ms-drg-v{version}", "kind": "ms_drg", "version": version,
                    "effective_from": f"{fy - 1}-10-01", "effective_to": f"{fy}-09-30",
                    "url": url, "path": path, "license_basis": DRG_LICENCE})
    out += [
        {"id": "rxnorm-prescribe-2026-12-07", "kind": "rxnorm", "release": "2026-12-07",
         "url": "https://download.nlm.nih.gov/rxnorm/RxNorm_full_prescribe_12072026.zip",
         "path": "rxnorm/RxNorm_full_prescribe_12072026.zip", "license_basis": RXNORM_LICENCE, "notice": RXNORM_NOTICE},
        {"id": "fda-ndc-2026-12-15", "kind": "fda_ndc", "listing": "current", "release": "2026-12-15",
         "url": "https://www.accessdata.fda.gov/cder/ndctext.zip", "path": "fda-ndc/ndctext.zip",
         "license_basis": FDA_LICENCE, "notice": FDA_NOTICE},
        {"id": "fda-ndc-excluded-2026-12-15", "kind": "fda_ndc", "listing": "excluded", "release": "2026-12-15",
         "url": "https://www.accessdata.fda.gov/cder/ndc_excluded.zip", "path": "fda-ndc-excluded/ndc_excluded.zip",
         "license_basis": FDA_LICENCE, "notice": FDA_NOTICE},
        {"id": "rbcs-ry26-2026-07-31", "kind": "rbcs", "release": "2026-07-31",
         "url": "https://data.cms.gov/sites/default/files/2026-09/c35bb6b7-501d-4c27-ae29-514386dc8919/RBCS_Taxonomy_Final_RY26_20260731.csv",
         "path": "rbcs/RBCS_Taxonomy_Final_RY26_20260731.csv", "license_basis": RBCS_LICENCE},
        {"id": "partb-spending-dy2024", "kind": "partb_spending", "release": "2026-06-02", "data_year": 2024,
         "url": "https://data.cms.gov/sites/default/files/2026-06/6616fc91-eb70-404c-9f27-1448e47a3a73/DSD_PTB_RY26_P06_V10_DYT24_HCPCS-%20260602.csv",
         "path": "partb-spending/DSD_PTB_RY26_P06_V10_DYT24_HCPCS-260602.csv", "license_basis": PARTB_LICENCE},
    ]
    return out


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("--check", action="store_true")
    cli.add_argument("--retrieved", default="2026-12-15")
    args = cli.parse_args()
    sources = []
    for s in manifest():
        data = (args.raw / s["path"]).read_bytes()
        sources.append(s | {"bytes": len(data), "sha256": sha256(data).hexdigest()})
    doc = {"version": 1, "retrieved": args.retrieved, "sources": sources}
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    target = HERE / "sources.json"
    if args.check:
        if target.read_text() != text:
            raise SystemExit("sources.json differs from the archives")
        print("sources.json matches", len(sources), "archives")
    else:
        target.write_text(text)
        print("wrote", len(sources), "sources")


if __name__ == "__main__":
    main()
