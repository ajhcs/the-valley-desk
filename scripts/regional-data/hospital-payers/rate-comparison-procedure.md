# Fixed procedure for comparing hospital and payer DRG schedules

Version 1, December 9, 2026. Fix these rules before the full-archive run. The regression checks use the previously inspected Jefferson and HUP 12-code panels.

## Inputs and unit of comparison

Use existing local hospital full-record archives and publisher manifests, the updated regional identity roster, and the retained Independence inter-plan and Highmark Blue Shield Pennsylvania local rate files and receipt. Run offline. Count each hospital source SHA-256 and each distinct payer JSON payload once. Report every available hospital archive, including no-join and no-rate cases. Reconcile archived source digests, archive receipts and payer file hashes.

The hospital unit is one source file and exact payer-name and plan-name pair. The payer unit is one carrier, literal network name and provider EIN–NPI pair. Keep Highmark file network codes attached to the literal name and treat them as separate if the same literal name recurs under multiple codes. Use a payer-side EIN and NPI recorded together in one provider group for a hospital site supported by the file’s reviewed crosswalk. Retain the matched site IDs, source relationship and exact identifiers. Compare multiple verified identifier pairs separately for shared hospital files. Keep file-local payer group IDs and raw pointers to support individual schedule checks.

## Rows and normalization

Include every inpatient-applicable DRG row with an explicit finite dollar amount. Read hospital negotiated-dollar fields in tall CSV, wide CSV and JSON. Read payer dollar-denominated negotiated prices through their referenced group IDs. Retain signed and zero dollars and flag their counts. Require an explicit inpatient or both setting. Keep original method, arrangement, modifiers and qualifiers, including percentage or algorithm fields if a hospital also posts a dollar amount. Method, per-diem status and modifiers do not gate the primary score. A standalone percentage, algorithm, allowed-amount statistic, gross charge or cash charge supplies no negotiated dollar amount.

Keep facility and professional billing classes separate. A hospital row with an unreported class enters the facility comparison with a flag. A reported combined class can enter each applicable class. Count unsupported or unreported setting and class values. Keep MS-DRG, APR-DRG and other named DRG systems distinct. Normalize casing, familiar spelling variants within each system and padding on entirely numeric codes. Keep bare DRG separate from MS-DRG where the publisher leaves the system unspecified. Preserve source code versions when present.

## Network agreement and ranking

For every plan and eligible payer network, score all shared codes within the same identifier pair and billing class. Deduplicate identical amounts within a code. Retain all distinct amounts. For two amounts, symmetric relative distance is `2 × |hospital − payer| / (|hospital| + |payer|)`. A zero paired with zero has distance zero. For each code, average the nearest distance from each hospital amount to the payer set and the nearest distance from each payer amount to the hospital set. Give the two directions equal weight. Average the code distances with one vote per code. **Fit score = 100 − 50 × mean code distance.** A score of 100 means every shared code has identical dollar sets. No-overlap pairs receive a coverage row without a numeric score.

Report overlap and each side’s eligible code count, exact-set agreement, complete set agreement within symmetric 1%, 5% and 10% distance, and codes with multiple amounts. Rank separately for each hospital file, plan, provider pair and billing class across both carriers. Prefer candidates with at least 10 shared codes and coverage of at least 25% of the hospital plan’s eligible codes. If fewer than two candidates meet that screen, report what is available and label any weaker comparison. Rank by the score rounded to six decimals, then shared-code count and stable network identity. Equal scores are ties even if ordering differs. Report the runner-up and lead in score points. Re-score the two candidates on their common shared codes and report the resulting lead and common-code count. A lead can inform identity review without establishing the plan or payment terms.

## Pattern checks

- Jefferson’s main `IBC / JCC001 PPO` schedule against Independence PPO group 362779 in the October 31 first inter-plan part. For every shared MS-DRG with one distinct amount on each side, record payer minus hospital dollars in the private run. Count gaps within ten cents of the fixed offset in the frozen private parameters, exact matches, and the ten most common whole-dollar gaps using nearest-dollar rounding with half-dollar ties away from zero. Report the full denominator, missing codes, ambiguous codes, and method breakdown. Apply the same fixed offset to the other facility comparisons. Keep the prior per-day example in the regression receipt.
- HUP `Personal Choice-IBC PPO` against group 36240 in the same payer part. Count distinct MS-DRGs matching the flat payer amount in the frozen private parameters. Record the DRGs, the hospital amounts where shared, and the number of separately linked provider pairs carrying that same level in the private run. Repeat across the other HUP provider groups and retained payer files.

The Jefferson regression compares the same intact payer group on the 12-code panel and checks eight near-offset gaps, one exact match, one other difference, one absent code, and one per-diem row. The expanded primary procedure includes that per-diem dollar and preserves its method. The HUP regression checks 11 explicit-dollar overlaps, nine and six overlaps within the two historical windows, and one explicit case-rate agreement. Also check multivalue scoring, ties and the common-code runner-up calculation on small deterministic fixtures.

## Deliverables

Pass `--pattern-parameters /path/to/private/pattern-parameters.json` with `fixed_offset` and `flat_payer_amount` as decimal strings selected before the run. Keep the source inventory, method and regression receipts, candidate scores and best/runner-up summaries, and row pointers for the pattern checks locally. The private extracts and observed parameters stay in the workspace.
