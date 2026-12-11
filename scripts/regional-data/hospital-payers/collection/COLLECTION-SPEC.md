# Evidence collection spec

Draft 3.2, December 11, 2026. This spec covers the step before the schedule rules ([SPEC.md](../ontology-spec-20261210/SPEC.md) and the Draft 3 checker on `codex/schedule-world-draft3`): how public evidence is collected so that the math built on it is sound.

Three adversarial reviews shaped it: two of the spec, one of the extractors. Their findings and the changes made are in [REVIEW.md](REVIEW.md); earlier drafts are kept in `draft1/`, `draft2/` and `draft3.1/`. Draft 3.2 adds three vocabulary pieces the constraint engine needed (§3.4, §3.5, §5.2); `validate.py` is unchanged, so no extractor run goes stale.

| File | Role |
| --- | --- |
| [vocabulary.json](vocabulary.json) | Predicates, roles, who reads each, controllers, typed fields, qualifier dimensions, persistence |
| [validate.py](validate.py) | Checks an agent work unit. `find` and `links` help agents locate excerpts |
| [test_validate.py](test_validate.py) | 47 tests, including qualifier claim-key regressions and the draft 3.2 additions |
| [extractors/](extractors/) | Form 5500 (S8), registry (S9) and membership (S1 and S4; [MEMBERSHIP.md](extractors/MEMBERSHIP.md)) extractors, `extract.py run` and `verify`, 19 + 11 tests (§3.7) |
| [targets.jsonl](targets.jsonl) | The first 74 labels to resolve |

## 0. The design in four rules

1. **Code reads structured files; agents read documents.** The following are read only by reviewed, tested extractor code:
   - hospital price files;
   - insurer and employer indexes;
   - rate files;
   - Form 5500 data;
   - registry data.

   Extractors bind every value to its role by construction, recompute absence from the bytes, stream large files, and never emit prices. Agents do two jobs: **acquire** files, logging every search, and **read** HTML and PDF documents.
2. **Every reading is done twice, blind.** A document reading counts as evidence only when two agents, each assigned to a separate unit, recorded the same claim without seeing each other's work. One reading alone is a lead.
3. **Authority comes from the publisher.** A statement is authoritative only when the party that controls the fact published it. Which source kind an agent says it used only organizes work.
4. **Nothing is assumed complete or permanent.** Something not collected is always a candidate, until a closed universe or a direct identification removes it. A fact holds only over its stated period, extended by an explicit, reported persistence assumption.

| Who | Produces | Checked by |
| --- | --- | --- |
| Acquiring agent | Artifacts (bytes as served, hashed) and searches (every query, with outcome and coverage) | Validator |
| Reading agent | Observations from documents, and resolutions of names | Validator, plus agreement with a second blind reader |
| Extractor (code) | Observations from structured files: labels, plan links, groups, billing pairs, filings, registry identifiers | Code review and tests; rerunnable on the stored bytes |
| Math | Constraints, worlds, statements (§5) | Rerunnable rules, Lean-proved core, Draft 3 checker |

## 1. What the evidence must answer

A target is a **hospital label**: one hospital file revision, plus the literal payer and plan text. Its **analysis date** `t` is the file's stated update date, or failing that the date it was served.

| Question | Meaning |
| --- | --- |
| **Q1 Contract** | Which hospital-system-by-insurer contract produced these rates |
| **Q2 Product or network** | Which product(s) or network(s) the label means at `t` |
| **Q3 Administration** | Insured or self-funded; if self-funded, which administrator |
| **Q4 Files** | Which public rate files carry those rates for the hospital's billing pairs at `t` |
| **Q5 Time** | Over which period the answers hold |

## 2. Entities and identifiers

Canonical IDs have the form `type:segment[:segment…]`. Inside a literal segment, `:` is written `%3A` and `%` is written `%25`. **A name never establishes identity on its own.**

| Type | Segments |
| --- | --- |
| `ein` | 9 digits |
| `npi` | 10 digits, Luhn check with prefix 80840 |
| `naic` | 5 digits |
| `ccn` | 6 characters |
| `state-facility` | state, ID |
| `system`, `insurer-family` | slug, defined by `affiliation` |
| `product` | insurer, state, market, literal name, year |
| `hios-plan` | 5 digits, 2 letters, 7 digits |
| `network` | insurer slug, literal name as published |
| `plan5500` | sponsor EIN, 3-digit plan number |
| `label` | hospital file SHA-256, payer text, plan text |

Files and indexes are identified by the SHA-256 of their bytes as served. Contracts have no ID: they are latent.

## 3. What agents write

### 3.1 Work units

Every unit is a folder. The orchestrator creates it and writes `ASSIGNMENT.json`; agents never write that file.

```
collect/<source-kind>/<unit-id>/
  ASSIGNMENT.json   {"unit": "...", "coder": "...", "role": "acquire|first_reader|second_reader", "blind": true}
  PROTOCOL.md       before starting (§7.2)
  artifacts.jsonl   searches.jsonl   observations.jsonl   resolutions.jsonl
  HANDOFF.md        after the validator passes
  private/          chmod 700, files 600: stored bytes and anything with prices or keys
```

| Role | Does | Must not |
| --- | --- | --- |
| `acquire` | Retrieves files and logs searches | Record observations or resolutions |
| `first_reader` | Reads documents in its unit | |
| `second_reader` | Reads the same documents from a fresh copy | See the first reader's unit |

Each reader unit contains only artifacts, copied in by the orchestrator. Agreement is counted by the math, across units with different coders.

### 3.2 Artifacts

```json
{"schema":"collect/3","artifact":"<sha256>","url":"…","final_url":"…","retrieved_at":"2026-12-11T14:03:22Z",
 "http_status":200,"content_type":"text/html","bytes":48213,"path":"private/…","via":"<search id or parent artifact>",
 "encoding":null,"derived_from":null,"tool":null}
```

- **Bytes as served** means the response body after removing any HTTP content encoding: the file as a browser would save it. A `.json.gz` file stays gzip.
- **Provenance.** `via` leads to a search. `derived_from` (with `tool`) marks a derived artifact, such as text extracted from a PDF or a page rendered by JavaScript. Cycles are errors.
- **PDF text** is derived by the orchestrator with one pinned tool, never by agents, and the math re-derives it from the stored PDF before use. A reader cannot supply its own text.
- **Text encoding.** Documents are UTF-8 unless `encoding` says otherwise. The validator never guesses.
- **Blocked sources.** A login, CAPTCHA, paywall or bot block yields a `blocked` search and no artifact.
- **Archived copies.** Internet Archive captures may be used for earlier snapshots. Record the capture URL and the original URL. The publisher is the original's (assumption A-archive: the archive preserved the bytes).
- **Keys and tokens** in any URL are written `REDACTED` in every record. The validator scans every string, decoding HTML entities and percent-encoding first. Originals stay in `private/`.

### 3.3 Searches

```json
{"schema":"collect/3","id":"s-0007","source_kind":"S2","query":"…","universe":"…","run_at":"…","outcome":"found",
 "results_seen":12,"artifacts":["<sha256>"],"complete":true,"witness":{"kind":"enumerated","artifact":"<sha256>",
 "members":["brand-ibc","brand-qcc","…"],"searches":["s-0008","s-0009","…"]}}
```

- **Log every query**, including empty, blocked and failed ones. Keep every result the protocol says to keep.
- **`complete: true`** is a claim of **coverage**: everything in a stated universe was retrieved. It is allowed only for `found` or `none` outcomes, with one of these witnesses:

| Witness | Means | Checked |
| --- | --- | --- |
| `all_pages` | Every result page was stored | Distinct pages × page size ≥ the total, which is a whole number quoted from a located excerpt |
| `listing` | A server listing of the whole directory is stored | Artifact exists |
| `enumerated` | Every member of a stored universe list was attempted | One logged search per member |

- **Coverage is not absence.** Absence for structured files is recomputed by extractors. Absence from documents needs a stated complete list whose every entry is resolved (§5.2, R6).

### 3.4 Observations, by reading agents only

```json
{"schema":"collect/3","id":"…","claim":"…","unit":"u-17","artifact":"<sha256>",
 "locator":{"kind":"text","start":1534},"excerpt":"…","context":[{"locator":{"kind":"text","start":12},"excerpt":"…"}],
 "predicate":"network_includes_facility","polarity":"affirms",
 "args":{"insurer":"@publisher","network":"Keystone HMO Proactive","facility":"Jefferson Lansdale Hospital"},
 "typed":{},"qualifiers":[{"dimension":"line_of_business","value":"commercial","text":"commercial members"}],
 "period":{"as_of":"January 1st, 2026"},"normalized":{"period":{"as_of":"2026-01-01"}},
 "source_kind":"S5","agent":"coder-a","method":"manual"}
```

- **Only documents.** The artifact's root must be an HTML page or a PDF. A PDF is read through a derived text artifact. Any other kind of file, including JSON, CSV, gzip, zip, or an unlabelled byte stream, is rejected: those belong to extractors.
- **Locators.**
  - `text`: an exact offset in the visible text (§3.6). Use `validate.py find`.
  - `html_link`: the n-th visible link, with the excerpt `{"href":…, "text":…}`. Use `validate.py links`.
- **Context** holds further located excerpts from the same artifact, such as a heading, a date or a column header, from which arguments may come.
- **Arguments** are whole word sequences from the excerpt or context. Two roles need no quote:
  - `@publisher` for the publishing party's role, where the vocabulary allows it;
  - `@artifact` for roles that name the artifact itself.

  **Quote names in full**, as printed: "Keystone HMO Proactive", not "Keystone HMO". The validator can't detect a shortened name, and a second reader who quotes it in full will disagree.
- **Polarity**: `affirms` or `denies`. "No longer in network" is `denies`.
- **Typed fields** are interpretations into closed lists, such as contract status or relation. They are part of the claim, so the second reader checks them.
- **Qualifiers** limit a statement: a dimension from the vocabulary (`line_of_business`, `geography`, `service_scope`, `tier`, `effective_scope`), a typed value where the dimension has a list, and the quoted text. A qualified observation applies only to labels whose scope on that dimension is known and matches; otherwise it is a lead.
- **Period** quotes stated dates; `normalized.period` is required and recomputed (ISO, or `YYYY-MM` for a month). If the source states no date, `period` is `null`.
- **Document date.** A date the document prints as its own is a separate `document_date` observation:
  - `document` is always `@artifact`;
  - `cue` quotes the word printed immediately before the date: Updated, Last updated, Page last updated, Published, Posted, Last modified or Revised;
  - the printed date goes in `period.as_of`; typed `kind` is `published` or `updated`.

  It is joined to the document's other claims through the root artifact. When a document has several agreed dates, the math uses the earliest. A statement's own date ("out of network as of 1-Jan-2027") and a copyright year are never a document date.
- **Label claims** (`label_means`, `label_administration`) quote both halves of the posted label: `payer_text` as the hospital file prints the payer, and `label_text` as it prints the plan. A statement matches a label only when both equal the label's.
- **Two IDs.**
  - `id` (where) covers the unit, artifact, locator, context locations and content.
  - `claim` (what) covers the root artifact, predicate, polarity, arguments (normalized and case-folded), typed fields, and normalized period. Each qualifier contributes its dimension, typed value and normalized, case-folded quoted text. Qualifier order does not affect agreement.

  Readers agree when their claims are equal. The claim uses the root artifact, so two readers using different PDF text tools can still agree.

### 3.5 Resolutions

```json
{"schema":"collect/3","id":"r-31","claim":"…","literal":{"type":"organization","value":"MAIN LINE HOSPITALS INC"},
 "scope":{"party":"<publisher or hospital>","artifact":"<sha256>","state":"PA"},"entity":"ein:231352160",
 "rule":"key_via_registry","evidence":["<registry extractor record id>"],"coder":"coder-a"}
```

| Rule | Holds when | Checked by |
| --- | --- | --- |
| `key_via_registry` | All of: the evidence is a record from a **verified, current registry run** (§3.7); it is a **legal name** (for the IRS file, an independent organization, AFFILIATION 3; never a sort name or a group listing), exactly equal to the literal; its state equals `scope.state`; it comes from a **complete universe**; and across all such runs the name maps to **exactly one key**. For EINs the universe must be the **national** IRS files | Validator (with `--corpus`) |
| `judgment` | Anything else, including aliases and every resolution of a document's name | A second reader's identical claim |

- **Publisher prefixes.** Literal type `publisher_prefix`. These resolutions are the publisher register (§4).
  - **Format.** The value is `https://host` or `https://host/path`: no port, user, query or fragment. The entity is the party that controls it (`system:`, `insurer-family:`, `ccn:`, `ein:` or `naic:`).
  - **Agreement.** Always `judgment`. Both readers must write the value letter for letter, since paths are case-sensitive.
  - **Comparison.** Prefixes, locations and retrieval URLs are compared per path segment after a normalization that changes no resource: upper-case hex in percent escapes, escapes of unreserved characters decoded (RFC 3986 §6.2.2), and characters a URL cannot contain (a space, quotes, angle brackets, non-ASCII) percent-encoded as a browser does when following a link. A link written with a literal space therefore equals the `%20` URL that was requested. Reserved characters such as `,` and `%2C` stay distinct.
  - **Evidence.** The evidence must include an agreed `publishes_at` observation. It counts in one of two ways:
    - **Root**: a whole host, not a shared one such as `storage.googleapis.com`. The observation is on that host. Its `location` quotes that host or a parent domain of it (`JeffersonHealth.org` on `www.jeffersonhealth.org`). Its `party` quotes the organization's name, which resolves to the same entity (assumption A-site).
    - **Delegated**: the observation's `location` is exactly the prefix, its party is `@publisher`, and it is published under a prefix the register already gives to the same party. An example is a hospital page linking a price file: the file's absolute URL is registered as itself. One linked file never grants its folder.
  - **Conflicts.** A prefix nested under another party's prefix is dropped, as is a prefix claimed by two parties. Registrations are not time-limited.
  - A `cms-hpt.txt` is plain text that readers do not observe. Its host is evidenced by a `publishes_at` on the hospital's own page.
- **Scope.** Every resolution says whose usage it resolves, so "PPO" resolved for one hospital never applies to another.
- **Why so strict.** On the real national IRS file, 1.9% of legal names belong to more than one EIN, including 32 hospital names such as "Childrens Hospital". In group exemptions, the name listed is often the parent's, and sort names often belong to someone else: "Rutgers University" is the sort name of the New Jersey Academy of Science. Anything short of the full rule goes to `judgment`.
- **NPIs do not resolve by machine yet.** An NPI registry API response is never a complete universe; 16 different NPIs are all named "THOMAS JEFFERSON UNIVERSITY HOSPITAL". Machine resolution needs an extractor for the NPPES monthly full file (not built). Facility identity is better keyed by CCN once a CMS hospital list is acquired.
- **Document identifiers are leads.** An EIN printed in a document is recorded as `document_identifier`. It never resolves identity by machine: a news page saying "managed by Acme, EIN …" must not attach Acme's EIN to the hospital.

### 3.6 Normalization

Agents, the validator and the extractors all use this:
- **HTML.**
  - Visible text only: `script`, `style`, `noscript`, `template`, `svg`, `hidden`, `aria-hidden` and inline `display:none` content is dropped.
  - Block tags become a space; inline tags become nothing.
  - Links are listed separately, never inserted into the text.
- **All text.**
  - Unicode NFKC.
  - Remove zero-width characters and soft hyphens.
  - Redact key and token parameters.
  - Turn every run of whitespace into one space, then trim.
- **Matching.** Excerpts match exactly. Arguments match ignoring case, at word boundaries (hyphens count as part of a word).

### 3.7 Extractor runs

Extractors live in [extractors/](extractors/). They read only artifacts already stored in the corpus, never the network, and write:

```
extract/<extractor>/<run_id>/
  RUN.json            extractor, code hash, input artifacts, coverage (per artifact: complete or not, and why), anomaly counts
  observations.jsonl  one record per fact, with a csv_row or json_pointer locator into the input
  VERIFIED.json       written by verify only: run_id, code hash, and the SHA-256 of RUN.json and observations.jsonl
```

```bash
python3 -I extractors/extract.py run form5500 --corpus ROOT <artifact sha256 …>
python3 -I extractors/extract.py verify --corpus ROOT ROOT/extract/form5500/<run_id>
```

- **Rules.**
  - The run ID is a hash of the extractor, its code hash and its inputs.
  - The code hash covers the extractor, `common.py`, `validate.py`, and the Python and Unicode versions. Any change makes earlier runs stale.
  - `verify` reruns the extractor into a scratch folder and requires byte-identical output before writing the receipt.
  - Inputs are recognized from their bytes (zip member names, CSV headers, JSON shape), never from an agent's label.
  - Missing columns, ragged rows, changed bytes and undecodable text stop the run.
  - Free text that looks like a dollar amount is dropped and counted in `RUN.json`.
- **Trust.** A receipt proves a run verified only if nobody edited it afterwards.
  - Only the orchestrator writes under `extract/`; collection agents get no write access there.
  - The math re-verifies every run it uses.
  - The validator accepts registry runs only with a receipt matching the current bytes and code.
- **Measured on the real 2023 Form 5500 release and the national IRS file:** both reruns were byte-identical.

| Extractor | Input | Records | Time and memory |
| --- | --- | --- | --- |
| `form5500` | Main form, Schedule A, Schedule C and codes, 2023 release | 70,875 `plan_filing`, 275,742 `plan_insurance_contract`, 50,475 `plan_service_provider` | 20 s, 90 MB |
| `registry` | IRS EO BMF national files (about 2.0 million organizations), one NPI registry API response | 1,990,081 `registry_identifier` | 52 s, 20 MB |

## 4. Vocabulary, controllers and authority

[vocabulary.json](vocabulary.json) defines 20 predicates. Each entry gives:
- its roles, and which roles take `@publisher` or `@artifact`;
- **`read_by`**: an extractor or readers;
- its typed fields;
- its **controller**;
- its time rule and persistence;
- its negative rule.

| Read by extractors (code) | Read by agents (documents, double) |
| --- | --- |
| `posts_rate_label`, `index_lists_plan`, `plan_links_file`, `file_header`, `group_network`, `group_lists_pair`, `plan_filing`, `plan_service_provider`, `plan_insurance_contract`, `registry_identifier` | `network_includes_facility`, `product_uses_network`, `label_means`, `label_administration`, `contract_status`, `document_identifier`, `document_date`, `publishes_at`, `affiliation`, `sponsor_posts_index` |

**Authority.**
- An observation is **hard** when its publisher is the predicate's controller.
- Otherwise it is a **lead**: it can direct collection, never remove a candidate.

The math decides authority from a **publisher register** that maps URL prefixes to parties. Each mapping is a double-read `publisher_prefix` resolution (§3.5) anchored by a `publishes_at` observation. Two kinds:
- a site naming the organization that runs it (root);
- a registered page linking the same party's storage bucket or price-file host (delegated).

`labelling_party` means the hospital or system that posts the label: only it defines what its label means.

## 5. How the math uses the evidence

This section is not agent work. It is here so every rule is visible and checkable.

### 5.1 Worlds, with a ⊥ for each component

For each label, the unknown has three components, and each has its own "not collected" candidate:

| Component | Candidates | ⊥ removed only by |
| --- | --- | --- |
| Product or network (Q2) | Collected products and networks of the insurer family, plus ⊥p | R1: the labelling party's own definition |
| Administration (Q3) | Insured, or a named administrator, plus ⊥a | R1a: a labelling-party `label_administration` statement |
| File set (Q4) | Files linked to the product in collected indexes, plus ⊥f | A closed universe (the issuer's index for `t` fully extracted, **and** administration resolved to insured), or a labelling-party definition naming the file or plan |

A product "documented as insured" does not remove ⊥a: an insured PPO and self-funded plans using the same network can share one hospital label.

When ⊥a remains, statements may still be made at the network level, worded as what the insurer publishes. For example: "Independence's published rates for network N in file F equal the hospital's posted rates for this label." They must never be worded as "the plan behind this label".

### 5.2 Rules from observations to constraints

Every rule needs only hard observations that are agreed (for documents) or extractor-produced (for structured files), and valid at `t` (§5.3). Each result lists the rules and assumptions it used.

| Rule | From | Constrains | Assumptions |
| --- | --- | --- | --- |
| R1 | `label_means` affirms. Published by a labelling party: the facility (every hospital name the file gives resolved, scoped to that file, all to one entity; a file naming a second, unresolved site has no facility); the register's publisher of the URL the exact hospital file (same SHA-256) was retrieved from; or a parent in an owning `affiliation` (`owns`, `operates`, `campus_of`, `subsidiary_of`) that the parent itself publishes. `payer_text` and `label_text` equal the posted payer and plan text after normalization. Meaning resolved to an entity. Hard definitions that differ are a contradiction where their stated periods overlap, otherwise a change (nothing removed) | Product or network; removes ⊥p (and ⊥a or ⊥f if the meaning names them) | A-auth, A-res |
| R2 | `product_uses_network` from a document listing all networks of the product | The product's networks | A-auth, A-time, A-res |
| R3 | `index_lists_plan` and `plan_links_file` from the extractor; index published by the issuer | The file set is among the files linked to the product's plan occurrences | A-auth, A-time, A-res, A1a (terminology), A1b (snapshot covers `t`) |
| R4 | The `membership` extractor's complete scan of the file (whole JSON validated; referenced and inline groups read; no external, undefined or unreadable provider data), valid at `t`, covering the label's identifiers, finds no group listing the hospital's EIN (any NPI) and none listing any of its NPIs (any tax ID, an NPI tax ID included). Identifiers come from the label's own hospital file: type 2 NPIs from its header (all readable), the EIN from its CMS template file name, used in strict mode only when the register gives the URL that name came from to a party. Every capture of the file URL (signatures stripped) valid at `t` must agree, and the run must be reproduced in the same replay. An incomplete scan leaves the file a candidate | File removed | **A1**, **A1d**, A-auth, A-time |
| R5 | The same scan finds a group listing the hospital's EIN with one of its NPIs | Positive witness, required for confirmation (SPEC §3) | A-auth, A1d |
| R6 | `network_includes_facility` denies; or a publisher's stated complete list, **every entry resolved to a key**, without the facility | Network removed | **A1n**, A-auth, A-time, A-res |
| R7 | `plan_filing`, `plan_service_provider`, `plan_insurance_contract` | Administration candidates for sponsors; directs S3 acquisition. Never removes a candidate | A-res |
| R1a | `label_administration`, published by the labelling party as in R1, payer and plan text matching as in R1. Each statement is an exact set: `insured_only` (no administrator) is {insured}; `self_funded_only` is {the administrator}; `both` is {insured, the administrator}, both kinds of plan, not a choice. The administrator must be resolved to an entity. Equal statements set the component. Different ones are a contradiction where their stated periods overlap, otherwise a change (nothing removed) | Administration; removes ⊥a | A-auth, A-res |
| R8 | `contract_status` typed `terminated`, line of business `all` (a label's line of business is not known), from a document whose earliest agreed `document_date` (earliest day it can denote) is on or after the effective date (latest day it can denote). Blocked by any hard `in_network` or `renewed` statement for the same parties that may fall after the effective date and by `t` | The contract component (Q1): no contract in force after that date, so rate-identity claims for later dates fail | A-auth |

A `terminating_notice` constrains nothing. Neither does `continuity_of_care`. Rate fingerprints for Q1 are measured by the Draft 3 checker; they are outside this spec.

**Assumptions**

| Name | Meaning | Guard |
| --- | --- | --- |
| A1, A1n | The label's file and network include the hospital | The `all_excluded` outcome flags a violation (proved in SPEC §3) |
| A1a, A1b | Terminology maps to the right family; the snapshot covers `t` | Terminology needs R1-quality evidence; dates are recorded |
| A1d | The hospital bills under the identifiers its own file publishes (header type 2 NPIs, file-name EIN) | Both come from the hospital's own publication; strict mode needs its file URL in the register ([MEMBERSHIP.md](extractors/MEMBERSHIP.md)) |
| A-auth | A controller's publication is true within its scope and qualifiers | Contradictions between independent hard sources are reported |
| A-res | Resolutions are correct | Registry match by machine, or two readers |
| A-time | Facts persist over each predicate's persistence period | Results report this dependence, at half and double the period |
| A-archive | Archived captures preserve the original bytes | The archive's capture date is recorded |
| A-site | A site's own statement of the organization that runs it is true (root of the publisher register) | Two blind readers; nested and shared-host prefixes refused |

**Price-file networks and marketed networks are different variables.** A network named in a rate file is linked to a marketed network only by an agreed judgment resolution. Without one, R4 and R6 constrain different things, and disagreement is a finding, not a contradiction.

**Soundness.** If the assumptions a rule names hold, its constraint contains the actual world, so every intersection does too. The proved part is the step from constraints to conclusions (`confirmed_is_entailed`, `confirmed_set_contains_actual`, `all_excluded_falsifies_A1`). The substance is the rule table, which can be checked rule by rule.

| Result | Meaning |
| --- | --- |
| One candidate per component, no ⊥ | Resolved |
| Several file or network candidates, no ⊥ | Check whether every remaining candidate gives the same schedule (`uniform_claim_holds`). If so, price statements hold across them |
| ⊥ remains in a component | That component is unresolved; network-level statements only (§5.1) |
| No candidate | Contradiction: the smallest conflicting set of observations is reported, never resolved automatically |

### 5.3 Time

Each predicate has a time rule and persistence days, forward and back, in the vocabulary.
- **Stated period.** The period the source states, or its `as_of` date. A statement with no date of its own takes its document's agreed `document_date`; with several, it must hold at t for every one. Undated documents are leads.
- **Posting.** For extractor predicates: from the file's cited update date, or else its retrieval date, through the retrieval date.
- **Applying persistence.** An observation constrains a label if its period, extended by persistence, contains `t`. Results that depend on persistence are marked and recomputed at half and double the days.
- **Archived snapshots** close the gap when a hospital file predates current indexes. Collect them instead of leaning on persistence.
- **Contradictions** count only between observations whose stated periods overlap **without** persistence, and whose qualifiers are equal. Persistence-extended overlaps are recorded as changes, not contradictions.

### 5.4 What to collect next

For each unresolved label, the math lists which predicate, from which controller, would remove a ⊥ or split the candidates, and how many labels each would affect. That sets the next wave.

Second reading is targeted too. First, readers cover the sources. Then the orchestrator sends the documents whose readings decide a world to second readers.

## 6. Source catalog

Agents acquire every kind. Agents read only the document kinds: S5, S6, S7 documents, S10 and S11. Check what a source actually contains before planning, and record it in `PROTOCOL.md`.

| Kind | Source | Agent job | Extractor | Watch for |
| --- | --- | --- | --- | --- |
| S1 | Hospital price files, via `cms-hpt.txt` and the archive | Acquire | Draft 3 hospital reader (CMS template header rows, tall and wide layouts) | Label codes recorded literally, never decoded by guesswork |
| S2 | Insurer indexes for every brand (Independence and AmeriHealth: the endpoint the transparency web app calls), current and archived | Acquire, with an `enumerated` witness over brands | Draft 3 index reader | Index files may carry no date; earlier snapshots matter |
| S3 | Administrator and employer indexes, via Form 5500 sponsors and sponsor websites | Acquire; read `sponsor_posts_index` from the sponsor's page | Same as S2 | Open universe; never guess IDs or keys |
| S4 | Rate files linked from S2 and S3 | Acquire | Draft 3 provider scan (membership, networks, absence) | Large files: the extractor streams |
| S5 | Insurer network and product documents, directories | Acquire and read | | Undated PDFs are leads; physician affiliation is not facility participation; full network names |
| S6 | Contract notices from insurers and hospitals | Acquire promptly (they disappear) and read | | News is a lead; record line of business |
| S7 | PA and NJ filings; Pennie and GetCoveredNJ plan lists | Acquire; read documents | Build if the source is structured | Public-access terms |
| S8 | Department of Labor Form 5500 yearly "Latest" datasets: main form, Schedule A, Schedule C part 1 item 2 and its codes, zipped | Acquire, with an `enumerated` witness over releases and tables; acquire the Schedule C instructions (service code meanings) as a document | **Built**: `form5500` | See §10 |
| S9 | IRS EO BMF national files (eo1–eo4, one snapshot); NPPES API; CMS hospital list; NAIC and state lookups | Acquire | **Built**: `registry` for the IRS files and NPPES API responses. **Not built**: CMS hospital list (the CMS data site refused our client; not retried), NPPES full file, NAIC | NPPES has no EINs; API responses are never complete |
| S10 | Hospital and system pages: facility lists, label definitions, notices | Acquire and read | | Label definitions are the key to R1 |
| S11 | News, aggregators | Acquire and read as leads | | Follow to a primary source |

## 7. Agent contract

### 7.1 Units
The orchestrator creates units, assigns coders and roles, and copies artifacts into reader units. Readers never see another reader's unit.

### 7.2 `PROTOCOL.md`, before starting
- The queries or enumeration, exactly.
- The universe, and how coverage will be shown.
- For readers: the documents and the predicates to look for.
- The stopping rule.

Later changes are appended with a reason, never edited in place.

### 7.3 Conduct
- **Public only:**
  - no logins, account creation or CAPTCHA solving;
  - no getting around bot blocks or rate limits;
  - no guessing IDs, keys or URL patterns;
  - robots.txt may be ignored only for public price files and their indexes (the user's decision of December 9, 2026). Follow it everywhere else.
  - [RFC 9309 §2.3.1](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1) permits public resource requests when the robots file returns an unavailable status. Record the robots response and the resource outcome separately. Honor rate limits, legal blocks, and authentication or bot challenges. A server or network failure retrieving robots leaves access disallowed.
- **Polite:** one connection per host, at least one second between requests, and a generic User-Agent such as `price-transparency-research/1.0`. Never send names, emails or project names to any outside service.
- **Safe:**
  - run `bob-admin workspace-status` before writing under `/workspace`;
  - put each download in its own new directory;
  - keep scripts outside download directories;
  - read downloaded data only with `python3 -I`;
  - never touch `/workspace2`.
- **Private:** prices and keys stay in `private/`.

### 7.4 Hand-off
```bash
python3 -I validate.py collect/<kind>/<unit> --corpus collect
```
It must report zero errors. `HANDOFF.md` then gives:
- counts;
- searches by outcome;
- coverage;
- blocked items;
- warnings;
- surprises.

No conclusions.

### 7.5 Audit
For each unit, a different agent:
- re-derives 10% of derived artifacts, at least three;
- re-fetches 10% of stable URLs, recording drift without treating it as error.

## 8. Validator checks

| Area | Checks |
| --- | --- |
| Unit | `ASSIGNMENT.json` and `PROTOCOL.md` exist; role valid; acquire units hold no observations; every observation's unit and agent match the assignment |
| Artifacts | Streamed hash and size; under `private/` with modes 700 and 600; derived artifacts name a tool; provenance reaches a search without cycles |
| Privacy | Warns on any excerpt containing a dollar amount. No unredacted key or token in any record string, or in `PROTOCOL.md` and `HANDOFF.md`, after decoding entities and percent-encoding. Agents cannot read anything but HTML or PDF, so price files never reach agent records |
| Observations | Reader predicates only; exact text offsets or link indexes; arguments, qualifiers and dates quoted as whole words; `@publisher` and `@artifact` only where allowed; typed fields and qualifier values from closed lists; normalized period recomputed; `id` and `claim` recompute |
| Searches | Complete only for `found` or `none`; witnesses rechecked (distinct pages against a quoted whole-number total; a search per enumerated member) |
| Resolutions | Entity format; literal type fits; non-empty literal; scope present; claim recomputes; registry rule as in §3.5, from verified current runs only (a run folder that is broken, stale or unverified is reported, not used); judgment flagged for a second reader |

## 9. First wave: Independence and AmeriHealth

[targets.jsonl](targets.jsonl) lists 74 labels from the cleared hospital files, each with its status in main's table and its open questions:

| Group | Labels |
| --- | --- |
| Independence: mapped to a plan family, no index link | 27 |
| Independence: administrator or employer scope unresolved | 23 |
| Independence: no documented plan family | 14 |
| AmeriHealth (not in main's table) | 10 |

Main's table has one more Independence administrator label; add it at the next reconciliation.

| Order | Unit | Why |
| --- | --- | --- |
| 1 | S2 acquire: every Independence and AmeriHealth brand index, current and archived | Closes the file universe for insured products |
| 2 | S10 acquire and read: each target system's label definitions, facility lists and notices | R1 is the only rule that removes ⊥p |
| 3 | S9: extractor built and run on the national IRS file. Next: acquire a CMS hospital list, by browser if needed | Every resolution and the publisher register depend on it |
| 4 | S5 acquire and read: Personal Choice, Keystone, Proactive, Local Value, Value Plus documents | Q2 |
| 5 | S6 acquire and read: contract notices for each target system | Q5 |
| 6 | S8: extractor built and run on the 2023 release. Next: acquire the 2021, 2022 and 2024 releases, and the Schedule C instructions | Q3 and the sponsor list. 2023 already names Independence Administrators as a service provider on about 100 health filings |
| 7 | S3 acquire: employer indexes for those sponsors | Q4 for self-funded labels |
| 8 | Second readers for the documents that decide worlds | Makes the readings count |

## 10. What this cannot do

- **Labels whose meaning no public source states keep ⊥.** They are reported with coverage; statements stay at the network level.
- **Observationally identical candidates stay identical.** Statements are made only where they hold for all of them.
- **Authoritative sources can be wrong.** That surfaces as a contradiction between independent sources.
- **Two readers of the same model can make the same mistake**, such as a shortened network name. Use different instructions, and a different model where available; record the model in `ASSIGNMENT.json`.
- **Form 5500 sees only part of employer coverage.**
  - **Self-funded plans are mostly invisible.** Plans funded from general assets usually file no Schedule C, so their administrator does not appear. 44,874 of the 2023 health filings fund from general assets.
  - **Small plans are missing.** They are exempt from filing, or file the 5500-SF, which has no Schedule A or C and is not read.
  - **Filings are late.** They trail the plan year by one to two years.
  - **`ADMIN_NAME` is the plan administrator**, usually the employer itself, not the claims administrator.
  - **Sponsor state is the head office's**, not where employees work.
  - **Schedule A carrier names are the employer's wording.** "INDEPENDENCE BLUE CROSS" appears with three different NAIC codes, and an administrator sometimes appears as a carrier. Schedule A never proves a plan is insured.
- **Registry resolution covers only exempt organizations with unique legal names.** For-profit organizations, most insurers, group-exemption members, and names that differ from the legal name all need two readers.
- **PDF runtime update, Wave 3.** The earlier missing-tool note is superseded. Use the [pinned PDF text helper](../evidence-wave2-20261211/scripts/pdf_text.py) under §3.2. It checks the wheel record, file digests and PyMuPDF/MuPDF versions. [Wave 3 audit](../evidence-wave3-20261211/audit/sources/REPORT.md) reproduced the 21 checked derivatives. DOCX attachments remain outside the reading protocol.
- **Validation against the national registry takes about a minute**, mostly re-hashing the 1.5 GB run for its receipt.
- **Blindness is enforced by orchestration, not by the validator.** A careless orchestrator that copies the first reader's work into the second unit defeats double reading.
