# Constraint engine: design and pre-run predictions

December 11, 2026. Written before the first run on wave 1. The engine implements §5 of [COLLECTION-SPEC.md](../COLLECTION-SPEC.md).

## What it computes

For each target label (one hospital file revision, payer text, plan text, analysis date `t`), there are three components, each with a "not collected" candidate:

| Component | Candidates (adding is always sound, so leads may add) | Removed only by |
| --- | --- | --- |
| Product or network | Plan names in every collected index, names in agreed documents, plus ⊥p | R1: the labelling party's own definition |
| Administration | Insured, administrators named in Form 5500 filings, plus ⊥a | R1a: a labelling-party `label_administration` statement (draft 3.2) |
| File set | Every file linked from a collected index, plus ⊥f | Closed universe (complete index for `t` and administration resolved to insured), or a labelling-party definition naming the file or plan |

**Removals need hard evidence.** A record is hard when all of these hold:
- it is extractor output from a verified run, or a claim two blind readers agreed on in clean units;
- its publisher, looked up in the publisher register, is the predicate's controller for this label;
- it is valid at `t` under its persistence;
- its qualifiers are compatible with the label's known scope;
- every name it uses is bound to an entity by an agreed or registry resolution.

Rules applied: R1, R2, R3 and R6 remove candidates. R7 only adds them. R8 marks the contract component. R4 and R5 need membership-extractor runs; when none exist, the engine reports that rather than guessing.

**Contradictions.** These are hard records with the same predicate and arguments but opposite polarity, or conflicting contract statuses, whose stated periods overlap without persistence and whose qualifiers are equal. They are reported, never resolved.

**Two modes.**
1. **Strict:** the spec's rules, as written.
2. **Optimistic bound:** every agreed claim is treated as published by its controller, every name as resolved where its text equals a candidate (case-insensitive), and every record as valid at `t`. If a label stays unresolved even here, more registers or resolutions over the current evidence cannot help; new kinds of evidence are needed.

**Time.** Persistence factors are 0.5, 1 and 2. A result marked as depending on persistence is reported at all three.

**Inputs.** The engine reads the corpus only:
- units that validate cleanly;
- extractor runs whose `VERIFIED.json` matches their bytes (`--verify` reruns them first);
- the publisher register, built from accepted `publisher_prefix` resolutions anchored by agreed `publishes_at` observations (draft 3.2; see COLLECTION-SPEC.md §3.5).

**Outputs.**
- `results.jsonl`: one record per label. Each record gives the candidates per component, every rule that fired or was blocked and why, contradictions, and the next evidence that would change the result.
- `SUMMARY.md`.
- `RUN.json`: input hashes and the engine's code hash.

## Changes after the independent review (December 11)

The review found no unsound path that fired on wave 1. Nothing could be hard yet. It found eight latent ones, all now fixed and tested:
- **Names.** A name binds only when exactly one accepted resolution has the right literal type and is scoped to the party whose usage it is (the publisher). Bare text never removes anything in strict mode.
- **Publisher register.** Matching requires the same scheme and host and whole path segments, so `hospital.example.evil.test` no longer matches. (Superseded by draft 3.2: the register now comes from anchored `publisher_prefix` resolutions.)
- **Dates.** Coarse dates use the narrow window: the days on which the record holds whichever day the coarse date means. That window may be empty. One-sided periods are points, not open-ended.
- **R1.** Definitions intersect instead of overwriting, and R6 removals apply afterwards, so the order of records no longer matters. Two different meanings give a contradiction.
- **R6.** It requires the label's hospital, the record's facility and the network all resolved, and the insurer to be the label's insurer.
- **R8.** It binds both parties to the label and requires line of business `all`. (Draft 3.2 added `document_date`, so R8 can now fire; see below.)
- **Contradictions.** Only facts about this label count, keyed by their bound arguments (insurer included). Contract statuses are compared, not polarities.
- **Labelling party.** The label's facility comes from a resolution of its name scoped to the hospital's own file. Its systems come from hard affiliation records the parent published itself.
- **Loading.**
  - Agreement is keyed on the claim alone.
  - Membership records are counted from any extractor.
  - R3 needs a complete index of the label's own family, valid at `t`.
  - Index validity follows §5.3: from retrieval, with the filename date as a lead.
  - `--verify` reruns every extractor run.
- **Output.**
  - Persistence dependence compares constraints only.
  - Candidate counts are split into index plans, document networks and administrator name texts.
  - The next-evidence list names prerequisites.
  - `SUMMARY.md` and input hashes are written.

**Still not implemented:**
- R2 and R6's stated-complete-list branches;
- R3's restriction of files to the product's plan links;
- R4 and R5 (no membership extractor exists);
- the smallest-conflicting-set report;
- A-archive handling.

## Predictions for wave 1 (written before running)

| # | Prediction | Basis |
| --- | --- | --- |
| P1 | Strict: 75 of 75 labels unresolved in all three components | No agreed label definition, no publisher register, no agreed resolution |
| P2 | Strict: 0 hard reader records, so 0 removals | Register is empty |
| P3 | Optimistic bound: still 75 of 75 unresolved in product and administration; 0 removals by R1 | Every agreed claim is affirmative; none is a label definition |
| P4 | Optimistic bound: R6 removes nothing, since there is no agreed denial or stated-complete list | Same |
| P5 | 0 contradictions in strict mode. The bound may flag AmeriHealth's Jefferson `in_network` against `terminating_notice`, but a notice is not a conflicting status, so 0 there too | Spec §5.2 |
| P6 | File-set component: ⊥f remains for all 75, since no index is complete and no administration is resolved | Index coverage flags are open |
| P7 | The next-evidence ranking puts hospital label definitions (R1) first for every label, then a membership scan of the retained files (R4 and R5) | §5.4 |

## Draft 3.2 (December 11): the three vocabulary additions

`vocabulary.json` gained four entries: the `publisher_prefix` literal type, plus the `label_administration`, `document_date` and `publishes_at` predicates. `label_means` gained a `payer_text` role. `validate.py` is unchanged, so every extractor run stays current.

The engine uses them as follows:
- **Register.** `build_register` accepts a prefix only with anchored evidence:
  - root: a site naming itself, under assumption A-site;
  - delegated: stated under the same party's registered prefix.

  It works to a fixpoint and drops nested prefixes of another party, whole shared hosts and malformed prefixes.
- **R1a.** Administration statements are exact sets. Equal statements set the component. Different ones are a contradiction where their stated periods overlap, otherwise a change. R1 follows the same rule.
- **R8.** It fires only with an agreed document date, the earliest on the same root document, on or after the effective date. The cue must be printed right before the date. A later `in_network` or `renewed` statement blocks it.

A second independent review found four unsound paths in the first version of these additions, all fixed. Details are in REVIEW.md. Tests: engine 56, validator 47.

## Wave 2 brief changes

Writing the wave 2 brief showed four places where evidence agents can actually collect would not have counted. All four are fixed, tested and recorded in the spec. The wave 1 results are unchanged.
- **Labelling parties.** The register's publisher of the URL the exact hospital file came from (matched by SHA-256, using the requested URL) is a labelling party. Affiliations count only with an owning relation, and their names resolve in the publishing parent's usage.
- **Register root.** The observation's `location` may quote the host or a parent domain, as site footers do. A page URL is refused.
- **Delegation.** The location must be exactly the prefix, so one linked file never grants its folder.
- **Undated statements** take their document's agreed `document_date`. With several dates, the statement must hold at t for every one.

Tests: engine 62, validator 47.

## Wave 2 replay changes

Two changes after the wave 2 collection. Both are tested and recorded in the spec.
- **Shared files.** A label's facility now needs every hospital name in its file resolved, all to one entity. Before, a file naming two sites with only one resolved took that one's CCN. ChristianaCare's file names West Grove and Aston, and only West Grove was resolved. The default test fixture had the same shape, so 31 tests depended on the gap; the fixture is now single-named, with explicit two-name tests.
- **URL comparison.** Path segments are canonicalized without changing the resource (RFC 3986 §6.2.2 case and unreserved decoding; WHATWG percent-encoding of characters a URL cannot hold). Jefferson's 12 links use literal spaces where the retained file URLs use `%20`; all 12 now match, and none did before.

On the wave 2 corpus only the ChristianaCare label changes: its facility is unset until Aston resolves. Tests: engine 64, validator 47.

## R4 and R5 (membership)

`membership()` applies R4 and R5 to every file the label's family index links, using the `membership` extractor's runs ([MEMBERSHIP.md](../extractors/MEMBERSHIP.md)).
- **Identifiers** come from the label's own hospital file run: header NPIs and the file-name EIN. In strict mode, the EIN counts only if the register gives its source URL (`ein_url`) to a party.
- **File identity** is `rate_key`: the URL with access signatures stripped, empty segments and other query parameters kept.
- **Captures.** Each URL maps to every non-derived capture `(sha256, retrieved date)`. A file is removed only when some capture is valid at t and every capture valid at t is complete, covers the identifiers, lists neither identifier and comes from a run reproduced in this replay. A witness (EIN with one of the NPIs) or any other listing keeps the file. So does any unscanned, undated or incomplete capture.
- **Output.** Each label's `files.membership` gives collected, removed, witnesses, remaining and why files stay. `all_collected_excluded` flags a label that lost every collected file. The summary has an R4/R5 table.

Tests: engine 73.
