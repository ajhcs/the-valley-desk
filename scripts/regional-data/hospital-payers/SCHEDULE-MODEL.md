# Hospital and payer schedule model

The prospective schedule rules were frozen December 9, 2026. Replay uses the December inputs, filters and rounding. The December 9 network evidence revision adds separate code and file joins.

[Schedule World Draft 3](SCHEDULE-WORLD.md) defines the offline path for new case-rate claims, with its own scope, receipt checks and review gates.

## Keys and evidence

| Layer | Key | Evidence that admits a link |
| --- | --- | --- |
| Site | Jurisdiction and facility ID, or supplemental roster ID | Licensing, enrollment or hospital evidence for a named inpatient site and physical address. |
| Billing identity | Nine-digit EIN and ten-digit organizational NPI together | A reviewed roster link supplies campus attribution. A payer group supplies pair co-occurrence. Record parent and professional-only scope. |
| Payer | Namespaced legal issuer ID | Filing metadata or issuer documents. Keep publisher and partner separately. Index plan key uses publisher, reported issuer, typed plan ID, market and supplied sponsor. Retain names and locators. With no ID, retain the occurrence and mark identity unknown. |
| Contract schedule | Hospital payload digest and literal payer/plan labels, or payer payload digest, network label/code and file-local provider reference resolved to the billing pair. Retain term and date scope. | Source locators identify published schedules. Confirm a shared contract through documents covering issuer, product, billing scope and effective terms. Price patterns describe published observations. |
| Network | Literal label and any reported ID scoped to issuer, source and dated release | Embedded metadata supplies the label. An index links plans to files. A hospital alias needs explicit issuer or plan-document evidence for network and scope. Patient enrollment needs separate evidence. |

**Cardinality.** A site can use several pairs (Jefferson Einstein Philadelphia) and a pair can serve several sites (HUP and HUP Cedar Avenue). An issuer can publish several schedule occurrences (Independence inter-plan). A hospital file can carry several schedules (Jefferson’s main PPO and affiliate entries). A file can serve several plan entries, and a plan can point to several files. Highmark’s Blue High Performance Network EPO variants point to files carrying three Highmark-local and three Independence inter-plan labels. Independence posting codes reuse payloads and files can bear several network labels. A logical schedule may serve several networks. The underlying cardinality remains unknown.

The original Jefferson comparison uses an inter-plan file listed by Highmark. The separate QCC file links the same Jefferson EIN and NPI to four provider groups carrying the Independence PPO label. The groups report different code sets, so keep the file-local provider reference in the comparison key. Which group serves the hospital plan and what distinguishes the four groups remain unverified. [QCC file listed by the Lower Merion Personal Choice index](https://storage.googleapis.com/ihg-dart-edw-mrf-prod-public/qcc/2026-11-01_45584_index.json)

## Invariants and tests

| Class | Claim and named test | Observation that breaks the claim |
| --- | --- | --- |
| Pipeline | `accounting_partition` gives each occurrence one disposition. Expansion keeps parent and child counts, including zero-child parents. | Missing, extra or duplicate ID, missing reason, or unclosed ledger. Stop the stage. |
| Pipeline | `identical_replay_bytes` pins inputs and options. `input_order_invariant` permutes source submission or identified occurrences, preserving file bytes and locators. | Any governed output digest changes. |
| Data | `identifier_format` checks EIN digits and NPI format/checksum. `one_amount_per_code` checks uniqueness within schedule, class, setting, unit and terms. `date_order` checks start ≤ end. | Invalid format, conflicting amounts or reversed dates. Report each violation and missing value without halting. |
| World | `paired_amount_agreement` divides supporting codes by comparable shared singleton codes on an independently established contract link. `index_label_agreement` tests distinct plan occurrences × unsigned file URLs. Collapse whitespace and casefold. Any match qualifies. Visible labels with no match are mismatches. Absent labels are unverified. Flag matches with discordant co-labels and keep literal labels. | A code fails its relationship, support falls below threshold, or a visible label set lacks a match. A mismatch measures lexical agreement. Establish misfiling separately. |

Report a secondary label × unsigned URL count within each index to show how employer group repetition affects the primary count. Keep the posted date and publisher update date separately.

## Network evidence

- Highmark’s suffix is a publisher-scoped code in the form `PRODUCT:ISSUER:378` followed by nine digits. A plan occurrence joins when its own reporting structure contains one local file set and the filename code agrees. File parts share the code. Retained, verified file contents supply the network label. Record missing code, missing local file sets, conflicting codes and unavailable labels separately.
- Horizon’s plan occurrence joins through the exact indexed Horizon-hosted file URL. A complete provider section supplies one distinct embedded network label. A second label falsifies the single-label file expectation. Group plans by the file codes they share. Preserve individual file scope for combined tiers and files whose code is reused in different products.
- Lexical agreement measures published plan and embedded network strings on the same edge. The edge comes from publisher code, reporting structure and file evidence. Hospital label terminology supplies a candidate crosswalk. A documented assignment is required to mark a hospital alias confirmed.
- File membership follows an admitted roster EIN and NPI together in a single provider group. Preserve every qualifying site and the file-local group pointer. A nested price record with literal institutional billing class supports institutional membership when its enclosing block references that same group. A partial scan may establish a positive witness. Absence requires inspection of the complete relevant billing scope. The CMS file schema defines the reference and billing-class fields. [CMS in-network schema guide](https://github.com/CMSgov/price-transparency-guide/tree/master/schemas/in-network-rates)

**Extractor statement.** For finite distinct occurrence IDs, `classify(id)` returns `Emitted(id)` or `Aside(id, reason)`. The two projected ID multisets partition the input. Thus `input = emitted + Σ aside(reason)`. Test empty, mixed, all-emitted and all-aside cases, repeated contents at different locators, invalid reasons and duplicate IDs. An unreadable payload fails at file level. The row denominator requires successful enumeration. The abstract partition has a [Lean proof](ExtractorPartition.lean).

## Prospective numeric tests

Align DRG system/version, code, class and setting. Count hospital-only, payer-only, multivalue, different-unit and unknown-term codes. Monetary comparison requires one amount per side, a common documented payment unit and effective terms covering the preregistered reference day. Keep publication dates distinct. Use exact source decimals `H` and `P`. Dominant relationships require ≥10 supporting codes, ≥25% evaluable hospital coverage and ≥80% support among evaluable codes. Offset and ratio support must span two hospital amounts. Resolve coqualifying transforms as ambiguous unless exact qualifies. Keep each numerator and denominator. Fitted parameters describe observations. Freeze parameters before testing predictions.

| Relationship and test | Numeric falsifier |
| --- | --- |
| Exact · `relation_exact` | `P ≠ H`. |
| Fixed offset · `relation_offset` | `sign(d) × floor(abs(d) + 0.5) ≠ b` for gap `d = P − H` and candidate nonzero dollar bin `b`. A gap of −1.5 rounds to −2. The cause remains unidentified. |
| Exact-rational fixed ratio · `relation_ratio` | For positive `H` and `P`, the exact reduced fraction `P/H` differs from the candidate ratio, excluding 1. The test uses source precision without cent-rounding. A zero or negative amount cannot support a ratio. |
| Flat payer amount · `payer_level_repeat`, `relation_flat_payer` | Payer-level repeat fails if fewer than 10 unambiguous payer codes share the exact level. A paired flat pattern fails without 10 comparable shared codes at that level spanning two hospital amounts and ≥25% evaluable hospital coverage. Below the applicable threshold report the occurrence count. Use all eligible payer codes for the payer-repeat denominator. |
| Different payment unit · `relation_unit` | Fewer than one code with two explicitly different units supports a code-level claim. For a schedule-wide claim require 10 supporting codes covering 25% of eligible hospital codes and 80% of shared codes with both units known. |
| Unexplained · `relation_unexplained` | At least one evaluable code failing the preregistered or uniquely supported transform establishes a code-level exception. At schedule level require ≥10 evaluable codes covering ≥25% of eligible hospital codes and zero qualifying dominant transforms. Multiple qualifying explanations remain ambiguous. Below coverage record insufficient evidence. |

## Posted-case comparison

`assess_posted_case` applies the same numeric thresholds to caller-selected inpatient facility or institutional DRGs under a stated posted-case assumption. Pin hospital file and alias, payer file and network label, and file-local EIN–NPI group before evaluation. Keep explicit daily rows in a separate scope. Include each eligible hospital code in the denominator. Evaluate shared codes with one distinct finite amount per side. Missing or conflicting amounts receive separate dispositions. A case-qualified posting supports a descriptive comparison. Common effective terms, payment unit, contract identity and exact network assignment require their own evidence.

For positive `H` and `P`, compute `floor(1000 × P/H + 0.5)` using exact source fractions. The bin reports three decimal places. A non-unit rounded bin qualifies as a fixed ratio with at least ten supporting codes, at least 80% support among all evaluable case pairs, at least 25% evaluable coverage of eligible hospital codes, and at least two distinct hospital amounts among supporting pairs. Use exact equality first. An offset and a rounded ratio qualifying together remain ambiguous. Exact rational support is measured as a separate diagnostic on the posted-case path. The strict documented comparison keeps the exact-rational rule above.

The user-facing kind is `fixed_ratio`. `ratio_basis` names either `posted_case_three_decimals` or `exact_source_precision`. `test_rounded_case_ratio_qualifies_without_exact_rational` checks the evidence threshold and excludes multivalued pairs. `test_rounded_case_ratio_requires_diversity_and_case_units` falsifies support from a flat hospital panel or the strict daily path. `test_rounded_case_ratio_prediction_uses_exact_boundary_arithmetic` checks both sides of a rounding boundary and keeps prediction misses separate from observed residuals. `test_rounded_case_ratio_does_not_hide_coqualifying_offset` checks ambiguity and exact precedence.

The `weight_table` test follows the exact, fixed gap and fixed ratio tests. For a positive singleton case pair on code `c`, calculate `P(c) / wP(c)`, `H(c) / wH(c)` and the ratio of those quotients. Each series requires at least ten usable codes and at least 80% of its values within 1% of its median. The receipt counts missing weights separately for each series and reports the median quotient ratio rounded to three decimals. Its joint support counts codes meeting all three tests. [CMS Table 5 provenance](cms-ms-drg-sources.json)

The payer uses its stated version when that table is held. The hospital uses the unique highest-scoring table. To infer an unavailable payer version, both sides need unique winners with runner-up support below 50%. Conflicting reported payer versions leave the fit unresolved. `test_different_weight_tables_recover_both_versions_and_base_ratio`, `test_same_table_keeps_fixed_ratio_first`, `test_each_share_and_the_joint_ratio_must_pass`, and `test_inferred_payer_version_requires_both_runner_ups_below_half` exercise these conditions. The inferred hospital version describes a fit to posted amounts. Verify any contract or clinical code equivalence separately.

The `weight_table` receipt marks `base_relationship` as `equal_base` when its rounded ratio is `1.000` and `scaled_base` otherwise. `test_base_relationship_uses_the_reported_three_decimal_ratio` checks the rounding boundary. A scaled-base weight-table result or a non-unit fixed ratio shows a shared pricing construction. It carries no evidence of a shared contract. Equal base supports schedule alignment at the reported precision. A contract link still requires the EIN and NPI together in the provider group, independent evidence tying the hospital label to the network, and verification of the contract terms.

Keep agreement proportions and monetary parameters private. Public results carry relationship types, counts and permitted sources. Unknown dates, exact plan assignments and causes stay open. The historical December replay retains its original filters and classifications.

Sources include the [site and identifier roster](../hospital-coverage/roster/README.md), [December comparison procedure](rate-comparison-procedure.md), [CMS payer index specification](https://github.com/CMSgov/price-transparency-guide/blob/master/schemas/table-of-contents/README.md), [Highmark December index](https://mrfdata.hmhs.com/files/378/pa/inbound/local/2026-12-01_Highmark_Blue_Shield_of_Pennsylvania_index.json) and [Horizon December index](https://horizonblue.sapphiremrfhub.com/tocs/202612/2026-12-01_horizon-healthcare-services_index.json).

## Check the proof

Run this from the repository root with Lean 4.36.0 available.

```sh
lean scripts/regional-data/hospital-payers/ExtractorPartition.lean
```

The proof establishes complete and disjoint membership, a reason for each set-aside occurrence, and conservation of total and per-ID counts for the abstract disposition function. Applying that contract to actual reader receipts requires separate tests.

### Network assignment and label collapse

[Literal terminology](network-terminology.jsonl) records exact hospital payer and plan wording, an explicit family disposition, and the source for each row. Keep the payer's original plan-to-file paths and scope them to a named edition and issuer. Confirm membership only through a complete provider directory bound to its file version, with a same-group EIN and NPI admitted to the hospital revision. A verified absence can eliminate a candidate. Unverified directory coverage leaves the assignment open. Several remaining files qualify as one assignment only when one indexed plan occurrence co-lists all of them. Prices are used after the assignment is fixed. This links a hospital label's published family to a payer file scope. The hospital's applicable contract remains unverified.

Compare pairs of literal hospital labels within one hospital revision and payer through their distinct confirmed files or sets. Require an unambiguous pair of file-local provider groups carrying a common admitted EIN–NPI. Every member of a confirmed set must meet the equality threshold against every other member. Exclude the set if schedules differ or their equivalence cannot be checked. Cross-set comparisons must produce the same pair class for every member combination. Both hospital and payer ratios use the same label order.

`AlignedLabelCollapseTests` checks both sides on at least ten shared facility inpatient MS-DRGs with one finite positive case amount per code. Equality requires 95% exact agreement. A scaled relationship requires at least 80% of ratios within 1% of the median and a median that rounds away from one at three decimals. Two scaled schedules agree when their rounded ratios agree. Count directional discrepancies, unequal rounded ratios and untestable pairs separately. Return counts and classes. Record label, file and provider group references in private pair receipts. Keep fitted values out of the output.

A full collapse has at least two hospital-equal, payer-scaled pairs and no pair that scales on both sides. Payer-equal pairs that agree leave this classification intact. A collapse with jointly scaled pairs is partial. Reverse and collapse evidence together is mixed. A reverse discrepancy alone determines a reverse outcome when no collapse is present. Consistent units have at least one testable pair and agreement on every testable pair. Keep the reason when no pair is testable or the observed pattern meets none of the roll-up rules.
