# The 647-drug expansion

`drugs/` holds the 647-drug build: the 113-drug panel plus 534 further CMS-ranked Part B drugs with a qualifying hospital-reported price per billing unit. (The December 21 production build had 648; J0874's only amounts were case rates, which now get no ratio.) `price-files.json` lists the 77 filings that were read. The steps below rebuild it.

## Steps

1. **Baseline (113 drugs).** `python3 -B ../drug_prices.py $VALLEY_RAW drugs-7.jsonl.gz private.jsonl.gz --listing baseline/price-files.json --out baseline` writes `baseline/hospital-drug-ratios.jsonl`, `conventions.json` and `summary.json`. `baseline/` also holds the 113-drug `drug-set.json`, the 58-filing `price-files.json` and `medicare-coinsurance.json`. Only the ratio file is not committed (146k lines; regenerate it).
2. **Scan.** `VALLEY_RAW=… VALLEY_ARCHIVES=… VALLEY_BASELINE=baseline python3 -B scan.py --out OUT` reads the digest-pinned archived projections of the 77 filings and writes `private-lines.jsonl.gz`, `ranked-candidates.json`, `price-files.json` and `scan-receipt.json`. The committed `ranked-candidates.json`, `price-files.json` and `scan-receipt.json` are the outputs of this step.
3. **Build.** `VALLEY_BASELINE=baseline python3 -B build_overlay.py --out OUT --lines OUT/private-lines.jsonl.gz` writes `drugs/` (with `drugs/price-files.json`, the 77 filings), `context/patient_cost/out/medicare-coinsurance.json` and `context/program_340b/out/file-status.json` under OUT, and `receipts/` (`build-receipt.json`, `additional-prices.jsonl.gz`). Copy them into `code-meanings/`. Then run `shared_drugs.py OUT/drugs OUT/drugs/price-files.json`.
4. Rebuild the dependants: `context/program_340b/build_program_340b.py`, `context/enrollment/build_enrollment.py` (needs pymupdf), `context/hcris/build_hcris.py $VALLEY_RAW`, `context/quality/build_quality.py`.

## What was proved (2026-12-23)

- Running the December 21 production scripts unchanged on its own inputs reproduces every overlay file byte for byte: `conventions.json` 464662bb, `drug-set.json` 9be7bffa, `hospital-drug-ratios.jsonl` 41166244 (49,181,981 bytes), `summary.json` d8755433, `price-files.json` 043008aa, the coinsurance file, and `additional-prices.jsonl.gz` 0f2227e2 (`receipts/build-receipt-production-20261221.json`). Only `file-status.json` differs, by its date and the hashes of repository files that changed since.
- `scan.py` from this folder reproduces `private-lines.jsonl.gz` byte for byte (sha256 2c35e1ab912ef490…, 81,037,397 bytes, 1,678,500 lines of 77 filings).
- This folder's `build_overlay.py` with the 2026-12-23 rule changes switched off reproduces the same ratio file (checked with `scripts/repro_check.py` in the lane's work folder).

## What is outside the repository

- `private-lines.jsonl.gz` (81 MB; keeps source row locators, so it is not published) and the pinned archive projections it is read from (`hospital-prices/v1/files/SHA256/...`). Set `VALLEY_ARCHIVES` to their folders, separated by `:`.
- The vocabulary folder (2.2 GB: ASP limits, NDC crosswalk): set `VALLEY_RAW` to it. `drugs-7.jsonl.gz` is the 113-drug input lines (sha256 b47a7b2e…); pass it to step 1. Neither variable has a default.
- Size of the committed ratio file: 49 MB as text, 2.3 MB gzipped. The D1 loader (`ops/code_meanings_d1.py`), `ops/unified_hospitals.py`, three builders here and two tests read it as plain text; a gzip change needs edits in the shared `ops/` files, so the plain file stays.

## Rule changes since the December 21 build

- An amount reported as a **case rate** or **per diem** is one amount for a whole case or day. It gets no ratio (`bundled_amount_not_per_unit`), never a smaller one.
- The payer map's plan-group corrections are applied by the build: `../plan-group-corrections.json` replaces the name-word plan type, and names the map cannot place are plan type and group `unknown` (still part of the negotiated median, never part of a named group).
- `manual-unit-checks.json` is merged into `drugs/conventions.json` as `manual_check` ('checked by hand'). It does not change a file's decision, so no ratio moves.
- `shared-drugs.json`: per plan group and drug, the number of price files and publishers with a negotiated rate, and a bit mask over the file list to count drugs shared by any set of files.
