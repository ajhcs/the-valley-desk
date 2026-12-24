# 340B Drug Pricing Program participation

HRSA's 340B Office of Pharmacy Affairs Information System (OPAIS) lists every hospital, health center and grantee registered to buy outpatient drugs at 340B ceiling prices, each registered child site, and each contract pharmacy that dispenses 340B drugs on an entity's behalf. These records come from the **Covered Entity Daily Export (JSON)** that OPAIS published on December 10, 2026. The file's latest record edit is dated December 9, 2026. The file is pinned by SHA-256 in `inputs.json`.

| Source | Records |
| --- | --- |
| `hrsa-340b-hospitals` | 827 registrations (655 participating; 29 parent hospitals and their child sites under 34 CCNs) and 1,759 contracts (985 active, 758 ended, 16 not yet started) with 622 pharmacies |
| `hrsa-340b-other-entities` | 447 registrations (293 participating) for health centers, look-alikes, Ryan White, STD, TB, family planning and hemophilia grantees, and 2,822 contracts (1,509 active, 1,274 ended, 39 not yet started) with 747 pharmacies |
| `hrsa-340b-outside-entities` | 3,353 contracts (2,062 active, 1,193 ended, 98 not yet started) between 2,681 covered entities registered outside the nine counties and 139 pharmacies inside them. No registrations. |

The two regional sources hold two record types. The outside source holds only contracts:

- **`340b-registration`**: one record for each 340B ID, whether it is a parent entity or a child site, and whether it is participating, terminated, or due to start later. The period runs from the most recent participation start date to the termination date. A record that re-registered after a termination keeps that termination date in its fields, with no period end. Hospitals use `facility:<CCN>` as their subject, so they line up with CMS quality, cost report and oversight records. Other entities use `hrsa-340b:<340B ID>`, or the parent's ID when OPAIS gives one. Non-hospital sites in this export carry no parent ID, so each is its own subject.
- **`340b-contract-pharmacy`**: one record for each OPAIS contract ID, including ended contracts. HRSA keeps ended contracts in the export, so contract history can be reconstructed. `contract_status` is `active`, `ended` or `future` as of the export date. The pharmacy county is filled in only where the county evidence places the pharmacy inside the nine counties. In the regional sources, the record's `county_fips` is the entity's county. In `hrsa-340b-outside-entities` it is the pharmacy's county, and the entity's own reported street, city, state, ZIP code and participation status are in `entity_*` fields.

Regional entities have 969 contracts with in-region pharmacies among hospitals (450 active, with 223 pharmacies; 44% of those active contracts are in the hospital's own county) and 1,690 among other entities (843 active, with 274 pharmacies). Most active outside contracts go to a few mail-order and specialty pharmacies: 1,335 are with Express Scripts in Burlington, New Jersey, 213 with Avita Pharmacy on Chestnut Street in Philadelphia and 92 with Optum Infusion Services in Plymouth Meeting. 589 active outside contracts belong to 509 hospital registrations.

OPAIS often puts a chain's store name in address line 1 and the street in line 2. `street_as_reported` is the line that starts with a house number, and `address_other_line_as_reported` keeps the other line, such as `DBA: CVS/PHARMACY # 01196`.

Registration fields `npi_numbers` and `medicaid_numbers` preserve each published billing number as a string with its associated state. A missing state is null, and an empty list means the export supplied no numbers of that kind. Among the 1,274 regional registrations, 1,015 have NPIs and 991 have Medicaid numbers. Among 633 participating hospital child registrations, 623 have NPIs and 609 have Medicaid numbers. Multiple registrations can share a billing number, so campus matches require separate location evidence. The [Medicaid Exclusion File](https://340bopais.hrsa.gov/ReportsMedicaidExclusionFile) is the quarterly source for Medicaid fee-for-service carve-in.

**Not included:** HRSA also publishes each entity's authorizing official, primary contact, telephone numbers and free-text comments, and each pharmacy's telephone number. These are not projected. Shipping addresses are counted but not copied. The export has no ceiling prices, purchase volumes, savings or Medicaid carve-in status, so none appear here.

## Region and county evidence

OPAIS has no county field. `county-evidence.csv` places each street address:

1. **Census street address (Current_Current):** a Census Geocoder batch match. The match must be exact, or the matched ZIP code must equal the reported one.
2. **ZIP code inside one county (2020 ZCTA land area):** the reported ZIP code's 2020 ZCTA has land in only one county.
3. **Reviewed decisions** in `reviewed-addresses.csv` use Census address matches, OpenStreetMap address points placed in counties through the Census coordinates lookup, matching Medicare hospital records, or exact addresses with counties documented by an institution or state agency. Each row records the matched address or point.
4. **Unresolved:** none of these applies. Entities at these addresses are left out, and their pharmacies have no county.

A covered entity is regional when its own street address resolves to one of the nine counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania, and Burlington, Camden, Gloucester and Mercer in New Jersey. A regional child site of a parent outside the region, such as a Nemours or ChristianaCare site, is included under the parent's CCN. Contract pharmacies anywhere in the country are kept when the entity is regional. An entity whose address resolves outside the region contributes only its contracts with pharmacies that resolve inside it.

Candidate addresses are every entity and contract pharmacy address in Pennsylvania or New Jersey whose ZIP code touches the region or has no ZCTA. `county-evidence.csv` keeps those that resolve inside the region or stay unresolved. The December 10 projection has 1,305 regional addresses, including 1,147 Census street matches, 146 single-county ZIP codes and 12 reviewed placements. The reviewed placements include CHOP Brandywine Valley and the former Community Education Center site in Delaware County, and Temple Health Oaks in Montgomery County.

Four pharmacy addresses stay unresolved. They are on 101 Nassau Park Boulevard in Princeton, Commons Drive in Oxford, Route 100 in Bechtelsville and Route 530 in Whiting. Three regional contracts (two active) use them, and their pharmacies have no county.

To place one, add its exact reported address to `reviewed-addresses.csv` with the county and the evidence, then rerun `--geography`.

## Refreshing

`records.jsonl` holds registrations. The source-specific `records-<source-id>.jsonl` files hold pharmacy contracts and are read with it by the Commons stager. The source IDs, record IDs and exports are stable across the split. The loader applies its byte limit to each file and validates record IDs and the record-count limit across the full wave.

OPAIS has no stable download URL. The Reports page streams the file when the button is pressed, so `fetch-opais.mjs` presses it in headless Chromium.

Keep the archive on the workspace volume across checkouts. Every successful `--fetch` stages the validated ZIP and `receipt.json` under `ARCHIVE/YYYY-MM-DD/EXPORT-NAME/SHA256/`. The date comes from the publisher's filename. The receipt also records when the bytes were archived, the most recent record edit, the covered entity count, and the ZIP and member digests. Repeated downloads of the same export preserve the first receipt. Different releases on the same day are retained with their own receipts.

```sh
opais_cache=/workspace/tmp/builderbob/tvd-340b-opais
opais_archive=/workspace/build/builderbob/tvd-daily-directory/ingest/opais
python3 -B collect.py "$opais_cache" --archive-dir "$opais_archive" --fetch
python3 -B collect.py "$opais_cache" --archive-dir "$opais_archive" --fetch --accept
python3 -B collect.py "$opais_cache" --archive-dir "$opais_archive" --geography
python3 -B collect.py "$opais_cache" --archive-dir "$opais_archive"
```

Use `--seed-archive` to copy an existing reviewed export from a flat cache into the archive. After the reviewed release, the nightly job checks all three active source revisions and actual row counts. It removes the matching ZIP and keeps the original and ingestion receipts. Other exports remain held until verified. Reacquire matching bytes to rebuild an ingested export. The archive is local workspace data and includes the source's unprojected fields, so keep it out of Git. The Census ZCTA and geocoder files stay in the cache. Use `--accept` when starting review of a new projection. Review the county evidence and investigate large drops in registrations or contracts before committing and loading it. The seven-day refresh policy continues to flag the source for review. Archiving runs on each collector fetch.

OPAIS can drop an entity from its daily export entirely, with its contracts. Crozer-Chester Medical Center's hospital registration, DSH390180, was already absent from the December 10, 2026 export; only an earlier family-planning site remains. Earlier participation is documented elsewhere. Crozer's public letter on its FY2014 HRSA audit, hosted by HRSA, reports participation under DSH390180 from April 1, 2012 through July 1, 2016. CMS records a change of ownership on July 1, 2016. The audit record links to this CCN through `reviewed-audit-links.json` in the integrity track. [Crozer public letter](https://www.hrsa.gov/sites/default/files/hrsa/opa/programintegrity/auditresults/publicletters2014/fy14-crozer-public-letter.pdf), [CMS Provider of Services Q3 2026](https://data.cms.gov/sites/default/files/2026-10/e5a8afbb-a1f4-4d3b-bdb9-3968e194da0e/Hospital_and_other.DATA.Q3_2026.csv) To keep such records, each projection reads the committed record files first. A registration whose 340B ID no longer appears in the export, or a contract whose ID no longer appears under its entity, stays in the data unchanged. It gains `opais_last_seen_export`, taken from its source locator, and `opais_absent_since_export`, the first export without it. Later projections keep that first absence date. A record whose 340B ID is still in the export but no longer projects, for example after its county evidence changes, is not carried. A record that reappears is replaced by the current one. Listings show carried records as "No longer in OPAIS". Commit each accepted projection so the next one can carry forward from it.

## Reuse

HRSA built OPAIS to publish this registry. The daily reports are offered to public users who need bulk extracts (see the [Daily Reports help page](https://340bopais.hrsa.gov/help/Reports/DailyReports.htm)). The data are registration records that covered entities submit and HRSA maintains. Credit HRSA's Office of Pharmacy Affairs. HRSA's current website copyright page could not be retrieved automatically when this source was reviewed; check it before republishing beyond the Commons.

## December 23, 2026 update (data-collection lane `drugs-340b`)

- **Export.** `inputs.json` now pins the December 23, 2026 daily export (zip sha256 `aabdc5d0…`, member `16fc8eba…`).
- **County for every PA/NJ address.** All 5,132 Pennsylvania and New Jersey contract-pharmacy and clinic addresses go through the Census batch geocoder; `county-evidence.csv` has a `match_quality` column (Exact, Non_Exact same ZIP, ZIP only, City only, Reviewed, Unresolved). Contract fields carry `*_county_match`. Out-of-state addresses say so and get no county. Of 3,712 active PA/NJ contracts, 3 have no county (two addresses: 800 Commons Dr, Oxford PA; 40 Pennwood Pl, Warrendale PA, both outside the nine counties' ZIP lists). About 73 clinic addresses still rest on a single-county ZIP code only.
- **Registered outside.** `records-hrsa-340b-outside-hospitals.jsonl` holds all contracts of six hospitals registered outside the region (083300, 310032, 390044, 080001, 390100, 313300) with `registered_outside: true`; Reading Hospital 390044 has 96 contracts, five of them in the region.
- **Contract flags.** `cancelled_before_start` (end before begin) and `pharmacy_address_key` (USPS-style normalized address) on each contract.
- **History.** `history.py` rebuilds earlier exports from the ClinX archive (CC BY 4.0; full copies of 2026-11-23 and 12-01 plus daily deltas): `snapshots.json` lists 30 dated snapshots; `snapshots/regional-20261123.jsonl.gz` keeps the regional part of the earliest export; `records-hrsa-340b-export-history.jsonl` holds the 14 registrations that changed. HRSA keeps no earlier exports. The rebuilt 12-23 state matches HRSA's own file for all 1,431 regional entities.
- **Earlier participation.** `prior_participation.py` writes `records-hrsa-340b-prior-participation.jsonl`: seven hospitals shown as 'none' with public evidence of participation (CMS remedy payments, HRSA audit) and no registration in the current export.
- **Pharmacy parents and closed chains.** `pharmacy_parents.py` groups 4,581 contracts under 357 company names (361 as filed before capitalization and punctuation are merged) with a parent only where an SEC Exhibit 21 list names the brand or subsidiary. `pharmacy_checks.py` marks the 17 active Rite Aid, Eckerd and Thrift Drug contracts as closed (chain closed its last stores (press reports of 2025-10-06 and 2025-10-07)) and attaches NPPES NPIs found at each address; an active NPI is not proof of an open store.

## Volume by pharmacy or entity (D218): what was searched

No OPAIS record has a prescription or dollar field. Pages read on 2026-12-23 (saved under WORK/raw/d218): the 340B Report news item on HRSA's 2024 purchase total (body behind a paywall), the Drug Channels article of December 2025 on the same HRSA release (it describes HRSA's "2024 340B Covered Entity Purchases" as figures by hospital type and grantee type, drawn from the Prime Vendor Program, which HRSA says is "the vast majority but not all" transactions), and NACHC's state 340B law tracker of 2026-04-15 (neither Pennsylvania nor New Jersey appears in it; its five states with mandatory covered-entity reporting are Idaho, Minnesota, Ohio, Washington and Rhode Island). HRSA's own pages (hrsa.gov/opa, program integrity results, contract pharmacy page) answered HTTP 403 to every request, so the HRSA table itself was not read and its level of detail is taken from the Drug Channels description. Nothing read names a covered entity with a purchase or prescription figure. No volume source was loaded.
