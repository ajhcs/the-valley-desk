# Schedule World, Draft 3

Use this offline checker for prospective inpatient institutional MS-DRG case-rate evidence. The [base model](SCHEDULE-MODEL.md) supplies the roster, index and historical comparison rules. The original Jefferson projection and its 239-code denominator use the original reviewed procedure.

## Run and verify

From the repository root, use Python 3.11 or later with a retained input manifest and an empty private output directory outside this checkout.

```sh
python3 -B scripts/regional-data/hospital-payers/schedule_world.py build \
  --manifest "$SCHEDULE_WORLD_MANIFEST" --output "$SCHEDULE_WORLD_RECEIPT"
python3 -B scripts/regional-data/hospital-payers/schedule_world.py check \
  --manifest "$SCHEDULE_WORLD_MANIFEST" --output "$SCHEDULE_WORLD_RECEIPT"
```

The checker reruns extraction, assignment and measurement from the pinned inputs, then compares every receipt byte. A failed check returns a nonzero exit status. The command never contacts publishers. Keep the manifest and outputs private because the assignments and relation receipts contain billing evidence and fitted values. An eligible claim is ready for publication review. This command writes review receipts to its private output directory.

## Manifest

Use one issuer index snapshot per manifest. File references are objects with `path` and lowercase `sha256` fields. Relative paths resolve beside the manifest, and absolute paths are accepted. The checker parses the same bytes whose SHA-256 it verified, and it checks that the roster it loads matches the pinned roster hashes. Use expected hashes from the retained acquisition and archive records.

| Field | Input |
| --- | --- |
| `version` | Integer `1`. |
| `snapshot` | `issuer`, published `url`, ISO calendar `posted_on` and `document` file reference to the raw index JSON. When the filename or publisher metadata cannot substantiate the snapshot date, add a `posting_receipt` file reference to a retained JSON record carrying `url`, `sha256` and `posted_on` for that index. |
| `roster` | `sites` and `identifiers` references to the roster JSON Lines for this run. |
| `terminology` | Reference to reviewed terminology JSON Lines. Reuse the literal payer and plan labels in [the terminology table](network-terminology.jsonl). A documentary exact plan identity takes precedence within the scope. |
| `hospital_inventory` | Reference to the `source-inventory.json` array produced by the canonical archive comparator. Each selected revision needs the source URL, posting date, site IDs and roster pairs. |
| `hospitals` | One record per selected source `sha256`, with `meta` referencing its `meta.json.gz` and `archive_receipt` referencing its native archive receipt. Each entry in `labels` has a unique run-local `id` and literal `payer_name` and `plan_name`. The adjacent archive shards are verified against the pinned logical rows digest. |
| `providers` | Records with `url` and `payload` references to the full retained gzip rate files. Omit unavailable payloads. Their indexed files remain candidates with unknown membership. |
| `requests` | Review requests with unique `id`, `form` and a list of hospital label IDs in `labels`. See the forms below. |
| `scope_documents` | Optional reference to a JSON array of reviewed file, network, group and case-unit scope records. |
| `approvals` | Optional reference to a JSON array of separately retained user approvals for exact dollar gaps. |

The index determines the full candidate list across its linked file dates. A documented exact plan identity applies within the documented family: an occurrence that the issuer's mapping places in another family is outside scope. An occurrence whose family neither a coded file name nor a published title determines stays in scope, whether or not its link is usable. The checker enumerates the scoped occurrences a second time, separately from assignment, and rejects a receipt whose occurrences, candidates or unusable links differ (E4).

Only a complete provider scan bound to the compressed file and roster can establish presence or absence. A listing for the site's EIN without an admitted NPI remains unknown. So does a file with provider groups listed inline in its rates, which the scanner does not read, or with a provider tax ID it cannot read. The provider-group network name must be recoverable from the raw file. All applicable groups must be evaluated unless documentary scope identifies the relevant ones.

### Scope and claims

A scope record names `label`, `hospital_sha256`, `snapshot_sha256`, `file_url`, `file_sha256` and a `source` with its public `url`, `locator` and pinned `document`. Optional `networks` and `provider_pointers` limit the eligible groups to those that the source names. A scope with `documented_comparison: true` must supply both lists. It can support a descriptive shared-method or fixed-difference claim when the file is linked by the pinned snapshot and the required provider evidence is present. Its separately checked membership leaves ordinary network assignment intact. A documented comparison adds files to a label's confirmed assignment and never replaces them, so a claim must hold for the assigned and documented schedules together. Each claim source records this basis: the assignment status, the assigned files and the documented comparison files.

Hospital rows must post a facility or institutional billing class. A row billed as `both` combines professional and facility charges and stays outside the comparison. Each hospital occurrence in `extractions.jsonl` keeps its posted setting and billing class. Generic negotiated payer amounts require reviewed case-unit evidence. Under the corresponding scope record, `case_units` lists the documented `group_id` and `network`, with an optional exact `price_pointer` to limit the statement to one price occurrence. Price rows with other units, settings or unsupported qualifiers stay outside the case-rate comparison. Terminology, scope locators and approvals carry editorial judgments. The checker verifies the bytes and scope to which those judgments apply.

| Form | Request and evidence |
| --- | --- |
| `same_schedule` | One label. The default `identity: "tolerant"` requires at least 90% within $1 and reports the support and coverage of both sources. `"exact"` requires the same complete eligible domain and equal amounts on every code. |
| `shared_method` | One label. By default `base: "fit_only"` reports separate hospital inferred-version and payer stated-version fits against the locked CMS tables. `"equal_base"` or `"scaled_base"` also require a joint test on the common weight-covered codes. |
| `fixed_difference` | One label and an exact nonzero decimal-dollar string in `gap`. Qualifying additive support and its coverage must agree across the eligible group comparisons. The approval record must contain `rule: "schedule-world-draft-3"`, `form: "fixed_difference"`, match the `scope_sha256` listed for that label in `scopes.jsonl`, and contain the exact `gap` and a retained `approval_ref`. The gap is compared as a decimal amount, so `"500"` and `"500.00"` match. An approval for a different scope or gap cannot be reused. |
| `disagreement` | At least two labels from the same single-site hospital revision and index snapshot. Group counts require direct agreement inside each group and direct difference across groups on both sides. Supported pair findings can be retained when a grouping cannot be established. |

Unless a stricter rule applies, direct comparisons require ten comparable codes, 25% coverage of the hospital's eligible domain and two distinct hospital amounts. Pair tests apply coverage and diversity to both sides. Claim evidence identifies the hospital file and index snapshot dates separately.

## Receipts and tests

`assignments.jsonl` records the complete candidate scope and the disposition of each literal label. `extractions.jsonl` preserves source locators and code dispositions. `relations.jsonl` records the exact arithmetic, comparable codes, support, parameters and exceptions. `scopes.jsonl` binds the evidence needed for a future fixed-difference approval. `claims.jsonl` contains review dispositions. `accounting.json` closes the registered input occurrences across the pipeline stages. `run.json` records the rule, the manifest and snapshot hashes, and the CMS table digests.

`ScheduleWorld.lean` proves the assignment outcomes for a given candidate list under assumption A1, the per-code schedule identities and the grouping rule's boundary cases. Under A1, any sole surviving candidate is the actual file; the positive witness is what establishes the confirmed file's membership from evidence. Candidate completeness is checked by E4, not proved.

For a new insurer cohort, record anticipated version strings, stated-version CMS fit rates, within-file equal or proportional group-pair shares and plan occurrences with several file links before examining the measurement results. Preserve the resulting evidence and run the checker before review.

```sh
python3 -B -m unittest discover -s scripts/regional-data/hospital-payers
lean scripts/regional-data/hospital-payers/ScheduleWorld.lean  # 25 theorems
lean scripts/regional-data/hospital-payers/ExtractorPartition.lean
python3 -B scripts/regional-data/hospital-payers/publish_schedule_evidence.py \
  --check --run "$PRIVATE_ORIGINAL_JEFFERSON_REPLAY"
```
