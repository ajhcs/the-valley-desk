# Evidence collection spec

Draft 2, December 11, 2026. This covers the step before the schedule rules ([SPEC.md](../ontology-spec-20261210/SPEC.md) and the Draft 3 checker on `codex/schedule-world-draft3`): how agents collect public evidence so that the math built on it is sound.

Draft 1 was reviewed adversarially. The review found that it could let wrong conclusions through, and that agents could not comply for three source types. Every finding and the change made for it is in [REVIEW.md](REVIEW.md).

| File | Role |
| --- | --- |
| [vocabulary.json](vocabulary.json) | Authoritative list of predicates, roles, typed fields, controllers, time rules and witness kinds |
| [validate.py](validate.py) | Checks a work unit; also `find` locates text for agents |
| [test_validate.py](test_validate.py) | 33 tests, including each review probe |
| [targets.jsonl](targets.jsonl) | The first 74 labels to resolve |

## 0. Three rules

1. **Record, don't conclude.** Agents record what a public source says, where it says it, and every search they ran. Interpreting, combining and calculating happen later, by rules anyone can rerun.
2. **Mechanical or double.** A record is evidence if a machine can check it against the stored bytes, or if two agents working blind produced the same claim. Anything else is a lead.
3. **Authority comes from the publisher, not the agent.** A statement is authoritative only when the party that controls the fact published it: the insurer about its networks, the hospital about its own labels, a filing about what was filed. Which kind of source an agent says it used is only a label for organizing work.

| Stage | Who | Checked by |
| --- | --- | --- |
| Artifact: bytes as served, hashed | Agent | Validator: hash, size, provenance chain to a search |
| Observation: one located statement, with its predicate, polarity and arguments | Agent | Validator: excerpt at its location, arguments as whole values, IDs recompute, no prices or keys. Text-sourced observations also need a second agent's identical claim |
| Search: every query, including empty, blocked and failed ones | Agent | Validator: completeness witnesses recounted from bytes |
| Resolution: a literal name or code mapped to a canonical entity | Agent | Validator for key matches; a second agent for judgment |
| Constraint, worlds, statements | Math | Rerunnable rules (§5), Lean-proved core, Draft 3 checker |

## 1. What the evidence must answer

A target is a **hospital label**: one hospital file revision, plus the literal payer and plan text. Its **analysis date** `t` is the file's stated update date, or failing that the date it was served.

| Question | Meaning |
| --- | --- |
| **Q1 Contract** | Which hospital-system-by-insurer contract produced these rates |
| **Q2 Product or network** | Which product(s) or network(s) the label means at `t` |
| **Q3 Administration** | Insured or self-funded; if self-funded, which administrator |
| **Q4 Files** | Which public rate files carry those rates for the hospital's billing pairs at `t` |
| **Q5 Time** | Over which period the answers hold |

A public statement may rely only on answered questions. "Same schedule" needs Q2 and Q4. A contract-fingerprint statement needs only Q1.

## 2. Entities and identifiers

Canonical IDs have the form `type:segment[:segment…]`. Inside a literal segment, write `:` as `%3A` and `%` as `%25`. **A name never establishes identity on its own**; an identifier must link it (§3.5).

| Type | Segments | Check |
| --- | --- | --- |
| `ein` | 9 digits | Format |
| `npi` | 10 digits | Luhn check digit with prefix 80840 |
| `naic` | 5 digits | Format |
| `ccn` | 6 characters | Format |
| `state-facility` | state, ID | Two-letter state |
| `pair` | EIN, NPI | Both checks |
| `system`, `insurer-family` | slug | Defined by `affiliation` observations |
| `product` | insurer, state, market, literal name, year | 5 segments |
| `hios-plan` | 14 characters | 5 digits, 2 letters, 7 digits |
| `network` | insurer, literal name as published | 2 segments |
| `plan5500` | sponsor EIN, plan number | 9 digits, 3 digits |
| `index`, `file` | SHA-256 of the bytes as served | 64 hex |
| `group` | file SHA-256, group ID | |
| `label` | hospital file SHA-256, payer text, plan text | 3 segments |

Contracts have no ID. They are latent: a contract can be supported or not by evidence, never asserted directly.

## 3. Records

JSON Lines, UTF-8, with `"schema": "collect/2"` on every record. One folder per work unit:

```
collect/<source-kind>/<unit-id>/
  PROTOCOL.md      before collecting (§7.2)
  artifacts.jsonl  observations.jsonl  searches.jsonl  resolutions.jsonl
  HANDOFF.md       after the validator passes (§7.5)
  private/         chmod 700; files 600: stored bytes, keys, anything with prices
```

### 3.1 Artifact

```json
{"schema":"collect/2","artifact":"<sha256 of bytes as served>","url":"…","final_url":"…",
 "retrieved_at":"2026-12-11T14:03:22Z","http_status":200,"content_type":"text/html","bytes":48213,
 "path":"private/…","via":"<search id or parent artifact>","encoding":null,"derived_from":null,"tool":null}
```

- **Hash the bytes as served**, before decompression. Zip, gzip and plain bytes are all accepted. A zip is read through a `member` named in the locator.
- **`via`** must lead, through parent artifacts, to a search. Self-references and cycles are errors.
- **Derived artifacts**, such as text extracted from a PDF page, a table exported from a PDF, or a page as rendered by JavaScript, carry `derived_from` and `tool`. The audit reruns the tool on a sample.
- **`encoding`**: CSVs are read as UTF-8, falling back to Windows-1252, unless this field says otherwise.
- **Blocked sources.** A login, CAPTCHA, paywall or bot block yields no artifact. It yields a search with outcome `blocked`.
- **Keys and tokens** in URLs are written `REDACTED` in every record. The originals live only in `private/`.

### 3.2 Observation

```json
{"schema":"collect/2","id":"…","claim":"…","artifact":"<sha256>",
 "locator":{"kind":"text","start":1534},
 "excerpt":"Keystone HMO Proactive Participating hospitals as of January 1, 2026: Jefferson Lansdale Hospital",
 "context":[{"locator":{"kind":"text","start":12},"excerpt":"…"},{"search":"s-0007","excerpt":"Proactive"}],
 "predicate":"network_includes_facility","polarity":"affirms",
 "args":{"insurer":"@publisher","network":"Keystone HMO Proactive","facility":"Jefferson Lansdale Hospital"},
 "qualifiers":[],"typed":{},"period":{"as_of":"January 1, 2026"},
 "normalized":{"period":{"as_of":"2026-01-01"}},"source_kind":"S5","agent":"agent-id","method":"manual"}
```

**Locators**

| Kind | For | The excerpt is |
| --- | --- | --- |
| `json_pointer` | JSON, gzip JSON, API responses | The value at a strict RFC 6901 pointer: a string as itself, anything else as canonical JSON |
| `csv_cell` | CSV, or a CSV `member` inside a zip | One cell, by `row` (1-based data row) and `column` |
| `csv_row` | Records with several fields (Form 5500, hospital label rows) | The row, or only the `columns` listed, as canonical JSON |
| `text` | HTML, plain text, derived text | `text[start : start + len(excerpt)]` of the normalized text (§3.6). Use `validate.py find` to get `start` |

Price files (rate files and hospital files) take structured locators only. No text locators are allowed on them, and no CSV text locators anywhere.

**Context.** Arguments often sit outside the main excerpt:
- a date at the top of a JSON file;
- a table's column header;
- the network a directory search was filtered by.

A `context` entry is either another located excerpt in the same artifact, or `{"search": id, "excerpt": …}` quoting the query of a search in the same unit.

**Arguments.** Each argument must be found as a whole value in the excerpt or a context:
- in structured excerpts, it equals an entire scalar value;
- in text, it matches at word boundaries.

Two arguments need no quote:
- `@artifact` fills the roles that name the artifact itself (`file`, `index`, `hospital_file`);
- `@publisher` fills the role of the party that published it. The math resolves the publisher from the URL (§4).

The vocabulary lists which roles may take these.

**Polarity** is `affirms` or `denies`. "No longer in network" is recorded as `denies`.

**Qualifiers** are literal limits on the statement, quoted like arguments: "Tier 2", "emergency only", "Burlington County", "effective for new groups". A statement with qualifiers counts only within them.

**Typed** fields are interpretations into closed lists, such as a contract status or a funding arrangement. They are part of the claim, so they need either a mechanical code table named in `PROTOCOL.md` or a second agent.

**Period** quotes the dates the source states, from the excerpt or context. `normalized.period` gives them in ISO form (`2026-01-01`, or `2026-01` for a month), and the validator recomputes it. If the source states no date, `period` is `null`.

**Two IDs.**
- `id` identifies *where*: the artifact, locator, predicate, polarity, arguments and context locations.
- `claim` identifies *what*: the artifact, predicate, polarity, arguments (case-folded), typed fields, qualifiers and normalized period, with no locator or excerpt.

Two agents agree when their claims are equal, even if they quoted slightly different spans.

### 3.3 Search

```json
{"schema":"collect/2","id":"s-0007","source_kind":"S4","protocol":"S4.p1","query":"…","universe":"…",
 "run_at":"2026-12-11T15:00:00Z","outcome":"found","results_seen":1,"artifacts":["<sha256>"],"complete":true,
 "witness":{"kind":"full_parse","artifact":"<sha256>","pointer":"/provider_references","count":2272,
            "covers":{"predicate":"group_lists_pair","key":"ein"}}}
```

- **Log every query**, including those that found nothing, were blocked or failed. Keep every result the protocol says to keep, not only the useful ones.
- **`complete: true`** is allowed only when `outcome` is `found`, `none` or `partial`. It needs a witness that the validator rechecks from the bytes:

| Witness | Rechecked as |
| --- | --- |
| `full_parse` | Count of items at `pointer`, or of rows in a CSV, equals `count` |
| `full_dataset` | Row count of a CSV `member` equals `count` |
| `all_pages` | Every page artifact exists; the source's stated total is located; `pages × page_size ≥ total` |
| `listing` | A server listing of a whole directory is stored |
| `stated_complete` | A located excerpt where the publisher says the list is complete |

- **`covers`** names the predicate, and the key, that the absence applies to. It must be a predicate whose negative rule uses that witness kind.
- **Absence by name is never complete.** Searching a directory or index for a name misses its variants. Only absence by key (EIN or NPI in a fully parsed file) or a publisher's stated complete list supports a negative.

### 3.4 What agents never write

- Constraints, statuses or conclusions.
- Prices outside `private/`. The validator rejects any excerpt from a price file that carries an amount-named field with a value, or any decimal number.
- Keys or tokens outside `private/`.
- Dates or facts inferred from URLs, file names or server headers. Those go in a `note`, which never feeds the math.

### 3.5 Resolution

```json
{"schema":"collect/2","id":"r-0031","claim":"…","literal":{"type":"organization","value":"Kennedy University Hospital"},
 "entity":"ein:221773439","rule":"key_via_registry","evidence":["<observation id>"],"coder":"agent-a"}
```

| Rule | Holds when | Checked by |
| --- | --- | --- |
| `key_in_excerpt` | An evidence excerpt contains the literal (whole words) and **exactly one** key of the entity's type, which is this one. EIN and NPI only | Validator |
| `key_via_registry` | An `identifier` observation of the right kind gives **exactly** this name with this key | Validator |
| `judgment` | Anything else, including aliases between names | A second agent's identical claim |

- The literal type must fit the entity type: an organization takes `ein`, `naic`, `system` or `insurer-family`; a network takes `network`; and so on, as listed in `vocabulary.json`.
- Evidence can come from other work units: run the validator with `--corpus collect/`.

### 3.6 Normalization

Agents and validator use this identically:
- **HTML to text.**
  - Drop `script` and `style` contents.
  - Block-level tags become a space; inline tags become nothing, so `<b>J</b>efferson` stays one word.
  - A link's target is written after its text as ` <url>`.
- **All text.**
  - Unicode NFKC.
  - Remove zero-width characters and soft hyphens.
  - Redact key and token parameters.
  - Turn every run of whitespace into one space, then trim.
- **Matching.** Excerpts match exactly. Arguments match ignoring case.

## 4. Vocabulary, controllers and authority

[vocabulary.json](vocabulary.json) defines 17 predicates. Each entry gives its roles, optional roles, which roles take `@artifact` or `@publisher`, its typed fields, its **controller**, its time rule and its negative rule.

**Authority.**
- An observation is **hard** when its artifact's publisher is the predicate's controller.
- Otherwise it is a **lead**: it can direct collection but never remove a candidate.

The math decides authority from a **publisher register** (`publishers.jsonl`, kept with the corpus). The register maps URL prefixes to parties. Each mapping is itself a resolution with evidence, for example:
- a hospital's `cms-hpt.txt` naming the host of its price file;
- an insurer's own page linking to its storage bucket.

| Controller | Who it is |
| --- | --- |
| hospital | The hospital whose file it is, or the host its `cms-hpt.txt` names |
| reporting_entity | The issuer or administrator named in the file, or a host its own site links to |
| insurer | The insurer, or a host its own site links to |
| insurer_or_regulator | The insurer, or a state insurance regulator for filed products |
| labelling_party | The party that uses the label in its own postings. A hospital's label is defined only by the hospital |
| filing | The Department of Labor's publication of a filing |
| sponsor | The plan sponsor |
| either_party | The hospital system or the insurer |
| registry_or_entity | The registry operator (CMS, IRS, NAIC, a state) or the entity itself |
| parent_or_registry | The parent organization, or a registry |
| none | Nobody. `accepts_insurance` is always a lead |

**Negative rules** live in the vocabulary. Notable choices:
- `group_lists_pair` absence means no group lists the site's EIN with any NPI, which matches Draft 3's E2.
- Form 5500 Schedule C absence is **not** a negative: it omits providers paid under $5,000 or from general assets.
- Network lists support absence only when the publisher states the list is complete.

**Adding a source or predicate** means adding a vocabulary entry: roles, controller, time rule, negative rule. No record format changes.

## 5. How the math uses the evidence

This section is not agent work. It is here so every rule is visible and can be checked.

### 5.1 Worlds and the uncollected candidate

For each label, the unknown is a tuple: product or network, administration, and file set. Its candidates are those named in collected hard evidence, **plus one extra candidate, ⊥, "something not collected"**. ⊥ is removed only in two cases:

- **Closed universe.** A completeness witness covers the whole candidate universe: the issuer's index snapshot for `t` fully parsed, with the label's product documented as an insured product of that issuer. This is Draft 3's E4.
- **Positive identification.** A hard observation from the labelling party, or from the controller of the product, names the label's product, plan or file directly.

Self-funded labels usually keep ⊥, because employer indexes are an open universe. They can then be resolved only by positive identification.

### 5.2 From observations to constraints

Each rule names the assumptions it relies on. A result reports which rules and assumptions it used.

| Rule | From | Constraint | Assumptions |
| --- | --- | --- | --- |
| R1 | `label_means` affirms, published by the labelling party, meaning resolved to an entity | Label is in that entity; removes ⊥ | A-auth, A-res |
| R2 | `product_uses_network` with `stated_complete` | Product's network is in the listed set | A-auth, A-time |
| R3 | `index_lists_plan` + `plan_links_file`, `full_parse`, issuer controls the index | File set is among the files linked to the product's plan occurrences; removes ⊥ only under §5.1 | A-auth, A-time, A-res |
| R4 | `group_lists_pair` denies (full parse, by EIN with any NPI) | File removed | **A1** (the label's file prices the hospital), A-auth, A-time |
| R5 | `group_lists_pair` affirms | Positive witness required for confirmation (SPEC §3) | A-auth |
| R6 | `network_includes_facility` denies, or absent from a stated complete list | Network removed | **A1n** (the label's network includes the hospital), A-auth, A-time |
| R7 | `plan_funding` and `plan_service_provider` | Administration candidates for sponsors; directs S3 collection. Never removes a candidate | A-res, A-time |
| R8 | `contract_status` typed `terminated`, evidenced on or after its effective date | No world after that date | A-auth |
| R9 | Rate fingerprint (§5.5) | Contract identity, Q1 only | A-null |

A `terminating_notice` changes nothing: notices of future termination are often averted. Continuity-of-care notices are typed separately and never remove worlds.

**Assumptions**

| Name | Meaning | Guard |
| --- | --- | --- |
| A1, A1n | The label's file and network include the hospital | `all_excluded` outcome flags a violation (proved: SPEC §3) |
| A-auth | A controller's publication is true within its stated scope and qualifiers | Contradictions between independent hard sources are reported |
| A-res | Resolutions are correct | Machine rules, or two agents |
| A-time | Facts persist over the predicate's persistence period (§5.3) | Results report this dependence, at half and double the period |
| A-null | Unrelated contracts rarely match code by code | Measured baseline (§5.5) |

**Price-file networks and marketed networks are different variables.** A network name in a rate file (`group_network`) and a marketed network (`network_includes_facility`) are linked only by a `judgment` resolution. Without one, R4 and R6 constrain different things, and disagreement between them is a reported finding, not a contradiction.

**Soundness.** Suppose the assumptions each rule names hold. Then every constraint contains the actual world, so their intersection does too. The set-theoretic step is the proved part (`confirmed_is_entailed`, `confirmed_set_contains_actual`, `all_excluded_falsifies_A1`). The substance is in the rule table, and each rule there can be checked on its own.

| Result | Meaning |
| --- | --- |
| One world, ⊥ removed | Resolved |
| Several worlds, ⊥ removed | Check whether every remaining world gives the same schedule (`uniform_claim_holds`). If so, price statements hold across them |
| ⊥ remains | Unresolved. Coverage is reported |
| No world | Contradiction. The smallest conflicting set of observations is reported; nothing is picked automatically |

### 5.3 Time

Each predicate has a time rule in the vocabulary:

| Rule | Valid over | Persistence |
| --- | --- | --- |
| `posting` (indexes, rate files, hospital labels, registries) | From the cited update date, or the retrieval date, to the retrieval date | 92 days either way |
| `stated` (documents, notices) | The stated period, or the `as_of` date; undated means lead only | None |
| `plan_year` (Form 5500) | The stated plan year | None. Use for 2026 labels requires a newer filing or another source |

Rules for applying them:
- An observation constrains a label if its validity, extended by persistence, contains `t`.
- Any result that depends on persistence is marked, and recomputed at half and at double the persistence. A result that changes is reported as time-sensitive.
- Persistence is an assumption, A-time. It is never treated as evidence.

### 5.4 Contradictions

Two hard observations whose claims are incompatible and whose periods and qualifiers overlap are a contradiction. Contradictions are findings: they are listed with both sources and never resolved silently. Two common cases are not contradictions:
- different qualifiers;
- different variables, such as a price-file network against a marketed network.

### 5.5 Contract fingerprint (Q1)

Two schedules come from the same contract if:
- they agree within $1 on at least 90% of at least 25 shared codes; and
- the pair is not Medicare-weight on both sides.

Measured baseline: 0 of 76,253 AmeriHealth group pairs from different health systems met this. All 17 matches across different tax IDs were within one system. Medicare-weight schedules reduce to one base rate, so two of them can match without sharing a contract.

### 5.6 What to collect next

For each unresolved label, the math lists which predicate, from which controller, would remove ⊥ or split the remaining worlds, and how many labels each would affect. That list sets the next wave.

Second coding is also targeted. Only the single-coded records that decide a world are sent to a second agent, who works blind from the same artifacts.

## 6. Source catalog

These are starting points. **Check what each source actually contains before planning extraction**, and record what you find in `PROTOCOL.md`.

| Kind | Source | Extract | Watch for |
| --- | --- | --- | --- |
| S1 | Hospital price files, via each hospital's `cms-hpt.txt` and the existing archive | `posts_rate_label` from `csv_row` with `columns` naming payer and plan only, or the JSON payer objects; `identifier` from headers | Label codes such as `JNJ001_JNJ002_JNJ003` are recorded literally, never decoded by guesswork |
| S2 | Insurer indexes for every brand of the family (Independence and AmeriHealth: the endpoint the transparency web app calls) | `index_lists_plan`, `plan_links_file`, with `file_header` context where present | Keep every snapshot; never merge plan occurrences by name; index files may carry no date, so the time rule is `posting` |
| S3 | Administrator and employer indexes, found through Form 5500 sponsors, sponsor websites, and aggregator pages (leads to the primary link) | `sponsor_posts_index`, `index_lists_plan`, `plan_links_file` | Open universe; never guess IDs or keys; keyed links expire |
| S4 | Rate files linked from S2 and S3 | `file_header`, `group_network`, `group_lists_pair`, with a `full_parse` witness | Groups listed inline; unreadable tax IDs. Files over about 1 GB decompressed: extract the provider section with a declared tool into a derived artifact |
| S5 | Insurer network and product documents, directories, brochures | `network_includes_facility`, `product_uses_network`, `label_means` (insurer wording) | Undated PDFs are leads. A physician's hospital affiliation is not facility participation. A directory result names the network only in the query: quote it as search context |
| S6 | Contract notices from insurers and hospitals | `contract_status`, typed, with stated dates | News is a lead; retain notices promptly because they are removed |
| S7 | Pennsylvania and New Jersey filings; Pennie and GetCoveredNJ plan lists; federal rate review data | `product_uses_network`, `identifier` | Check each system's public-access terms |
| S8 | Department of Labor Form 5500 datasets (main form, Schedules A and C), as zip files | `plan_funding` (typed by the published code table), `plan_service_provider`, `plan_insurance_contract` | Small plans lack Schedule C; many small self-funded plans don't file; funding codes cover all welfare benefits together; data lag about two years |
| S9 | NPPES, CMS facility data, IRS exempt-organization file, NAIC and state company lookups | `identifier`, `affiliation` | NPPES has no EINs; EIN and NPI pairs come from S1 and S4 |
| S10 | Hospital and system pages: facility lists, insurance pages, patient notices | `affiliation`, `label_means` (hospital wording), `contract_status`, `accepts_insurance` (lead) | Insurance-accepted lists are often stale |
| S11 | News, aggregators, data vendors | Leads only, each followed to a primary source or logged as unresolved | |

## 7. Agent contract

### 7.1 Work unit
A work unit is one source kind for one target scope, for example "S8, plan years 2022–2024, Independence and AmeriHealth administrators". It lives in its own folder.

### 7.2 `PROTOCOL.md`, before the first query
- The queries or enumeration method, exactly.
- The universe, and whether a completeness witness is possible.
- The predicates to extract, and which results are kept (all, by default).
- Any code tables used for typed fields.
- The stopping rule.

Expected counts are optional but useful. Changes after collection starts are appended with a reason, never edited in place.

### 7.3 While collecting
- **Public only:**
  - no logins, account creation or CAPTCHA solving;
  - no getting around bot blocks or rate limits;
  - no guessing IDs, keys or URL patterns;
  - robots.txt may be ignored only for public price files and their indexes (the user's decision of December 9, 2026). Follow it everywhere else.
- **Polite:** one connection per host, at least one second between requests, and a generic User-Agent such as `price-transparency-research/1.0`. Never send names, emails or project names to any outside service.
- **Safe:**
  - run `bob-admin workspace-status` before writing under `/workspace`;
  - put each download in its own new directory;
  - keep scripts outside download directories;
  - read downloaded data only with `python3 -I`;
  - never touch `/workspace2`.
- **Private:** prices, keys and anything not cleared for publication stay in `private/`.

### 7.4 Before handing off
```bash
python3 -I validate.py collect/<kind>/<unit> --corpus collect
```
It must report zero errors.

### 7.5 `HANDOFF.md`
- Counts by predicate.
- Searches by outcome.
- Coverage against the universe.
- Blocked items.
- Validator warnings, including text observations awaiting a second agent.
- Surprises.

No conclusions.

### 7.6 Audit
For each unit, a different agent:
- re-derives 10% of derived artifacts, at least three;
- re-fetches 10% of stable URLs and compares hashes, recording drift and not treating it as error.

Web searches are not rerun, because they aren't reproducible. Their logs are kept for coverage.

## 8. Validator checks

| Check | What |
| --- | --- |
| Files | `PROTOCOL.md` and the three required record files exist; every record has the schema tag |
| Artifacts | Bytes hash and size match; stored under `private/` with modes 700 and 600; derived artifacts name a tool; provenance reaches a search without cycles |
| Locators | Every excerpt and context is at its locator. Pointers are strict; CSV rows are streamed; zip members are read; text offsets are exact |
| Arguments | Whole values in structured excerpts, word-bounded in text; `@artifact` and `@publisher` only where allowed |
| Claims | `id` and `claim` recompute; typed fields come from closed lists and are present when required; qualifiers and period are quoted; normalized values recompute |
| Privacy | No amount-named field with a value, and no decimal number, in excerpts from price files; no text locators on price files; no unredacted key or token in any record |
| Searches | Known outcome; blocked and failed searches never complete; witnesses recounted from bytes and tied to a predicate's negative rule |
| Resolutions | Entity format; literal type fits entity type; non-empty literal; claim recomputes; machine rules hold; judgment flagged as needing a second agent |

## 9. First wave: Independence and AmeriHealth

[targets.jsonl](targets.jsonl) lists 74 labels from the cleared hospital files, each with its status in main's assignment table and its open questions.

| Group | Labels |
| --- | --- |
| Independence: mapped to a plan family, no index link | 27 |
| Independence: administrator or employer scope unresolved | 23 |
| Independence: no documented plan family | 14 |
| AmeriHealth (not in main's table) | 10 |

Main's table has one more Independence administrator label than the cleared-run outcomes; add it at the next reconciliation.

| Unit | Why |
| --- | --- |
| S2: every Independence and AmeriHealth brand index, current and earlier snapshots | 27 labels have a family but no index link; closes the universe for insured labels (§5.1) |
| S9 and S10: identities and affiliations for every target hospital and insurer-family entity, plus the publisher register | Every resolution and every authority decision depends on these |
| S5: network and product documents for Personal Choice, Keystone, Proactive, Local Value and Value Plus | Q2 for most labels |
| S10 and S6: hospital label definitions, and contract notices, for each target system | R1 positive identification, and Q5 |
| S8: Form 5500 plans using the two families' administrators or contracts | Q3 and the sponsor list for S3 |
| S7: Pennsylvania and New Jersey product and network filings | Corroborates S5 |
| S3: employer indexes for sponsors found in S8 | Q4 for self-funded labels |

## 10. What this cannot do

- **Labels whose product no public source names stay unresolved.** Open universes keep ⊥ and are reported as coverage.
- **Observationally identical candidates stay identical.** Statements are then made only where they hold for all of them.
- **Authoritative sources can be wrong.** That surfaces as a contradiction between independent sources, never as a silent choice.
- **Second coding by the same kind of model shares its blind spots.** Use different instructions, and a different model where one is available, and record which model each coder was.
