# Wave 2 collection brief: Independence and AmeriHealth labels

December 11, 2026. This brief is for the orchestrator and the agents. The contract is [COLLECTION-SPEC.md](COLLECTION-SPEC.md), draft 3.2. Where this brief and the spec differ, the spec wins; report the difference.

## Why wave 2 is different

Wave 1 collected a lot, and the constraint engine still could not remove a single candidate for any of the 75 labels. Nothing was **hard**:
- no publisher register;
- no resolution of any name to an entity;
- no hospital statement about any label.

The engine's summary is at `../evidence-wave1-20261211/engine/run-5/SUMMARY.md`. Wave 2 collects exactly the evidence the rules need, in the order that unlocks the most.

The engine reads only what passes `validate.py` and is agreed by two blind readers. A claim that is close but not identical between readers is lost, so the record shapes below are exact. Copy them. They show only the fields that matter here; the full record format, including `id`, `claim`, `normalized` and the locator, is spec §3.4, and `validate.py` checks it.

## Ground rules

- **Spec §7 conduct applies in full**: public sources only; no logins or bot-block workarounds; one connection per host; at least one second between requests; User-Agent `price-transparency-research/1.0`; no names or project details sent anywhere.
- **Robots.**
  - Ignore robots.txt only for public price files and their indexes (the user's decision of December 9, 2026).
  - Follow it for every web page, including hospital and insurer pages that link to price files.
  - Don't retry a source that blocked you (403, login, challenge). You may retry a server error or timeout up to three times, with growing waits.
- **No guessed URLs.**
  - Fetch only links you found published.
  - The nine Form 5500 Schedule A, C and service-code ZIPs stay **out of scope**. Fetching them by their documented names is the user's decision, not yet made.
- **Readers read HTML and PDF only** (§3.4). The hospital price files are CSV or JSON and are never read by agents, even to copy a name.
- **Blindness.** The orchestrator copies artifacts into each reader's unit. A second reader never sees the first reader's unit. Use a different model family for the second reader where one is available, and record it in `ASSIGNMENT.json`.
- **No conclusions** in `HANDOFF.md`. Report counts, searches by outcome, coverage, blocks and surprises.

## Fixed entity names

Two readers agree only if they write the same entity string. Use these. If a site turns out to be run by a different organization than listed, stop and report it; don't invent a new name.

| Party | Entity | Its own site |
| --- | --- | --- |
| Jefferson Health | `system:jefferson-health` | `www.jeffersonhealth.org` |
| Cooper University Health Care | `system:cooper-university-health-care` | `www.cooperhealth.org` |
| Redeemer Health | `system:redeemer-health` | `www.redeemerhealth.org` |
| Inspira Health | `system:inspira-health` | `www.inspirahealthnetwork.org` |
| ChristianaCare neighborhood hospitals | `system:christianacare-neighborhood-hospitals` | `christianacareneighborhoodhospitals.org` |
| Rothman Orthopaedic Specialty Hospital | `system:rothman-orthopaedic-specialty-hospital` | `rothmanorthohospital.com` |
| Physicians Care Surgical Hospital | `system:physicians-care-surgical-hospital` | `www.phycarehospital.com` |
| Independence Blue Cross | `insurer-family:independence` | `www.ibx.com` |
| AmeriHealth | `insurer-family:amerihealth` | `www.amerihealth.com` |

Facilities are keyed by CCN: `ccn:` plus six characters, taken from a document (package C), never from memory.

## The 21 hospital files

Each label comes from one of these files. In package C, use the **name column exactly as written** as the resolution literal. The SHA-256 prefixes identify the files; the full values are in `../evidence-wave1-20261211/targets.jsonl`.

| Names in the label roster | File SHA-256 | Label date | Labels |
| --- | --- | --- | ---: |
| `ChristianaCare Hospital, West Grove` · `ChristianaCare Aston Campus` | `7a2c64b43d9cc8f5…` | 2026-03-24 | 1 |
| `Cooper University Health Care` | `309b9f90fc04d115…` | 2026-06-23 | 2 |
| `Holy Redeemer Hospital` | `a8695acff01c1d64…` | 2026-09-21 | 3 |
| `Inspira Health Center Woodbury` | `9b81a1f59e8f7d93…` | 2026-03-24 | 1 |
| `Inspira Medical Center Mullica Hill` | `b0762fd4f5419d9c…` | 2026-03-24 | 2 |
| `Jefferson Abington Hospital` | `0e32e07cac2e2b52…` | 2026-09-15 | 6 |
| `Jefferson Bucks Hospital` | `e704ac4db4cc67c9…` | 2026-09-15 | 6 |
| `Jefferson Cherry Hill Hospital` | `fa08901f0c4b7a19…` | 2026-09-15 | 4 |
| `Jefferson Einstein Montgomery Hospital` | `ed1dbbc8b289016d…` | 2026-09-15 | 4 |
| `Jefferson Einstein Philadelphia Hospital` | `5b7454567d9531ab…` | 2026-09-15 | 4 |
| `Jefferson Frankford Hospital` | `2d34878113cada95…` | 2026-09-15 | 6 |
| `Jefferson Lansdale Hospital` | `2912419f59d3600c…` | 2026-09-15 | 5 |
| `Jefferson Methodist Hospital` | `9502d951414631fb…` | 2026-09-15 | 5 |
| `Jefferson Stratford Hospital` | `7f76dbe5d1509ea5…` | 2026-09-15 | 4 |
| `Jefferson Torresdale Hospital` | `ab1090ade64746bc…` | 2026-09-15 | 6 |
| `Jefferson Washington Township Hospital` | `8a9561c08eecd7d0…` | 2026-09-15 | 4 |
| `Rothman Orthopaedic Specialty Hospital — MRI` | `8e379aa8f199d8dc…` | 2026-11-13 | 2 |
| `Rothman Orthopaedic Specialty Hospital — Pre-admission testing` | `58e8bdd327c0b8db…` | 2026-11-13 | 2 |
| `Rothman Orthopaedic Specialty Hospital — Surgery` | `333ef3b0f67ea273…` | 2026-11-13 | 2 |
| `Thomas Jefferson University Hospital` | `d2affc4d10ee3f72…` | 2026-09-15 | 5 |
| `PHYSICIANS CARE SURGICAL HOSPITAL, LP` | `d857377bd248c9d3…` | 2026-06-30 | 1 |

## Work packages, in order

| Package | Work | Fetching | What it unlocks in the engine |
| --- | --- | --- | --- |
| A | Hospital files into the corpus | Retained bytes, or one fetch each | Lets the register name who posted each label |
| B | Publisher register | Hospital and insurer pages | Makes every other record hard |
| C | Facility identity (CCNs) | Hospital and public registry pages | R6, R8 and contract parties |
| D | Document dates on wave 1 documents | None: re-reading | R8 on wave 1 contract notices; dates undated statements |
| E | Label definitions and administration | Hospital sites | R1 and R1a: the only rules that remove ⊥ for product and administration |
| F | Second readers for wave 1 leads | None: re-reading | Turns up to 114 single-reader claims into agreed ones |
| G | Archived index snapshots near label dates | Internet Archive | R3, and file statements for the 7 labels outside the current index window |

A and B come first because without them nothing else becomes hard. D and F need no fetching and can run in parallel with anything.

### A. Hospital files into the corpus (S1 acquire)

The engine finds who posted a label by looking up the URL its **exact** file bytes came from. Put each of the 21 files in an S1 acquire unit as an artifact whose SHA-256 equals the label's file hash.

1. **Retained bytes first.**
   - The Draft 3 tools keep inputs in a cache named `<sha256>.raw`, or by the first 16 hex characters of the SHA-256 of the URL plus `.raw` (see `schedule-world-draft3-20261210/scripts/regional-data/hospital-full-prices/README.md`).
   - The source URLs are in that folder's `pa-additions.json` and `nj-additions.json`, and in `hospital-payers/observed-files.json`.
   - Import with the original URL and retrieval time, as the legacy archive did (`../evidence-wave1-20261211/legacy/`). Record the import as the artifact's `via`.
2. **Otherwise fetch the file once** from its recorded URL. If the bytes differ, keep the new artifact and record it as a different revision. It doesn't satisfy this package for that label, so report it.
3. **Never open the file.** Only hash it.

Stopping rule: all 21 files imported or fetched once.

### B. Publisher register (S10 for hospitals, S5 for insurers; acquire, then two blind readers)

Each register entry is a `publisher_prefix` resolution backed by an agreed `publishes_at` observation (spec §3.5). There are two kinds.

**Root: a site naming itself.** On each site in the entity table, find a page on that exact host where the organization's name and its domain both appear. Typical places are the footer ("© 2026 Jefferson Health … JeffersonHealth.org") or an About page.

```json
{"predicate":"publishes_at","polarity":"affirms","args":{"party":"Jefferson Health","location":"JeffersonHealth.org"},
 "typed":{},"qualifiers":[],"period":null,"locator":{"kind":"text","start":…},"excerpt":"…Jefferson Health … JeffersonHealth.org…"}
```
- `party` quotes the name as printed. `location` quotes the host or its parent domain as printed. Both come from the excerpt or its context.
- A relative link (`href="/"`) cannot serve: the location must be printed or an absolute link.

Each reader then records two resolutions, citing their own observation's `id` as evidence:
```json
{"literal":{"type":"organization","value":"Jefferson Health"},"scope":{"party":"system:jefferson-health"},
 "entity":"system:jefferson-health","rule":"judgment","evidence":["<your publishes_at id>"]}
{"literal":{"type":"publisher_prefix","value":"https://www.jeffersonhealth.org"},"scope":{"party":"system:jefferson-health"},
 "entity":"system:jefferson-health","rule":"judgment","evidence":["<your publishes_at id>"]}
```
Write the prefix as `https://` plus the exact host the page was served from, with no trailing slash, port or path. Both readers must write it letter for letter.

**Delegated: a registered page linking a file.** On the hospital's price-transparency page (on a host from step one), each link to one of the 21 price files is a delegation. Use the `html_link` locator (`validate.py links`).

```json
{"predicate":"publishes_at","polarity":"affirms","args":{"party":"@publisher","location":"https://use2webtechstgpricelist.blob.core.windows.net/pricelist/Complete%20File/231352152%20_jefferson-abington-hospital_standardcharges.csv"},
 "locator":{"kind":"html_link","n":…},"excerpt":"{\"href\":\"…\",\"text\":\"…\"}"}
```
```json
{"literal":{"type":"publisher_prefix","value":"<the same URL, exactly>"},"scope":{"party":"system:jefferson-health"},
 "entity":"system:jefferson-health","rule":"judgment","evidence":["<your publishes_at id>"]}
```
- Register **the exact file URL**, never its folder. Several hospitals share storage hosts, so one linked file never grants a folder.
- The URL must be the one the package A artifact came from.
- The link's `href` must be the absolute URL. If the page links it relatively, don't resolve it yourself: log the search as `none` with that reason.

**Insurers.** Do the root for `www.ibx.com` and `www.amerihealth.com`. For each of the six issuer index URLs in `../evidence-wave1-20261211/collect/S2/issuer-indexes/`, record a delegation only if a page on those hosts **that robots.txt allows** links the exact index URL. The developer landing pages were robots-disallowed in wave 1; don't fetch them. Check the already-acquired S2 pages first.

Stopping rule: one root per site in the entity table, one delegation per hospital file, and one per issuer index where an allowed page exists. Log every search, including `none`.

### C. Facility identity (S9 and S10; two blind readers)

For each name in the hospital file table, find a document that prints its CCN, also called the CMS Certification Number or Medicare provider number. Examples are a hospital page, a public CMS page that renders as HTML or PDF, or a state health department facility page. The wave 1 CMS Provider of Services extract (`extract/cms_pos/…`) is a **lead** for where to look. It is not evidence, and its values must not be copied.

```json
{"predicate":"document_identifier","polarity":"affirms","args":{"entity_text":"Jefferson Abington Hospital","id_value":"390231"},
 "typed":{"id_kind":"ccn"},"qualifiers":[],"period":null,"excerpt":"…"}
```
```json
{"literal":{"type":"facility","value":"Jefferson Abington Hospital"},"scope":{"artifact":"<full hospital file SHA-256>"},
 "entity":"ccn:390231","rule":"judgment","evidence":["<your document_identifier id>"]}
```
(The CCN shown is a format example, not a value.)
- The literal is the name **from the table**, exactly. The scope is **only** the hospital file's full SHA-256.
- Multi-name files (ChristianaCare, the Rothman files): resolve each name. If they map to different CCNs, record both; the engine then treats the file as multi-facility.

Stopping rule: one documented CCN per name, or a `none` search record covering hospital, CMS and state sources.

### D. Document dates on wave 1 documents (re-reading; two blind readers)

For every document wave 1 readers used, starting with the seven S6 contract notices and then S5 and S10, record the document's own date if it prints one:

```json
{"predicate":"document_date","polarity":"affirms","args":{"document":"@artifact","cue":"Updated"},
 "typed":{"kind":"updated"},"period":{"as_of":"May 12, 2026"},"normalized":{"period":{"as_of":"2026-05-12"}},"excerpt":"…Updated May 12, 2026…"}
```
- `cue` is the word printed **immediately before** the date. Accepted cues: Updated, Last updated, Updated on, Page last updated, Published, Published on, Date published, Posted, Posted on, Last modified, Modified, Revised, Last revised.
- `kind` is `published` or `updated` to match the cue.
- Never record a statement's own date ("out of network as of January 1, 2027"), a copyright year or a date in a URL.

Stopping rule: every wave 1 document checked once by each reader.

### E. Label definitions and administration (S10; two blind readers)

R1 and R1a are the only rules that can say what a label means and which plans it covers, and only the posting hospital or system can say it. Search each system's site for each posted label below: data dictionaries, price-transparency notes or FAQs, PDFs accompanying the files, and payer or plan code keys.

| System | Posted payer / plan texts |
| --- | --- |
| Jefferson Health | `IBC` with `HMO`, `Indemnity`, `PPO`, `Proactive`, and with `HMO`, `Indem_Trad` or `PPO` after each of `JAB001`, `JAB002`, `JCC001`, `JCC002`, `JNE01_JNE02_JNE03`; also `JAB001 PPACA`, `JNE001_JNE002_JNE003 PPACA`. `IBC Employee Benefit` and `IBC Main Line Health` with `JAB001 Commercial`, `JAB002 Commercial`, `JCC001_JCC002 Commercial`, `JNE001 Commercial`, `JNE002_JNE003 Commercial`, `JNJ001_JNJ002_JNJ003 Commercial`. `AmeriHealth Commercial` with `JNJ001_JNJ002_JNJ003 Admin_Indemnity`, `JNJ001_JNJ002_JNJ003 Preferred_Local Value` |
| Cooper | `Amerihealth` with `LVN`, `RP` |
| Redeemer | `Independence Blue Cross` with `HMO`, `HMO PPACA`, `PPO` |
| Inspira | `AmeriHealth` with `Commercial`; `Independence Blue Cross` with `Commercial` |
| ChristianaCare neighborhood hospitals | `Independence Blue Cross` with `PPO` |
| Rothman | `BLUE CROSS PERSONAL CHOICE` with `BLUE CROSS PERSONAL CHOICE`; `INDEPENDENCE ADMINISTRATORS` with `INDEPENDENCE ADMINISTRATORS` |
| Physicians Care | `INDEPENDENCE ADMINISTRATORS` with `INDEPENDENCE ADMINISTRATORS` |

Not every code appears with every suffix; the exact per-label list is `../evidence-wave1-20261211/targets.jsonl` (`payer_text`, `plan_text`).

Record **only** a statement about the posted label itself, with both halves quoted:
```json
{"predicate":"label_means","polarity":"affirms","args":{"party":"@publisher","payer_text":"IBC","label_text":"JAB001 PPO","meaning_text":"Personal Choice PPO"},…}
{"predicate":"label_administration","polarity":"affirms","args":{"party":"@publisher","payer_text":"IBC Employee Benefit","label_text":"JAB001 Commercial","administrator":"Independence Administrators"},
 "typed":{"administration":"self_funded_only"},…}
```
- `administration`:
  - `insured_only`: no administrator;
  - `self_funded_only`: quote the administrator;
  - `both`: quote the administrator.
- The page must be dated (a `period`, or a package D `document_date` on the same document).
- **Do not** turn an "insurance plans we accept" list into a label definition. A list of accepted plans says nothing about what a posted label means.
- Resolve each `meaning_text` and `administrator` with a `judgment` resolution (types `product`, `network` or `organization`), scoped to the publishing party's entity.

Expect few or no hits for codes like `JAB001`. A complete `none` record is a result: it is how a label is reported as undefined in public (spec §10). Stopping rule: each posted label text searched on its system's site search and price-transparency pages, and in any data dictionary found.

### F. Second readers for wave 1 leads (re-reading)

127 wave 1 claims have one reader. Of these, up to 114 matter here: `contract_status` 11, `network_includes_facility` 33, `product_uses_network` 40, `affiliation` 30 (only those naming a target hospital). Send their documents to a reader who did not read them, blind to the first reading. Leave the 13 `sponsor_posts_index` leads.

### G. Archived index snapshots (S2 acquire)

The current issuer indexes (dated November 1) cover 68 labels at the default 92-day window and only 6 at half of it. Query the Internet Archive for captures of the six issuer index URLs near the label dates: March 24, June 23, June 30, September 15, September 21 and November 13, 2026.
- Follow archive.org's robots rules and rate limits.
- Record each query, the capture timestamp and the original URL.
- An index body counts as public index data, so the robots exception applies to it.

Stopping rule: one CDX query per index URL, and a fetch of the nearest capture on or before each label date.

## Hand-off

- Run `python3 -I validate.py collect/<kind>/<unit> --corpus <corpus root>` for each unit; zero errors required.
- `HANDOFF.md` per spec §7.4.
- An audit agent rechecks each unit (§7.5).
- Put the wave in a new corpus folder, `../evidence-wave2-<date>/`, that also links or copies wave 1's `collect/` and `extract/`. The engine then reads both.

## Not in wave 2

- The nine Form 5500 schedule ZIPs (waiting on the user's decision).
- A provider membership scan of the linked rate files. That is extractor code (R4 and R5), not agent work.
- New labels, new hospitals and NPPES.
- Any reading of price-file contents, and any dollar amount in any record.
