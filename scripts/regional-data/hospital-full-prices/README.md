# Complete hospital price files

The full-price reader covers every logical source record in each file cleared for publication. Source rows retain every reviewed price field, including accompanying payer, plan, method, algorithm, units, setting, modifiers and reported codes. CSV cells retain the publisher’s original spelling and decimal precision. JSON numbers in published price and qualifier fields are encoded as exact strings. The original file supplies descriptions, narrative notes, attester information and any other omitted text.

Three commands separate source proof, field selection and public release:

1. Run `archive.py PRIVATE --cache INPUT --manifest MANIFEST [--manifest ...]` to traverse pinned source files. The input cache uses the first 16 hexadecimal characters of SHA-256 of the exact MRF URL followed by `.raw`, or the full source SHA-256 followed by `.raw`. The source manifests are the hospital-prices wave’s `manifest.json`, `pa-additions.json` and `nj-additions.json`. PRIVATE contains complete original logical records. Keep it on the workspace evidence volume.
2. Run `public_archive.py PRIVATE CANDIDATES --manifest MANIFEST [--manifest ...] --available-only` to create private price-field candidates. Files are processed from verified native inputs. An unrecognized field stops that file for review.
3. Run `finalize.py PRIVATE CANDIDATES RELEASE --manifest MANIFEST [--manifest ...] --rights RIGHTS --status file-status.json` against a vacant release prefix. RIGHTS combines the checked publisher and file decisions in `pa-rights.json` and `nj-rights.json`. Every listing needs a decision. Exact MRF URL decisions supersede publisher decisions. Each indexed row is compared to its original logical source row, including every source code, every permitted price field and the original record number. The release copies only indexed files. Lookup-only entries carry the official evidence and reason. Pass RELEASE to `pack_release.py` for packaging.

The public catalog is `hospital-prices/v1/catalog.json`. An indexed file has a known source SHA-256, a separate digest of its public objects, source and public byte counts, row and code counts, filing metadata and a per-file rights decision. The file's record and billing-code lookup indexes live in `files/{source_sha256}/`.

- `meta.json.gz` carries the format, projected source column names or public JSON metadata, update information, counts and hashes.
- `rows/000000.json.gz` and its successors contain `{rows:[{n,c,v}]}`. The locator `n` is a logical CSV record number counting header rows or a zero-based JSON billing-item index. `c` contains every supplied code with its system where reported. A matching row is counted once per unique code. `v` contains the original textual values of approved CSV columns or the factual JSON item as text. Uncoded records participate in ordinary paging.
- `codes/ab.json.gz` maps exact case-sensitive code strings to row counts and inclusive source-shard ranges. `ab` is the first byte of SHA-256 of the trimmed UTF-8 code in lowercase hexadecimal. `uncoded.json.gz` provides the complementary uncoded lookup. `codes-page/000000.json.gz` and its successors enumerate the sorted distinct codes, 200 per page.
- A single source row can list several plans, rates or related locations. Row counts refer to logical source records. Amounts refer to the hospital’s billing terms and reporting date.

The standard-library regression suites run with `python3 -B -m unittest test_archive test_public_archive test_finalize` in this directory.
