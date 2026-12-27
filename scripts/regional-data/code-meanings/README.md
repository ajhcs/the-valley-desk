# Code meanings

This folder records what the billing codes in the Commons hospital price files mean. Every code a hospital reports gets exactly one outcome, and listed codes carry their published meaning. That meaning is a HCPCS Level II descriptor, an RBCS procedure category, an MS-DRG title and weight, or an FDA product with its RxNorm ingredients. ASP crosswalk edges link drug codes to NDCs, together with Medicare Part B payment limits.

Phase 1 of the code meaning layer (December 15, 2026) pinned the vocabularies, validated the codes and published their meanings. Phase 2 compares hospital drug prices with Medicare's payment limit for the 50 Part B drugs with the most 2024 Medicare spending. It is described in [Phase 2](#phase-2-drug-prices-against-medicares-payment) below.

## Files

| File | Contents |
| --- | --- |
| `sources.json` | The 35 pinned archives (34 vocabularies plus Part B Spending by Drug for 2024): URL, effective period, byte count, SHA-256, licence basis and notice |
| `price-files.json` | The 77 filings read for drug ratios (indexed price files; 75 on December 15) from the live Commons API on December 15, 2026, with each hospital-reported update date |
| `out/codes.jsonl` | One row per listed code observed (CPT, HCPCS, MS-DRG, NDC): file count, outcomes and meaning. `occurrence_rows` adds the rows of each occurrence. It double-counts a record that lists the same code under two systems (718 records in this build) |
| `out/edges.jsonl` | ASP NDC–HCPCS crosswalk pairs touching an observed code, with HCPCS dosage, package size and quantity, and billing units by quarter |
| `out/rbcs.json`, `out/rxnorm.json`, `out/fda-products.jsonl` | Lookup tables for the RBCS ids, RxNorm concepts and FDA products cited by codes |
| `out/summary.json` | Inputs, outcome totals by system and by file, and NDC shapes |

## Outcomes

Each occurrence is one file, one reported code system and one code exactly as reported. It gets exactly one outcome. The totals close for occurrences and for rows, and both `build.py` and `test_outputs.py` check this.

| Outcome | Meaning |
| --- | --- |
| `valid` | In a pinned public list and in effect on the file's reported update date |
| `not_in_effect` | In a pinned list, but retired or not yet added on that date |
| `unlisted` | Well formed, but absent from every pinned list |
| `ambiguous` | An NDC with more than one listed reading |
| `malformed` | Does not fit its system's format, such as `99213-25` or `J1100JW` |
| `unverifiable` | Well formed, but its system has no public list here: revenue codes, APR-DRG, APC, HIPPS, CMG, CDT, ICD, unspecified DRG |
| `local` | Chargemaster and other hospital-local codes |
| `unknown_system` | No reported system, or one not named in the price file template |

Files that report no update date are checked against any date from January 1, 2025 to December 15, 2026.

## Rules

- **CPT and HCPCS.** The code's shape decides its list, not the system label the hospital used.
  - A letter A–V followed by four digits is Level II. A dated file is judged by the quarterly HCPCS file in force on its date, using that file's added and termination dates (the termination date is the last day of use). An undated file is judged by any quarter in the window. Nine quarterly files are pinned, January 2025 to January 2027.
  - Four digits followed by a digit, A, F, M, T or U is CPT. Anesthesia codes that lost their leading zeros (`100`) and lettered codes that lost one (`202U`) are zero-filled to five characters. A CPT code is checked against RBCS add and end dates, and also counts as listed for each quarter in which an ASP file includes it. RBCS has no codes added after 2025 and no Category II codes, so a CPT code missing from both lists is `unverifiable`, not `unlisted`.
  - D codes are dental (CDT) and are `unverifiable`.
- **NDC.**
  - A hyphenated 10-digit code (4-4-2, 5-3-2 or 5-4-1) is padded to 5-4-2.
  - An 11-digit code is used as it stands.
  - A bare 10-digit code has three possible readings. It resolves only when exactly one of them appears in the FDA directory (current or excluded), RxNorm or an ASP crosswalk.
  - A bare 7–9 digit code is treated as a number that lost its leading zeros. It resolves only through its zero-filled 11-digit reading. If only another reading is listed, the code is `ambiguous`. Review found that such hits matched procedure charge codes to unrelated homeopathic packages.
- **MS-DRG.**
  - Prefixes and leading zeros are removed, and the code is compared with the Table 5 version in effect on the file's date: v42 for FY2025, v43 for FY2026 and v44 for FY2027.
  - A code that appears only in other versions (back to v35, read from `../hospital-payers/cms-ms-drg-weights.csv`, whose hash is recorded in `summary.json`) is `not_in_effect`. Codes retired before v35, such as 984–986, are `unlisted`.
- **Revenue codes** are zero-padded to four digits.

## Licences

The rule on licensed text is checked by `test_outputs.py`. Descriptors appear only for HCPCS Level II codes A–V. Where a code has no public descriptor, readers see the code with our own category label.

| Excluded text | Owner |
| --- | --- |
| CPT descriptors | AMA |
| CDT descriptors | ADA |
| Revenue code descriptors | AHA/NUBC |
| APR-DRG titles | Solventum |

The ASP files' short descriptions are never read, because some of them are CPT text. RxNorm data comes from the Current Prescribable Content release, which needs no licence. Any page that shows it must carry the NLM notice in `sources.json`. FDA data must say that a listing in the NDC Directory does not mean FDA approval.

## Rebuild

Download the archives at the paths in `sources.json` into a private RAW folder. Then run, in this folder:

```sh
python3 -B pin.py RAW --check
python3 -B observe.py ARCHIVE/hospital-prices/v1 RUN/observe.jsonl.gz
python3 -B build.py RAW RUN/observe.jsonl.gz RUN/outcomes.jsonl.gz
python3 -B build.py RAW RUN/observe.jsonl.gz RUN/outcomes-2.jsonl.gz --check
python3 -B -m unittest test_normalize test_outputs
```

`observe.py` reads the private full-price archive described in `../hospital-full-prices/README.md` and checks each file's row count against its metadata. A repeat run must reproduce the occurrence file and every output byte for byte. The per-occurrence outcome list stays private.

## Results, December 15, 2026

The build read all 75 indexed files: 1,788,659 occurrences across 82,687,452 code postings. Its outputs list 76,570 distinct codes (70,836 before December 16, when the systems below the first table were added). The seven files the first archive lacked (five Virtua hospitals, Wills Eye and Belmont) were fetched on December 15–16, 2026. Their bytes match the Commons hashes, and they are archived in a second private root that `observe.py` and `extract_drugs.py` read with `--extra-archive` (see `context/hospital_prices/`).

| System | Occurrences | Valid | Not in effect | Unlisted | Unverifiable | Malformed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPT | 299,161 | 94.4% | 2.2% | — | 3.1% | 0.3% |
| HCPCS | 160,957 | 91.5% | 4.0% | 0.1% | 4.0% (mostly CDT) | 0.3% |
| MS-DRG | 46,978 | 95.8% | 3.2% | 1.0% | — | — |
| NDC | 394,932 | 81.6% | — | 17.0% | — | 1.4%, plus 111 ambiguous |

Added December 16, 2026 from modules in `vocab_extra/` (each with its own pins, tests and write-up). Every reported system except local chargemaster codes is now checked or labelled:

| System | Occurrences | Valid | Not in effect | Unlisted | Unverifiable | Malformed | Checked against |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| APR-DRG | 56,537 | 98.4% | 1.5% | 0.1% | — | — | Pennsylvania DHS v41–v43 weight tables; our own labels, no Solventum text |
| APC | 14,069 | 96.0% | — | — | 3.8% | 0.2% | CMS OPPS Pricer 2025–2026 rate tables; no titles (Addendum A is behind the AMA page) |
| RC | 7,243 | — | — | — | 99.8% | 0.2% | No public list; our own group labels, no NUBC text |
| TRIS-DRG | 3,350 | — | — | — | 100% | — | TRICARE CY2025 table (titles labelled CY2025; CY2026 sits behind a CPT agreement page) |
| ICD | 2,024 | 95.4% | 4.6% | — | — | — | CMS ICD-10-CM and PCS releases FY2016–FY2027 |
| DRG | 507 | 94.5% | 2.0% | 0.2% | 0.8% | 2.6% | Routed: IRF HIPPS codes to the IRF tables, numbers to MS-DRG; 17 pinned per-file overrides (below) |
| HIPPS, CMG | 770 | 100% | — | — | — | — | CMS HIPPS master list and IRF CMG tables FY2025–FY2027 |
| CDT | 113 | — | — | — | 100% | — | No public list; our own range labels, no ADA text |

`Not in effect` is a finding in its own right: hospitals still list codes that were retired, such as CPT 37220–37235 after December 31, 2025. Of the 38,122 valid NDCs, 31,391 have RxNorm ingredients and 4,944 map to a HCPCS code through an ASP crosswalk. Of the 1,244 J-codes observed, 813 have at least one quarterly payment limit.

An independent review on December 15 checked samples against the source files. It confirmed four defects, all fixed in this build:
- CPT codes missing from RBCS were wrongly treated as unlisted.
- Short NDCs were matched to unrelated packages.
- HCPCS validity used only the newest file.
- Row counts were mislabelled.

**Known limits:**
- RBCS lags new CPT codes, so codes added from 2026 onward are `unverifiable`.
- Many `unlisted` NDCs are probably discontinued packages that have dropped out of current FDA and RxNorm lists.
- Undated files are judged across the whole window, so a code retired during it still counts as valid for them.
- APC titles need OPPS Addendum A or B, which CMS serves only through the AMA licence page. Validity comes from the Pricer's rate tables, which leave out APCs priced above about $500,000, so an APC missing from them is `unverifiable`, not `unlisted`.
- Some codes under plain "DRG" are not DRGs. Two psychiatric hospitals list per-diem room and board as DRG 114 and 124; these are read as revenue codes 0114 and 0124. Lawrence Rehabilitation lists 13 supply items under DRG numbers; these are `malformed`. The 17 overrides are pinned by file and code, with evidence, in `vocab_extra/cms_groupers.md`.
- 32 valid ICD-10-CM occurrences (12 codes) are header codes that cannot be billed on the file's date; `valid_not_billable` counts them.
- Revenue codes and CDT have no public list, so they stay `unverifiable` with our own labels.

## Phase 2: drug prices against Medicare's payment

### Drug set

`drugs/drug-set.json` holds the 113 HCPCS codes with the most Medicare Part B spending in 2024, from CMS Part B Spending by Drug (released June 2, 2026). Together they cover 86.8% of 2024 Part B drug spending; the 95 with a 2026 ASP limit cover 75.2%. The first build (December 15) used the top 50, 68.3%. The ranking is mechanical (`drug_set.py`). The file's `HCPCS_Desc` column is not read, because CPT rows carry AMA text. Only the brand and generic names are kept. For the 18 skin-substitute Q-codes, CMS fills the brand column with the public Level II description. CMS marks some names with a trailing asterisk; the D1 loader serves the name without it and keeps a `cms_asterisk` flag.

Two ranked codes were retired before the price files' window:
- J2796 (romiplostim 10 mcg) was replaced by J2802 (1 mcg) on January 1, 2025.
- J1300 (eculizumab 10 mg) was replaced by J1299 (2 mg) on April 1, 2025.

Each drug lists its `billing_codes`. `drug_set.py` checks every replacement against the pinned HCPCS file: the new code must start the day after the old one ends, and its descriptor must name the same generic drug. Each amount is priced against the code in force in its file's quarter.

### Lines

`extract_drugs.py` reads every archived row that reports a billing code of exactly one drug-set drug under CPT or HCPCS. It also reads rows that give only an NDC, when the ASP crosswalk ties that NDC to the billing codes of exactly one drug. A row whose NDC belongs to a different code is set aside as `ndc_names_other_code`. The check uses the package or, failing that, other packages of the same labeler and product. For example, it catches plain octreotide coded as the depot product J2353. `drug_lines.py` reads tall CSV, wide CSV and JSON rows into one shape: codes, setting, drug quantity and type, and every dollar amount with its payer, plan and methodology. The extracted lines stay private.

### Ratio

A ratio is the amount per HCPCS billing unit divided by Medicare's Part B payment limit for that unit. The limit comes from the quarter in force on the file's reported update date; undated files use the quarter in force on December 15, 2026. A code with no limit in that quarter gets no ratio. Earlier limits are never carried forward.
- For most drugs the limit is 106% of ASP.
- The source files mark an AWP (average wholesale price) basis in the Vaccine AWP% or Blood AWP% field. We label both `limit_basis: awp` and use the published payment limit for that quarter. The basis alone does not identify the product or the percentage.

A ratio of 1.0 is the published Medicare limit. A posted rate cannot establish a payment. For ASP-based limits, 0.94 is ASP itself, and 0.73 is ASP minus 22.5%, Medicare's 2018–2022 rate for drugs bought through 340B. These reference lines are in `summary.json`.

Converting an amount to billing units is the hard part. Hospitals state a drug quantity, but they use it in different ways, sometimes within one row. For example, Penn Medicine lists carfilzomib 60 mg at $13,626 gross for the vial, while its fee-schedule rates on the same row ($60.29) are per milligram. Temple lists a 100-unit Botox vial as "1 UN" at the vial price. So each amount chooses its own divisor:

1. Candidates are:
   - one billing unit;
   - the stated quantity, where it converts exactly:
     - milligrams, grams or units;
     - millilitres times the FDA strength of a single-ingredient NDC;
     - "each" times the NDC item size, but only when the NDC item and package hold the same quantity. A kit such as "2 × 200 mg" is left unread.
     - Vaccines are billed per dose, so their stated volume is one dose.
   - the billing units in one NDC item; and
   - the billing units in one NDC package.

   Candidates with the same number of billing units count once.
2. A per-file test narrows the candidates for charge-based amounts: gross, cash and percent-of-charges rates. Within each drug, the test measures whether price rises with the stated quantity (log–log slope at least 0.8: `stated`) or stays flat (at most 0.2: `per_unit`). The test never looks at Medicare's price. A `per_unit` file keeps only the one-unit reading. A `stated` file drops a reading that is only one unit, because a whole vial with no stated quantity must not be read as one milligram. Each file's result is in `drugs/conventions.json`.
3. The amount uses the only remaining candidate whose ratio falls in the band: 0.8–40 for gross charges, 0.25–40 otherwise. In a `stated` file, a tie goes to the stated quantity.
4. Otherwise the amount has no ratio and keeps a named reason.

Ratios outside the band cannot be observed, so the published figures describe what lies inside it. The band only chooses a divisor. An independent check is that plans named as Medicare Advantage, which usually pay ASP plus 6%, cluster at 1.00–1.13 even though nothing pulls them there.

The filed payer and plan names supply the first classification. Then the [reviewed names](context/enrollment/README.md) correct that reading. A name does not establish which insurer covers a given person.

- `self_pay`, `supplement` and `military` are checked first. Together these form `self_pay_supplemental`, excluded from negotiated medians. They include charity, unadjusted charges, Medigap, TRICARE, CHAMPUS, the US Family Health Plan, the World Trade Center Health Program and the VA’s own programs. VA CCN and VACCN qualify. VA on its own can mean Virginia.
- `medicare` includes Medicare plans and dual-eligible coverage. `medicaid` includes named Medicaid plans and programs.
- `other` maps to `commercial_other`. This group combines commercial rates with other arrangements such as auto insurance, specialty networks and embassy sponsorship.
- `unknown` means the coverage type could not be established. In a named file, these rates count in the pooled negotiated median only. Where a file allows only a grouped lookup, the commercial and other group also includes rows without a stated type. A grouped row can represent many amounts.

Each median across rate rows weights each row once. A named row is the median of one filed payer and plan. A grouped row is the median for one group. The number of rows is neither a count of individual prices nor a count of enrolled people.

The band in step 3 depends on the amount kind: gross charges 0.8–40, every other amount 0.25–40. `summary.json` states both under `bands` (`band` keeps the default). Charts draw every kind on one 0.25–40 axis.

### Files

| File | Contents |
| --- | --- |
| `drugs/drug-set.json` | The 647 drugs (the 113-drug panel plus 534 added; see `expansion/README.md`), their 2024 spending and cumulative share |
| `drugs/conventions.json` | The per-file slope test: slope, drugs tested, points and decision; `manual_check` ('checked by hand') on 26 files |
| `drugs/shared-drugs.json` | Per plan group and drug, how many price files and publishers have a negotiated rate, with a file bit mask |
| `plan-group-corrections.json` | The payer map's reviewed plan-type corrections applied by `drug_prices.plan_type` (names the map cannot place are `unknown`) |
| `drugs/hospital-drug-ratios.jsonl` | One row per file, drug, amount kind, payer and plan: plan type and plan group (negotiated rows), amount count and the median, lowest and highest ratio |
| `drugs/summary.json` | Inputs, rule constants, bands by amount kind, plan groups, reference lines, counts by basis, method and reason, and regional medians per drug. Each publisher counts once (the median of its files) |

### Rebuild

```sh
python3 -B drug_set.py RAW --check
python3 -B extract_drugs.py RAW ARCHIVE/hospital-prices/v1 RUN/drugs.jsonl.gz
python3 -B drug_prices.py RAW RUN/drugs.jsonl.gz RUN/drug-prices.jsonl.gz
python3 -B drug_prices.py RAW RUN/drugs.jsonl.gz RUN/drug-prices-2.jsonl.gz --check
python3 -B -m unittest test_drugs
```

### Results, December 16, 2026 (113 drugs)

The drug set grew from 50 to 113 drugs: those with the most 2024 Part B spending, 86.8% of it. The 113 drugs with an ASP limit in 2026 cover 75.2% of Part B drug spending. The other 18 are skin substitutes, which have had no ASP limit since October 2025, so they have no ratio.

58 of the 75 files carry drug-set rows: 229,625 lines and 1,068,224 dollar amounts.
- 909,420 amounts (85.1%) have a ratio: 868,727 with only one candidate in the band, and 40,693 chosen by the file test.
- The rest keep a reason:

  | Reason | Amounts |
  | --- | ---: |
  | No candidate in the band | 61,317 |
  | Several candidates in the band | 52,876 |
  | File test excludes every reading | 26,951 |
  | No limit in the quarter | 14,167 |
  | NDC names another product's route (subcutaneous Actemra or Simponi under the IV code) | 2,888 |
  | NDC names another code | 605 |

- The file test found 21 files pricing the stated quantity, 4 pricing one billing unit, 9 mixed and 26 untested. Two Inspira files state quantities in billing units rather than milligrams (`me_is_units` in `drugs/conventions.json`), shown by their NDC package counts.

95 of the 113 drugs have ratios. Regional medians across them (each publisher counted once per drug):

| Amount | Median of drug medians | Range |
| --- | ---: | --- |
| Gross charge | 4.83 | 2.22–19.28 |
| Discounted cash | 3.88 | 0.72–13.11 |
| Negotiated, Medicare plans | 1.04 | 0.99–1.27 |
| Negotiated, Medicaid plans | 1.00 | 0.88–3.71 |
| Negotiated, other plans (mostly commercial) | 1.20 | 0.89–2.73 |

Self-pay, charity and unadjusted-charge lines, Medigap lines and military plans (TRICARE, CHAMPUS, the US Family Health Plan and the VA's community care networks) are split out of "other" by name. Together they form the plan group `self_pay_supplemental`, which is never part of a negotiated median: the regional `negotiated` figure in `summary.json` pools commercial and other, Medicare and Medicaid plans only, and the group keeps its own `negotiated_self_pay`, `negotiated_supplement` and `negotiated_military` keys. Military plans sit at Medicare's level (median of drug medians 1.00); self-pay (3.75) and Medigap (3.75) lines repeat charges (Doylestown lists its gross charge for SELF-PAY, MEDIGAP and TRICARE) and are not plan rates. Across the 58 files with drug rows, 3,997 negotiated rows fall in the group (3,661 military, 252 self-pay, 84 Medigap).

Commercial and other plans pay most above Medicare for infliximab (2.73×), protein-bound paclitaxel (2.09×), the bevacizumab biosimilar Mvasi (2.05×), ranibizumab (2.02×) and the ranibizumab biosimilar Cimerli (1.92×). The highest gross markups are infliximab (19.3×), ranibizumab (17.8×) and golimumab (17.2×).

Ranibizumab (Lucentis) and protein-bound paclitaxel read high partly because their Medicare limits fell fast: Lucentis from $124 to $26 per 0.1 mg between January 2025 and October 2026, and paclitaxel by 74% as generics arrived. Contracted rates lag such drops, so those ratios measure the lag as much as the markup.

**Vetting and audit, December 16.** Five agents checked each new drug against the pinned HCPCS, ASP, crosswalk and FDA files. Their fixes are in this build:
- A row that names a specific code outside the set (J0882 darbepoetin for dialysis, C9257 intravitreal bevacizumab) is no longer matched to a set drug through its NDC; unclassified codes such as J3490 still are.
- A powder's FDA strength is per reconstituted volume, so it no longer converts a stated vial volume (Benlysta).
- Tablets count by their strength (Envarsus: one 1 mg tablet is 4 units), and a charge for a tablet is never read as one 0.25 mg unit.
- A leuprolide dose smaller than the smallest kit (7.5 mg) is not a dose.
- Crosswalk billing units below one (alpha-1 proteinase inhibitor, 0.1) are not offered as an item.
- "Up to … cells" CAR-T dosages read as one dose.
- An NDC missing from the FDA package list takes its product's strength when every listed package of that product agrees.
- 'UN' on a code dosed by mass counts items, as 'EA' does (Cooper's 0.23 or 2.0 vials).
- A stated volume whose FDA strength misses the package's billing units by under 2% takes the package count (Tezspire 210 mg stated as 1.91 mL).

Two independent audits recomputed sampled ratios from the archive rows and the raw CMS files. On the first (354 amounts from the new drugs), the final build matches 346 of the 351 the auditors could settle, withholds 3 and gets 2 wrong. On a fresh second sample (180 amounts across all drugs, half from lines the new rules touch), 179 matched. Every payment limit and quarter in both samples matched the CMS files.

**Known limits:**
- Ratios outside the band cannot be observed. The band chooses between per-unit and per-package readings of each amount; a payer whose rate is far from ASP could be misread.
- Some labels in the files are wrong in ways the rows cannot show: a Penn plan's flat per-unit fee labelled "percent of total billed charges", a desensitisation dilution (the description, which the extract does not keep, would show it), and Capital Health Lupron lines priced per 7.5 mg unit with a 22.5 mg kit's NDC.
- Plan types come from names, not a roster.
- Penn Medicine Princeton Medical Center is in Middlesex County, outside the nine. Its ratio rows and page stay, but no regional median, count or county figure includes it (`OUTSIDE_REGION` in `drug_prices.py`).
- `amounts_by_drug` in the summary counts each drug's gross, cash and negotiated amounts in the nine counties: how many were compared, and why each other one was left out.
- Several listing ids are copies of one hospital's file (Kennedy ×3, Jefferson Northeast ×3, Capital ×2). The regional medians count each publisher once, but `hospital-drug-ratios.jsonl` lists each copy.
- Abington's 750 drug rows label their J-codes as `CDM` and are not read.
- Romiplostim rows coded with the retired J2796 (10 mcg) are priced against J2802 (1 mcg). The ratio is right, but they are grouped under J2796.

### Results, December 15, 2026 (first 50 drugs)

The first build covered the 50 drugs with the most Part B spending (68.3%). An independent review that day checked 50 sampled amounts from 15 publishers against the archive rows and the raw CMS and FDA files: 40 of the 41 sampled ratios used the right divisor, and every limit matched. It confirmed seven defects, all fixed: limits carried forward from older quarters, missing successor codes for J2796 and J1300, whole-vial charges read as one unit, kits counted as one item, vaccine volumes treated as doses, misclassified plan types, and plain octreotide read as the depot product.

## Context: the public sources around the prices

`context/` holds eight folders that eight agents built in parallel on December 15–16, 2026. Each folder has its own sources, build, tests and README. An independent audit checked each against its raw files; the fixes it asked for are applied. See [context/README.md](context/README.md).

## Serving from D1

The outputs above load into the Commons database `valley-desk-data` (`migrations-data/0009_code_meanings.sql`). The Worker serves them read-only at `/api/data/v1/code-meanings`, `/codes`, `/drug-prices` and `/code-context`.

| Route | What it returns | Rows read in production, December 16, 2026 |
| --- | --- | --- |
| `/codes/{system}/{code}` | one code's meaning, validity, crosswalk and payment limits | 1 |
| `/codes?system=&prefix=&after=&size=` | a page of codes in key order (at most 100) | page size + 1 |
| `/drug-prices` | the 113 drugs and their regional medians | 113 |
| `/drug-prices/{drug}` | that drug at each hospital, rolled up by kind and plan type | hospitals + 1 (at most 55) |
| `/drug-prices?file=` | every drug in one price file | drugs + 1 (at most 45) |
| `/drug-prices/{drug}/{file}` | the payer lines behind one hospital's figures | lines + 1 (at most 102) |
| `/code-context?section=&collection=&key=` | a context section, a page of a collection, or one item | 1, or page size + 1 |

Each response also reads the one `code_meaning_release` row. Its revision is the edge-cache version, so a cached response costs that one row. Nothing is aggregated at request time: `ops/code_meanings_d1.py` precomputes every row, and each table is keyed by the page that reads it. The drug-by-file list names its index (`INDEXED BY`), because without statistics the planner may walk the whole generation instead. Code listings give the planner a single lower bound, because with two bounds D1 can seek on the weaker one: a prefix page once read 4,806 rows for 51.

### Loading

Use the [audited native price pipeline](native/README.md) for new price builds. It reads the same committed inputs, uses Polars for file summaries, computes county medians in Rust and checks them in R before staging any SQL. The standard-library Python implementation remains available for independent reproduction and older overlays. Both paths use the same D1 schema and filing guards.

1. Use the Commons migrations through 0017 or later. Record the active generation and revision from `code_meaning_release`, the sealed `code_price_link_release`, the serving Worker and a D1 recovery bookmark. Keep the ingestion lock during the change.
2. Stage an unused, higher generation in an empty folder with `python3 -B ops/code_meanings_d1.py OUT --price-engine native-audit --generation N --loaded YYYY-MM-DD --expect-active PREVIOUS REVISION`. The last two values identify the current glossary. Omit the expected anchor only for a fresh database without a sealed price index.
3. Compare the resulting revision, systems and all posting keys against the compiled filing manifest. Use the [exhaustive index checks](../../filing-index/README.md) on a private copy of the proposed database. For a changed glossary review the new manifest in `scripts/filing-index/release.json` with the Worker, then stage again. Require `filing_manifest_matched` for deployment with live price links. The glossary can change while the compressed index stays byte-identical.
4. Confirm the new generation is empty. Apply the numbered insert files once, in order. A file aborts on a changed anchor, active target or duplicate key. After an ambiguous result, compare the staged rows with the receipt before resuming. Keep prior generations intact.
5. Verify the staged rows, links, active source identities and checked object bytes. Coordinate `flip.sql` with the matching Worker. The guarded switch requires the original anchor, record counts, the sealed pair and complete key coverage. A mismatched pair makes the comparison unavailable. Verify both public filing endpoints and the active revision. Restore the validation nonce with a fresh value only after the checks in the filing runbook.
6. Rebuild unified search from the same inputs and check its code names and dataset coverage. Keep the previous Worker, data and receipts for recovery. An optional later `prune.sql` removes older generations only while the exact new release is selected.

Run `python3 -B -m unittest discover -s ops -p 'test_regional_*.py'` and `npm run test:price-readers` to check publication, release guards and reader query plans.

First load: generation 1 on December 16, 2026, revision `071432f0…`. It has 149,144 rows: 70,836 codes, 50 drugs, 1,911 drug–hospital rollups, 68,899 payer lines and 7,448 context items. Bookmark taken beforehand: `00000156-00000000-00005142-a579d4eeb89b34f0f2d8ee99afaf212b`.

## Links from billing codes to published prices

`price_links.py` joins the reviewed price catalogue to the price-file code indexes. It checks the pinned baseline scan against the existing glossary, scans new or changed indexed filings, and verifies each raw token against its file’s published exact-code index. A link is evidence of a file-level occurrence. A file can serve multiple locations, and the price reader searches the reported token across systems. The generated files contain no native hospital files, local charge labels, lookup-only indexes, or restricted descriptors.

The builder takes the pinned vocabulary archive folder, a previous `observe.py` output with its receipt, the full-field and facts-only `hospital-prices/v1` projection directories, and a fresh private output directory. The scan inventory must match the glossary snapshot. The full projection uses the group-index catalogue pin unless an operator supplies a reviewed SHA-256 via `--full-catalog-sha256`. The facts catalogue must match `facts-release.json`.

```bash
python3 -B scripts/regional-data/code-meanings/price_links.py RAW OBSERVE.jsonl.gz FIELDS FACTS PROJECTION
python3 -B ops/code_price_links.py stage PROJECTION LOAD --generation N --expected-active PREVIOUS --loaded YYYY-MM-DD
```

Migration `migrations-data/0015_code_price_links.sql` creates the independent link generation. Apply `0016_seal_code_price_links.sql` to protect sealed data before staging. Use `0` for `PREVIOUS` on the first release. Keep the production ingestion lock and verified database rollback point for a live change. Apply `prepare.sql`, each numbered `staging/*.sql`, and `seal.sql` through the transactional inline D1 query path, with every file passed as its own command. Each statement bundle is below 90,000 bytes. The currently served generation remains selected. A generation number belongs to one fixed manifest. A staging batch can be replayed while that manifest is open. Sealing verifies totals and freezes the candidate’s rows.

Run every `LOAD/readback/*.sql` as a D1 read and capture its JSON result as the matching `RESPONSES/NAME.json`. The verifier checks candidate state, exact sorted row content for every range, and that the previous generation stayed selected. It emits `LOAD/activate.sql` only after full D1 readback. For SQLite rehearsal use `--sqlite`, which emits `activate.local.sql` and a separate local receipt.

```bash
python3 -B ops/code_price_links.py verify LOAD --responses RESPONSES
```

Apply `activate.sql` as one inline command and read back `generation`, `revision` and `loaded` from `code_price_link_release` where `id=1`. The activation and rollback commands require an exact preceding generation. Keep the previous sealed generation for rollback. On a first release, `rollback.sql` clears the active pointer. On a later release, it restores the previous pointer. Both operations retain all staged rows. The price records and current active source state determine which links readers see. On a file withdrawal or digest change, stale postings stop returning links without waiting for a new crosswalk.

### Additional NDCs from the indexed filings

The 75-file vocabulary remains the original audit. The sealed 77-file index also uses 456 National Drug Codes in `filing-ndc.json`. The reviewed supplement adds 248 FDA records and 39 RxNorm references. The drug panel, prices and Medicare limits must match the same expansion receipt. Both publishers read the NDC supplement through `ops/filing_vocabulary.py`. The glossary serves all 456 codes. Search adds the 429 with public names. The other 27 remain unlisted.

To regenerate the supplement, first reproduce the sealed posting revision from the reviewed projection. Then run the exporter against its `new-meanings.jsonl`, `new-meaning-refs.json`, postings and receipt.

```bash
python3 -B ops/code_price_ndc.py PROJECTION SUPPLEMENT --generation N --expected-active PREVIOUS
```

Compare `SUPPLEMENT/filing-ndc.json` with the committed copy. Review source digests, all added entries and both reference sets before updating the digest in `ops/filing_vocabulary.py`. Stage the full glossary from the repository. A second stage using `--overlay SUPPLEMENT/overlay` must produce the same revision. The exporter’s separate delta SQL is for isolated candidate checks only.
