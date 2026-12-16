# Drug cost-to-charge ratios (HCRIS)

This folder adds hospital cost reports to the Phase 2 drug price comparison. Every Medicare hospital files a yearly cost report (Form 2552-10). On Worksheet C Part I it states what its pharmacy cost and what it charged for drugs. Cost divided by charges is the drug cost-to-charge ratio (CCR). A CCR of 0.25 means the hospital's drugs cost it, on average, a quarter of what it charged for them.

We then multiply each price file's gross-charge ratio per drug (Phase 2) by its hospital's CCR. The result is a rough **estimate** of the hospital's cost compared with Medicare's payment limit. It is not an acquisition cost.

## Why the CCR is an average, not a drug's cost

A hospital reports one total for its whole drug cost center: every vial, tablet, IV bag and vaccine it charged to patients in the year. It also reports one total for charges. Their ratio tells you the hospital's average markup across all those drugs together. It says nothing about any single drug.

Hospitals do not mark up drugs evenly. A cheap generic may be charged at 20 times its cost, while an expensive biologic may be marked up much less. Applying one average to one drug can therefore miss that drug's real cost by a wide margin, in either direction. Pharmacy cost also includes overhead (staff, space, compounding) that is spread over all drugs, and 340B discounts lower some hospitals' costs without showing which drugs benefit. Read the estimate as "about what this hospital's typical markup implies", never as "what this hospital paid for this drug".

## Files

| File | Contents |
| --- | --- |
| `sources.json` | The three HCRIS archives (URL, bytes, SHA-256, licence) and the three repository files reused, with their hashes |
| `ccn-crosswalk.json` | Hand-reviewed link from each of the 75 indexed price files to the CCN of the cost report that covers it, with the evidence |
| `build_hcris.py` | Reads the archives and writes `out/`; `--check` rebuilds and compares |
| `test_hcris.py` | Tests for line selection, arithmetic and output invariants |
| `out/drug-ccr.json` | 75 hospitals, two latest cost reports each: drug cost, inpatient, outpatient and total drug charges, CCR, the hospital's own line-73 ratio, flags; the price file map; unmapped files |
| `out/estimated-cost-ratios.json` | The labelled estimate per price file and drug, per hospital, and by drug across the region |

## Sources and licences

- CMS HCRIS Hospital Form 2552-10 public use files, `HOSP10FY2023.ZIP`, `HOSP10FY2024.ZIP` and `HOSP10FY2025.ZIP` from `https://downloads.cms.gov/FILES/HCRIS/` (server date October 5, 2026; downloaded December 15, 2026). These are U.S. Government works with no use restrictions; we credit CMS and imply no endorsement. Each file holds the reports whose period *begins* in that federal fiscal year. The FY2025 file is still filling (3,805 reports against about 6,100 for earlier years).
- The Commons cost-report pins (`commons/cms-hospital-cost-report-2022/2023/2024.json`) were checked first. They carry only provider totals, with no Worksheet C detail, so they could not be reused.
- Reused from this repository, with hashes checked on every build: `price-files.json`, `drugs/hospital-drug-ratios.jsonl` and `institution-identity/provider-file-counties.csv`.
- Nothing here contains CPT, revenue-code or other licensed text. Drugs are identified only by their HCPCS code. Cost center labels are the hospitals' own words from the public cost report.

## Rules

- **Lines.** Line 73 ("Drugs charged to patients") is always counted. A subscript such as 73.01 is counted only when its own label names drugs. In this build that means one line: HUP's "Drugs charged - CAR-T" in FY2024. Line 74 (renal dialysis) and subscripts labelled infusion, psychology, renal treatment or pharmaceutical monitoring clinic are listed as `lines_excluded` and not counted.
- **CCR.** Total cost (column 1) divided by total charges (column 8), summed over counted lines, rounded half-up to 6 places. Every CCR from line 73 alone matches the hospital's own column 9.
- **Reports.** For each CCN, the two latest reports by fiscal year end. A hospital fiscal year is named here by the year it ends, so HUP's FY2024 runs July 2023 to June 2024. Fiscal years differ: most latest reports end June 30 or December 31, 2025.
- **Hospitals.** A CCN is included if its Provider of Services county is one of the nine counties, or if an indexed price file maps to it. Penn Medicine Princeton (310010, Plainsboro, Middlesex County) is in only for the second reason and is marked `in_region: false`.
- **Price files.** Each file is linked to a CCN through its own header (name, street address, state licence number) and the cost report's Worksheet S-2 (name, address, listed campuses). A shared website or health system alone does not count. Several files share one CCN: six Temple campuses (one licence, 200701), three Jefferson Northeast campuses (listed as Aria Health campuses on S-2), three Kennedy campuses, two Virtua West Jersey hospitals, two Jefferson Center City files and four Rothman department files.
- **Estimate.** `estimated_cost_ratio = round(gross_median_ratio × drug CCR, 4)`, using the latest report's CCR. The prior report's CCR gives `estimated_cost_ratio_prior_year`. Hospital summaries take, for each drug, the median across that hospital's files, then apply the CCR. Regional figures count each hospital once.

## Results, December 15, 2026

- **Price files:** 72 of the 75 map to a cost report. Three do not: ChristianaCare West Grove/Aston, Inspira Health Center Woodbury and Devereux PA Acute Care Psychiatric. None of them has a Form 2552-10 report in the FY2023–2025 files.
- **Hospitals:** 75 hospitals, 74 of them in the region. 129 of their 150 reports give a drug CCR. Eight hospitals report no drug cost center on Worksheet C in their latest report, mostly psychiatric hospitals. St. Francis Trenton and Delaware County Memorial have filed nothing since 2022.
- **Drug CCR:** the median across the 66 in-region hospitals with a latest CCR is 0.247. In other words, drugs cost about a quarter of what is charged for them. The range is 0.063 (Capital Health Hopewell) to 1.55 (Weisman Children's). Four reports have cost above charges and are flagged `ccr_above_1`: Weisman in both years, Wills Eye in FY2024 (1.59, then 0.075 a year later) and Haven Behavioral Philadelphia.
- **Estimate (113-drug set, December 16):** 57 of the 58 files with gross ratios have an estimate (Inspira Woodbury is unmapped), covering 43 in-region hospitals and 1,981 hospital–drug pairs.
  - The median of the hospital medians is **1.01**, about Medicare's payment.
  - 20 of 43 hospitals have a median below 1.0.
  - 50 of 95 drugs have a regional median below 1.0 (45 below ASP, 0.94); `region.drugs` holds these counts and the spread of the drug medians (median 0.97).
  - Rebuilt on December 16 after the payer-map fix changed the ratio file's bytes (gross ratios unchanged, so every estimate is unchanged). The 95 drugs are all the drugs of the 113-drug set that have a gross ratio; the 18 skin substitutes have no Medicare limit.
  - Hospital medians run from 0.39 (Capital Health Hopewell, 64 drugs) to 2.16 (Chestnut Hill, 71 drugs); Wills Eye and Deborah have one drug each. That spread mostly reflects how unevenly hospitals mark up these drugs compared with their other drugs, not real cost differences of that size.

Key figures were checked against the raw archives by a separate read (busybox `unzip -p` and `awk`, no shared code): the line-73 cost and charges of Cooper, Capital Hopewell, Temple, HUP (both lines, FY2024), Einstein, Chestnut Hill and Wills Eye, and the report-to-CCN links in the RPT files.

## Rebuild

```sh
python3 -I build_hcris.py RAW            # RAW = folder the sources.json paths are relative to
python3 -I build_hcris.py RAW --check    # must print "check ok"
python3 -B -m unittest test_hcris
```

## Known limits

- The CCR is an all-drug average. The estimate inherits every unevenness in markups (see above). It should be shown only as a labelled estimate beside, never instead of, the price ratios.
- Gross ratios exist only inside Phase 2's gross band, 0.8–40. That is not a contradiction of `drugs/summary.json`'s `band` (0.25–40): Phase 2 uses 0.8–40 for gross charges and 0.25–40 for every other amount kind, and `summary.json` now lists both under `bands`. Estimates therefore start at 0.8 × CCR. Very high estimates (up to 16× at Jefferson Northeast) come from gross ratios near the band's top and may reflect unit readings, not markups.
- Line 73 can be incomplete. Some hospitals carry drug cost in clinic or infusion lines. HUP's FY2025 drug charges ($539 million) are well below FY2024's ($822 million, with CAR-T on its own line). Subscripts are counted only when their label says drugs.
- Cost reports lag. The latest reports end between December 2024 and June 2026. Price files are from 2025–2026. Reports marked "as submitted" can still be amended.
- Shared-CCN files get one CCR for several campuses: Temple's six files, Jefferson Northeast's three and Kennedy's three. Kindred Havertown shares Kindred Philadelphia's licence and CCN. The Good Shepherd file lists an Allentown address too; it is mapped to the Philadelphia report at 1800 Lombard Street, where the Commons places it.
- 340B hospitals buy many drugs below ASP. Their cost report already reflects those lower costs, but not drug by drug.
