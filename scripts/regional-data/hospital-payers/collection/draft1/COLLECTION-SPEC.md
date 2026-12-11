# Evidence collection spec

Draft 1, December 11, 2026. It sits alongside the schedule rules ([SPEC.md](../ontology-spec-20261210/SPEC.md) draft 2, and the Draft 3 checker on `codex/schedule-world-draft3`), and covers the step before them. They decide what a set of evidence proves; this spec says how agents collect that evidence so the proof survives contact with the world.

Machine-readable parts: [vocabulary.json](vocabulary.json) is authoritative for predicates, source kinds and authority. [validate.py](validate.py) checks agent output. [targets.jsonl](targets.jsonl) lists the first labels to resolve.

## 0. The one idea

**Agents record what public sources literally say, and prove where. They never decide what it means.**

Everything after that is done by fixed rules that anyone can rerun: interpreting, combining, and the math. Each conclusion then traces back to archived bytes, and an error can be found by following that trail.

| Stage | Produced by | Checked by |
| --- | --- | --- |
| **Artifact**: the bytes a public source served, hashed | Agent | Validator: hash equals bytes |
| **Observation**: one literal statement in an artifact, with its location | Agent | Validator: the excerpt is at that location, and every argument is in the excerpt |
| **Search**: every query run, including those that found nothing | Agent | Audit: a different agent reruns a sample |
| **Resolution**: a literal name or code mapped to a canonical entity | Agent | Validator for key matches; two blind agents for judgment calls |
| **Constraint**: a rule applied to observations | Math | Rerunnable |
| **Worlds**: the candidates consistent with every constraint | Math | Rerunnable; Lean-proved core |
| **Statement**: one of the four public forms | Math, then review | Checker and publication review |

Anything a machine can check, the validator checks. Anything that needs judgment is done twice, by agents working blind.

## 1. What the evidence must answer

Each target is a **hospital label**: one hospital file revision, posted on date `t`, plus the literal payer and plan text. For each label:

| Question | What resolves it | Main sources |
| --- | --- | --- |
| **Q1 Contract.** Which hospital-system-by-insurer contract produced these rates? | Rate fingerprint (§5.4) and contract notices | Rate files, notices |
| **Q2 Product or network.** Which product(s) or network(s) does the label mean at `t`? | Terminology, product and network documents | Hospital and insurer documents, state filings |
| **Q3 Administration.** Insured or self-funded? If self-funded, which administrator and which sponsors? | Plan filings | Form 5500, administrator documents |
| **Q4 Files.** Which public rate files carry those rates for the hospital's billing pairs at `t`? | Indexes and membership | Insurer and administrator indexes, rate files |
| **Q5 Time.** Over what period do the answers hold? | Dated documents | All |

A statement may use only answered questions. "Same schedule" needs Q2 and Q4. A contract-fingerprint statement needs only Q1.

## 2. Entities and identifiers

Canonical IDs are `type:value`. **A name never establishes identity on its own**: an identifier must link to it, either in the same excerpt or through a registry observation (§3.4).

| Entity | Canonical key | Format check |
| --- | --- | --- |
| Organization (legal entity) | `ein:` 9 digits; insurers also `naic:` 5 digits | EIN: 9 digits, no hyphen. NAIC: 5 digits |
| Facility | `ccn:` 6 characters; or `state-facility:ST:id` | CCN: 6 alphanumerics |
| Provider NPI | `npi:` 10 digits | Luhn check with prefix 80840 |
| Billing pair | `pair:EIN:NPI` | Both checks |
| Health system | `system:slug`, defined as a set of organizations by `affiliation` observations | |
| Insurer family | `insurer-family:slug`, defined as a set of issuers and administrators by `affiliation` observations | |
| Product | `product:insurer:state:market:literal-name:year`; or `hios-plan:` 14 characters | HIOS plan ID: 5 digits, 2 letters, 7 digits |
| Network | `network:insurer:literal-name`, exactly as published | |
| Employer plan | `plan5500:EIN:plan-number` | Plan number: 3 digits |
| Index snapshot | `index:sha256` | 64 hexadecimal characters |
| Rate file | `file:sha256` of the compressed bytes as served | |
| Provider group | `group:file-sha256:group-id` | |
| Hospital label | `label:hospital-sha256:payer-text:plan-text` | |
| Contract | None. Latent: supported or not, never asserted | |

## 3. Records agents write

JSON Lines, UTF-8, one record per line. Every record carries `"schema": "collect/1"`. Folder layout for one work unit:

```
collect/<source-kind>/<unit-id>/
  PROTOCOL.md         written before collecting (§7.2)
  artifacts.jsonl
  observations.jsonl
  searches.jsonl
  resolutions.jsonl
  HANDOFF.md          written after the validator passes (§7.5)
  private/            chmod 700: the stored bytes
```

### 3.1 Artifact

```json
{"schema":"collect/1","artifact":"<sha256 of the bytes as served>","url":"https://…","final_url":"https://…",
 "retrieved_at":"2026-12-11T14:03:22Z","http_status":200,"content_type":"application/pdf","bytes":48213,
 "path":"private/a1/…","via":"<search id or parent artifact sha256>","published_on":null,
 "derived_from":null,"tool":null}
```

- Hash the bytes **as served**, before any decompression.
- **Derived artifacts** (such as text extracted from a PDF, or a page as rendered by JavaScript) have their own hash, plus `derived_from` (the parent's hash) and `tool` (name and version). Observations then point at the derived artifact. Validation checks it as text, and the audit reruns the tool on a sample.
- `published_on` is only the date the source states, quoted in an observation. Never infer it from file names or server headers. Those go in `note`.
- A login, CAPTCHA, paywall or bot block produces **no artifact**. It is logged as a search with outcome `blocked`.

### 3.2 Observation

```json
{"schema":"collect/1","id":"<derived, see below>","artifact":"<sha256>",
 "locator":{"kind":"text","occurrence":1},
 "excerpt":"Keystone Health Plan East … Jefferson Lansdale Hospital",
 "predicate":"network_includes_facility",
 "args":{"insurer":"Keystone Health Plan East","network":"Keystone HMO Proactive","facility":"Jefferson Lansdale Hospital"},
 "period":{"as_of":"January 1, 2026"},"normalized":{"period.as_of":"2026-01-01"},
 "source_kind":"S5","agent":"agent-id","method":"manual"}
```

**Locators.** The validator resolves every locator against the stored bytes.

| Kind | Use for | Rule |
| --- | --- | --- |
| `json_pointer` | JSON, JSON in gzip, API responses | RFC 6901 pointer. The excerpt is the value at the pointer: a string as itself, anything else as canonical JSON (sorted keys, no spaces) |
| `csv_cell` | CSV | `row` (1-based data row) and `column` (header name). The excerpt equals the cell |
| `csv_row` | CSV records with several fields, such as a Form 5500 row | `row`. The excerpt is the whole row as canonical JSON |
| `text` | HTML, plain text, derived PDF text | After normalization (§3.6), the excerpt occurs in the artifact's text at least `occurrence` times |

**Arguments are literal.** Every value in `args` must occur in the excerpt, ignoring case and whitespace. If producing an argument takes interpretation, it is not an observation but a resolution (§3.4). This rule keeps judgment out of the evidence layer.

**Normalized values** (dates, EINs, NPIs, currency-free numbers) go in `normalized` and are recomputed by the validator's normalizers. An argument that can't be normalized mechanically stays literal.

**Period** records what the source says about time, literally: `as_of`, `from` or `to`. If the source states no date, `period` is `null`. Never fill it from the retrieval date.

**ID** is the first 20 hexadecimal characters of the SHA-256 of `artifact|locator|predicate|args`, each in canonical JSON. The validator recomputes it, so the same fact recorded twice gets the same ID.

### 3.3 Search

```json
{"schema":"collect/1","id":"s-0007","source_kind":"S8","protocol":"S8.p1",
 "query":"F_SCH_C 2024: provider EIN in {…}","universe":"All 2024 Schedule C filings in the DOL bulk dataset",
 "run_at":"2026-12-11T15:00:00Z","outcome":"found","results_seen":412,"artifacts":["<sha256>"],
 "complete":true,"witness":{"kind":"full_dataset","detail":"F_SCH_C_2024 rows read: 1,203,442 = row count in file"}}
```

- **Log every query**, including those that found nothing, were blocked or errored. Absence of a record is not absence of evidence; a `none` outcome with a witness is.
- **Keep every result** the protocol says to keep, not only the useful ones. Selective keeping is the most likely way for collection to bias the math.
- **`complete: true`** needs a witness of a known kind (in `vocabulary.json`):
  - `full_parse`: every record of a file was read, with counts;
  - `full_dataset`: every row of a bulk dataset;
  - `all_pages`: every result page, with the total the source reported;
  - `listing`: a server listing of a whole directory.

  Web searches are never complete.

### 3.4 Resolution

```json
{"schema":"collect/1","id":"r-0031","literal":{"type":"organization","value":"Kennedy University Hospital"},
 "entity":"ein:221773439","rule":"key_in_excerpt","evidence":["<observation id>"],
 "coder":"agent-a","second_coder":null}
```

| Rule | Meaning | Check |
| --- | --- | --- |
| `key_in_excerpt` | The evidence excerpt contains the literal and the key together | Validator |
| `key_via_registry` | A registry observation (`identifier`) links the literal name, with address, to the key | Validator checks the chain |
| `documented_alias` | A document from an authoritative source equates two literals (such as a network's old and new names) | Two blind coders must agree |
| `judgment` | Anything else | Two blind coders must agree; becomes a constraint only after adjudication |

"Blind" means the second coder works from the same evidence list and has not seen the first coder's answer. Disagreements go to an adjudication queue. They are never settled by the coders themselves.

### 3.5 What agents never write

- Constraints, statuses or conclusions.
- Negotiated amounts outside `private/`. Observations from rate files carry structure (headers, groups, networks, billing pairs) and never prices.
- Anything inferred from a URL, a file name or a server header, outside `note` fields. Notes never feed the math.

### 3.6 Text normalization

Used identically by agents and validator:
- **HTML** to text: drop `script` and `style`, strip tags, unescape entities.
- **All text:** Unicode NFKC, every run of whitespace to one space, then trim.
- **Excerpt matching** is case-sensitive.
- **Argument matching** is case-insensitive.

## 4. Vocabulary and authority

Predicates are a closed list ([vocabulary.json](vocabulary.json)). Each lists its argument roles, its authority by source kind, and whether it can support a negative.

**Authority** is the core soundness rule:
- **H (hard)**: the source is the party that controls the fact, or a filing made under legal obligation. An H observation can remove candidates.
- **L (lead)**: it can only direct further collection, until an H observation corroborates it.

News, aggregators, directories run by third parties, and anything without a stable public URL are always L.

| Predicate | Arguments | H sources | Negative use |
| --- | --- | --- | --- |
| `posts_rate_label` | hospital_file, payer_text, plan_text | S1 (the hospital's own file) | With `full_parse` of the file |
| `index_lists_plan` | index, plan_name, plan_id, plan_id_type, market_type | S2, S3 | With `full_parse` of the index |
| `plan_links_file` | index, plan_pointer, file_url | S2, S3 | With `full_parse` of the index |
| `file_header` | file, reporting_entity, entity_type, last_updated_on, version | S4 | No |
| `group_network` | file, group_id, network | S4 | With `full_parse` |
| `group_lists_pair` | file, group_id, ein, npi | S4 | With `full_parse`, on the site's EIN with any NPI (SPEC §3) |
| `network_includes_facility` | insurer, network, facility | S5 (insurer documents and directories) | Only if the document states it is the complete list |
| `product_uses_network` | insurer, product, network, market, state | S5, S7 | Only from a filing or document listing all networks of the product |
| `label_means` | party, label_text, meaning_text | S1 or S10 when the party is the hospital; S5 when it is the insurer | No |
| `plan_funding` | sponsor, plan_number, year, funding_text | S8 | No |
| `plan_service_provider` | sponsor, plan_number, year, provider_name, provider_ein, role_text | S8 | With `full_dataset`, plans with Schedule C only |
| `plan_insurance_contract` | sponsor, plan_number, year, carrier_name, carrier_naic, contract_number | S8 | With `full_dataset` |
| `sponsor_posts_index` | sponsor, index_url | S3 (the sponsor's own page) | No |
| `contract_status` | system, insurer, status_text | S6 from either party | No |
| `identifier` | entity_text, id_type, id_value, address_text | S9 | No |
| `affiliation` | child, parent, relation_text | S9; S10 for a system's own facility list | No |
| `accepts_insurance` | hospital, insurance_text | **L only** (S10). Hospital lists are often stale and generic | No |

**Adding a source or predicate** means adding an entry to `vocabulary.json` with its roles, authority and negative rule. No other change is needed, and no existing record changes. That is what keeps the scheme flexible.

## 5. How the math will use it

This section is not agent work. It is here so agents know what matters and why.

### 5.1 Worlds

For each label, the unknown is a tuple: product or network, administration, and file set. Its candidates come from the indexes and documents collected. Each **hard** observation in the time window (§5.2) becomes a constraint: a set of allowed tuples. The consistent worlds are their intersection.

| Result | Meaning | Next |
| --- | --- | --- |
| One world | Resolved | Statements may use it |
| Several worlds | Not yet distinguished | Test whether every remaining world gives the same schedule (`uniform_claim_holds`). If so, price statements hold across the set. Otherwise compute which collection would split it (§5.5) |
| No world | Contradiction | Report the smallest conflicting set of observations. Never pick a winner automatically |

**Soundness (proved for the assignment core; same argument here).** Suppose every H observation is true within its stated scope and period, every negative has a valid completeness witness, and every resolution is correct. Then the actual world is in the intersection. So a wrong result needs a failure in one of four places, each with its own guard:

| Failure | Guard |
| --- | --- |
| A false authoritative source | Contradiction across independent H sources, such as a hospital notice against an insurer notice |
| A wrong resolution | Key rules checked by machine; judgment calls double-coded |
| A false completeness witness | Witness counts verified by the validator |
| A wrong time window | Results reported for each window width (§5.2) |

### 5.2 Time

- **Nothing persists by default.** A fact holds only over the period its source states. A 2020 hospital list says nothing about 2026 unless a later H source bridges the gap. This rule is what stops stale documents from deciding current questions.
- Each label has an **analysis date**: its hospital file's posting date, or the effective date the file states.
- An observation applies if:
  - its stated period contains the analysis date; or
  - its `as_of` date is within a window `W` of it. The default `W` is 120 days.

  An undated observation is a lead only.
- Every result is computed at `W` = 60, 120 and 240 days. A result that changes with `W` is reported as time-sensitive, not resolved.
- `contract_status` observations with explicit dates override the window: evidence from after a stated termination never applies.

### 5.3 Completeness and the open world

Absence is claimed only over a universe with a completeness witness: one full file, one full index, one full dataset. Some universes are open:
- employer indexes, whose links are private;
- network documents an insurer never posted;
- web searches.

These never yield an absence claim. They are reported as coverage, for example "found 7 of the 412 sponsors identified in Form 5500".

### 5.4 Contract fingerprint (Q1)

Two schedules come from the same contract if:
- they agree within $1 on at least 90% of at least 25 shared codes; and
- the pair is not Medicare-weight on both sides.

Measured baseline: 0 of 76,253 AmeriHealth group pairs from different health systems met this, and all 17 matches across different tax IDs were within one system.

Medicare-weight schedules reduce to one base rate, so two of them can match without sharing a contract. For those, a fingerprint needs a second, independent observable. The fingerprint establishes Q1 only, never Q2.

### 5.5 What to collect next

For every label with more than one remaining world, the math lists which predicate, from which source kind, would split the remaining set, and how many labels each would affect. That list becomes the next wave of agent work. Collection follows from what is unresolved, not from what is easy to get.

## 6. Source catalog

Each source has a protocol: discovery, universe, predicates to extract, completeness, and known pitfalls. **Before planning extraction, agents must check what a source actually contains.** The notes below are starting points, and some may be out of date.

### S1. Hospital price files
- **Discovery:** each hospital's `cms-hpt.txt` and its posted machine-readable file; the existing archive.
- **Universe:** every hospital in the regional directory, every retained revision.
- **Extract:** `posts_rate_label` for every distinct payer and plan pair. `identifier` from file headers (license numbers, names, addresses), and the EIN and NPI where the file states them. `label_means` only where the file itself defines a label.
- **Completeness:** `full_parse` per revision.
- **Pitfalls:**
  - Label codes such as `JNJ001_JNJ002_JNJ003` may be internal contract IDs. Record them literally and never decode them by guesswork.
  - The same label can mean different things across revisions.

### S2. Insurer indexes (fully insured)
- **Discovery:** each issuer's transparency page and the endpoint its web app calls, for every brand of the insurer family. For Independence and AmeriHealth, the app calls `/cmsticsvc/api/fi?brand=`.
- **Universe:** every brand, every monthly snapshot available. Retain each snapshot, because changes over time are evidence.
- **Extract:** `index_lists_plan` and `plan_links_file` for every entry.
- **Completeness:** `full_parse` per index.
- **Pitfalls:**
  - Plan names in indexes are often generic.
  - One plan occurrence can link to several files.
  - Never merge occurrences by name.

### S3. Administrator and employer indexes (self-funded)
- **Discovery:**
  - sponsors named in Form 5500 (S8), then their websites;
  - web searches for the sponsor and "transparency in coverage";
  - aggregator pages, which are leads: retrieve the primary link.
- **Never** guess customer IDs or keys, or enumerate URL patterns.
- **Universe:** open. Report coverage against the S8 sponsor list.
- **Extract:** `sponsor_posts_index`, `index_lists_plan`, `plan_links_file`.
- **Pitfalls:**
  - Keyed links expire.
  - Store keys only in `private/`, and redact them in every public record.

### S4. Rate files
- **Discovery:** links from S2 and S3.
- **Extract:** `file_header`, `group_network`, `group_lists_pair`. No amounts outside `private/`.
- **Completeness:** `full_parse`, with counts of provider references, groups and items.
- **Pitfalls:**
  - Provider groups listed inline in rates.
  - Unreadable tax IDs.
  - Large files. The validator loads JSON whole, using about 5 times the decompressed size in memory. For files over about 1 GB decompressed, extract the provider section with a declared tool into a derived artifact, and point observations at that. Delete full copies over 2 GB after parsing, and keep the parse counts and the hash.

### S5. Insurer network and product documents
- **Discovery:** insurer provider-network pages; hospital lists per network (PDFs); product guides and employer brochures; public provider directory search or API.
- **Universe:** the insurer family's public site.
- **Extract:** `network_includes_facility`, `product_uses_network`, `label_means` (insurer wording).
- **Completeness:** only where the document says it is a complete list.
- **Pitfalls:**
  - Undated PDFs make every observation a lead.
  - Marketing names differ from filing names. Record both literally; any equivalence is a `documented_alias` resolution.

### S6. Contract notices
- **Discovery:** insurer member notices; hospital patient notices; press releases from either party.
- **Extract:** `contract_status` with stated dates.
- **Pitfalls:**
  - News articles are leads. Retrieve the party's own notice.
  - Notices are often removed, so retain them promptly.

### S7. State regulatory and marketplace sources
- **Discovery:** Pennsylvania Insurance Department and New Jersey Department of Banking and Insurance filings (product and form filings, network adequacy filings where public); Pennie and GetCoveredNJ plan lists; federal rate review data.
- **Extract:** `product_uses_network`, `identifier` (HIOS IDs, NAIC codes).
- **Pitfalls:** check the access terms of each filing system; public filing access only.

### S8. Form 5500 bulk data
- **Discovery:** the Department of Labor's public Form 5500 datasets (main form and schedules A and C), for the plan years available.
- **Universe:** full datasets per year. Filter:
  - health welfare plans with sponsors in the region; or
  - any plan whose Schedule A carrier or Schedule C service provider is an entity of the insurer families studied, identified by EIN or NAIC code after S9 resolution.
- **Extract:** `plan_funding`, `plan_insurance_contract`, `plan_service_provider`.
- **Completeness:** `full_dataset` per year and table.
- **Pitfalls:**
  - Small plans file a short form without Schedule C.
  - Many small self-funded plans need not file at all. So coverage is partial by design: report it, never claim absence beyond it.
  - Data lag by about two plan years.

### S9. Identity registries
- **Discovery:** the NPPES NPI registry; CMS facility data (CCN, name, address); the IRS exempt-organization master file; NAIC and state insurance company lookups, including holding-company relationships.
- **Extract:** `identifier`, `affiliation`.
- **Pitfalls:**
  - NPPES does not publish EINs. EIN and NPI pairs come from S1 and S4, not registries.
  - Organizational subparts share an EIN with their parent.

### S10. Hospital and system documents
- **Discovery:** system facility lists; "insurance accepted" pages; patient notices; system-published plan or network guides.
- **Extract:** `affiliation` (the system's own list), `label_means` (hospital wording), `contract_status`, `accepts_insurance` (lead only).

### S11. Secondary sources
News, aggregators, forums, data vendors. **Leads only.** Each lead is followed to a primary artifact or logged as unresolved.

## 7. Agent contract

### 7.1 Work unit
A work unit is one source kind and one target scope, for example "S8, plan years 2022–2024, insurer families Independence and AmeriHealth". Each unit gets its own folder (§3).

### 7.2 Before collecting: `PROTOCOL.md`
Write this before the first query:
- the queries or enumeration method, exactly;
- the universe, and whether a completeness witness is possible;
- the predicates to extract, and the rule for which results are kept (all, by default);
- **predictions**: expected counts, such as how many sponsors or networks, and what would surprise you;
- the stopping rule.

Changes after collection starts are appended with a reason, never edited in place.

### 7.3 While collecting
- **Public only:**
  - no logins, account creation, CAPTCHA solving, or getting around bot blocks or rate limits;
  - no guessing of IDs, keys or URL patterns;
  - robots.txt may be ignored only for public price files and their indexes (the user's decision of December 9, 2026). Follow it everywhere else.
- **Polite:** one connection per host, at least one second between requests, and a generic User-Agent such as `price-transparency-research/1.0`. Never send names, emails or project names to any outside service.
- **Safe:**
  - run `bob-admin workspace-status` before writing under `/workspace`;
  - put each download in its own new directory;
  - keep scripts outside download directories;
  - read downloaded data only with `python3 -I`;
  - never touch `/workspace2`.
- **Private:** negotiated amounts, index keys and anything else not cleared for publication stay in `private/` (chmod 700, files 600).
- **Literal:** no interpretation in observations. Use `note` for anything else.

### 7.4 Before handing off
```bash
python3 -I validate.py collect/<source-kind>/<unit-id>
```
It must report zero errors. Warnings are listed in the handoff.

### 7.5 `HANDOFF.md`
- counts by predicate;
- searches by outcome;
- coverage against the universe;
- blocked items;
- predictions against actual results;
- surprises.

No conclusions.

### 7.6 Audit
For each work unit:
- a different agent reruns 10% of searches, at least three, chosen at random by the math side;
- it re-derives 10% of derived artifacts;
- for keyed or live sources, it compares a re-fetched hash, recording drift and not treating it as error.

A unit with an unexplained audit difference goes back to its agent.

## 8. Validator

`validate.py` checks, for every record:

| Check | What |
| --- | --- |
| V1 | Schema and closed vocabulary: known predicate, roles complete, known source kind and witness kind |
| V2 | Each artifact's stored bytes hash to its `artifact` value. Each derived artifact names a known parent |
| V3 | Every locator resolves against the stored bytes and yields the excerpt |
| V4 | Every argument value occurs in the excerpt, ignoring case and whitespace |
| V5 | Normalized values recompute: dates, EINs, NPIs (Luhn) and canonical IDs |
| V6 | Observation IDs recompute. No duplicates. Every observation's artifact exists. Every artifact is reached from a search or a parent artifact |
| V7 | `complete: true` has a witness of a known kind |
| V8 | No negotiated amounts in records from rate files (`negotiated_rate` or similar fields, or a dollar figure in an excerpt) |
| V9 | Resolutions: `key_in_excerpt` holds; `key_via_registry` chains to an `identifier` observation; `documented_alias` and `judgment` carry a second coder before they can be used |

## 9. First wave: Independence and AmeriHealth

`targets.jsonl` lists 74 labels from the cleared hospital files, each with its status in main's assignment table and its open questions:

| Group | Labels |
| --- | --- |
| Independence: mapped to a plan family, no index link | 27 |
| Independence: administrator or employer scope unresolved | 23 |
| Independence: no documented plan family | 14 |
| AmeriHealth (not in main's table) | 10 |

Main's table has one more Independence administrator label than the cleared-run outcomes; add it when the table is next reconciled. Suggested work units, in order of how many labels each could unblock:

| Unit | Why first |
| --- | --- |
| S2: every Independence and AmeriHealth brand index, current and earlier snapshots | 27 labels have a documented family but no index link to a file |
| S9: identities for every target hospital and every insurer-family entity | Every later resolution depends on keys |
| S5: network and product documents for Personal Choice, Keystone, Proactive, Local Value and Value Plus | Q2 for most labels |
| S8: Form 5500 plans that use the two families' administrators or contracts | Q3 for the 23 administrator and employer labels |
| S6: contract notices for each target health system | Q5 for all labels |
| S7: product and network filings in PA and NJ | Corroborates S5 (the terminology assumption A1a) |
| S3: employer indexes for sponsors found in S8 | Q4 for self-funded labels |

## 10. What this cannot do

- **Observationally identical candidates stay identical.** If two networks look the same in every public source, no collection separates them. Statements are then made only where they hold for all of them.
- **Authoritative sources can be wrong.** That shows up as a contradiction between independent sources, never as a silent choice.
- **Open universes give coverage, not absence.** Employer indexes, unposted documents and web searches can never support a "none exist" claim.
- **Form 5500 covers only plans that file.**
