# Audited common-service staging

Use this optional, offline mode to prepare a new table from reviewed [archive](../archive.py) projections. The default [common-services command](../common_services.py) runs in Python. Neither mode publishes the table.

## Setup

Use Python 3.12 on Linux x86-64 in a dedicated environment, Rust with Cargo and base R. Set `RSCRIPT` to the Rscript executable if it is outside PATH. From the repository root, install the shared price dependencies and prime the Cargo cache once.

```sh
d=scripts/regional-data/hospital-full-prices
python3 -m pip install --require-hashes --only-binary=:all: -r scripts/regional-data/code-meanings/native/requirements.txt
cargo fetch --locked --manifest-path "$d/native/Cargo.toml"
cargo test --offline --locked --release --manifest-path "$d/native/Cargo.toml"
python3 -B "$d/native/test_services.py" -v
```

## Run

Set `FILES` to the terms-cleared manifest for this edition, `ROOT` to a verified local archive and `OUT` to a new private filename. Repeat `--archive ROOT` for each additional archive. Use a private local scratch directory in `TMPDIR`.

```sh
python3 -B "$d/common_services.py" "$OUT" --files "$FILES" --archive "$ROOT" --jobs 1 --engine native-audit
```

The command builds the locked Rust binary offline. It checks the filing identity, projection, relevant index buckets, shard receipts and indexed code counts. The manifest must have unique nonempty filing IDs and specify a lowercase SHA-256 for each pinned filing. Only an explicit null hash puts a filing on the missing list. A missing pinned filing or failed check stops the build. Verify the source archives separately before use. These selected shards cannot establish the integrity of an entire archive.

Rust retains every code field with a target digit sequence or a JSON escape. Python makes the final code-system match and retains the existing payer classification, amount eligibility and Decimal rounding. Cache entries for repeated payer and plan names last one filing. Polars and base R independently recompute counts, extrema and medians from the selected, unrounded amounts. Temporary tables contain cell numbers and amounts. The checks cover arithmetic within each group. Licensing, geographic eligibility and plan classification still require source review.

The native checks accept positive values with up to nine decimal places. At the largest scale in the table, using at least cents, each scaled amount must fit in 15 digits for exact R arithmetic. Checks fail outside that range.

For a new edition, compare the entire result with a separate Python run using the same inputs and current classifier. A classifier update can move negotiated prices across groups even with identical source filings. Preserve previously issued tables and their classifier versions. Review changed groups before considering a new edition.
