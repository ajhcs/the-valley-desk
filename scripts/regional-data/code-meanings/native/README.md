# Audited hospital price staging

Use this for the drug price portion of [glossary staging](../README.md#loading). It runs offline after setup. The Worker and the scheduled directory refresh need no new software. Staging writes local SQL and a receipt. The existing review, pairing and activation steps still apply.

## Setup and verification

Use Python 3.12 on Linux x86-64 in a dedicated virtual environment, Rust with Cargo, and base R with Rscript. The Rust crate has no external dependencies. The Python wheels are pinned for this platform. Run from the repository root.

```sh
native=scripts/regional-data/code-meanings/native
python3 -m pip install --require-hashes --only-binary=:all: -r "$native/requirements.txt"
cargo test --manifest-path "$native/Cargo.toml" --locked --offline --release
python3 -B "$native/test_prices.py" -v
```

The last command stages the current generation in a temporary directory. It checks that its revision matches the published filing manifest. CI runs these checks alongside the original Python suite. Set `RSCRIPT` to the path of an alternate Rscript executable if necessary. `POLARS_MAX_THREADS` bounds the Polars pool. Set `CARGO_TARGET_DIR` outside the source tree when using a read-only checkout.

## Data contract

- `--price-engine native-audit` reads canonical, sorted-key JSONL from the verified expansion receipt. Polars must reproduce every source byte, including null fields, payer strings and order. It groups each drug and filing by price kind, plan type and pooled eligibility. Cash and gross remain separate. The unknown plan group stays in the pool. Self-pay, supplemental and military lines remain outside it.
- The same Python code determines the regional boundary, the union of home and filing counties, the filing-only sensitivity and the reviewed grouping of duplicate lists. Missing filing scope stays unknown. Grouping requires both reviewed source hashes, the same provider and price list, and the exact checked line set. A publisher name must be present and unpadded.
- For each selection, Polars supplies Rust with integer selection and publisher keys and one ratio per eligible line in ten-thousandths. Rust takes the median within publisher, rounds to even, then takes the equally weighted median across publishers and rounds to even again. Counts are preserved below three publishers and the median is withheld. A large underlying amount count does not give a line extra weight.
- Base R reads a temporary projection of the original lines and the selected file memberships. It independently checks eligibility, bounds, both rounding steps, counts and withheld values. It must reconcile every requested selection. Only the aggregate confirmation is logged. A disagreement stops staging before any SQL is written.
- `--price-engine native` runs the same calculations without R for local profiling. Use the audited mode for publication. `--price-engine python` is the default compatibility path with decimal arithmetic. It also supports historical inputs outside the canonical native schema. The native paths fail on invalid input or missing dependencies, with no automatic fallback.

R checks the selected groups supplied to it. It cannot independently establish that a hospital belongs to a county or that two publisher names represent the same contracting entity. Keep the original filings, source receipts and dated review. These county figures start from published line ratios. They do not replace the distinct regional calculation that uses the original unrounded ratios.
