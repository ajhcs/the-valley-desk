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
