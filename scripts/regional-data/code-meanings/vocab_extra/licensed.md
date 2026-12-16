# Licensed code systems: revenue codes, APR-DRG and CDT

`licensed.py` handles the three reported code systems whose descriptors belong to someone else:

| System | Owner of the descriptors |
| --- | --- |
| `RC` revenue codes | NUBC (American Hospital Association), UB-04 Data Specifications Manual |
| `APR-DRG` | Solventum (formerly 3M Health Information Systems) |
| `CDT` dental codes | American Dental Association |

The owner's decision applies to all three: readers see the code with a category label that The Valley Desk wrote, and never a licensed descriptor. No descriptor text is read into the vocabulary. The APR-DRG reader keeps only the DRG number and the severity digit of each table row.

## Contract

- `SYSTEMS = {"RC", "APR-DRG", "CDT"}` (as `normalize.system_key` gives them).
- `load(raw_root)` reads `sources-licensed.json`, checks the byte count and SHA-256 of every pinned file, and parses the APR-DRG tables. The two CMS manuals are checked but not parsed; they are cited as the basis for the revenue code rules.
- `classify(obj, system, code, day)` returns `(outcome, key)` with the outcome names used by `build.py`. Keys look like `RC:0250`, `APR-DRG:139-2`, `APR-DRG:139` (no severity reported) and `CDT:D2391`.
- `meaning(obj, key)` returns only code parts and our own labels: `group`, `label`, `label_source`, `range`, `drg`, `severity`, `severity_label`, `mdc`, `versions` and `sources`.

`build.py` already gives D codes reported under HCPCS or CPT the key `CDT:Dnnnn`. `meaning()` works on those keys too, so the 6,067 such occurrences in the scan also get our CDT category label.

## Rules

### Revenue codes

- Three or four digits, zero-padded to four (`250` becomes `0250`). `0000` is not a code. Anything else is `malformed`, including five-digit CPT codes and two-digit numbers reported in the revenue code column.
- A well-formed code stays `unverifiable`. The only full public list of revenue codes, the CMS I/OCE quarterly data files, can only be downloaded through the AHA licence page at `cms.gov/apps/aha/license.asp`. We did not go through it (see Blocked sources).
- `meaning()` gives the three-digit group (`025x`) and our label for it. Code `0001` is labelled as the total line, as chapter 25 of the Medicare Claims Processing Manual describes. Our labels cover 95 groups; a group without a label gets only `group`.
- Basis: chapter 25, §75.4 (Form Locator 42) of the Medicare Claims Processing Manual. It describes four-digit revenue codes, says the list comes from NUBC and sets `0001` as the total line. Chapter 4 describes how the groups are used on outpatient claims.
- Labels: our own plain wording, not taken from the CMS manuals or from NUBC. An earlier draft had labels that read word for word like NUBC group headings (for example `099x`, `093x`, `096x`, `053x`, `066x`, `067x`, `070x`, `020x`, `210x`). All 95 were rewritten on 2026-12-16, for example `099x` "Comfort and personal items", `096x` "Separately billed clinician charges" and `093x` "Daytime rehabilitation without an overnight stay". What was checked: each label was compared, after normalising case and punctuation, with the NUBC group headings as they are commonly reproduced, and none is now the same as a heading or a heading with words dropped. We have no licensed NUBC manual, so that comparison could not be made against the official text. A few labels still contain a common clinical term that the NUBC heading also uses, such as anesthesia, cardiology, audiology, nursery or ambulance, inside our own longer wording.

### APR-DRG

- Shapes seen in the scan: `110-1`, `110.1`, `'1-1` (a spreadsheet text marker), `1103` and `11` (packed DRG×10+severity) and `PAAPRDRG0012` and `PAAPRDRG03511` (a state prefix glued to a packed number). Also parsed, though not seen in the current scan: `APR 139 SOI 2`, `APR-DRG 139-2` and a prefixed base DRG such as `APR-DRG 139`.
- Packed reading. A bare number of two to five digits, or a number glued to a state-prefixed name (`PAAPRDRG1392`), is read as packed: the last digit is the severity (1–4, or 0 for the ungroupable DRGs 955 and 956) and the leading digits are the DRG. A bare number of up to three digits that ends in 5–9 is read as a base DRG with no severity (for example `139`). Other bare numbers are `malformed`.
- Prefixed base DRG. After any other APR prefix (`APR-DRG 194`, `APR DRG 140`, `APR 139`, `APRDRG720`) a number of up to three digits, with one leading zero allowed, is the base DRG with no severity. It is never unpacked, so `APR-DRG 194` is DRG 194, not 019 at severity 4. A longer number after such a prefix (`APR-DRG 1944`) is `malformed`. A pair after the prefix (`APR-DRG 194-4`) is read as a pair.
- Bare three-digit codes are read as packed even when they could also be a base DRG (for example `111` as 011-1, not 111). The rule is applied to every file; it is not chosen file by file. It was checked file by file against the scan on 2026-12-16. Bare all-digit APR-DRG codes come from 31 files, and in every one the last digit is only ever 1–4. 30 of those files list each DRG at all four severities. The remaining file (`7654a857c1e317af`, 893 codes) has last digits 1: 195, 2: 262, 3: 258 and 4: 178. Bare three-digit codes come from five files (`24d1344a…`, `4a6d6733…`, `84147779…`, `d5aa82b7…`, `fc1f5e89…`). Each of the five has 32 two-digit, 152 three-digit and 1,152 four-digit codes, and every DRG appears at all four severities (`11`–`14`, `111`–`114`, `1101`–`1104`). All 152 three-digit codes, read as packed, are in the Pennsylvania tables, and none ends in 5–9. So the packed reading is the only consistent one for these files. In the scan, 315 of the 760 bare three-digit occurrences could be read either way.
- `valid`: the DRG and severity are in the Pennsylvania Medical Assistance weight table for the grouper version in effect on the file's date. A dated file after the last pinned version (v43 ends 30 September 2026) is judged by v43, and one before the first pinned version by v41. An undated file is judged by any version in effect during the undated window (1 January 2025 to 15 December 2026). A code with no severity is valid when its base DRG is in the table.
- Version dates. The pinned Pennsylvania PDFs give no effective date or discharge date. Each is titled only as the relative value table for a grouper version, and the PDF creation dates are 1 March 2024 (v41), 5 June 2025 (v42) and 19 February 2026 (v43). The ranges in `sources-licensed.json` (v41 from 1 October 2023, v42 from 1 October 2024, v43 from 1 October 2025, each to the following 30 September) follow the national APR-DRG release cycle, in which each new version is released for use from 1 October. We have not confirmed when Pennsylvania DHS began using each version: no PA DHS bulletin, fee schedule notice or Pennsylvania Bulletin notice is pinned. The v42 file was posted about eight months after 1 October 2024, so Pennsylvania may have adopted it later than that date.
- `not_in_effect`: in another pinned version only. v41 is pinned only to tell retired pairs from pairs that were never listed.
- `unlisted`: well formed, but in no pinned table.
- `meaning()` gives the DRG, severity, our severity wording (level 1 of 4 to level 4 of 4), the MDC number, our label for the body system, the versions that list the pair and their source ids. The relative weights are read only to recognise table rows and are not published.
- MDC: APR-DRGs are numbered in blocks by Major Diagnostic Category. The block boundaries in `APR_BLOCKS` are our reading of that numbering. They were checked against the gaps in the three pinned DRG lists: every listed DRG falls in a block. Pre-MDC DRGs (001–019) and the unrelated-procedure and ungroupable DRGs (950–956) have no MDC. MDC numbers are the CMS public categories; the labels are ours. Two labels were widened on 2026-12-16 so that they cover the whole block. Block 001–019 is "Transplants, ECMO, long-term breathing support and cell therapies", because it includes CAR T-cell and other immunotherapy (011). Block 791–817 is "Injuries, poisonings, harmful drug effects and complications of care", because it includes complications of treatment (791–794, 810, 813).

### CDT

- `D` plus four digits, otherwise `malformed`. A well-formed code stays `unverifiable`: no public list of CDT codes exists, and the CMS HCPCS file leaves D codes out (the nine pinned HCPCS quarters contain no D codes).
- `meaning()` gives the category range and our label: D0100–D0999 diagnostic, D1000–D1999 preventive, D2000–D2999 restorative, D3000–D3999 endodontics, D4000–D4999 periodontics, D5000–D5899 removable prosthodontics, D5900–D5999 maxillofacial prosthetics, D6000–D6199 implants, D6200–D6999 fixed prosthodontics, D7000–D7999 oral and maxillofacial surgery, D8000–D8999 orthodontics and D9000–D9999 adjunctive services. The ranges are widely published. The labels are our own words.

## Sources (`sources-licensed.json`)

| id | What | Effective (national release cycle; see Version dates) |
| --- | --- | --- |
| `pa-apr-drg-v41` | PA DHS weight table, APR-DRG v41 (336 base DRGs, 1,338 rows) | 2023-10-01 to 2024-09-30 |
| `pa-apr-drg-v42` | PA DHS weight table, APR-DRG v42 (341 base DRGs, 1,358 rows) | 2024-10-01 to 2025-09-30 |
| `pa-apr-drg-v43` | PA DHS weight table, APR-DRG v43 (337 base DRGs, 1,342 rows) | 2025-10-01 to 2026-09-30 |
| `cms-mcpm-chapter-25` | Medicare Claims Processing Manual chapter 25 (UB-04 / CMS-1450 data set) | cited |
| `cms-mcpm-chapter-4` | Medicare Claims Processing Manual chapter 4 (outpatient hospital) | cited |

The base DRG counts include 955 and 956. The raw files are under `/workspace/build/builderbob/tvd-code-meanings-20261215/raw/apr_drg/` and `.../raw/revenue_code/`. The PDF reader uses only the standard library: it inflates the Flate streams, joins each page's content streams and follows the text-positioning operators. A row is kept when it starts with a three-digit DRG and a severity digit and carries either a four-decimal weight or `-` followed by the remaining columns. v43 prints `-` as the weight for DRG 772 at all four severities. An earlier version of the reader dropped those rows, which made 73 occurrences of 772 wrongly `not_in_effect`. The reader fails unless every DRG has exactly severities 1–4 (955 and 956 have only 0), the table holds at least 1,200 rows, and the row count equals the pin's `rows` (1,338, 1,358 and 1,342). These counts match an independent PyMuPDF extraction of the same three files pair for pair.

## Licence findings

- **APR-DRG.** The Pennsylvania tables are public state documents (DHS Medical Assistance fee-for-service, posted on pa.gov). They carry no copyright or licence notice, but their description column is Solventum's (formerly 3M's) APR-DRG text. Solventum licenses the grouper and its definitions manual. Whether a state's republication allows reuse of the descriptions is unclear, so we use only the code, severity and MDC, plus our own label. New Jersey's SPA 18-0007 describes NJ weights as national APR-DRG v34 weights × 1.604 and says they are posted on njmmis.com. That site sends automated clients to a browser check (`browserNotSupported.aspx`, with a bot-detection script), so we did not retrieve the NJ file. New York publishes v34 weights only, and Wisconsin, Indiana, South Dakota and Kentucky publish their tables as PDFs. The Pennsylvania tables are enough for the versions in the scan window.
- **Revenue codes.** CMS manuals say the list is maintained by NUBC and published in the UB-04 Data Specifications Manual, which is sold under licence. The CMS I/OCE data files, which carry a revenue code table, can be downloaded only through an AHA licence click-through. We did not use them. Our group labels were reworded so that none matches a NUBC heading as commonly reproduced. They have not been checked against the licensed manual itself (see Labels above).
- **CDT.** The ADA licenses CDT codes and descriptors. CMS leaves D codes out of the public HCPCS file. Only the code shape and our range labels are used.

## Blocked sources

| Source | Why |
| --- | --- |
| CMS I/OCE quarterly data files (valid revenue codes) | AHA licence click-through at `cms.gov/apps/aha/license.asp` |
| NUBC UB-04 Data Specifications Manual | Sold under licence |
| njmmis.com NJ Medicaid APR-DRG weights | The site sends automated clients to a browser check |
| ADA CDT code set | Sold under licence |

## Outcomes on the private scan

The scan is `observe-3.jsonl.gz`: 75 files and 1,788,659 occurrences. File dates come from `price-files.json`.

| System | Outcome | Occurrences | Rows | Distinct keys |
| --- | --- | ---: | ---: | ---: |
| RC | unverifiable (with our group label) | 7,231 | 20,322,832 | 429 |
| RC | malformed | 12 | 41 | — |
| APR-DRG | valid | 55,646 | 224,403 | 1,340 |
| APR-DRG | not_in_effect | 854 | 1,752 | 40 |
| APR-DRG | unlisted | 37 | 37 | 37 |
| CDT | unverifiable (with our range label) | 113 | 318 | 113 |

- Every well-formed revenue code falls in a labelled group. By rows, the largest groups are 027x supplies and devices (56.6%), 063x drugs that must be identified by code (11.8%), 030x laboratory (8.2%), 025x pharmacy (6.3%) and 036x operating room (5.8%).
- APR-DRG went from 56,537 `unverifiable` to 98.4% `valid`. The `not_in_effect` codes are pairs from v41 or v42 that were retired by the version in effect on the file's date. They involve ten DRGs: 056, 057, 232, 480, 510, 512, 520, 754, 892 and 893. DRG 772 is not retired: v43 lists it with no state weight. The figures above were recounted on 2026-12-16 with this module against `observe-3` and the `price-files.json` dates, after the 772 fix. Compared with the earlier count, 73 occurrences moved from `not_in_effect` to `valid`, and every other count is unchanged. The 37 `unlisted` codes are single occurrences in one file (`7654a857c1e317af`) of DRGs retired before v40, such as 003, 070, 221 and 301. They are absent from the v40 table too, which was checked and not pinned.
- 6,660 APR-DRG occurrences come from files dated November 2026, after v43's last day. They are judged by v43 under the clamping rule. No v44 table was found at the v42 and v43 naming pattern on pa.gov on 16 December 2026.
- The malformed revenue codes are `24`, `35`, `22`, `DRG` and seven CPT codes (`90867`–`90871`, `99212`–`99214`) reported in the revenue code column.

## Limits

- Revenue code and CDT validity cannot be checked against a public list. Their outcome stays `unverifiable`, and only the shape and our group or range label are added.
- APR-DRG validity uses one state's tables as the list of pairs that exist in each grouper version. Pennsylvania lists every base DRG at all four severity levels, and 955 and 956 with none, so the national pairs and the Pennsylvania pairs should match. A state-specific DRG would not be covered.
- The packed reading of bare numbers is a rule, not something the file states. It matches every file in the scan (see the file-by-file check above). Nothing in the code detects a future file that reports bare three-digit base DRGs ending in 1–4, and such a file would be misread. A per-file choice of reading, recorded in the receipt, would belong in `build.py`.
- The version date ranges follow the national 1 October release cycle, not confirmed Pennsylvania adoption dates (see Version dates).
- The MDC blocks are our reading of the numbering, checked only against the pinned DRG lists.
