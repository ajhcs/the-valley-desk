# Hospital price files missing from the drug-ratio archive

Phase 2 drug ratios read 68 of the 75 indexed hospital price files, because seven were not in the private archive. This folder fetches those seven, archives them with `hospital-full-prices/archive.py` and records file-level facts. No price rows are published.

| Id | Hospital | County |
| --- | --- | --- |
| 24d1344a9d0fd411 | Virtua Marlton Hospital | Burlington |
| 4a6d67332357a216 | Virtua Voorhees Hospital | Camden |
| 552a7bcad5ca5330 | Belmont Behavioral Health Hospital | Philadelphia |
| 84147779d86f201d | Virtua Our Lady of Lourdes Hospital | Camden |
| b38dd06063509a07 | Wills Eye Hospital | Philadelphia |
| d5aa82b7eb8c4ef1 | Virtua Mount Holly Hospital | Burlington |
| fc1f5e891b8ae917 | Virtua Willingboro Hospital | Burlington |

## Sources and licences

- Each file's URL comes from the source manifests: `waves/hospital-prices/manifest.json` for the five Virtua files and `hospital-full-prices/pa-additions.json` for Belmont and Wills Eye. Each URL hashes to its file id. The public listing at `https://thevalleydesk.org/api/data/v1/hospital-prices` gives the same ids and hashes. It omits the Virtua URLs because those files are lookup-only.
- Every download is pinned in `sources.json` with its URL, path under the raw root, bytes, SHA-256 and the hospital-reported update date. All seven were retrieved December 15, 2026.
- Hospitals must publish these standard-charge files under 45 CFR 180. The Commons rights decisions are:
  - Belmont and Wills Eye: `indexed` in `pa-rights.json`.
  - Virtua: `lookup_only` in `nj-rights.json`, because Virtua's site terms limit reuse to personal, noncommercial viewing.

  The files stay private. Only ids, names, URLs, hashes and counts are published.

## Rules

- A file is `archived` when the bytes served now match the SHA-256 in `price-files.json` and the archive holds them. The status is `replaced` when the hospital now serves different bytes and those were archived; both hashes are then reported. The status is `not_archived` when there is no archive folder or its meta disagrees.
- `build_hospital_prices.py` takes these steps:
  1. Re-hashes each raw file against `sources.json`.
  2. Checks that each URL hashes to its id.
  3. Reads each archived `meta.json.gz` and checks its source hash and byte count.
  4. Writes `out/missing-files.json` with sorted keys and rows and no timestamps.

  `--deep` also replays every shard and code index with `archive.verify`. `--check` compares with the published file.
- Run with `python3 -I -B build_hospital_prices.py [--deep] [--check]`. Tests: `python3 -B -m unittest test_hospital_prices`.

The private archive is `/workspace/build/builderbob/tvd-code-meanings-20261215/prices-extra/hospital-prices/v1`, with the same `files/{sha256}/` layout as the main archive. It was built with:

```sh
python3 -I archive.py PRICES_EXTRA --cache RAW/<id>/ (x7) \
  --manifest ../waves/hospital-prices/manifest.json --manifest pa-additions.json --manifest nj-additions.json \
  --file <id> (x7)
```

## Results

- **Hashes.** All seven files are `archived`. The bytes served on December 15 match `price-files.json` exactly, so no hospital had replaced its file.
- **Rows.** 325,034 logical rows in total:
  - each Virtua file has 63,134 rows, except Our Lady of Lourdes with 63,135;
  - Belmont has 8,773;
  - Wills Eye has 590.

  A separate CSV read of each raw file gives the same counts: total records minus three header rows, with no blank records. The Virtua counts also match `hospital-full-prices/facts-files.json`.
- **Size.** 1,781,641,704 raw bytes. The archive takes 59 MB.
- **Drug-set codes.** Each Virtua file lists 15 of the 52 drug-set billing codes on 62 rows, which makes 310 rows in all. Belmont and Wills Eye list none. Wills Eye's 590-row file has a few J-codes, but none in the drug set. This is an exact-code lookup only. NDC-only rows are not counted.

## Known limits

- `extract_drugs.py` and `observe.py` each take one archive root, so the seven files are in a separate root. To cover all 75 files, Phase 2 must read both roots or a combined view. That is outside this folder.
- Marlton and Voorhees publish one file under one tax id. Their price rows are byte-identical and their archive `rows_sha256` values match. Only the line-2 header metadata differs, including the update date (April 1 and June 1, 2026). Their ratios will be exact duplicates, so a per-hospital count would count them twice. The other three Virtua files have different rows but similar row counts.
- Virtua files are lookup-only in the Commons. Aggregate drug ratios derived from them need the same rights review as other derived figures before publication.
- These are snapshots from December 15, 2026. A later replacement by a hospital would show up as a raw hash mismatch.
