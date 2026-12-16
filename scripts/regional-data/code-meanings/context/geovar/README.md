# Medicare Part B spending context (geovar)

Medicare spending figures from CMS public files that put the Phase 2 drug-price comparison in context. They cover the nine counties, Pennsylvania, New Jersey and the nation for 2014–2024, plus a nine-county total.

`build_geovar.py` writes `out/geovar-part-b-drugs.json`. It checks each raw file's byte count and SHA-256 against `sources.json` before reading it. `--check` rebuilds the file in memory and compares it with the published one. `test_geovar.py` covers the parsing and arithmetic rules.

## The main gap

**CMS does not publish Part B drug spending by county for 2014 or later.** The Original Medicare Geographic Variation file (GV, 2014–2024, released May 2026) has no Part B drug column. The 2007–2013 edition had `PTB_DRUGS_*` columns, according to its data dictionary, but the data.cms.gov catalog does not list that edition's national, state and county data file. The output records this under `part_b_drug_spending_direct` and offers two proxies.

1. **GV "treatments"** (county, state and national). This is the RBCS Treatment category on carrier claims. All 50 drug-set codes fall in it: 32 in Injections and Infusions, 12 in Chemotherapy and 6 in Skin Substitutes (`drug_set_rbcs`). It also includes drug administration, dialysis, radiation oncology and therapy, so it is broader than drugs. It covers physician-office and supplier billing only. Hospital outpatient drugs are inside GV `hospital_outpatient` and are not broken out.
2. **Carrier drug payments** (state and national only). These come from Physician & Other Practitioners by Geography and Service: lines with `HCPCS_Drug_Ind = Y`, summed as average payment × services and split by office or facility setting. The output also gives payments for each drug-set billing code (`carrier_drug_set`).

## Sources

All files are CMS public-use data from data.cms.gov, a U.S. government work with no use restrictions. Every file is pinned in `sources.json`. Raw files are under `/workspace/build/builderbob/tvd-code-meanings-20261215/raw/context/geovar/`.

| id | What it is |
| --- | --- |
| `gv-puf-2014-2024` | GV national, state and county file, 2014–2024 (57.9 MB) |
| `gv-dictionary-2014-2024`, `gv-methods-2026-05` | Column definitions and methods paper |
| `gv-dictionary-2007-2013`, `gv-hrr-dictionary-2014-2021` | Evidence that the drug column existed only through 2013 |
| `cms-data-catalog-2026-12-15` | Catalog snapshot showing which GV editions are listed |
| `phys-geo-2014` … `phys-geo-2024` | Physician & Other Practitioners by Geography and Service, one file per year |
| `rbcs-ry26-2026-07-31` | Reused Phase 1 pin. Only code numbers and category labels are read |
| `drug-set-2024` | Reused project file `drugs/drug-set.json` |

The Physician files include a `HCPCS_Desc` column that carries AMA CPT text. The build never reads that column, and only state and national totals are published.

## Rules

- **Population.** Original Medicare beneficiaries (Parts A and B, no MA), all ages, by where they live. Every per-capita figure divides by `original_medicare`. Per-capita values for GV lines match CMS's published values exactly.
- **MA participation.** MA beneficiaries divided by beneficiaries with Parts A and B. This is CMS's published rate, and the build confirms it to within rounding.
- **Part B services.** The sum of the GV lines for outpatient hospital, ASC, E&M, procedures, tests, imaging, DME, outpatient dialysis, FQHC/RHC, ambulance, treatments and other Part B services. Home health (which spans Parts A and B) and the Part A settings are left out. The build confirms that all GV service lines add up exactly to CMS's total.
- **Actual and standardized.** Both are given. Standardized payments remove geographic differences in prices.
- **Region.** The nine counties' counts and dollars are summed, and per-capita figures and the MA rate are recomputed from the sums.
- **Cell values.** `*` (suppressed) and `NA` become null. No target row is suppressed.
- **Carrier figures** are by the rendering provider's state, not the beneficiary's. They include every fee-for-service beneficiary, and CMS drops rows with fewer than 11 beneficiaries. `drugs_payment_per_om_beneficiary_approx` divides by the GV Original Medicare count, so it is only a rough ratio.

## Results (2014 to 2024)

GV treatments, actual dollars per Original Medicare beneficiary:

| Area | 2014 | 2024 | Change | 2024 standardized |
| --- | --- | --- | --- | --- |
| United States | $495 | $1,115 | +125% | $1,115 |
| Pennsylvania | $509 | $1,102 | +117% | $1,101 |
| New Jersey | $680 | $1,413 | +108% | $1,376 |
| Nine-county region | $680 | $1,486 | +118% | $1,466 |
| Delaware | $735 | $1,848 | +152% | $1,830 |
| Bucks | $844 | $1,770 | +110% | $1,755 |
| Montgomery | $734 | $1,660 | +126% | $1,640 |
| Chester | $688 | $1,506 | +119% | $1,487 |
| Gloucester | $733 | $1,467 | +100% | $1,449 |
| Burlington | $664 | $1,397 | +110% | $1,366 |
| Camden | $642 | $1,284 | +100% | $1,263 |
| Mercer | $717 | $1,179 | +64% | $1,151 |
| Philadelphia | $506 | $1,006 | +99% | $995 |

- **Region.** Treatments rose from 13.1% to 18.6% of regional Part B services spending. Regional Part B services per capita rose 53%, from $5,211 to $7,991. The region's 2024 treatments per capita was about a third above the national figure. Delaware, Bucks and Montgomery led. Philadelphia was lowest and below the nation.
- **Hospital outpatient.** Regional hospital outpatient spending per capita (which includes hospital drugs) nearly doubled, from $1,274 to $2,441.
- **Medicare Advantage.** Regional MA participation rose from 30.8% to 48.4%, while the nation rose from 32.1% to 54.8%. Philadelphia reached 64.9% and Mercer 50.8%. Chester stayed lowest at 35.6%. The Original Medicare population shrank 12% in the region and 32% in Philadelphia, so these per-capita figures describe a smaller and changing group.
- **Carrier drug payments.**
  - Pennsylvania rose from $441 million to $1.03 billion (+133%).
  - New Jersey rose from $389 million to $777 million (+100%).
  - The nation rose from $10.1 billion to $29.6 billion (+192%).
  - More than 99% was billed in office settings.
  - In 2024 the six drug-set skin-substitute codes made up 12.4% of national carrier drug payments, 9.4% in New Jersey and 2.4% in Pennsylvania. They were almost nothing in 2022.

## Limits

- The carrier drug series is not consistent across years. CMS changes the `HCPCS_Drug_Ind` flag for skin-substitute Q-codes (Q4100–Q4399):
  - 2022: $1,076M flagged N and $147M flagged Y.
  - 2023: $2,893M Y and $559M N.
  - 2024: $6,476M Y and $1,378M N.

  Some of the 2014–2024 growth in "drug" payments (US +191.5%, PA +132.8%, NJ +99.9%) comes from this flag change and from the skin-substitute surge, not from drugs. In 2024 about 22% of the national total is skin substitutes. To compare years, leave out Q4100–Q4399 or use the per-code drug-set figures.
- No county-level Part B drug figure exists for 2014 or later. GV treatments is a broader proxy, and carrier drug data stops at the state level.
- Hospital outpatient drugs, where much of the Phase 2 price comparison sits, cannot be separated from other GV outpatient spending.
- Only the all-ages rows are used. GV also has under-65 and 65-and-over rows, but only for the nation and states.
- GV figures cover Original Medicare only. With MA near half of enrollment, they leave out MA spending entirely.
- Carrier and GV figures cover different populations and geographies (provider location versus residence). Do not divide one by the other except as a rough ratio.
- The 2007–2013 GV county file could not be found. It is not in the data.cms.gov catalog, and the Internet Archive was offline when checked on 2026-12-15.
