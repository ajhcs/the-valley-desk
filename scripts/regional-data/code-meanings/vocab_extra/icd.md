# ICD-10-CM and ICD-10-PCS (`vocab_extra/icd.py`)

Gives each ICD code in a price file one outcome. Adds the code's published
meaning. The module uses the standard library only and reads the pinned
archives in `sources-icd.json` without unpacking them. Each archive's byte
count and SHA-256 are checked first.

## What the price files report

All 2,024 occurrences in the scan (`observe-3`, 75 files) use the system label
`ICD`. The CMS schema has no separate labels for CM and PCS. The codes come
from 7 files: 5 Penn Medicine files dated 2026-11-08 (FY2027) and 2 Jefferson
files dated 2026-09-15 (FY2026). None of the 7 is undated.

| Shape | Occurrences | What they are |
|---|---:|---|
| Seven characters, no dot | 836 | ICD-10-PCS procedures (sections 0, 3, 8 and D) |
| Dotted (`F10.239`) | 1,116 | ICD-10-CM diagnoses, mostly chapter 5 (mental and behavioral) |
| Three characters, no dot (`F23`) | 72 | ICD-10-CM categories that are billable on their own |
| ICD-9 shapes | 0 | — |

The Jefferson files report only PCS codes. Four of the five Penn files report
both CM and PCS codes.

### ICD codes under other labels

No ICD codes were found under other labels:

- **Dotted CM codes:** none outside `ICD`.
- **Seven-character codes with the PCS shape:** 127,037 occurrences under
  `CDM` and `LOCAL`, 7,450 under `NDC`, 536 under `CPT` and 12 under `HCPCS`.
  None is a PCS code in any pinned release.
- **Undotted strings with the CM shape that match a real CM code:** `HCPCS`
  4,802, `CPT` 204, `CDM` 73, `APC` 27, `CMG`, `HIPPS` and `DRG` 23 each,
  `CDT` 10, `LOCAL` 1 (counts from the independent review, which also found
  that every one under `CDM`, `LOCAL`, `CPT` and `HCPCS` has the HCPCS Level II
  or CDT shape `[A-V][0-9]{4}`, such as `C9101` or `D0140`). These matches are accidental. IRF CMG codes such as
  `A0101` read as `A01.01`, CDT codes such as `D2330` read as `D23.30`, and
  charge numbers can look the same way.

The module should therefore be wired to the `ICD` label only. It also accepts
`ICD-10`, `ICD10`, `ICD-10-CM`, `ICD-10-PCS` and similar spellings, which
none of these files uses. The `-CM` and `-PCS` labels limit a code to that
system. `ICD-9` labels are accepted and give `unverifiable`.

## Rules

1. **Shape.** The code is trimmed and upper-cased. Internal whitespace is not
   repaired.
   - **CM, dotted:** `[A-Z][0-9A-Z][0-9A-Z].[0-9A-Z]{1,4}`. The dot must come
     after the third character.
   - **CM, undotted:** the same pattern without the dot, 3–7 characters.
     FY2026 added the categories `QA0` and `QA1`, so the second character
     can be a letter.
   - **PCS:** exactly 7 characters from `0-9` and `A-Z`, excluding `I` and `O`.
   - **Both:** an undotted 7-character code such as `D020DZZ` fits both CM and
     PCS. Both are tried.
   - **ICD-9:** `250.00`, `V22.0` (when the label is `ICD-9`), `E849.0` and
     `36.12`. These give `unverifiable` with a key such as `ICD9:250.00`.
   - Anything else is `malformed`.
2. **Release on the day.** The file's `updated` date picks the CM release and
   the PCS release in effect on that date.
   - Fiscal years run 1 October to 30 September. Each April update runs 1 April
     to 30 September.
   - A date outside the pinned span is clamped to the earliest or latest
     release. HCPCS dates are handled the same way.
   - An undated file (`day=None`) counts as in effect if any release that
     overlaps `WINDOW` lists the code. `WINDOW` is 2025-01-01 to 2026-12-15,
     the same as `build.WINDOW`.
3. **Outcome.**
   - `valid`: the release on the day lists the code.
   - `not_in_effect`: another pinned release lists the code, including the
     FY2016–FY2024 history pins.
   - `unlisted`: no pinned release lists the code.
   - `ambiguous`: an undotted 7-character code that resolves the same way, in
     effect or listed, as both a CM and a PCS code.
   - An undotted code that fits both shapes and is listed in neither system is
     `unlisted` with no key.
   - A dot always settles the system as CM.
4. **Billable and header codes.** The CM order file marks each line as
   billable (`1`) or as a header (`0`). A header is a category or subcategory
   that has more specific codes below it.
   - A header is still a code in the classification, so it is `valid`.
   - `billable(obj, key, day)` returns the flag on the day. For `day=None`, it
     returns True if the code is billable in any release that overlaps the
     window. It returns None if the code is not in effect.
   - The flag can change during a fiscal year. In FY2027, for example, `D69.1`
     became a header.
5. **Keys.**
   - CM: `ICD10CM:` plus the dotted code, such as `ICD10CM:E11.9` and
     `ICD10CM:F23`.
   - PCS: `ICD10PCS:` plus the code, such as `ICD10PCS:0BYC0Z0`.
   - `parse_key` reverses either form.

## Meaning (`meaning(obj, key)`)

All values come from public-domain files.

- **Every code:**
  - `system`, `code`
  - `description` and `short_description`, from the latest release that lists
    the code (`source`)
  - `first_release` and `last_release`
  - `fiscal_years`: every fiscal year in which a pinned release lists the code
  - `description_history`, only when the long title changed between releases
- **CM codes also have:**
  - `billable`, as of the latest release
  - `billable_by_release`, only when the flag changed
  - `category`: the 3-character code and its title
  - `chapter`: number, title and range, such as `5`, "Mental, Behavioral and
    Neurodevelopmental disorders", `F01-F99`
  - `block`, such as `F30-F39` "Mood [affective] disorders"
  - Chapter and block come from the latest pinned tabular list (FY2025–FY2027)
    that has the category. A category retired before FY2025 has neither.
    Chapter 17 runs to `QA1` from FY2026.
- **PCS codes also have:**
  - `section`: the first character and the section name. The 17 section names
    are fixed in the module.
  - `table`: the first 3 characters and the table title from the order file,
    such as `0BY` "Respiratory System, Transplantation"

Keys from `unlisted`, `ambiguous` or ICD-9 results return `{}`.

## Sources and licence basis

All files come from the CMS ICD-10 page
(<https://www.cms.gov/medicare/coding-billing/icd-10-codes>). Older years come
from the legacy `/Medicare/Coding/ICD10/Downloads/` path. Neither path is
disallowed in CMS's robots.txt, and no download needs a click-through.
Downloaded 2026-12-16 to `raw/icd10cm*`, `raw/icd10pcs*` and
`raw/icd10cm-tabular`.

| Kind | Pins | In effect | Licence basis |
|---|---|---|---|
| `icd10cm` order file | FY2025, FY2025 April, FY2026, FY2026 April, FY2027, FY2027 April | 2024-10-01 – 2027-09-30 | ICD-10-CM is the U.S. clinical modification of WHO's ICD-10. NCHS (CDC) maintains it and CMS distributes it as free public-use files. It is a U.S. government work, and WHO authorized the U.S. adaptation. |
| `icd10cm` history | FY2016–FY2024 (one release a year) | 2015-10-01 – 2024-09-30 | same |
| `icd10pcs` order file | FY2025, FY2025 April, FY2026, FY2026 April, FY2027, FY2027 April | 2024-10-01 – 2027-09-30 | ICD-10-PCS was developed for CMS, which maintains it. It is a U.S. government work distributed as free public-use files. |
| `icd10pcs` history | FY2016–FY2024 (one release a year) | 2015-10-01 – 2024-09-30 | same |
| `icd10cm_tabular` | FY2025, FY2026, FY2027 tabular XML | per fiscal year | NCHS tabular list. Only chapter titles, block titles and category membership are read. Notes and the index are not read. |

Notes on the releases:

- The CM April updates of 2025 and 2026 have no changes. Their order files
  match the October files byte for byte. They are pinned anyway, so every date
  maps to a release.
- The April 2027 releases are already on the CMS page. They are pinned to
  complete FY2027, although no price file date needs them yet.

Not used:

- The ICD-10-CM/PCS conversion tables and GEMs
- The POA-exempt lists
- The index and drug tables

No licensed text enters any output. CPT, CDT, NUBC and 3M APR-DRG text is not
read here.

## Outcomes on the scan

Scan `observe-3`, 2,024 `ICD` occurrences in 7 files. Every occurrence gets
exactly one outcome.

| Outcome | Detail | Occurrences | Rows | Distinct keys | Files |
|---|---|---:|---:|---:|---:|
| `valid` | ICD-10-CM, billable on the file's date | 1,156 | 1,157 | 385 | 4 |
| `valid` | ICD-10-CM, header (not billable) | 32 | 34 | 12 | 4 |
| `valid` | ICD-10-PCS | 743 | 2,225 | 266 | 7 |
| `not_in_effect` | ICD-10-PCS, retired | 93 | 465 | 31 | 3 |
| `unlisted` | | 0 | 0 | 0 | 0 |
| `ambiguous` | | 0 | 0 | 0 | 0 |
| `malformed` | | 0 | 0 | 0 | 0 |
| `unverifiable` | ICD-9 | 0 | 0 | 0 | 0 |
| **Total** | | **2,024** | **3,881** | **694** | **7** |

All 93 `not_in_effect` occurrences are retired `302` transfusion codes for
bone marrow, stem cells and cord blood, such as `30230G2`. They appear in Penn
files dated 2026-11-08. They were last listed in FY2021 (57 occurrences) or
FY2019 (36 occurrences). They would be `unlisted` without the history pins.
Every dated occurrence falls in FY2027 (1,994) or FY2026 (30).

## Limits

- **Validity is per release and per date.** It does not check whether a code
  suits the setting. Examples are a diagnosis code in a procedure-price row, or
  a PCS code in an outpatient file.
- **Headers are `valid`.** `build.py` counts, on each file's date, the valid CM
  codes that cannot be billed (`valid_not_billable` in `out/summary.json` and on
  each code in `out/codes.jsonl`). `meaning()` gives `billable_latest`, the flag
  in the latest release that lists the code, which can differ from the flag on a
  file's date.
- **History pins have gaps.** The FY2016–FY2024 pins are one release per year.
  Mid-year updates for FY2020–FY2024 (including April 2020 and January 2021)
  are not pinned, and the FY2021 pin is the December 2020 revision, which
  carries codes effective January 1, 2021 under an October 1, 2020 start. So
  U07.1 (effective April 1, 2020) reads as first listed in FY2021, and
  J12.82 would read as valid on 2020-10-15. No price file is dated before 2025,
  so no current outcome is affected. Codes that lived only in an unpinned
  mid-year update would read as `unlisted`.
- **ICD-9 codes are not checked.** No ICD-9-CM list is pinned, so they are
  `unverifiable` rather than `not_in_effect`. ICD-9-CM was retired on
  2015-10-01.
- **Load time.** `load()` reads 33 archives in about 3.5 seconds.

## Tests

```
cd scripts/regional-data/code-meanings/vocab_extra
python3 -B -m unittest test_icd
```

The fixture tests build small ZIP and XML archives in a temporary directory.
The real-data tests run when the pinned archives are present under
`/workspace/build/builderbob/tvd-code-meanings-20261215/raw`, or under the path
in `ICD_RAW`.
