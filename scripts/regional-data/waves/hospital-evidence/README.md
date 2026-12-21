# Verified hospital evidence

Build this local wave from the final reviewed ledger and its reviewed source catalog. The collector's candidate files stay outside the wave. The importer produces the standard Commons `sources.json`, `records.jsonl`, and review-only `refresh.json`, along with the approved projection inputs. It runs without network access.

## Reviewed inputs

Each approved JSONL row carries a roster `site_id`, a `domain` of `capacity`, `finance`, `quality`, or `prices`, and a publisher artifact reference through `publisher`, `source_url`, `source_locator`, and the artifact's lowercase `sha256`. Set `scope` to the publisher's reporting grain, using `site`, `provider`, or `organization`. Retain the evidence for the roster link and reporting grain in `notes` or structured `details`. Record `period_start` and `period_end` with the precision the source provides, using ISO year, year-month, date, or `null`. Use one numeric `value` with its readable `measure` and exact `unit` as reported.

An omitted `decision` means approved in the final reviewed ledger. `hold` and `excluded` entries require a `decision_reason` and stay out of the projection. Their counts are written into the frozen inputs. A selected source must match both the exact publisher and the artifact URL. The importer keeps page fragments on citations while matching the retrieval URL. Use the optional `source_id` to disambiguate catalog entries. Provider and organization facts keep one source record identifier across their reviewed site links and leave the record's county empty. The site identifier links the evidence to a site page. The reporting scope and value identify what the publisher measured.

Each source catalog entry includes `source_id`, `publisher`, `title`, `url`, `reuse_evidence_url`, and `attribution`. The reviewer adds `evidence_urls` for exact artifact URLs besides the catalog URL and can keep the review rationale in `reuse_basis`. The wave uses the `hospital-evidence-` prefix for its source IDs. A review policy uses the reviewed catalog URL every 90 days by default. The reviewer can supply `probes` and `interval_days`. Admission requires review of the publisher's reuse terms and the exact fact, artifact, site link and reporting scope.

## Build and replay

Run from the repository root. Point `--out` at a new directory named `hospital-evidence`. The importer validates the complete wave before making that directory available.

```sh
python3 -B scripts/regional-data/waves/hospital-evidence/project.py \
  --approved "$ledger_dir/approved.jsonl" --sources "$ledger_dir/sources.json" \
  --out "$qa_dir/hospital-evidence"
python3 -B scripts/regional-data/waves/hospital-evidence/project.py \
  --inputs "$qa_dir/hospital-evidence/inputs.json" \
  --out "$replay_dir/hospital-evidence"
python3 -B -m unittest discover -s scripts/regional-data/waves/hospital-evidence
```

`inputs.json` freezes the admitted fact rows, reviewed source definitions, approval ledger digest and roster digest. Replay requires the same roster snapshot and reproduces all four files byte for byte. The standard Commons wave staging command can read the verified outputs for local SQL validation.
