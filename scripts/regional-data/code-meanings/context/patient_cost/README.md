# Patient cost

What public data says a patient pays for the 113 Phase 2 drugs in the nine-county region. This folder covers three groups of patients:

- people in Traditional Medicare;
- people in Medicare Advantage plans;
- people who buy marketplace plans through Pennie (PA) or GetCoveredNJ (NJ).

These are the plans' and Medicare's published rules. They are not amounts that patients actually paid.

## Files

| File | Contents |
| --- | --- |
| `sources.json` | 20 pinned inputs: URL, path under the raw folder, bytes, SHA-256, period and licence basis. The nine ASP payment limit files are reused from `../../sources.json` (`reused_from`). |
| `build_patient_cost.py` | Reads the raw files after checking their bytes and hashes, then writes `out/`. `--check` rebuilds the files in memory and compares them with `out/`. |
| `test_patient_cost.py` | Tests for the parsing and arithmetic rules and for the published-output rules |
| `out/medicare-coinsurance.json` | Traditional Medicare coinsurance per drug, billing unit and quarter, January 2025 to January 2027 |
| `out/ma-part-b-drug-cost-sharing.json` | Medicare Advantage Part B drug cost-sharing and out-of-pocket limits for every plan offered in the nine counties, plan years 2026 and 2027, with county and regional summaries |
| `out/marketplace-data-access.json` | What PA and NJ marketplace data is public, with a statewide rate-review summary |

## Sources and licences

All CMS files are U.S. Government works and are public. The NJ and PA files are state public records, posted with no login.

- **CMS quarterly Part B payment limit files** (pinned in Phase 1). The build reads only these columns: code, dosage, payment limit, co-insurance percentage and the AWP flags. It never reads the short description, because some descriptions are AMA CPT text.
- **CMS fact sheets on 2026 and 2027 Part B premiums and deductibles.** The Part B deductible was $257 in 2025, is $283 in 2026 and will be $292 in 2027.
- **CMS inflation rebates page.** CMS states the rule there: for drugs whose price rose faster than inflation, coinsurance is 20% of the inflation-adjusted payment amount.
- **CMS Plan Benefit Package (PBP) files for 2026 and 2027.** The build reads:
  - section 15, which covers Part B drugs: chemotherapy and radiation drugs, and other Part B drugs;
  - section D, which holds out-of-pocket limits and deductibles;
  - section A, which identifies each plan;
  - the PlanArea file, which lists the counties each plan serves.

  Phone numbers and web addresses are not read.
- **CMS MA enrollment by contract, plan, state and county, December 2026.** CMS suppresses counts of 10 or fewer, and they stay suppressed here.
- **CMS Unified Rate Review public use files for 2026 and 2027, Worksheet 2.**
- **NJ DOBI monthly rate tables for the individual market, 2026 and 2027 (PDF).** These are kept as evidence and are not parsed.
- **PA Insurance Department page of ACA rate filings.** The build checks that the page links to the rate decision summaries.

## Rules

**Traditional Medicare**
- Coinsurance per billing unit is the file's co-insurance percentage times the payment limit. Amounts are rounded half up to 3 decimals, the precision of the files.
  - In most quarters a drug's percentage is 20%.
  - It is lower when CMS has adjusted it for inflation.
  - It is 0% for the flu, pneumococcal and COVID-19 vaccines. Part B pays for these vaccines in full and no deductible applies.
- Coinsurance is owed only after the patient meets the annual Part B deductible.
- Secondary coverage pays some or all of the coinsurance for many people: Medigap, Medicaid or a retiree plan.
- A quarter whose file lists none of a drug's billing codes gets no row. Limits are never carried forward from an earlier quarter.
- Successor codes follow `drug-set.json`:
  - J2802 replaces J2796 (romiplostim);
  - J1299 replaces J1300 (eculizumab) from April 2025.

**Medicare Advantage**
- A plan is listed if its PlanArea rows include any of the nine counties.
- Drug-only plans (PDPs) are skipped.
- Section 15 gives in-network cost-sharing as a minimum and a maximum, separately for chemotherapy drugs and other Part B drugs.
- Plans are grouped into segments:
  - individual, open to the public;
  - special needs plans: dual-eligible, chronic-condition and institutional;
  - PACE;
  - employer-only.
- Enrollment is available for 2026 only and is counted by contract and plan. When a plan has segments with different terms, its enrollment is reported as unassigned rather than split. In this build, no enrollment needed to be reported as unassigned.

**Marketplace**
- Logins, CAPTCHAs and user agreements were neither accepted nor bypassed.

## Results, December 15, 2026

**Traditional Medicare, quarter October–December 2026.** The table shows coinsurance per billing unit.

| Drug | Billing unit | Limit | Coinsurance | At 20% |
| --- | --- | ---: | ---: | ---: |
| Pembrolizumab (J9271) | 1 mg | $62.253 | $12.451 (20%) | $12.451 |
| Aflibercept (J0178) | 1 mg | $722.251 | $144.450 (20%) | $144.450 |
| Carfilzomib (J9047) | 1 mg | $60.391 | $10.308 (17.068%) | $12.078 |
| Denosumab (J0897) | 1 mg | $29.856 | $5.340 (17.885%) | $5.971 |
| Romiplostim (J2802) | 1 mcg | $11.713 | $2.095 (17.890%) | $2.343 |
| Flu vaccine (90662) | 0.5 mL | $122.522 | $0 | — |

- All 113 drugs have at least one quarter with a limit. The file has 919 drug-quarter rows:
  - 729 at 20%;
  - 145 inflation-adjusted;
  - 45 at 0%, for the vaccines.
- 22 drugs had lower, inflation-adjusted coinsurance in at least one quarter: J0897, J1555, J1559, J2507, J2796, J3111, J7503, J9042, J9047, J9063, J9144, J9145, J9177, J9298, J9301, J9303, J9306, J9309, J9354, J9358, J9380 and Q2056.
- The 18 skin-substitute Q-codes have no limits from January 2026. That accounts for most of the 98 drug-quarters with no row.

**Medicare Advantage, 2026.** 896 plan segments are offered in the region. Most are employer-only (698).

The 136 individual plans:
- 135 charge 0–20% coinsurance for both chemotherapy and other Part B drugs. One, Erickson Advantage Signature, charges 0–15%.
- 133 require prior authorization, and all 136 use step therapy.
- In-network out-of-pocket limits range from $2,900 to $9,250, with a median of $7,100.

December 2026 enrollment in the region:

| Group | People | Plans with 20% maximum chemotherapy coinsurance |
| --- | ---: | --- |
| Individual plans | 305,855 | 304,727; the other 1,128 are in the 15% plan |
| Dual-eligible special needs plans | 105,219 | All |
| Employer plans | 112,216 | All |

**Medicare Advantage, 2027.**
- There are 928 plan segments, including 123 individual plans. One individual plan has a 0–19% range; the rest have 0–20%.
- The highest in-network limit rises to $9,850. The median for individual plans is $8,275.

**Marketplace.** No public file gives drug cost-sharing for PA or NJ marketplace plans.
- Premiums are public: NJ rate PDFs, PA rate-change summaries and the CMS rate review files.
- Plan benefit templates are reachable only through SERFF Filing Access. To search it, a user must accept its user agreement within a session. Without one, a request returns "Session Expired".
- The CMS exchange public use files cover HealthCare.gov states only, so they leave out both state exchanges.
- The rate review files list PA and NJ plans statewide. Projected member cost-sharing as a share of allowed claims, 2026:

  | Metal level | PA | NJ |
  | --- | ---: | ---: |
  | Platinum | 5.3% | — |
  | Gold | 12.2% | 11.8% |
  | Silver | 19.0% | 16.2% |
  | Bronze | 33.0% | 29.5% |

  In 2026 PA has 404 plans from 15 issuers in the individual market (320 on the exchange). NJ has 63 plans from 6 issuers (39 on the exchange).

A second, independent read of the raw files reproduced these figures:
- the October 2026 limits and percentages, checked with `grep` on the CSV;
- the deductible sentences;
- the 136 individual plans, their out-of-pocket limits and their enrollment, recounted with `awk` on the PBP and CPSC files;
- the PA rate-review counts.

## Rebuild

```sh
python3 -I build_patient_cost.py RAW
python3 -I build_patient_cost.py RAW --check
python3 -B -m unittest test_patient_cost
```

`RAW` is `/workspace/build/builderbob/tvd-code-meanings-20261215/raw`. Two runs gave byte-identical outputs, and `--check` passes. The outputs total 2.36 MB.

## Known limits

- **Amounts are per billing unit, not per dose.** A dose depends on weight and regimen, and this folder does not model it.
- **Hospital billing is not modelled.**
  - Hospital outpatient departments bill the same payment limit for most separately paid drugs.
  - Drugs packaged into a visit have no separate coinsurance.
  - The outpatient coinsurance cap tied to the inpatient deductible is not modelled.
- **Medicare Advantage ranges are a plan's minimum and maximum, not a price for each drug.** A plan filed as 0–20% charges up to 20%, and less for inflation-adjusted drugs.
- **Only in-network terms are covered.** Out-of-network terms and plan-specific drug lists are not.
- **Enrollment is by contract and plan.** Small cells are suppressed: 210 county cells among individual plans. Enrollment for 2027 is not yet published.
- **Employer plans are listed but are not open to the public.** Many are national plans whose service areas include the region.
- **Marketplace drug cost-sharing would need either plan documents or SERFF.** That means each issuer's summary of benefits, one plan at a time, or SERFF filings, which sit behind the user agreement. Neither is collected here.
- **Rate-review figures are statewide and cover all claims, not drugs alone.**
