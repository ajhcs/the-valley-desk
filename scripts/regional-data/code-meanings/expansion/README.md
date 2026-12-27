# The 647-drug expansion

The original 113-drug panel and 534 additional CMS-ranked Part B drugs make up the [current panel](../drugs/drug-set.json). Each additional drug has a qualifying hospital-reported price per billing unit. The [filing inventory](price-files.json) covers 77 filings.

## Rebuild the current release

Run from this directory with Python 3.12. Keep the source lines, row locators and intermediate files in private storage. Set these environment variables first.

| Variable | Input |
| --- | --- |
| `VALLEY_RAW` | Pinned vocabulary directory containing the CMS payment limits, NDC crosswalk and other source files |
| `VALLEY_ARCHIVES` | Colon-separated directories containing the reviewed projections under `hospital-prices/v1/files/SHA256/` |
| `BASE_LINES` | Absolute path to the private `drugs-7.jsonl.gz` file alongside `drugs-7.jsonl.receipt.json` |
| `RUN` | Absolute path for a new private run directory |

The [baseline inventory](baseline/price-files.json) contains 75 filings. The standalone builder verifies the decompressed lines against the adjacent receipt. It regenerates 144,267 ratio rows from the 113-drug panel. The compressed baseline file has SHA-256 `b47a7b2eed062ff1004ed63bf7bf83ea79dd0799541b90e61dd257f4d28d78f2`.

```sh
set -eu
umask 077
: "${RUN:?}" "${BASE_LINES:?}" "${VALLEY_RAW:?}" "${VALLEY_ARCHIVES:?}"
export VALLEY_RAW VALLEY_ARCHIVES
export VALLEY_BASELINE="$RUN/baseline"
mkdir "$RUN"
mkdir "$VALLEY_BASELINE"
cp baseline/*.json "$VALLEY_BASELINE/"
python3 -B ../drug_prices.py "$VALLEY_RAW" "$BASE_LINES" "$RUN/private.jsonl.gz" \
  --listing "$VALLEY_BASELINE/price-files.json" --out "$VALLEY_BASELINE"
cmp baseline/conventions.json "$VALLEY_BASELINE/conventions.json"
cmp baseline/summary.json "$VALLEY_BASELINE/summary.json"
```

The expansion checks all five baseline JSON files against the reviewed copies and verifies that `$VALLEY_BASELINE/hospital-drug-ratios.jsonl` has SHA-256 `8ef9990dd89a03ddaa739075f57b5c8d10ff6c411ef352c18f83749d0445e2cc`. A missing or changed ratio row stops the build before it writes any output. Choose an absent or empty directory for `--out`. If a previous run stopped partway through, preserve its output and use a fresh directory.

The scan reads the archive projections. Compare the three public files with this release before building. The build reads the reviewed copies in this directory. It checks the private scan and receipt together before creating output.

```sh
python3 -B scan.py --out "$RUN/scan"
for name in scan-receipt.json price-files.json ranked-candidates.json
do
  cmp "$name" "$RUN/scan/$name"
done
python3 -B build_overlay.py --out "$RUN/out" --lines "$RUN/scan/private-lines.jsonl.gz"
python3 -B shared_drugs.py "$RUN/out/drugs" "$RUN/out/drugs/price-files.json"
```

A retained private scan matching the current digest can also supply `--lines`. The build prepares the billing crosswalk once, determines conventions for each filing and processes each amount directly. The standalone builder keeps its private JSON output. The expansion rechecks the per-unit price and Medicare ratio against the amount, divisor and payment limit before aggregation.

The build writes the expanded panel, conventions, 197,317 ratio rows and summary to `$RUN/out/drugs/`. The downstream context includes Medicare coinsurance and 340B file status. Compare the [build receipt](receipts/build-receipt.json) and [additional price groups](receipts/additional-prices.jsonl.gz) with the new files under `$RUN/out/receipts/`. The 340B status also reflects the current registration export, crosswalk and builder digests. Review any difference against its recorded inputs.

After reviewing the build, rebuild the dependent context with the program 340B, enrollment, HCRIS and quality builders under `../context/`. Enrollment requires PyMuPDF and the HCRIS builder takes `VALLEY_RAW` as its argument.

## Audit a native rebuild

Use the same private inputs, a new output directory, the [hash-locked dependencies](../native/requirements.txt) for Python 3.12 on Linux x86-64, and base R. Set `RSCRIPT` if Rscript is outside `PATH`. From this directory, run the public tests and then compare the full builds before adding any downstream files to either output.

```sh
python3 -m pip install --require-hashes --only-binary=:all: -r ../native/requirements.txt
python3 -B test_native_expansion.py -v
python3 -B build_overlay.py --out "$RUN/checked" --price-engine native-audit --lines "$RUN/scan/private-lines.jsonl.gz"
```

The default build uses Python. In `native-audit`, orjson decodes the private scan and writes the public ratio lines. Billing units, payment limits and dollar amounts still use Decimal. Polars groups eligible lines first by publisher, then across publishers. Keep repeated contracts and all original lines for a refreshed drug. Round only the final regional statistics to four places with ties to even. A half or quarter of a ten-thousandth can affect that rounding.

R independently rebuilds the publisher and regional medians from projected lines and membership, including the out-of-region and plan exclusions. It checks group membership counts, medians and ranges. It does not validate the original plan classification or confer reuse rights. `--price-engine native` skips R for profiling. An invalid input or failed audit stops the build. Start any retry with fresh output.

## Which scan belongs to each release

| Release | Compressed bytes | Price lines | SHA-256 of private-lines.jsonl.gz |
| --- | ---: | ---: | --- |
| Current 647 drugs | 81,039,959 | 1,678,567 | `60155f32a11d802dc8591aca45e5c65a68ce8dfd0872da4dbbc3c1f5a3d74589` |
| December 21, 2026 · 648 drugs | 81,037,397 | 1,678,500 | `2c35e1ab912ef4907da3a9aed8db00cdcbff6d6df59ffdc1e6a35a0488f0be45` |

[The current scan receipt](scan-receipt.json) has SHA-256 `5ff658a1b2e70595a565e4ba1d82354c239904e576725c9dd6ae4118af3764e8`. The current scan contains 67 more price lines across three filings. Both scans cover the same 77 filings. The [input check](scan_pin.py) pairs the receipt and compressed bytes. If either digest changes, verify the scan against the reviewed archives and review the pair together before updating it. Recompression alone can change the compressed digest.

For historical reproduction, use the December 21 scripts, source inputs and scan together with the [December 21 receipt](receipts/build-receipt-production-20261221.json). That build produced 49,181,981 bytes of ratios with SHA-256 starting `41166244`. The newer rules exclude J0874 because its only amounts were case rates.

## Price rules

- A case rate or per diem covers a whole case or day. It has no per-unit ratio and carries the reason `bundled_amount_not_per_unit`.
- [Reviewed plan corrections](../plan-group-corrections.json) refine the plan type inferred from names. Unknown plans count toward the pooled negotiated median and stay separate from named groups.
- [Manual unit checks](manual-unit-checks.json) annotate the filing conventions. They leave each filing’s decision unchanged.
- [Shared drug counts](../drugs/shared-drugs.json) include a file mask per plan group and drug for comparisons across selected filings.
