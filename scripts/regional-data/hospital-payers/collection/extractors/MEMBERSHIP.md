# Membership extractor (R4, R5)

December 11, 2026. Written before the first run. The predictions below are checked against the run afterwards, not revised to fit it.

## What it decides

For each label and each rate file linked to the label's plan family:
- **R5, witness**: a provider group in the file lists the hospital's billing pair (its EIN with one of its NPIs).
- **R4, removal**: a full scan of the file finds no group anywhere that lists the hospital's EIN (with any NPI) or any of its NPIs (under any tax ID). The file is removed from the label's candidates.
- Otherwise the file stays a candidate. A file whose scan is incomplete always stays.

R4 is stronger than the spec's wording ("no group listing the site's EIN with any NPI"). It also requires that none of the hospital's NPIs appears under another tax ID, because a payer can list a hospital NPI under a parent's tax ID.

## Billing pairs come from the hospital's own file (A1d)

Every target hospital file is CMS template 3.0.0, whose header row states the hospital's type 2 NPIs (`type_2_npi`, `|`-separated). The EIN appears only in the file name, which CMS requires to be `<EIN>_<hospital-name>_standardcharges`.
- **NPIs**: from the header's second CSV record (read as CSV, so a quoted line break cannot cut it), each part exactly ten ASCII digits and Luhn-checked. One unreadable part makes the list incomplete, and R4 cannot fire. A header without a readable `type_2_npi` gives no NPIs, and R4 cannot fire.
- **EIN**: the nine digits of a file name that matches the template, `<9 digits>_<name>_standardcharges.csv|json` (ASCII digits; spaces before the first underscore allowed, as one Jefferson file has). Any other name gives no EIN. A derived file (from an archive) gives none, since its URL names the container. The coverage records the URL the EIN came from (`ein_url`).
  - **Strict mode** uses it only when the publisher register gives that exact URL (`ein_url`) to a party, so agreed evidence shows that the hospital, or its system, published a link with that name.
  - **Bound mode** uses it as a lead.
- **No EIN or no NPI means no R4.** NPIs alone cannot show absence, because a payer may list the hospital under its EIN with an NPI the header omits.

## The scan

Rate files are Transparency in Coverage in-network JSON, gzip-compressed or plain. The total is about 120 GB compressed and about 1.1 TB uncompressed. Python decompresses each file (zlib) and streams it into `tic_scan.c`. That small C program validates the whole JSON text (strict RFC 8259 grammar and UTF-8) and tracks the key path. It reads only these places:

| Path | Read |
| --- | --- |
| root `reporting_entity_name`, `reporting_entity_type`, `last_updated_on`, `version` | Captured as strings |
| `/provider_references/i/provider_group_id` | Defined reference ID (integer) |
| `/provider_references/i/location` | External reference: counted, makes the scan incomplete |
| `/provider_references/i/network_name/*` | Kept for matching groups only |
| `/provider_references/i/provider_groups/j/{npi, tin}` | Every group is checked against the target identifiers |
| `/in_network/i/negotiated_rates/j/provider_groups/k/{npi, tin}` | Inline groups, checked the same way |
| `/in_network/i/negotiated_rates/j/provider_references/*` | Referenced IDs, which must all be defined in the file |

It never emits anything from `in_network` except group identifiers and pointers. Prices are parsed only so the grammar check covers the whole file, and they are never stored or printed.

**A file's scan is complete only if all of these hold:**
- The JSON is valid to the last byte, with no trailing data.
- Every gzip member decompresses and passes its CRC check.
- `in_network` is present.
- There are no external (`location`) references.
- Every referenced ID is defined with groups.
- Every NPI is 10 digits, and every tax ID is a 9-digit EIN (`NN-NNNNNNN` accepted) or a 10-digit NPI.
- No provider key (`provider_groups`, `provider_references`, `npi`, `tin`, matched without regard to ASCII case) appears at any other path, and a group has no key other than `npi` and `tin`.
- No root key of interest repeats.
- Every value the scan reads has the type it expects. In particular, a group ID, `location`, or tax ID `type`, `value` or `business_name` that is an object or array is a type error. Before scanner version 2 these were skipped without a flag.

Anything else is recorded with its reason, and the file can only stay a candidate. Python decompresses every file to its end even after the scanner stops, so the member count and gzip error depend only on the bytes, and a rerun matches.

## Records

- `hospital_file_identifier` (new): file, ID value; typed `id_kind` (`npi`, `ein`) and `source` (`header_type_2_npi`, `file_name`).
- `group_lists_pair`: file, group pointer, tax ID, NPI. It is emitted for each NPI of a group whose EIN is a target, and for each target NPI found in any group, with the group's tax ID. A tax ID of type `npi` is emitted as a listed NPI too. Typed `tin_type` is `ein` or `npi`.
- `group_network`: file, group pointer, network name, for matching groups only.
- `file_header`: reporting entity, `last_updated_on`, version, for every rate file.
- `RUN.json` coverage per rate file: complete or not with reasons, counts of groups, inline groups, referenced and defined IDs, and the target set scanned.

## Time

A file's content holds from its own `last_updated_on` through its retrieval date. It is extended back and forward by the `group_lists_pair` persistence (92 days), at factors 0.5, 1 and 2. Without a readable `last_updated_on`, or with one more than one persistence period (92 days) before retrieval, the window starts at retrieval. (Added after the run: 70 national files declare August 2020 inside the November 2026 folders, and read literally they would hold for six years.) R4 and R5 apply only when the label's `t` falls in the window.

## In the engine

- **File identity.** A rate file is its URL with access signatures removed (CloudFront `Expires`, `Signature`, `Key-Pair-Id`; `X-Goog-*`, `X-Amz-*`; Azure SAS parameters). Other query parameters and empty path segments stay, so `download?file=a` and `download?file=b` remain distinct.
- **Captures.** One URL may have been captured more than once, and identical bytes may sit at several URLs. Every non-derived capture of the URL counts. The file is removed only if at least one capture is valid at `t` and every capture valid at `t` is complete, covers the identifiers and lists neither. A capture that was never scanned, or has no retrieval date, keeps the file.
- **Reproduction.** R4 removes only on runs the engine reproduced byte for byte in the same replay (`--verify`). A receipt check alone keeps the file.

## Predictions (P8–P13, written before the run)

- **P8.** At least 95% of the 608 files scan complete. (Written before the run. The 608 URLs turned out to hold 556 distinct files, so it is checked on 556.) The rest are files with external references or malformed values.
- **P9.** The 582 national BlueCard files belong to other Blue plans, so the target hospitals' EINs and NPIs appear in at most 5% of them. Each Independence primary file (QCC, KHPE, IAC) lists every Independence-contracted target hospital.
- **P10.** In strict mode at factor 1, R4 fires only for the 6 Rothman labels. Only Rothman has a register-bound file URL and a label date (November 13) inside the files' window, which starts about July 31. Jefferson fires after its 12 delegations are recorded. Inspira, ChristianaCare, Cooper and Physicians Care labels are dated before the window.
- **P11.** In bound mode at factor 1, R4 fires for every label dated from August on: Jefferson, Holy Redeemer and Rothman, about 63 labels. Each loses at least 90% of its family's linked files.
- **P12.** No label loses all its files. If one did, that would contradict A1, and it would be reported as `all_excluded`.
- **P13.** The scan runs in under 45 minutes with 16 workers and under 1 GB of memory per worker. A rerun for verification produces byte-identical output.

## What it cannot do

- **R4 removes collected files only.** ⊥f stays until R3 (a complete index valid at `t`) removes it.
- **Absence holds only for the identifiers the hospital publishes.** If it bills under another EIN, A1d fails, and R4 can remove a file that does contain it. This is why the EIN must come from the hospital's own published file name.
- **A file listing the hospital does not show the label's rates come from that file.** R5 is a witness, not an identification.

## Review changes (December 11, after the first full run)

An independent review found six ways a file could be wrongly removed, one way a rerun could differ, and one out-of-bounds read. All are fixed and tested (extractor 35 tests with Form 5500 and registry, engine 73):
- A tax ID of type `npi` holding a hospital NPI was dropped from the records. It is now a listed NPI.
- The same URL captured twice was decided by whichever capture loaded last. Every capture now counts (above).
- URL keys dropped whole query strings and empty path segments. Only signatures are dropped now.
- Derived artifacts could stand for their container's URL. They are skipped.
- Strict mode checked the register on a URL other than the one the EIN came from. It now checks `ein_url`.
- A quoted line break in `type_2_npi` could cut the NPI list and still report it complete. The header is read as CSV and each part must be ten digits.
- Group keys other than `npi` and `tin`, and case variants of provider keys, now make the scan incomplete.
- The gzip member count after an early scanner stop depended on timing, so a rerun could differ. Decompression now runs to the end.
- End of input right after `[`, `,` or a root key made the scanner read before its buffer. It now stops with `unexpected_eof`.
- Also tightened: target-count limits fail in Python before the scan, EIN and NPI digits must be ASCII, the file-name EIN needs the full template name, and R4 needs a reproduced run.

## Results (December 11, run 87b6358d04eb1223b0d8; engine replay `evidence-membership-20261211/engine/run-1`)

Inputs: 21 hospital files and 608 rate file URLs, holding 556 distinct files (52 URLs serve bytes identical to another). Scan: 7.8 minutes, 16 workers, 880 MB peak. The engine replay reran all 8 extractor runs and each matched byte for byte.

| Prediction | Result |
| --- | --- |
| P8: ≥95% complete | **Failed.** 398 of 556 (72%). Unreadable NPIs in 142 files, unreadable tax IDs in 15, undefined references in 9, gzip errors in 2, no `in_network` in 1. 24 of the 26 files on the Independence storage host are incomplete, including all 7 primary files. Their unreadable NPIs are integers of 1, 2, 4 or 7 digits. The Davis vision files carry 8-digit EINs, and the dental files carry one tax ID that is spaces and a hyphen. |
| P9: ≤5% of national files list targets; primary files list the hospitals | **Held.** 20 of 530 national files (3.8%). Every primary file has 618–840 matching groups, but none is complete, so they yield no records. |
| P10: strict R4 only for the 6 Rothman labels | **Partly.** Rothman's 6 labels lose 409 of 595 files each, with 3 witness files. Physicians Care (June 30) also loses 20: files whose `last_updated_on` falls in September reach back to June. |
| P11: bound R4 for about 63 labels, each losing ≥90% | **Failed on size.** 69 labels, but they lose about 69%, not 90%. The 183 incomplete files stay. |
| P12: no label loses every file | **Held.** 0 in both modes. |
| P13: under 45 minutes and 1 GB per worker, byte-identical rerun | **Held.** |

Witnesses (bound): three national BlueCard files (`2026-11_280_36B0`, `2026-11_280_36F0`, `2026-11_378_49A0…03_of_03`) list the billing pair of every Jefferson hospital with a usable EIN, Holy Redeemer and Rothman. The capitation file `2026-10-31_KHPEMRF1_cap.json` lists Abington.

Before the stale-date rule, strict mode also removed 70 files for the ChristianaCare and Inspira labels dated March 24. All 70 declare August 2020.

## Scanner version 2 (December 11, after wave 3)

The wave 3 review found that an object or array in a group ID, `location`, or tax ID `type` or `value` was skipped without a type error. Three of those cases still blocked removal, because the value ended up undefined or unreadable. One did not: an entry with inline groups and a non-text `location` read as complete, so provider data behind that location could go unread. Version 2 counts all of them as `bad_type`, along with `business_name`, and a test covers each field.

- **Rerun.** Run `7a53c55b64f699fcdd4f` scanned the same inputs as `87b6358d04eb1223b0d8` with the fixed scanner, in a copy of the wave 3 integrated snapshot: `evidence-scanfix-20261211/` (8.6 minutes, 880 MB peak). All 577 coverage entries were unchanged, with 398 of 556 rate files complete and no `bad_type` anywhere. The 479,875 observations were equal once run identity was removed. The engine replay reran all 8 extractor runs, and its `SUMMARY.md` and `results.jsonl` are byte-identical to wave 3's.
- **Old runs.** Editing the scanner changes the membership code hash, so runs made with version 1 no longer verify against the live code. [frozen-scanner-v1/](../frozen-scanner-v1/) holds byte-identical copies of the version 1 engine, extractors, validator and vocabulary. Its membership code hash equals run `87b6358d…`'s. Use it to reproduce the membership corpus and wave 3. The wave 3 shape audit, which compiles a guard into version 1 only, now lives there.
