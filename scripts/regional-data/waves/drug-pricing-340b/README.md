# 340B Drug Pricing Program participation

HRSA's 340B Office of Pharmacy Affairs Information System (OPAIS) lists covered entities, child sites and contract pharmacies. For the pinned **Covered Entity Daily Export (JSON)**, see [inputs.json](inputs.json). The `opais` entry gives the publisher's filename, latest record edit and SHA-256 digests of the ZIP and JSON member. The collector sets `retrieved` from the export filename. The archive receipt records the separate archive time. Check `source_locator` for each registration or contract row's export date and `opais_absent_since_export` for records retained from earlier exports. The [December 23 counts](#december-23-2026-counts) describe that edition only.

| Source | Registrations | Pharmacy contracts | Top-level `county_fips` |
| --- | --- | --- | --- |
| `hrsa-340b-hospitals` | Regional hospitals and child sites | All their contracts | Registration county |
| `hrsa-340b-other-entities` | Regional health centers, clinics and grantees | All their contracts | Registration county |
| `hrsa-340b-outside-entities` | None | Outside registrations with pharmacies in the region, excluding the separate hospital file | Pharmacy county |
| `hrsa-340b-outside-hospitals` | Outside registrations for selected hospital CCNs | All contracts for those registrations | Null for registrations. Pharmacy county for contracts in the region, otherwise null. |

- Each **`340b-registration`** record covers one 340B ID, whether it is a parent entity or a child site, and whether it is participating, terminated, or due to start later. The period runs from the most recent participation start date to the termination date. A record that re-registered after a termination keeps that termination date in its fields, with no period end. Hospitals use `facility:<CCN>` as their subject, so they line up with CMS quality, cost report and oversight records. Other entities use `hrsa-340b:<340B ID>`, or the parent's ID when OPAIS gives one.
- Each **`340b-contract-pharmacy`** record covers one OPAIS contract ID, including ended contracts. `contract_status` is `active`, `ended` or `future` as of the row's export date. An active contract does not establish that a store is open or dispensed drugs. Use `fields.pharmacy_county_fips` for the pharmacy's location. It can identify a county outside the region or be null. Both outside sources include the entity's reported street, city, state, ZIP code and participation status in `entity_*` fields.

OPAIS often puts a chain's store name in address line 1 and the street in line 2. `street_as_reported` is the line that starts with a house number, and `address_other_line_as_reported` keeps the other line, such as `DBA: CVS/PHARMACY # 01196`.

Registration fields `npi_numbers` and `medicaid_numbers` preserve each published billing number as a string with its associated state. A missing state is null, and an empty list means the export supplied no numbers of that kind. Multiple registrations can share a billing number, so campus matches require separate location evidence. The [Medicaid Exclusion File](https://340bopais.hrsa.gov/ReportsMedicaidExclusionFile) is the quarterly source for Medicaid fee-for-service carve-in.

**Not included:** HRSA also publishes each entity's authorizing official, primary contact, telephone numbers and free-text comments, and each pharmacy's telephone number. These are not projected. Shipping addresses are counted but not copied. The export has no ceiling prices, purchase volumes, savings or Medicaid carve-in status, so none appear here.

## Region and county evidence

OPAIS has no county field. `county-evidence.csv` covers entity and contract pharmacy street addresses across Pennsylvania and New Jersey, including those outside the nine counties. Addresses in other states receive no county. Check `match_quality` for the basis of each decision.

1. **Census street address (Current_Current):** a Census Geocoder batch match. The match must be exact, or the matched ZIP code must equal the reported one.
2. **ZIP code inside one county (2020 ZCTA land area):** the reported ZIP code's 2020 ZCTA has land in only one county.
3. **City only:** the municipality name in that state resolves to one county in the Census place and county subdivision files.
4. **Reviewed decisions** in `reviewed-addresses.csv` use Census address matches, OpenStreetMap address points placed in counties through the Census coordinates lookup, matching Medicare hospital records, or exact addresses with counties documented by an institution or state agency. Each row records the matched address or point.
5. **Unresolved:** no county was assigned. The collector skips an unplaced entity if its ZIP code touches the region or has no ZCTA. A regional registration can still have a contract with an unplaced pharmacy.

A covered entity is regional when its own street address resolves to one of the nine counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania, and Burlington, Camden, Gloucester and Mercer in New Jersey. A regional child site of a parent outside the region, such as a Nemours or ChristianaCare site, is included under the parent's CCN. Contract pharmacies anywhere in the country are kept when the entity is regional. Outside registrations normally contribute only contracts with pharmacies in the region. For hospital CCNs in `OUTSIDE_HOSPITAL_CCNS`, [collect.py](collect.py) keeps the outside registrations and all their contracts separately with `registered_outside: true`.

To resolve an address, add its exact reported address to `reviewed-addresses.csv` with the county and the evidence, then rerun `--geography`.

## Refreshing

`records.jsonl` holds regional registrations. The Commons stager also reads `records-<source-id>.jsonl`. For the four export sources above, these files hold contracts and, in the outside-hospital file only, registrations. The source IDs, record IDs and exports are stable across the split. The loader applies its byte limit to each file and validates record IDs and the record-count limit across the full wave.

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

Use `--seed-archive` to copy an existing reviewed export from a flat cache into the archive. After the reviewed release, the nightly job checks active source revisions and actual row counts. It removes the matching ZIP and keeps the original and ingestion receipts. Other exports remain held until verified. Reacquire matching bytes to rebuild an ingested export. The archive is local workspace data and includes the source's unprojected fields, so keep it out of Git. The Census ZCTA and geocoder files stay in the cache. Use `--accept` when starting review of a new projection. Review the county evidence and investigate large drops in registrations or contracts before committing and loading it. The seven-day refresh policy continues to flag the source for review. Archiving runs on each collector fetch.

OPAIS can drop an entity from its daily export entirely, with its contracts. Crozer-Chester Medical Center's hospital registration, DSH390180, was already absent from the December 10, 2026 export; only an earlier family-planning site remains. Earlier participation is documented elsewhere. Crozer's public letter on its FY2014 HRSA audit, hosted by HRSA, reports participation under DSH390180 from April 1, 2012 through July 1, 2016. CMS records a change of ownership on July 1, 2016. The audit record links to this CCN through `reviewed-audit-links.json` in the integrity track. [Crozer public letter](https://www.hrsa.gov/sites/default/files/hrsa/opa/programintegrity/auditresults/publicletters2014/fy14-crozer-public-letter.pdf), [CMS Provider of Services Q3 2026](https://data.cms.gov/sites/default/files/2026-10/e5a8afbb-a1f4-4d3b-bdb9-3968e194da0e/Hospital_and_other.DATA.Q3_2026.csv) To keep such records, each projection reads the committed record files first. A registration whose 340B ID no longer appears in the export, or a contract whose ID no longer appears under its entity, stays in the data unchanged. It gains `opais_last_seen_export`, taken from its source locator, and `opais_absent_since_export`, the first export without it. Later projections keep that first absence date. A record whose 340B ID is still in the export but no longer projects, for example after its county evidence changes, is not carried. A record that reappears is replaced by the current one. Listings show carried records as "No longer in OPAIS". Commit each accepted projection so the next one can carry forward from it.

## Reuse

HRSA built OPAIS to publish this registry. The daily reports are offered to public users who need bulk extracts (see the [Daily Reports help page](https://340bopais.hrsa.gov/help/Reports/DailyReports.htm)). The data are registration records that covered entities submit and HRSA maintains. Credit HRSA's Office of Pharmacy Affairs. HRSA's current website copyright page could not be retrieved automatically when this source was reviewed; check it before republishing beyond the Commons.

## December 23, 2026 counts

For the December 23 export, `inputs.json` gives December 22 as the latest record edit. The table counts registration rows and contract rows separately. The last column counts distinct `pharmacy_id` values across all contract statuses for each source. A pharmacy can appear in several rows.

| Source | Registrations | Participating | Contracts | Active | Ended | Future | Pharmacy IDs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `hrsa-340b-hospitals` | 827 | 655 | 1,759 | 974 | 769 | 16 | 622 |
| `hrsa-340b-other-entities` | 447 | 293 | 2,822 | 1,509 | 1,274 | 39 | 747 |
| `hrsa-340b-outside-entities` | 0 | 0 | 3,337 | 2,050 | 1,189 | 98 | 132 |
| `hrsa-340b-outside-hospitals` | 157 | 142 | 258 | 160 | 97 | 1 | 198 |

**Regional registrations.** The first two sources have 1,274 registrations and 4,581 contracts, including 2,483 active contracts. Of the 969 hospital contracts and 1,691 other regional contracts with pharmacies in the nine counties, 443 and 843 were active, respectively. The [unified API](../../../../ops/unified_340b.py) includes all 4,581 in the regional overview. Its entity network totals and monthly series exclude the 90 regional contracts whose end precedes their start.

**Outside registrations using regional pharmacies.** Only 16 contracts in the outside-hospital file have a regional pharmacy, including 11 active contracts. The overview adds those 16 to the 3,337 in the outside-entities file. The resulting 3,353 contracts span 2,681 distinct 340B IDs and 139 pharmacy IDs. Of these contracts, 2,061 were active. The overview counts active pharmacy locations by `pharmacy_address_key`.

**Billing identifiers.** Of the 1,274 regional registrations, 1,015 list at least one NPI and 991 list at least one Medicaid number. Of the 633 participating hospital child registrations, 623 list NPIs and 609 list Medicaid numbers.

## December 23, 2026 update (data-collection lane `drugs-340b`)

- **Export.** `inputs.json` pinned the December 23, 2026 daily export (zip sha256 `aabdc5d0…`, member `16fc8eba…`).
- **County evidence.** Of 5,132 distinct Pennsylvania and New Jersey street addresses, 1,312 were placed in the region and 10 remained unresolved across the two states. Of the 1,274 regional registrations, 141 relied on ZIP code alone. Across all four contract files, 3,712 active contracts had a pharmacy in Pennsylvania or New Jersey. Three lacked a pharmacy county. They involved two addresses (800 Commons Dr, Oxford PA and 40 Pennwood Pl, Warrendale PA).
- **Registered outside.** `records-hrsa-340b-outside-hospitals.jsonl` holds all contracts of six hospitals registered outside the region (083300, 310032, 390044, 080001, 390100, 313300) with `registered_outside: true`. Reading Hospital 390044 has 96 contracts, five of them in the region.
- **Contract flags.** `cancelled_before_start` (end before begin) and `pharmacy_address_key` (USPS-style normalized address) on each contract.
- **History.** `history.py` rebuilds earlier exports from the ClinX archive (CC BY 4.0). The archive has full copies for November 23 and December 1, 2026 and daily changes. `snapshots.json` lists 30 dated snapshots. `snapshots/regional-20261123.jsonl.gz` keeps the selected registrations from the earliest export. `records-hrsa-340b-export-history.jsonl` holds the 14 registrations that changed. The December 23 source digest in `snapshots.json` matches the pinned JSON member digest for that edition. The history comparison covers 1,431 registration IDs (1,274 regional and 157 outside-hospital registrations).
- **Earlier participation.** `prior_participation.py` writes `records-hrsa-340b-prior-participation.jsonl`: seven hospitals shown as 'none' with public evidence of participation (CMS remedy payments, HRSA audit) and no registration in the current export.
- **Pharmacy parents and closed chains.** `pharmacy_parents.py` groups 4,581 contracts under 357 company names (361 as filed before capitalization and punctuation are merged) with a parent only where an SEC Exhibit 21 list names the brand or subsidiary. `pharmacy_checks.py` marks the 17 active Rite Aid, Eckerd and Thrift Drug contracts as closed (chain closed its last stores (press reports of 2025-10-06 and 2025-10-07)) and attaches NPPES NPIs found at each address; an active NPI is not proof of an open store.

## Volume by pharmacy or entity (D218): what was searched

No OPAIS record has a prescription or dollar field. Pages read on 2026-12-23 (saved under WORK/raw/d218): the 340B Report news item on HRSA's 2024 purchase total (body behind a paywall), the Drug Channels article of December 2025 on the same HRSA release (it describes HRSA's "2024 340B Covered Entity Purchases" as figures by hospital type and grantee type, drawn from the Prime Vendor Program, which HRSA says is "the vast majority but not all" transactions), and NACHC's state 340B law tracker of 2026-04-15 (neither Pennsylvania nor New Jersey appears in it; its five states with mandatory covered-entity reporting are Idaho, Minnesota, Ohio, Washington and Rhode Island). HRSA's own pages (hrsa.gov/opa, program integrity results, contract pharmacy page) answered HTTP 403 to every request, so the HRSA table itself was not read and its level of detail is taken from the Drug Channels description. Nothing read names a covered entity with a purchase or prescription figure. No volume source was loaded.
