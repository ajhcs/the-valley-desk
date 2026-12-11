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
