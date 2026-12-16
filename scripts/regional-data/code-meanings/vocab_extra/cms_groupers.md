# cms_groupers: APC, HIPPS, IRF CMG and TRICARE DRG

`cms_groupers.py` gives a vocabulary to four payment-grouper systems that
phase 1 marked `unverifiable`: **APC**, **HIPPS**, **CMG** and **TRIS-DRG**. It
also tells `build.py` where the plain **DRG** system should go (`route_drg`).
Pins are in `sources-cms_groupers.json`. Downloads sit under
`/workspace/build/builderbob/tvd-code-meanings-20261215/raw/{apc,tricare-drg,irf,hipps}/`.
Standard library only. Tests: `python3 -B -m unittest test_cms_groupers` from
this directory. The pinned-file test class runs only when the raw files are
present.

## Interface

| name | what it does |
|---|---|
| `SYSTEMS` | `{"APC", "HIPPS", "CMG", "TRIS-DRG"}` |
| `ROUTED` | `{"DRG"}`: route these with `route_drg` before classifying |
| `load(raw_root)` | reads the pins and checks each file's byte count and SHA-256 |
| `classify(obj, system, code, day)` | returns `(outcome, key)`. The key is `APC:5012`, `HIPPS:A0101`, `CMG:0101` or `TRIS-DRG:470`, or None when the code is malformed |
| `meaning(obj, key)` | returns the public meaning: rates, weights, lengths of stay, titles and CMS definitions |
| `route_drg(code)` | returns `"CMG"` for an IRF HIPPS code such as `A0101`, `"MS-DRG"` for a one- to three-digit number from 1 to 999, and None otherwise. A four-digit code with a leading zero (`0114`, `0250`) gives None |
| `drg_overrides()` | returns `{(file_id, code as reported): (outcome, key, reason)}` for plain-DRG codes that are not DRGs on the file's own lines (see "Plain-DRG overrides" below). `build.py` applies these before `route_drg` |

## Sources and licence basis

| pin | what is read | licence basis |
|---|---|---|
| `opps-pricer-2026-2` (CMS OPPS Pricer 2026.2 Java source) | `apc-rate-2025.csv` and `apc-rate-2026.csv`: APC number, status indicator, effective date, payment rate and coinsurance | U.S. government work that CMS posts for FOIA and rate transparency, with no licence page in front of it. No HCPCS or CPT data is read |
| `tricare-drg-cy2025` (DHA TRICARE/CHAMPUS DRG Weights and Threshold Summary, CY 2025) | DRG number, title, weight, the raw `*` or `#` from the unlabelled column after the weight (`low_volume_flag`), post-acute and special-pay flags, arithmetic and geometric mean length of stay, short-stay threshold | U.S. government work, linked from the health.mil CY 2025 summary page with no agreement page |
| `irf-cmg-fy2025`, `irf-cmg-fy2026`, `irf-cmg-fy2027` (IRF PPS data files) | the CMG relative weight and length-of-stay table only | U.S. government work |
| `hipps-master-2020-11-19` (CMS HIPPS Code Master List) | each code's effective dates, Medicare payment-through date, setting and CMS definition | U.S. government work. CMS is the code source for HIPPS. The HIPPS page, last modified 2026-02-25, still calls this file the complete list of valid codes |

### Blocked sources, recorded and not used

- **OPPS Addendum A**, every quarter from January 2025 to October 2026, and the
  annual **CY 2026 OPPS addenda** and cost statistics files. CMS links each one
  through its AMA licence page (`license.asp?file=` or `license/ama?file=`).
  Robots rules also disallow query-string URLs. As a result, **APC titles are
  not available**, and the APC meaning gives the number, status indicator and
  rates only.
- **TRICARE DRG weights for CY 2026.** The health.mil download redirects to a
  `CPT-Agreement` page. All four TRIS-DRG files are dated in 2026, so their
  codes remain `unverifiable`. Their meaning shows the CY 2025 entry, labelled
  as CY 2025.
- **I/OCE quarterly data files.** These are behind the AHA licence page.

## Rules

The module docstring gives the full rules. In brief:

- **APC.** The code is read as a four-digit APC: `701` becomes `0701`, as do
  `00701` and `APC 0701`. A code that is listed in the calendar year's Pricer
  table, with an effective date on or before the file's date, is `valid`. A
  code that is listed that year but only from a later date is `not_in_effect`.
  An APC that is not in that year's table is `unverifiable`, never `unlisted`.
  The Pricer table leaves out some APCs for reasons the file does not record:
  9035, for example, is in the 2025 table (at $489,455.96) and not in the 2026
  table, and 9138 is in neither. APCs dropped that year are absent too. Without
  Addendum A these cases cannot be told apart. A file dated after the
  release's last quarter (2026-09-30) is judged by the 2026 table as last
  released.
- **HIPPS.** A code is `valid` when a Master List period covers the date. A
  Medicare payment-through date ends the period. An IRF code (a tier letter
  A–D followed by a CMG) also needs its CMG to be in the IRF table for the
  fiscal year that holds the date. The tier letters are A for no comorbidity
  tier, then B, C and D for tiers 1, 2 and 3. A code that is listed but has no
  covering period is `not_in_effect`. A code that is not on the list is
  `unlisted`.
- **CMG.** Every file in the scan reports tiered codes (`A0101`), so these are
  classified as HIPPS. A bare CMG (`0101`) is checked against the fiscal-year
  table. A bare `9999` is not a CMG: no IRF table lists it, and the only
  Master List code ending in 9999 is `A9999` ("Default Code - used for
  informational-only Managed Care claims", from 4/1/2008, no end date). It is
  classified as `HIPPS:A9999`, so it is `valid` while A9999 is in effect. It
  was `not_in_effect` before, which wrongly said a listed code had lapsed.
- **TRIS-DRG.** The code is read as three digits and checked against the
  calendar year's TRICARE table. A year with no pinned table gives
  `unverifiable`. The column after the weight has no header, and the pinned
  workbook has no legend, footnote or comment for its symbols (one sheet:
  the title row, the header row and 841 DRG rows; column F is blank 692
  times, `*` 138 times and `#` 11 times). The meaning therefore carries the
  raw symbol as `low_volume_flag` (`"*"`, `"#"` or null) with no
  interpretation.
- **DRG.** In the scan these codes are MS-DRG numbers in most files and IRF
  HIPPS codes in one file. `route_drg` separates the two. MS-DRG numbers (one
  to three digits, 1–999) go to the existing MS-DRG check and IRF HIPPS codes
  go to this module as `CMG`. A four-digit code with a leading zero, such as
  `0114` or `0250`, has the revenue-code shape; MS-DRGs have at most three
  digits, so `route_drg` returns None and `build.py` counts it as malformed.
  No plain-DRG code in observe-3 has that shape. Bare three-digit numbers
  that are not DRGs on their lines are handled per file by `drg_overrides()`.

## Outcomes on the 2026-12-15 scan

Source: `observe-3`, which covers 75 files and 1,788,659 occurrences. "Rows"
counts the source records that carry the code. These figures are aggregates
only and include no rows from the scan.

| system | occurrences | valid | not_in_effect | unlisted | unverifiable | malformed | distinct keys |
|---|---:|---:|---:|---:|---:|---:|---:|
| APC | 14,069 | 13,502 | 0 | 0 | 537 | 30 | 997 valid, 97 unverifiable |
| HIPPS | 385 | 385 | 0 | 0 | 0 | 0 | 385 |
| CMG | 385 | 385 | 0 | 0 | 0 | 0 | 385 (as `HIPPS:` keys) |
| TRIS-DRG | 3,350 | 0 | 0 | 0 | 3,350 | 0 | 851 |
| DRG, routed | 507 | 494 | 10 | 3 | 0 | 0 | 479 |

| system | rows: valid | not_in_effect | unlisted | unverifiable | malformed |
|---|---:|---:|---:|---:|---:|
| APC | 141,327 | 0 | 0 | 1,018 | 1,360 |
| HIPPS | 10,010 | 0 | 0 | 0 | 0 |
| CMG | 9,625 | 0 | 0 | 0 | 0 |
| TRIS-DRG | 0 | 0 | 0 | 3,350 | 0 |
| DRG, routed | 8,603 | 467 | 3 | 0 | 0 |

Notes on the counts:

- **APC, unverifiable (537).** 326 occurrences are of APCs that are in the
  2025 table but not the 2026 table: 63 distinct APCs, and 315 of the
  occurrences come from five files of one system that still list CY 2025 drug
  APCs. The other 211 are of APCs in neither table, mostly high-cost gene and
  cell therapies. The 30 malformed codes are `N700`–`N908` labels on
  clinical-lab and similar lines, which are not APC numbers.
- **TRIS-DRG.** Of the 851 distinct codes, 841 are in the CY 2025 table. The
  other 10 (431, 449, 452–455, 459, 460, 523, 524) come from newer or retired
  MS-DRG numbering.
- **DRG.** 385 IRF HIPPS codes are routed to CMG and all are valid. 122
  numbers go to the MS-DRG check, and these counts use `build.py`'s rule
  together with the older v35–v41 table: 109 are valid, 10 are
  `not_in_effect` (retired MS-DRG numbers in two undated files)
  and 3 are unlisted.
- **DRG data quality.** The table above was built before `drg_overrides()`
  existed. The 17 occurrences it lists (next section) are counted there as
  MS-DRG: 15 `valid` (105 rows) and 2 `unlisted` (704 and 721, 2 rows). Once
  `build.py` applies the overrides, "DRG, routed" becomes 479 valid, 10
  not_in_effect, 1 unlisted, 4 unverifiable and 13 malformed occurrences
  (rows: 8,498, 467, 1, 92 and 15).

## Plain-DRG overrides

`drg_overrides()` lists each (file, code) pair below. Each was confirmed in
`runs/observe-3.jsonl.gz` (file, system `DRG`, code, rows) and in the file's
archived rows under
`/workspace/build/builderbob/tvd-hospital-gaps-20261202/prices/hospital-prices/v1/files/<sha256>/rows/`.
No other file in the scan reports DRG 114 or 124. The other three files
with plain-DRG codes were not reviewed line by line.

| file | publisher | code | occurrences | rows | outcome, key |
|---|---|---|---:|---:|---|
| `234c5d42a7c5ea57` | Buttonwood Behavioral Health Hospital | `114` | 1 | 16 | `unverifiable`, `RC:0114` |
| `234c5d42a7c5ea57` | Buttonwood Behavioral Health Hospital | `124` | 1 | 20 | `unverifiable`, `RC:0124` |
| `8147c7a5327bc38e` | Northbrook Behavioral Health Hospital | `114` | 1 | 24 | `unverifiable`, `RC:0114` |
| `8147c7a5327bc38e` | Northbrook Behavioral Health Hospital | `124` | 1 | 32 | `unverifiable`, `RC:0124` |
| `c01b1e8d0979f48d` | Lawrence Rehabilitation Hospital | `006`, `024`, `030`, `032`, `033`, `040`, `403`, `422`, `704`, `721`, `750`, `950` | 1 each | 1 each | `malformed`, None |
| `c01b1e8d0979f48d` | Lawrence Rehabilitation Hospital | `921` | 1 | 3 | `malformed`, None |

Evidence:

- **Buttonwood** (archive `b8233d23acadf9bc25bfa51e80f1e2e993077c88ea1e2174b0a8c43fb4352a37`, CSV, 36 rows) and **Northbrook**
  (archive `a98149a11386c3bbea8bb9e8b57d8992a792c3dc8575717e45b1260ed0da1458`, CSV, 56 rows). Every row in each file has
  `code|1|type` = `DRG`, setting `inpatient` and methodology `per diem`, and
  there is no other code column. Every DRG 114 row is "Inpatient - psych,
  with private room and board, per diem" (16 and 24 rows). The DRG 124 rows
  are "Inpatient - psych, with semi-private room and board, per diem" (18 and
  17 rows) or "… private room and board, per diem" (2 and 15 rows). MS-DRG 114
  is orbital procedures and MS-DRG 124 is other disorders of the eye; a per
  diem room charge cannot be either. The lines match the revenue-code shape:
  011x is private room and board and 012x is semi-private, with the last
  digit 4 for psychiatric. They become `RC:0114` and `RC:0124`, `unverifiable`
  with no NUBC text, as `build.py` already does for RC. The two Buttonwood and
  fifteen Northbrook "private" lines under 124 are published as reported; the
  key is the code the file gives, not the description.
- **Lawrence Rehabilitation** (archive `336156079a7147beabf29c2ec75af109dc07396d2c81f2ee5fa5d00988343d5a`, JSON, 13,795 rows).
  The 15 rows with a DRG code each carry three codes: a CDM number, an RC
  entry whose code is the literal text `DRG`, and the number under `DRG`.
  Each is a single inpatient supply-item charge with a gross charge from $1 to
  $41 and no payer rates: IV administration and extension sets, Huber
  needles, primary tubing (three rows under 921, two of them "Old"), a
  "Precision Flow 24 Ex Tube", "Surgilast Size 4", a sterile gown and an
  "Ekit". The file's other revenue codes are 0250 (13,773 rows) and seven
  0118/04xx rows; it has no other DRG codes. An MS-DRG does not describe a
  supply item, so these are `malformed` with no key.

## Limits

- APC meanings have no title, because the titles are only in Addendum A. The
  2026 table holds the Pricer's July 2026 release. Rates set in October 2026
  are missing.
- No TRICARE DRG can be confirmed for any date in 2026.
- The HIPPS Master List dates from 2020-11-19. CMS still presents it as
  complete, and the change history records nothing effective after
  2020-01-01. A HIPPS code created later would show as `unlisted`.
- IRF HIPPS definitions are CMS text and keep CMS's "Original description …,
  10/2019 description …" wording. The weights for each fiscal year come from
  the CMG tables. The FY 2026 table is the one posted with the correction
  notice (`FY26_FR_CMG_ALOS_STDEV_07072025`).
- SNF PDPM and home-health PDGM HIPPS codes are classified from the Master
  List. None appear in the scan.
