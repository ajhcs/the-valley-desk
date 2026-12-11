# Hospital payer and plan names

Hospital price files name payers and plans in free text. This directory lists every payer and plan name pair in the archived regional files and classifies each pair by payer organization, line of business and product. That classification identifies candidates for comparison with payer-posted Transparency in Coverage rates. A payer rate is tied to provider identifiers and a reported network. Matching the contract requires additional evidence.

## Files

- `observed.jsonl` holds one row per source file and name pair, with the publisher's exact spelling and the number of source records carrying the pair. `observed-files.json` lists the 51 source files by SHA-256 with layout, record counts and the full-price publication status.
- `payers.json` lists the payer organizations, with a `kind` and an optional `parent`.
- `rules.json` holds the patterns. `reviewed.jsonl` holds manual decisions, each with `payer_name`, `plan_name`, `payer`, `source_url`, `basis` and an optional `line` or `rate_comparison`.
- `aliases.jsonl` and `summary.json` are generated. Each alias row gives the status, payer, line, products, file count and record count for one distinct pair.

Payer and plan names are listed for all 51 files, including the 31 whose full prices are lookup-only. The names identify contracting parties and carry no rates. Inclusion was decided on December 9, 2026.

## Method

Text is lower-cased and each run of other characters becomes one space. Payer rules have two tiers. Specific rules name an organization. Generic rules name a family or category, such as an unidentified Blue plan. The payer name is read before the plan name and specific rules before generic ones. Every rule in the selected tier is tried, so the result is independent of rule order.

- `matched`: one organization.
- `conflict`: two or more organizations in the same name. The row carries no payer and lists the candidates.
- `unmatched`: no rule applies. The line of business can still be known.
- `reviewed`: a manual decision in `reviewed.jsonl`.

Category rules for Medicare, Medicaid, military, workers' compensation, self-pay and unnamed "other" read the payer name only. A plan label of `MEDICAID` describes the line and leaves the payer open. `plan_cites` lists another organization named in the plan, as when a parent carrier's row cites a leased network.

Line rules read `payer | plan`. `line_precedence` selects one line when several match. Medicare and Medicaid terms together give `dual-eligible`. A name with no line term is `unspecified`. `in_payer_file_scope` is true for `commercial` and `exchange`, false for the other lines and null for `unspecified`. Medicare Advantage and Medicaid managed care have no Transparency in Coverage file.

A `rate_comparison` applies only to the reported name pair in its `hospital_source_sha256`. `supports-alignment` records pricing evidence for the compared network. `distinct-hospital-schedule` records a separate schedule in the hospital file whose network remains unverified. At Thomas Jefferson University Hospital, `IBC / JCC001 PPO` supports alignment with Independence PPO. The two `JCC001_JCC002 Commercial` labels remain separate from the main PPO schedule. Their sponsors and network assignments remain unverified.

The Trinity Health Mid-Atlantic files carry a national payer list of about 750 names. Most have no regional rule and remain unmatched with a known line.

## Rebuild

`observe.py` reads the private full-price archive described in `../hospital-full-prices/README.md`. It checks each file's record count against the archive metadata.

```sh
python3 -B scripts/regional-data/hospital-payers/observe.py /workspace/path/to/private-archive
python3 -B scripts/regional-data/hospital-payers/build.py
python3 -B scripts/regional-data/hospital-payers/build.py --check
python3 -B -m unittest discover -s scripts/regional-data/hospital-payers
```

The tests check that every observed pair is classified once, that record and file totals are conserved, that a shuffled rule file gives the same result, and that every payer has a rule in use.

## Inpatient DRG schedule evidence

For new private case-rate findings, use [Schedule World Draft 3](SCHEDULE-WORLD.md). It checks index assignment, case-rate extraction and claim evidence against pinned sources. The original December replay and approved publication procedure follow below.

[The fixed comparison procedure](rate-comparison-procedure.md) defines the eligible dollar observations, exact EIN–NPI joins, network scoring, and tie checks. `compare_rates.py` is the repository reader for payer rate files and the canonical comparison entry point. It also reads the existing private hospital archive, so the earlier work-folder scripts are retained as run evidence. Use the repository entry point for subsequent runs.

Use the existing archived hospital inputs and the payer snapshot with its `files.json` receipt and `raw/` files. Use the retained private pattern parameter JSON with decimal strings for `fixed_offset` and `flat_payer_amount`. Choose an empty output directory on the private workspace volume outside the checkout.

```sh
python3 -B scripts/regional-data/hospital-payers/compare_rates.py \
  --price-archive "$PRIVATE_HOSPITAL_ARCHIVE" \
  --payer-snapshot "$PRIVATE_PAYER_SNAPSHOT" \
  --pattern-parameters "$PRIVATE_PATTERN_PARAMETERS" \
  --output "$PRIVATE_COMPARISON_OUTPUT"
python3 -B scripts/regional-data/hospital-payers/publish_schedule_evidence.py \
  --run "$PRIVATE_COMPARISON_OUTPUT"
python3 -B scripts/regional-data/hospital-payers/publish_schedule_evidence.py \
  --check --run "$PRIVATE_COMPARISON_OUTPUT"
```

`schedule-release.json` records the exact hospital SHA-256, payer file SHA-256, provider group and reviewed counts for the first release. `published-schedules.json` carries relationship types, counts, codes and source references. Each code belongs to exactly one relationship, and the exception reasons account for every unexplained code. The recurring dollar gap is the rounded payer-minus-hospital difference, and the record carries it as `offset_dollars`. Publishing that one whole-dollar figure was approved on December 9, 2026. The record carries the original source dates and provider-group pointer. Parsed amounts, the flat payer amount, agreement percentages, other hospital comparisons and full-run rankings stay in private output. The Jefferson and HUP regression cases use synthetic amounts with the observed agreement and unit patterns.

## Replay the December evidence

The [schedule model](SCHEDULE-MODEL.md) records the future comparison rules and the extractor partition claim. The historical replay uses the original December rules. Use Python 3.11 or later and the frozen private hospital archive, payer snapshot, pattern parameters and history bundle. Keep the history directory at the location declared relative to the historical fixture. Set the four input paths and a new empty private output path. From the root of this checkout, run:

```sh
python3 -B scripts/regional-data/hospital-payers/compare_rates.py \
  --price-archive "$PRIVATE_HOSPITAL_ARCHIVE" \
  --payer-snapshot "$PRIVATE_PAYER_SNAPSHOT" \
  --pattern-parameters "$PRIVATE_PATTERN_PARAMETERS" \
  --historical-fixture "$PRIVATE_HISTORICAL_FIXTURE" \
  --output "$PRIVATE_COMPARISON_OUTPUT"
```

Exit success requires the frozen report and panel checks, the Jefferson and HUP counts, and the eight payer-group identity corroborations. Review `accounting.json` for the disposition totals and `replay-validation.json` for the historical checks. A failure leaves a private diagnostic output directory. Use a fresh output directory for any rerun. The extractor also writes row and source evidence to private output. Use the reviewed projection command above to check the tracked public derivative.

## Evaluate a documented contract prospectively

Add `--prospective-scope "$PRIVATE_SCOPE_JSON"` to evaluate the frozen model on a documented schedule pair. The file contains a `comparisons` array. Each entry gives `id`, `reference_day`, `code_system`, `setting`, `billing_class`, `contract_evidence`, and the `hospital` and `payer` selectors.

- The hospital selector gives `sha256`, `payer_name` and `plan_name`. The payer selector gives `file`, `group_id`, `network`, `ein` and `npi`.
- Each side gives `version`, `version_source` and `terms` with `start`, `end`, `unit` and `source`. A side can use `units_by_code` to give a qualified code an explicitly documented `unit` and `source`. The comparison checks explicit payment units on the selected source rows before testing amounts.
- An optional `prediction` gives `kind` and `parameter` as exact text. Prediction support and misses close against the prediction denominator. The observed classification and unexplained count retain their own accounting. The model defines the support tests.

Review `prospective-relationships.json` in the private output. It records missing or incompatible evidence, relationship support and data exceptions. It can contain measured parameters and agreement proportions. Use `publish_schedule_evidence.py` for the separate reviewed public projection.

## Compare posted inpatient case schedules

Use the same `--prospective-scope` option with `basis` set to `posted_case_assumption`. Each comparison needs an `id`, `code_system` of `MS-DRG`, `setting` of `inpatient`, and `billing_class` of `facility`. Give the exact hospital revision and literal payer and plan labels. Give the payer file, its local `group_id`, the reported network label, and the EIN and NPI found together in that group. Include each reported code version when available. Any unstated hospital version leaves version equivalence unverified.

The comparison treats institutional `negotiated` DRG dollars for `ffs` and `bundle` arrangements and eligible hospital postings as case amounts. Explicit per diem rows have separate accounting. The private receipt includes the selected group, provider pointers, the code counts for each payment unit, and the [relationship tests](SCHEDULE-MODEL.md), including ratios rounded to three decimal places. Record the comparison rule and any prediction before the run. An optional fixed-ratio prediction may give a three-decimal string and `ratio_basis` of `posted_case_three_decimals`. The receipt describes the posted relationship. Contract terms and plan assignment still need independent evidence.

When the exact, fixed gap and fixed ratio tests yield no qualifying candidate, the posted-case comparison also checks for a `weight_table` relationship. Its private receipt gives the stated or inferred payer version, fitted hospital version, support counts for the two sides and their weight-adjusted ratio, and the unitless base-rate ratio. The `base_relationship` is `equal_base` at a rounded ratio of `1.000` and `scaled_base` otherwise. Scaled base shows a shared pricing construction. Contract assignment requires separate evidence. The reported hospital version is inferred from the fit. Any publication of these results requires a separate reviewed projection.

The analyzer loads the checked-in CMS IPPS Table 5 weights for versions 35–43 in `cms-ms-drg-weights.csv`. The [source manifest](cms-ms-drg-sources.json) records the publisher, URLs, retrieval timestamps, workbook tabs, weight columns, source and derivative SHA-256 values, and the reuse basis. The sources for versions 41–43 use the column with the 10% cap applied. Versions 37 and 42 use the correction-notice worksheet in the combined CMS workbook.

To verify the derivative from the publisher files, place each ZIP referenced by the manifest at `vNN/t5.zip` under one private archive directory. Run the following command from the repository root.

```sh
python3 -B scripts/regional-data/hospital-payers/cms_weight_tables.py --archives "$PRIVATE_CMS_TABLE5_ARCHIVES"
```

## Replay the December network evidence

Use the same private payer snapshot as the historical replay. Its `raw/` directory contains the pinned December tables of contents. The code and file joins can replay from already captured metadata receipts. The private `file-evidence.jsonl` receipts record exact source URLs, provider-section scope, literal network labels, matched billing pairs, and group-level institutional evidence.

To regenerate the file evidence, choose separate private output directories outside the checkout. Highmark uses the retained archive. The Horizon command opens a single stream at a time for the pinned November payload URLs, with a decoded byte budget of 384 MiB per file. Set `--institutional providers` for a provider-only scan. Use `--institutional full` without a byte limit to request a complete metadata traversal. Full-mode acceptance requires a complete billing traversal through the end of the payload. Use a fresh output directory if the roster, reader, scan scope or retained file version changes. `--retry-set-aside` retries set-aside receipts in the same scope. The reader discards negotiated values and does not write response bodies. A bounded scan can prove a positive institutional reference. A missing reference remains unknown until the billing scope is complete.

```sh
umask 077
python3 -B scripts/regional-data/hospital-payers/payer_file_evidence.py \
  --pilot "$PRIVATE_PAYER_SNAPSHOT" --payer highmark --output "$PRIVATE_HIGHMARK_SCAN" &&
python3 -B scripts/regional-data/hospital-payers/payer_file_evidence.py \
  --pilot "$PRIVATE_PAYER_SNAPSHOT" --payer horizon --byte-limit 402653184 \
  --output "$PRIVATE_HORIZON_SCAN"
```

Choose fresh private outputs for the joins, alias table, and membership report. Use the roster snapshot that generated the scan receipts. The membership join checks the recorded roster hashes and file version. The index join provides the full compressed digest for retained files or a compressed prefix digest with its exact byte extent. For a custom `--files` cohort, carry the same fingerprint fields from the pinned file descriptors. Missing or conflicting receipt scope leaves the membership unverified. The index and alias commands retain their historical behavior when called without the added evidence arguments.

```sh
python3 -B scripts/regional-data/hospital-payers/payer_index.py \
  --pilot "$PRIVATE_PAYER_SNAPSHOT" \
  --file-evidence "$PRIVATE_HIGHMARK_SCAN/file-evidence.jsonl" \
  --file-evidence "$PRIVATE_HORIZON_SCAN/file-evidence.jsonl" \
  --output "$PRIVATE_INDEX_TABLES" &&
python3 -B scripts/regional-data/hospital-payers/network_aliases.py \
  --tables "$PRIVATE_INDEX_TABLES" --join-tables "$PRIVATE_INDEX_TABLES" \
  --output "$PRIVATE_ALIAS_EVIDENCE" &&
python3 -B scripts/regional-data/hospital-payers/payer_network_membership.py \
  --index-join-dir "$PRIVATE_INDEX_TABLES" --receipts-jsonl \
  "$PRIVATE_HIGHMARK_SCAN/file-evidence.jsonl" "$PRIVATE_HORIZON_SCAN/file-evidence.jsonl" \
  > "$PRIVATE_MEMBERSHIP_REPORT"
```

`network-join-counts.json` reconciles the Highmark plan suffix and same-structure local file code. `horizon-families.jsonl` groups Horizon plans by their exact linked file sets. The index also writes plan, file and link tables with publisher dates, source hashes and unsigned URLs. A provider-section prefix digest records only the observed compressed bytes. Lexical agreement remains a separate descriptive measure. The alias report carries the candidate path from the hospital's product or family wording through the published file to its embedded name. A single observed label with an unread eligible alternative retains an incomplete candidate scope. A candidate becomes confirmed through the literal wording, original index links, and version-bound provider membership specified in the [schedule model](SCHEDULE-MODEL.md#network-assignment-and-label-collapse). The optional alias argument `--confirmation-input` takes a private JSON object with `cohort`, `index_links`, `membership`, and `billing_scopes` from the selected issuer and edition. The membership object is the report from `payer_network_membership.py`. Index links preserve each plan pointer and its own file pointers. Billing scopes key the exact hospital source SHA-256 to its admitted site IDs and EIN–NPI pairs. The directory must be complete before membership or absence can confirm. When a weekly header comparison flags a changed file, re-check the index edges and complete provider scope for that file and any set containing it before reusing an assignment. Confirmed file sets are checked for schedule equality only during comparison. [Cleared network assignments](cleared-network-assignments.jsonl) records the reviewed November evidence with literal wording, exact file links and version fingerprints. Lookup-only results, billing identifiers, negotiated values and raw provider receipts stay private.
