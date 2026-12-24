# 340B status of each price file

`out/file-status.json` gives the 340B status of the hospital behind each of the 77 indexed price files (`../../price-files.json`). The drug pages use it to mark each file's rows, to split the 340B rug from the others, and to print the ledger line "29 of 77 files map to participating hospitals".

Nothing is downloaded. The status comes from the OPAIS Covered Entity Daily Export of December 23, 2026, as committed in `scripts/regional-data/waves/drug-pricing-340b/`. The file-to-CCN link and the CCN's status are the ones the unified Commons loader serves on hospital and price-file cards, so the drug pages and the cards agree. `build_program_340b.py` calls the loader's own builders:

- `ops/unified_hospitals.py` links each file to a CCN through the reviewed cost-report crosswalk (`../hcris/ccn-crosswalk.json`), the new-CCN files, the reviewed file headers (`REVIEWED_FILE_CCNS`) and the roster identities (`hospital-coverage/roster/identities.jsonl`).
- `ops/unified_340b.py` groups OPAIS registrations by CCN.

## Status values

| `program_340b` | Meaning | Files (of 75) | With drug rows (of 58) |
| --- | --- | ---: | ---: |
| `participating` | At least one participating registration under the CCN on the export date | 29 | 29 |
| `future` | No participating registration, but one that starts after the export date (not yet started): Chestnut Hill | 1 | 1 |
| `ended` | Every registration under the CCN has ended: the three Kennedy files (CCN 310086) | 3 | 3 |
| `none` | In the nine counties, with no registration under the CCN in the export | 40 | 24 |
| `outside_region` | CCN outside the nine counties. The waves hold only registrations at regional addresses, so no status is claimed: Penn Medicine Princeton (310010) | 1 | 1 |
| `unmapped` | The file has no CCN: Devereux PA Acute Care Psychiatric | 1 | 0 |

## Rules

- Status comes only from OPAIS registrations. A missing DSH percentage never decides it. `dsh_pct` and `dsh_period_end` (the cost-report DSH percentage from the `drug-pricing-340b-dsh` wave) are carried beside the status for the record.
- Several files can share one CCN (Temple's six campus files, Jefferson Northeast ×3, Kennedy ×3). Each takes the CCN's status.
- A regional child site registered under an outside parent's CCN (ChristianaCare Primary Care at West Grove, under 080001) does not give a status to a different CCN at the same town (ChristianaCare West Grove hospital, 390431, is `none`).
- No contact names, telephone numbers or street addresses are read or written. The test checks the output's keys and text.

## Fields

Per file (`files[]`, sorted by file id): `file`, `name`, `publisher`, `ccn` (null when unmapped), `ccn_basis` (how the file was linked), `in_region` (null when unmapped), `drug_lines` (the file has rows in `../../drugs/hospital-drug-ratios.jsonl`), `program_340b`, `entity_id` (`facility:<CCN>` of the covered-entity card, or null), `id_340b` (the registration IDs of the parent entries, or of every entry when OPAIS lists no parent), `sites` (registrations by status; all zero for `none`, null for `outside_region` and `unmapped`), `dsh_pct`, `dsh_period_end`.

Top level: `as_of` (the OPAIS export date), `statuses`, `rules`, `counts` (all files and the files with drug rows, by status) and `inputs` (SHA-256 of each committed file read, including the two ops modules).

## Rebuild

```sh
python3 -B build_program_340b.py            # write out/file-status.json
python3 -B build_program_340b.py --check    # compare with a fresh build
python3 -B -m unittest test_program_340b
```

Rebuild after a 340B wave refresh, a change to the file-to-CCN links, or a change to which files have drug rows. The test re-derives every status straight from the registration records, without the ops code, and checks each CCN against the cost-report crosswalk.
