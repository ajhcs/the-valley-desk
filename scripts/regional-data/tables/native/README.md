# Reviewed observation tables

Use the offline Polars engine to stage one or more reviewed observation tables. The regular Python path remains the default for both the scheduled loader and local staging. Native staging cannot load D1. It accepts only explicit, supported observation table IDs and an absent or empty output directory.

## Setup and tests

Use a dedicated Python 3.12 environment on Linux x86-64 and base R. Set `RSCRIPT` to the executable if it is outside `PATH`. Run from the repository root.

```sh
python3 -m pip install --only-binary=:all: --require-hashes -r scripts/regional-data/code-meanings/native/requirements.txt
export POLARS_MAX_THREADS=2
python3 -B scripts/regional-data/tables/native/test_tables.py -v
```

## Stage and compare

Set `RUN` to a private work directory. Both invocations below read the checked-in source snapshot. Run the comparison on the same date with the same Python and SQLite versions.

```sh
set -eu
umask 077
: "${RUN:?}"
set -- regional:acs-2024-health-insurance regional:acs-2024-poverty \
  regional:pa-vitals-births-deaths regional:cms-hospital-cost-report-history
python3 -B ops/regional_commons.py "$RUN/checked" "$@" --table-engine native-audit
python3 -B ops/regional_commons.py "$RUN/python" "$@"
diff -qr "$RUN/checked" "$RUN/python"
```

Polars reads the canonical CSV as strings, checks identifiers, preserves leading zeros, computes distinct geography and stratum mappings and converts the value and interval columns. The projection reuses the Python loader’s geography, measure, provenance and revision rules. It rejects duplicate keys before and after normalization. A new mapping option requires review before entering this path.

`native-audit` also gives R a copy of the original compressed table and the projection. R independently checks row order, keys, suppression flags, numeric values and missing cells. The source-specific checks cover ACS interval symmetry and insurance and poverty totals, Pennsylvania birth percentages including withheld values, and CMS covered days and margins. R must return the expected counts. These checks do not establish that a publisher’s figures are accurate.

Use `--table-engine native` for a timing run without R. Every selected table must finish with status `staged`. Discard partial output after a failure. Reviewed changes still go through the [normal load and review process](../../../../ops/regional-commons.md#loading).
