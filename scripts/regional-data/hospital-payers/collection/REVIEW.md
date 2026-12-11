# Review of draft 1, and what changed in draft 2

December 11, 2026. An agent that had not seen the author's reasoning reviewed draft 1 adversarially, with the code and probe scripts. Draft 1 is kept in `draft1/`. Probe numbers P1–P13 refer to the reviewer's probes. Each is now a test in `test_validate.py`, except P11 and P13, which are part of the valid fixture.

## Unsound findings

| # | Finding | Change |
| --- | --- | --- |
| 1 | The candidate set was silently assumed complete | Every label carries ⊥, "something not collected". Only a closed-universe witness (E4) or positive identification removes it (§5.1) |
| 2 | The soundness claim was a trivial lemma; the step from observation to constraint was unwritten; free-text roles needed interpretation; the window was a hidden persistence assumption | Rule table R1–R9 with the assumptions each uses (§5.2). Typed fields with closed lists. Persistence made an explicit, reported assumption (§5.3) |
| 3 | Predicate choice, negation and scope escaped the literal rule (P1) | `polarity` and `qualifiers` fields. Arguments match whole values or word sequences. Text-sourced observations count only when a second agent records the same claim |
| 4 | Authority came from the agent's self-declared source kind (P6) | Authority comes from the publisher register: publisher equals controller. Source kind only organizes work. Amount checks are by content |
| 5 | A notice of future termination wiped out later evidence | Only `terminated`, evidenced on or after its effective date, removes worlds. `terminating_notice` changes nothing |
| 6 | A valid witness could back a false absence; witnesses were unchecked (P12) | Witnesses recounted from bytes and tied to a predicate's negative rule. Blocked searches cannot be complete. Schedule C absence is not a negative. Name searches never support absence |
| 7 | Machine resolutions could be fooled (P5) | `key_in_excerpt` needs exactly one key of the type, as a formatted token, plus the literal as whole words. Registry matches need the exact name. Literal type must fit the entity type |
| 8 | Prices and keys could leak (P8) | Content-based amount check (amount-named fields and any decimal). Secret parameters (`access_token`, `X-Amz-*`, `X-Goog-*`, `sig`, `key`, `token`, `credential`) redacted and checked in every string of every record |
| 9 | Provenance holes; text locators could join CSV rows (P4, P9) | Provenance must reach a search without cycles. CSV and price files take structured locators only |

## Blocking findings

| # | Finding | Change |
| --- | --- | --- |
| 1 | Roles naming the artifact could not be literal | `@artifact` and `@publisher` for roles listed in the vocabulary |
| 2 | Hospital label rows were impossible: amount column names tripped the check (P7) | `csv_row` with `columns`; amount check looks at values, not names |
| 3 | Time rules made index, rate-file and Form 5500 evidence useless | Time rules per predicate: `posting`, `stated`, `plan_year`. Context excerpts carry dates kept away from the main excerpt |
| 4 | Normalization false failures (P2, P3, P11, P13) | Inline tags don't split words; link targets kept; zero-width characters removed; Windows-1252 fallback; JSON values compared as values; more date forms |
| 5 | Cross-unit evidence; directory network only in the query; key redaction broke matching; ID collisions (P10) | `--corpus`; search-query context; redaction is part of normalization; separate `id` (where) and `claim` (what) |
| 6 | Scale: whole CSVs in memory; zip files | CSV rows streamed; zip members read directly |

## Weaknesses

| Finding | Change |
| --- | --- |
| Hospital and insurer both treated as authoritative for a hospital's label | `labelling_party` controller |
| Directories and lists often wrong; physician affiliations | Facility-level only; stated-complete lists only for absence |
| Price-file networks against marketed networks would make false contradictions | Treated as different variables, linked only by a judgment resolution |
| Blind coding not independent | Claim keys compared across separate records. Different instructions or models recommended, and recorded |
| The 60/120/240 windows tested stability, not truth | Replaced by per-predicate persistence, reported as an assumption at half and double |
| `occurrence` didn't locate anything | Text locators carry an exact `start` offset; a `find` helper gives it |

## Cuts

- Predictions are now optional.
- `occurrence` and the triple window are gone.
- `documented_alias` is folded into `judgment`.
- Second coding is targeted at records that decide a world.
- Web searches are no longer rerun in audit.

## Kept from draft 1, judged sound by the reviewer

- Hashing bytes as served, and the derived-artifact chain.
- Deterministic IDs.
- The NPI check digit.
- JSON pointer escaping.
- Real-path containment under `private/`.
- The E2-style membership negative.
- `accepts_insurance` as lead only.
- Contradictions reported, never resolved automatically.
- Open universes reported as coverage.
- The Medicare-weight fingerprint caveat.

## Nits

| Nit | Status |
| --- | --- |
| Colons in IDs | `%3A` encoding, fixed segment counts |
| Strict pointers | Done |
| File modes | Checked |
| `published_on` | Removed; dates come from observations |
| Canonical JSON is Python's, not RFC 8785 | It matches RFC 8785 for records without floats, which is the only kind allowed in excerpts from price files. Documented, not changed |

## Not yet done

- The publisher register and the constraint engine for §5 are specified but not built.
- Draft 2 has not had a second independent review.

---

# Second review (of draft 2), and what changed in draft 3

A fresh reviewer, who had not seen the author's reasoning, checked draft 2 and tested whether the first review's fixes held. Several did not. The main finding was a pattern: every way of letting agents hand-record structured files leaked somewhere:
- wrong role binding;
- injected values;
- amounts;
- unverifiable absence;
- impossible joins;
- slow scans.

**Structural change:** structured files are now read only by reviewed extractor code (existing Draft 3 readers for hospital files, indexes and rate files; S8 and S9 extractors to build). Agents acquire files, and read HTML and PDF documents, each document twice by blind coders in separate units.

| Finding | Draft 3 |
| --- | --- |
| U1: role binding unchecked; search-query injection; root pointers | Agents no longer record structured files. Search-query context removed |
| U2: polarity and typed fields on structured records unchecked | Extractors produce them by construction; reader typed fields are part of the claim and second-read |
| U3: absence inferred from counts; `covers.key` unchecked; inline groups | Absence is recomputed by the extractor's provider scan; inline or unreadable groups mean unknown (R4) |
| U4: name-keyed negatives | Complete-list absence needs every entry resolved to a key (R6). Coverage witnesses no longer support absence |
| U5: one ⊥ for the whole tuple; "documented insured" closing the universe; the extra controller path | Separate ⊥ for product, administration and file set. Closed universe needs administration resolved to insured. Only the labelling party removes ⊥p. Network-level statements when ⊥a remains |
| U6: one agent could pose as two coders; shared corpus; colliding IDs | Orchestrator-written `ASSIGNMENT.json`; agent and unit must match it; unit is part of `id`; agreement counted across units by the math |
| U7: key resolution from free text; unscoped literals; derived-artifact IDs | Machine resolution only from extractor `registry_identifier` records. Document EINs are leads. Resolutions carry scope. Claims use the root artifact |
| U8: R8 outside the world model; missing assumptions | R8 constrains the contract component only. A1a, A1b and A1d added; R1 requires the labelling party, affiliation, and an exact label-text match |
| Privacy: prices via `csv_cell`, octet-stream and zipped CSVs, integers, and notes | Agents can read only HTML or PDF, by whitelist, so price files never reach agent records |
| Privacy: secret variants | Any parameter named like key, token, sig, signature, credential, secret, password, auth or session, plus `x-amz-*` and `x-goog-*`. Scanned after decoding HTML entities and two rounds of percent-encoding. `author=` is not flagged |
| B1–B3: hospital CSV layouts, untypeable roles, Form 5500 joins | Extractors (CMS template and wide layouts in Draft 3's reader; S8 joins on ACK_ID) |
| B4: one-day validity; ±92 days for undated indexes | Persistence forward and back per predicate; archived snapshots preferred |
| B5: unusable witness kinds; duplicate pages; digit joining | Witnesses are for coverage only: `all_pages` (distinct pages, whole-number total), `listing`, `enumerated` |
| B6: scale | Streamed hashing; agents never touch large structured files |
| Claim-key variants | Arguments normalized and case-folded; normalized period required; `@publisher` limited to listed roles |
| HTML: inline link targets split names; hidden text; cp1252 guessing | Links listed separately; hidden content dropped; strict UTF-8 unless declared |
| Contradictions with persistence; qualifiers not computable; `partial` complete | Contradictions only on stated overlaps with equal qualifiers; qualifiers typed by dimension and applied only where the label's scope is known; only `found` or `none` can be complete |
| Cuts | `accepts_insurance` removed; negative rules kept only where a rule uses them; Q1 fingerprint left to Draft 3 |

**Residual risks, stated in the spec:**
- Two readers of the same model may share a mistake, such as a shortened name.
- Blindness depends on the orchestrator.
- S8 and S9 extractors are not built yet.

---

# Third review (of the extractors), and what changed

The Form 5500 and registry extractors were built against the real 2023 Form 5500 release, the IRS exempt-organization files and an NPI registry response. A fresh reviewer then checked them against those files.

**Confirmed sound:**
- The ACK_ID joins: no orphan Schedule A, Schedule C or code rows, and no duplicate keys.
- Welfare codes are clean uppercase pairs, so the 4A test never misreads.
- Flags take only the values 1, 0 or blank, and all dates are ISO.
- "Latest" holds one filing per plan year.
- No dollar column is read, and every output field is declared.
- `verify` catches edits, swapped inputs and code changes.

| Finding | Change |
| --- | --- |
| U1: the validator trusted any folder under `extract/registry` | `verify` writes `VERIFIED.json`, bound to the bytes of `RUN.json` and the observations. The validator requires a matching receipt, folder = run_id, and a current code hash. Only the orchestrator writes `extract/`; the math re-verifies |
| U2: IRS sort names often belong to someone else ("Rutgers University" was the New Jersey Academy of Science) | Sort names are a typed field only and never resolve |
| U3: in group exemptions the listed name is the parent's | Only independent organizations (AFFILIATION 3) have `legal` names; others are `group_listing` and never resolve |
| U4: uniqueness within PA, NJ and DE is not identity | EIN resolution needs the national IRS files (now run: 1,990,081 records) and `scope.state` matching the record's state |
| B1: a broken run folder crashed the validator | Reported as a warning and skipped |
| B2: NPI resolution by machine can never succeed | Stated in the spec; needs an NPPES full-file extractor; CCN preferred for facilities |
| Dollar amounts in free text | Text that looks like money is dropped and counted (80 contract numbers in 2023) |
| Health rows dropped silently | Filings with a health-related Schedule A row are kept even without 4A (1,161), and every Schedule A row on kept filings is emitted with a `health_related` flag |
| NAIC codes such as 00000 or with a lost leading zero | Normalized: padded and flagged, or set to null and counted (22,724 unusable) |
| Plan entity type dropped | `plan_entity_code` and `dfe_entity_code` kept as filed |
| Schedule A plan mismatches unmarked | `plan_mismatch` flag plus the schedule's own EIN and plan number |
| "dataset_year" misleading | `dataset_release`, with a plan-year histogram; the math takes the latest `date_received` per plan year across releases |
| Code hash missed the Python and Unicode versions | Added |
| Nits | Always-blank count field dropped; rows without codes labelled `none`; `form_id` and `row_order` added so distinct rows have distinct claims; registry fields in the vocabulary |

**Checked on the real data after the fixes:**
- All four failing cases from the review are rejected.
- Five real system names resolve: Penn, Virtua, Main Line, ChristianaCare and Temple.
- Rutgers' own legal name is rejected because it heads a group exemption. Conservative by design: it goes to two readers.

**Not done:**
- An extractor for the CMS hospital list (the CMS data site refused our client).
- An extractor for the NPPES full file.
- Schedule C service code meanings (the DOL instructions page refused our client).
- The Form 5500-SF.

## Post-collection qualifier correction

The validator now hashes each qualifier's typed value alongside its dimension and normalized quoted text. Two regression tests cover a typed-value disagreement and reordered qualifiers. The first-wave migration recomputed 337 observations across 38 units. It changed 99 claim keys, preserved the observation IDs, and reproduced all six original extractor runs under the new code hash. The historical version remains in the campaign's revision archive.

## Draft 3.2: vocabulary additions for the constraint engine (December 11, 2026)

The first engine run on wave 1 showed three places where no evidence could ever satisfy a rule, because the vocabulary had nowhere to record it:
- **Publisher register.** No literal type existed for "this URL prefix belongs to this party". Added `publisher_prefix`; mappings are `judgment` resolutions, so two blind readers must agree.
- **Administration.** ⊥a could be removed only by a labelling-party statement, and no predicate carried one. Added `label_administration` (typed `insured_only`, `self_funded_only`, `both`), with rule R1a.
- **Document date.** R8 needs the document dated on or after the termination's effective date; observations had no document date. Added `document_date`, a claim about the document itself, so its date is agreed like any other claim and joined through the root artifact.

All three live in `vocabulary.json`; `validate.py` is unchanged, so every extractor run's code hash still holds. The 44 wave 1 units still validate with 0 errors. Three tests were added to `test_validate.py` (47 pass).

### Review of the draft 3.2 additions (December 11, 2026)

An independent review of the three additions found four unsound paths. All are fixed in the vocabulary, the spec and the engine. `validate.py` is still unchanged.

- **`both` was a choice.** R1a intersected `both` with `insured_only` into {insured}. Each statement is now an exact set. Different statements are a contradiction where their stated periods overlap, otherwise a change. R1 now follows the same §5.3 rule.
- **Label matching ignored the payer.** The same plan text appears under two payers in wave 1. `label_means` and `label_administration` now require `payer_text`, and both halves must match.
- **`document_date`.** A quoted `document` value, or a statement's date, could stand in for the page's own date.
  - The engine now uses a date only when `document` is `@artifact` and the cue is a document-date word printed immediately before the date.
  - It takes the earliest date when there are several.
  - `cue` is a required role.
- **The register had no anchor.** Prefixes now need agreed `publishes_at` evidence: a site naming itself (A-site) or a delegation stated under the same party's registered prefix.
  - Nested prefixes of another party, whole shared hosts, ports, user info, dot segments and readers' case differences are refused.
  - A malformed port no longer crashes the run.

Also fixed:
- R8 is blocked by a later `in_network` or `renewed` statement.
- The R8 table row had duplicated cells; its line-of-business text now matches the engine (`all` only).
- DESIGN.md had stale lines.

Still not enforced by the validator, only by the engine:
- the document-date cue's position;
- prefix format;
- the rule that `insured_only` names no administrator.

## Wave 3 evidence review, December 11, 2026

The working results, provenance, counterchecks and limitations are in the [Wave 3 report](../evidence-wave3-20261211/REPORT.md). The original engine, validator, vocabulary, published schedule and extractor dependencies retain their hashes.

- **Authority.** Both isolated readers recorded the same 14 direct Jefferson hrefs. A separate check encoded only spaces, verified the publisher and required equality of the whole target path for all 12 roster links. The remaining five labels lack registered file URLs.
- **Malformed IDs.** Keep the existing rule for both engine modes. A damaged value can hide a hit. The separate [positive pointer check](extractors/partial_pairs.py) reuses the frozen scanner and requires matching coverage. The [proofs](engine/Membership.lean) include the counterexample for unreadable data, the same-group condition and the limits of identification.
- **Native scanner.** Review found container values could escape a type check where the group ID, external location or tax-ID type/value should be scalar. [Regression tests](frozen-scanner-v1/extractors/test_shape_audit.py) exercise objects and arrays for all four fields. The [guarded audit](frozen-scanner-v1/extractors/shape_audit.py) compiled the added checks against the pinned version and reproduced coverage on all 544 applicable payloads. The archived dependency remains unchanged. Use the guard for future scans and version the native dependency before next intake.
- **Index scope.** All nine parsed bodies had incomplete plan identity. Six also redacted locations. A per-body parse flag could let a future partial source stand for a family under the existing engine's R3 test. The [Wave 3 check](../evidence-wave3-20261211/operators/closing_checks.py) and certification reject a positive flag in this cohort. Require dated issuer authority, enumerated coverage and product-specific plan links before treating a future response as complete. Keep sponsor and issuer scopes separate.
- **Reconciliation.** Total counts alone cannot distinguish substitutions of one excluded URL for another. The [countercheck](../evidence-wave3-20261211/operators/certify.py) also asks the engine about every single URL in receipt-only mode. It checks the specific blocker indicating an otherwise complete miss, requires the actual verified replay and compares exact witness sets. The half and double windows are checked independently. No receipt-only result authorizes removal.
- **One bounded collection exception.** The operator approved the nine specific [Labor Department ZIP requests](../evidence-wave3-20261211/collect/S8/wave3-labor/PROTOCOL.md). This approval does not extend to other URLs. The existing pinned PDF runtime is available, and the collection spec's earlier missing-tool entry was corrected.
- **Native scanner, fixed after review (scanner version 2).** The guard is now in `tic_scan.c`, and `business_name` is covered too. A rerun on the same inputs changed no coverage entry, no observation and no engine output ([MEMBERSHIP.md](extractors/MEMBERSHIP.md#scanner-version-2-december-11-after-wave-3)). Version 1 is kept in [frozen-scanner-v1/](frozen-scanner-v1/), so the membership corpus and wave 3 still reproduce.
