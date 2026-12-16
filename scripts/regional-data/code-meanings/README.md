# Code meanings

This folder records what the billing codes in the Commons hospital price files mean. Every code a hospital reports gets exactly one outcome, and listed codes carry their published meaning. That meaning is a HCPCS Level II descriptor, an RBCS procedure category, an MS-DRG title and weight, or an FDA product with its RxNorm ingredients. ASP crosswalk edges link drug codes to NDCs, together with Medicare Part B payment limits.

Phase 1 of the code meaning layer (December 15, 2026) pinned the vocabularies, validated the codes and published their meanings. Phase 2 compares hospital drug prices with Medicare's payment limit for the 50 Part B drugs with the most 2024 Medicare spending. It is described in [Phase 2](#phase-2-drug-prices-against-medicares-payment) below.

## Files

| File | Contents |
| --- | --- |
| `sources.json` | The 35 pinned archives (34 vocabularies plus Part B Spending by Drug for 2024): URL, effective period, byte count, SHA-256, licence basis and notice |
| `price-files.json` | The 75 indexed price files from the live Commons API on December 15, 2026, with each hospital-reported update date |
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

The build read all 75 indexed files: 1,788,659 occurrences across 82,687,452 code postings. Its outputs list 70,836 distinct codes. The seven files the first archive lacked (five Virtua hospitals, Wills Eye and Belmont) were fetched on December 15–16, 2026. Their bytes match the Commons hashes, and they are archived in a second private root that `observe.py` and `extract_drugs.py` read with `--extra-archive` (see `context/hospital_prices/`).

| System | Occurrences | Valid | Not in effect | Unlisted | Unverifiable | Malformed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPT | 299,161 | 94.4% | 2.2% | — | 3.1% | 0.3% |
| HCPCS | 160,957 | 91.5% | 4.0% | 0.1% | 4.0% (mostly CDT) | 0.3% |
| MS-DRG | 46,978 | 95.8% | 3.2% | 1.0% | — | — |
| NDC | 394,932 | 81.6% | — | 17.0% | — | 1.4%, plus 111 ambiguous |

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
- APC needs OPPS Addendum A or B, which CMS serves only through the AMA licence page. It is not pinned here.
- ICD-10 files are not pinned yet. There are 2,024 ICD occurrences.

## Phase 2: drug prices against Medicare's payment

### Drug set

`drugs/drug-set.json` holds the 50 HCPCS codes with the most Medicare Part B spending in 2024, from CMS Part B Spending by Drug (released June 2, 2026). Together they cover 68.3% of 2024 Part B drug spending. The ranking is mechanical (`drug_set.py`). The file's `HCPCS_Desc` column is not read, because CPT rows carry AMA text. Only the brand and generic names are kept. For the six skin-substitute Q-codes, CMS fills the brand column with the public Level II description.

Two ranked codes were retired before the price files' window:
- J2796 (romiplostim 10 mcg) was replaced by J2802 (1 mcg) on January 1, 2025.
- J1300 (eculizumab 10 mg) was replaced by J1299 (2 mg) on April 1, 2025.

Each drug lists its `billing_codes`. `drug_set.py` checks every replacement against the pinned HCPCS file: the new code must start the day after the old one ends, and its descriptor must name the same generic drug. Each amount is priced against the code in force in its file's quarter.

### Lines

`extract_drugs.py` reads every archived row that reports a billing code of exactly one drug-set drug under CPT or HCPCS. It also reads rows that give only an NDC, when the ASP crosswalk ties that NDC to the billing codes of exactly one drug. A row whose NDC belongs to a different code is set aside as `ndc_names_other_code`. The check uses the package or, failing that, other packages of the same labeler and product. For example, it catches plain octreotide coded as the depot product J2353. `drug_lines.py` reads tall CSV, wide CSV and JSON rows into one shape: codes, setting, drug quantity and type, and every dollar amount with its payer, plan and methodology. The extracted lines stay private.

### Ratio

A ratio is the amount per HCPCS billing unit divided by Medicare's Part B payment limit for that unit. The limit comes from the quarter in force on the file's reported update date; undated files use the quarter in force on December 15, 2026. A code with no limit in that quarter gets no ratio. Earlier limits are never carried forward.
- For most drugs the limit is 106% of ASP.
- For the five vaccines it is 95% of AWP, marked `limit_basis: awp`.

Read 1.0 as "what Medicare pays". For ASP-based limits, 0.94 is ASP itself, and 0.73 is ASP minus 22.5%, Medicare's 2018–2022 rate for drugs bought through 340B. These reference lines are in `summary.json`.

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

Negotiated rates are split by plan type using words in the payer and plan names. There is no payer roster behind this split.
- `medicare`: Medicare words, including dual-eligible plans.
- `medicaid`: Medicaid words and the region's Medicaid plan names, such as Keystone First, Horizon NJ Health and community plans.
- `other`: everything else, mostly commercial plans.

### Files

| File | Contents |
| --- | --- |
| `drugs/drug-set.json` | The 50 drugs, their 2024 spending and cumulative share |
| `drugs/conventions.json` | The per-file slope test: slope, drugs tested, points and decision |
| `drugs/hospital-drug-ratios.jsonl` | One row per file, drug, amount kind, payer and plan: amount count and the median, lowest and highest ratio |
| `drugs/summary.json` | Inputs, rule constants, reference lines, counts by basis, method and reason, and regional medians per drug. Each publisher counts once (the median of its files) |

### Rebuild

```sh
python3 -B drug_set.py RAW --check
python3 -B extract_drugs.py RAW ARCHIVE/hospital-prices/v1 RUN/drugs.jsonl.gz
python3 -B drug_prices.py RAW RUN/drugs.jsonl.gz RUN/drug-prices.jsonl.gz
python3 -B drug_prices.py RAW RUN/drugs.jsonl.gz RUN/drug-prices-2.jsonl.gz --check
python3 -B -m unittest test_drugs
```

### Results, December 15, 2026

57 of the 75 files carry drug-set rows: 114,431 lines and 543,164 dollar amounts.
- 449,880 amounts (82.8%) have a ratio: 439,288 with only one candidate in the band, and 10,592 chosen by the file test.
- The five Virtua files add little. They list whole vials with no NDC or usable quantity and no negotiated rates, so only their vaccine prices (170 amounts) can be read per unit.
- The rest keep a reason:

  | Reason | Amounts |
  | --- | ---: |
  | No candidate in the band | 34,177 |
  | Several candidates in the band | 27,258 |
  | File test excludes every reading | 26,018 |
  | No limit in the quarter | 5,756 |
  | NDC names another code | 75 |

- The file test found 19 files pricing the stated quantity, 6 pricing one billing unit, 8 mixed and 25 untested.

44 of the 50 drugs have ratios. The six skin-substitute Q-codes have no ASP limits after October 2025, when CMS moved them off ASP payment, and almost every file is dated 2026.

Regional medians across the 44 drugs (each publisher counted once per drug):

| Amount | Median of drug medians | Range |
| --- | ---: | --- |
| Gross charge | 4.82 | 2.42–21.96 |
| Discounted cash | 3.93 | 0.93–13.11 |
| Negotiated, Medicare plans | 1.04 | 0.98–1.13 |
| Negotiated, Medicaid plans | 1.00 | 0.88–1.24 |
| Negotiated, other plans | 1.18 | 0.89–2.73 |

Commercial and other plans pay most above Medicare for infliximab (2.73×), eculizumab (1.90×), rituximab (1.49×), lanreotide (1.45×) and IVIG (1.40×). The highest gross markups are infliximab (22.0×), certolizumab (20.0×) and golimumab (17.2×).

An independent review on December 15 checked 50 sampled amounts from 15 publishers against the archive rows and the raw CMS and FDA files:
- 40 of the 41 sampled ratios used the right divisor; the 41st had the stale limit below.
- Every limit matched the raw ASP file for its quarter, and every ratio's arithmetic reproduced.
- The extractor's counts matched independent counts in one JSON, one tall CSV and one wide CSV file.

It confirmed seven defects, all fixed in this build:
- Limits were carried forward from older quarters (the Q-codes and J1300).
- The retired J2796 and J1300 had no successor codes.
- Whole-vial charges with no stated quantity were read as one billing unit.
- Kits were counted as one item.
- Vaccine volumes were treated as doses.
- Plan types were misclassified.
- Plain octreotide was read as the depot product.

**Known limits:**
- Ratios outside the band cannot be observed.
- 22 Kindred octreotide amounts still use NDCs that no crosswalk names, so they stay under J2353.
- Plan types come from names, not a roster.
- Several listing ids are copies of one hospital's file (Kennedy ×3, Jefferson Northeast ×3, Capital ×2). The regional medians count each publisher once, but `hospital-drug-ratios.jsonl` lists each copy.
- Abington's 750 drug rows label their J-codes as `CDM` and are not read.

## Context: the public sources around the prices

`context/` holds eight folders that eight agents built in parallel on December 15–16, 2026. Each folder has its own sources, build, tests and README. An independent audit checked each against its raw files; the fixes it asked for are applied. See [context/README.md](context/README.md).

## Serving from D1

The outputs above load into the Commons database `valley-desk-data` (`migrations-data/0009_code_meanings.sql`). The Worker serves them read-only at `/api/data/v1/code-meanings`, `/codes`, `/drug-prices` and `/code-context`.

| Route | What it returns | Rows read in production, December 16, 2026 |
| --- | --- | --- |
| `/codes/{system}/{code}` | one code's meaning, validity, crosswalk and payment limits | 1 |
| `/codes?system=&prefix=&after=&size=` | a page of codes in key order (at most 100) | page size + 1 |
| `/drug-prices` | the 50 drugs and their regional medians | 50 |
| `/drug-prices/{drug}` | that drug at each hospital, rolled up by kind and plan type | hospitals + 1 (at most 55) |
| `/drug-prices?file=` | every drug in one price file | drugs + 1 (at most 45) |
| `/drug-prices/{drug}/{file}` | the payer lines behind one hospital's figures | lines + 1 (at most 102) |
| `/code-context?section=&collection=&key=` | a context section, a page of a collection, or one item | 1, or page size + 1 |

Each response also reads the one `code_meaning_release` row. Its revision is the edge-cache version, so a cached response costs that one row. Nothing is aggregated at request time: `ops/code_meanings_d1.py` precomputes every row, and each table is keyed by the page that reads it. The drug-by-file list names its index (`INDEXED BY`), because without statistics the planner may walk the whole generation instead. Code listings give the planner a single lower bound, because with two bounds D1 can seek on the weaker one: a prefix page once read 4,806 rows for 51.

### Loading

1. Read the served generation: `SELECT generation FROM code_meaning_release` (none before the first load).
2. Stage a new generation into an empty folder: `python3 -B ops/code_meanings_d1.py OUT --generation N` (N = served + 1).
3. Record a `wrangler d1 time-travel info valley-desk-data` bookmark.
4. Apply `OUT/NNN-insert.sql` in order with `wrangler d1 execute valley-desk-data --remote --file`. Each file is idempotent, so a failed file can be rerun.
5. Apply `flip.sql`. It switches the release only if every table holds the staged count for generation N. It reads each new row once to count it.
6. Check that `code_meaning_release` shows generation N and the receipt's revision. Then apply `prune.sql`, which deletes the other generations by key range. It does nothing unless generation N is the one being served.

Until the flip, readers keep the old generation and its cached responses. Tests: `python3 -B -m unittest discover -s ops -p 'test_regional_code_meanings_d1.py'` and `test/data-commons-code-meanings.test.ts`, which fails if any route's statement plans a table scan or a temporary sort.

First load: generation 1 on December 16, 2026, revision `071432f0…`. It has 149,144 rows: 70,836 codes, 50 drugs, 1,911 drug–hospital rollups, 68,899 payer lines and 7,448 context items. Bookmark taken beforehand: `00000156-00000000-00005142-a579d4eeb89b34f0f2d8ee99afaf212b`.
