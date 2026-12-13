# Regional data commons

The data commons is one query layer over the values inside the reviewed regional datasets. Readers use it at `/discover/data`, programs at `/api/data/v1` (filters in the style of the NCI Genomic Data Commons, JSON or CSV), and agents through the MCP tools `find_measures`, `query_data` and `query_places`. Values live in their own D1 database, `valley-desk-data` (binding `VALLEY_DATA_DB`, schema in `migrations-data/`), so the commons' size and load stay apart from the directory.

## What loads

Each regional dataset has a reviewed mapping in `scripts/regional-data/commons/<slug>.json`:

- `include`: whether its values may load. Only datasets whose publisher terms allow republication are included.
- `license_basis`: the publisher terms relied on, with their URL. `PENDING` blocks loading.
- `notice`: the publisher's required credit and disclaimer. The API returns it with every value and the explorer shows it.
- `kind`: `observations` (a measure for a geography, period and optional strata, with an interval and suppression flag) or `places` (a site with a name, category, address, county, coordinates and reviewed attributes).
- How the publisher's fields map to measures, geographies, periods and strata. Rows qualify through a regional geography or, for IRS filers, a reviewed Schedule H facility in one of the nine counties.

Owner names, contact people and other fields not listed in a mapping are never loaded.

As of 2026-12-08, 50 datasets are included: the four injury and care-location sources below, plus CDC (PLACES county, tract and place for the 2025 release, county and tract for the 2024 release; COVID-19 deaths; drug poisoning mortality), Census ACS (six tables, counties and tracts, including vehicle availability), Open Data Pennsylvania (overdose deaths; influenza and RSV), NJ Open Data (licensed facilities; Naloxone365 pharmacies), DVRPC (forecasts; regional health indicators; transit accessibility priority scores), HRSA (health center sites), the PA DOH hospital list, the CMS and IRS hospital finance sources, CMS overall quality stars, HCAHPS patient experience, 30-day readmission and healthcare-associated infection measures and 2022–2023 cost reports, and, by the owner's decision on 2026-12-01, the City of Philadelphia datasets, the PA DEP water datasets (non-commercial use) and County Health Rankings (non-profit use), each with its publisher's notice. NJDEP contaminated sites stay link-only because its agreement requires the full metadata and original coordinate system with any redistribution. The tree-canopy polygons and the two PDF reports have no values to load. `src/data/commons-datasets.ts` mirrors the `include` flags for the Worker; a test keeps them in step.

## Injury surveillance and care locations

The CDC Mapping Injury, Overdose, and Violence datasets expose county counts and rates and separate tract reporting areas. A reporting area keeps the CDC identifier and its tract member list. Only areas whose members all belong to one regional county enter the Commons. Each record retains its analysis date and actual trailing period. Suppressed death counts keep the publisher's 1–9 interval, and unstable modeled rates remain suppressed. [CDC methodology](https://www.cdc.gov/injury-violence-data/about/index.html)

The Pennsylvania nursing-home roster uses the publisher's facility IDs and recorded counties. The December 1 CMS opioid treatment provider release keeps National Provider Identifiers and published addresses. Counties come from street-address matches or county directories, with coordinates shown for exact Census matches. The CMS CSV is pinned by content digest. [PA Open Data](https://data.pa.gov/d/xgn8-z9eg) · [CMS provider dataset](https://data.cms.gov/provider-characteristics/medicare-provider-supplier-enrollment/opioid-treatment-program-providers)

## Hospital quality

The November 12, 2026 CMS release contributes six condition- and procedure-specific risk-standardized 30-day readmission rates. The mapping retains the reporting period, facility ID and reported county. It preserves CMS footnote codes in `other`. A missing score stays null. The suppression flag identifies CMS footnote 1 (too few cases) or 4 (suppressed by CMS). The release has 52 reporting facility IDs across eight regional counties. CMS lists CCN `310069` in Salem County at the Elmer address in this release, while its cost report lists Mullica Hill in Gloucester County. The quality import preserves the release's county and keeps the assigned name of any existing shared facility. [CMS dataset](https://data.cms.gov/provider-data/dataset/632h-zaca) · [CMS footnotes](https://data.cms.gov/provider-data/dataset/y9us-9xdf)

## Hospital reporting

Readers can browse `/discover/data?view=hospitals` by county and reporting source, follow each public record to its publisher, and download the selected page as JSON or CSV. The county source counts use the covering index in `migrations-data/0004_hospital_county_sources.sql`. Select a Medicare facility to find records that carry its exact facility ID. Building filings, tax filers, employers and bond borrowers have their own identifiers. Records covering several locations keep their reporting scope and can appear under All counties without a county assignment.

The overall-star and HCAHPS releases also populate the existing measure browser and observations API. The overall stars come from a dated CMS snapshot. HCAHPS preserves the performance period and each publisher answer ID. Both sources retain unavailable scores and footnotes. The other quality files and payment factors can be filtered through `/api/data/v1/records` by source and exact `measure_id`. MCP clients can use `find_record_sources`, then `query_records` with the returned source ID and optional county FIPS or reporting-entity ID.

Hospital reporting sources use the existing reviewed-source loader. Stage the source snapshots with `python3 -B ops/commons_wave_data.py RUN_DIR/records`; use the two exact numeric dataset IDs below to stage their measure projections.

```sh
python3 -B ops/regional_commons.py RUN_DIR/measures regional:cms-hospital-overall-stars-2026-11 regional:cms-hospital-patient-experience-2026-11
```

The Leapfrog entry directs readers to the publisher's public lookup. Philadelphia energy records describe property submissions and identify repeated Portfolio Manager IDs. EPA certifications identify certified properties and years. The staffing sources cover Pennsylvania's annual hospital questionnaire and New Jersey's quarterly unit reports. Pricing records identify the machine-readable file and distinguish dollar charges, negotiated percentages and pricing methods; the projected service basket is identified in the price source manifest. Credit records date the disclosure and identify the rated issue or organization. Provider survey and OSHA records preserve the survey event or reporting establishment. Community needs assessments and implementation strategies link to their publishing organization.

## Loading

CDC PLACES 2024 county and census tract data use separate dataset and measure IDs from the 2025 release. Each observation retains its BRFSS survey year. The 2025 release has five carryover measures for Pennsylvania. The 2024 release has 33 measures in the county and tract data for each of the five Pennsylvania counties, and 40 in the four New Jersey counties. See the [CDC release notes](https://www.cdc.gov/places/current-release-notes/).

Stage the historical releases and the current releases with updated notices locally:

```
python3 ops/regional_commons.py RUN_DIR regional:cdc-fu4u-a9bh regional:cdc-ai6z-tcin regional:cdc-swc5-untb regional:cdc-cwsq-ngmh regional:cdc-eav7-hnsx
```

`ops/regional_commons.py` fetches each dataset's in-region rows with its reviewed source configuration (`profiles.json`) and the freshness checker's approved-URL rules, maps them and writes one SQL file per dataset that replaces its rows in a single D1 import. ACS tables stream the Census summary file and keep the region's counties and tracts. A load stops before writing when a dataset's rows fall by more than a quarter, no rows map, or a field the mapping needs is missing.

- Review without D1: `python3 ops/regional_commons.py OUT [regional:id ...]` stages SQL and a receipt. Add `--allow-pending` to stage datasets not yet cleared.
- Load: `python3 ops/regional_commons.py OUT --load [regional:id ...]` (`--force` reloads current datasets).
- Nightly: with `commons-config.json` containing `{"enabled":true}` in the daily job's state directory, the regional freshness step loads each included dataset that is new, whose publisher update date changed, or that was loaded seven or more days ago. Failures are listed in the receipt and the daily line; other datasets still load.

## Release

1. Create the database: `wrangler d1 create valley-desk-data`, then add its binding (`VALLEY_DATA_DB`, `migrations_dir: "migrations-data"`) to `wrangler.jsonc`.
2. Apply `migrations-data/0001_valley_data_commons.sql` with `wrangler d1 migrations apply valley-desk-data --remote`.
3. Load: `python3 ops/regional_commons.py RUN_DIR --load`.
4. Deploy, then check `/api/data/v1/datasets`, a measure page, a CSV download and the MCP tools. Measure rows read for typical and widest queries.
5. Fast-forward the daily job checkout and add `commons-config.json` to its state directory.

Queries are bounded: observations need a measure or dataset at the top level of the filter, pages hold at most 1,000 rows, `from` stops at 50,000, exact counts stop at 10,000 (reported as a lower bound), facets are computed only when 10,000 or fewer rows match, and `DATA_RATE_LIMITER` allows 120 queries a minute per address. Counts and facets on values-only fields skip the joins to measures and geographies, and sites read in name order from the `(dataset_id, name, id)` index (`migrations-data/0002`).

Rows read in production on 2026-12-01, after tuning: one measure for two counties under 10; a tract measure across all counties about 2,000 for a 1,000-row page and 1,460 for its count; a whole ACS table about 3,000 for a page and 10,000 for its count, with facets skipped; a page of stream sites by name about 200–500.

## Provenance and valid comparisons

Every value has a trace at `/api/data/v1/provenance?measure_id=…&geo_id=…&period=…` (strata as published; `as_of=YYYY-MM-DD` reads an earlier release; `dataset_id` alone gives the release history). The MCP tool `trace_value` returns the same. Migration `migrations-data/0007_value_provenance.sql` adds the tables; the loader fills them in the same import that replaces a dataset, and keeps its earlier statements until a database has 0007.

- **Release**: one load of one dataset (`commons_releases`). The next load marks it superseded and keeps it. Values that a release changes or removes move to `commons_value_versions` under the release that published them; keys it adds are recorded as absent from the earlier one.
- **Measure provenance**: the publisher's native row fields (locator), the loader's transformation and its limits, written when they change (`commons_measure_provenance`).
- **Reviewed rules**: `scripts/regional-data/provenance/` holds the release register (`releases.json`: series, editions, checked release combinations), boundary definitions (`geography.json`) and comparison rules (`comparability.json`: scope, unit class, period kind per dataset, the 176 cost-report decisions, none admitted). `src/data/commons-validity.ts` applies them; every view withholds a difference, ratio, sum, per-capita figure, rank, trend or association the data cannot support, with a one-line reason. A new dataset needs an entry in both files (`ops/test_regional_provenance.py` checks).
- **Boundaries**: `tract` and `block-group` are 2020 Census boundaries; every tract ID is in the 2024 frame (`scripts/regional-data/coverage/geography.json`, 1,449 tracts). Publisher 2010 IDs (`geoid10`) load as `tract-2010` and `block-group-2010` and are never compared with 2020 areas. The frame's 351 municipal subdivisions are reference only.
- **Withdrawal**: `python3 -B ops/commons_provenance.py withdraw regional:ID "reason" > withdraw.sql`, review, then apply like a staged load. The dataset leaves every surface; its release is marked withdrawn and its values stay readable with `as_of`.

Release, in order: apply 0007 alone (`wrangler d1 execute valley-desk-data --remote --file migrations-data/0007_value_provenance.sql`, then confirm `commons_releases` holds one backfilled row per dataset); deploy; reload every dataset with `--force` so each gets measure provenance; delete the geographies the 2010 types replaced:

```
DELETE FROM geographies WHERE type IN ('tract','block-group') AND id NOT IN (SELECT DISTINCT geo_id FROM observations);
```

then fast-forward the daily job checkout. Measure rows read for a value trace and a dataset history.

## Explorer views

`/discover/data` opens with three entry points and each dataset's coverage. `?view=measures` is the measure search, `?view=sites` lists the site datasets, and `?view=finances` is the hospital finance hub, with `&filer=<EIN>` for one filing organization's profile.

A measure page states its source, period, geography and dates above the results, then draws the chart its selection calls for: a county map beside ranked bars for one value per county, a trend where the measure spans periods, and a spread by county for tracts, block groups and ZIP codes. A site list shows its sites on the county map and counts them by county. Charts are drawn on the server in `src/data/commons-charts.ts`; `public/directory-charts.js` adds the hover readout, and every chart has its table. Chart colours were checked with a colour-vision validator against the page background in both themes.

Rows read in production on 2026-12-01 for the new queries: the finance hub about 1,300; a filer profile about 215; the landing page's coverage table 2,476; a spread across block groups 4,349 and across tracts 400 to 1,500; a county trend about 200; a site map at most 2,000.

The county map's projection constants are fitted by `scripts/regional-data/fit-county-map.py` against sites with known counties.

## Hospital finances

The CMS 2024 Hospital Provider Cost Report loads six reported dollar measures. A facility ID is `facility:<CMS Certification Number>`. The county field locates the reporting provider. Seventeen 2022–2024 regional reports have a blank, “USA” or “U.S.A.” county cell, including all three Cooper University Hospital reports. For these, the mapping's `reviewed_locations` rule takes the county from `scripts/regional-data/waves/hospital-utilization/reviewed-report-locations.json` only when the CCN, state, city, street and five-digit ZIP match exactly. An entry with `filed_county` also replaces that filed county when a location record contradicts it: the three Reading Hospital reports (CCN 390044) are filed under Montgomery, but CMS Provider of Services and the Census geocoder place 420 S. Fifth Ave. in West Reading, Berks County, so they leave the regional comparison. Each reviewed entry cites a public record of the location. The observation period preserves the reported fiscal start and end dates, and `other` carries the CMS report record number. The release year identifies the file. The fiscal period identifies the report. Blank source fields stay null and signed amounts are preserved. See the [CMS methodology](https://data.cms.gov/resources/hospital-provider-cost-report-methodology).

The IRS dataset includes filing years ending in 2010–2025 for the 23 reviewed EINs, with coverage varying by filer. The snapshot captures structured dollar amounts and financial ratios from Form 990 and Schedule H. It keeps source XML paths, reported zeros, signed values, and amendments. Repeated line groups use their position within the source form. Compare them using the underlying return, since positions can refer to different entries. Three IRS scans contribute individually checked values from Form 990 Part I and Schedule H Parts I and III. The review manifest records each scan's SHA-256 and verified page and line. The archived PDF-only index references without a verified document are listed by filer in `unverified-paper-periods.json`. [Annotated Form 990 and Schedule H](https://www.irs.gov/charities-non-profits/tax-exempt-organization-search-teos-annotated-forms)

Use a fresh workspace to download the IRS and GivingTuesday indexes with `python3 ops/irs_990_history.py WORKSPACE`. The script checks the raw GivingTuesday and NCCS mirrors and falls back to selected XML members from the IRS archives. It only ingests the roster EINs. Run `python3 ops/irs_990_history.py WORKSPACE --prepare SNAPSHOT_DIR` to regenerate the reviewed filing metadata, measure catalogue, and amount snapshot. Use `--ein` on both passes to reproduce a limited pilot. Compare the generated files before putting them in `scripts/regional-data/irs-990/`. Stage the snapshot with `python3 ops/regional_commons.py OUT regional:irs-990-hospital-filings`.

The explorer and API filter by EIN and fiscal end year. Measures expose the source field in the measure catalogue. Rates use source ratios, where 0.15 is 15%. `other` holds the IRS Object ID for an e-file or the scan reference. `GET /api/data/v1/irs-990/filings?return_id=<reference>` returns the source, exact fiscal dates, amendment marker and SHA-256. The `object_id` parameter continues to accept electronic filing IDs. A blank mailing county means it was unverified for that filing period.

The explorer's Verified facility county filter uses reviewed Schedule H Part V entries to find returns by IRS Object ID. `GET /api/data/v1/irs-990/filings?facility_county=Gloucester` returns the linked filers and their verified facility records. Facility links are reviewed county by county in the roster: every response lists `reviewed_facility_counties`, the explorer offers only those, and a county not yet reviewed (all but Gloucester today) answers 400 `facility_county_not_reviewed` instead of an empty list. Use the returned Object IDs in an `in` filter on `other` for JSON and CSV observations. The Gloucester coverage links two hospital entries in Section A and Woodbury's other health care facility entry in Section D. Each amount retains its filing-level scope and the return's mailing county.

## Reviewed source records

`/api/data/v1/record-sources` lists loaded sources, attribution, reuse evidence, record count, and loaded revision by track. `/api/data/v1/records` returns records with the originating source, publisher record reference, locator, and projected fields. Filter by `track`, `source_id`, `subject_id`, `record_type`, `county_fips`, `status`, or exact `id`. Pass the response’s `next_after` as `after` for the next page with the same filters. Pages have at most 200 rows. Use `format=csv` for exports. The CSV includes the nested fields as JSON and its next cursor in the `x-next-after` header.

The versioned source projections are under `scripts/regional-data/waves/`. A source's publisher, original URL and field-level reuse basis are required before loading its records. Stage migration `0003_reviewed_records.sql` and the reviewed records without a remote write:

```
python3 -B ops/commons_wave_data.py RUN_DIR/records
python3 -B ops/regional_commons.py RUN_DIR/measures regional:acs-2024-vehicle-access regional:cms-hospital-readmissions-2026-11 regional:cms-hospital-hai-2026-11 regional:cms-hospital-cost-report-2022 regional:cms-hospital-cost-report-2023
```

The HAI measures use the pinned November 2026 CMS release. The infection ratio carries the associated interval when CMS provides one. The separate component records retain original measure IDs, scores, footnotes and status. The 2022 and 2023 cost report datasets use their own facility reporting periods and publish the same six source fields as the 2024 dataset.

The existing daily service runs the reviewed-source checks when its approved `commons-config.json` contains `"waves_enabled":true` alongside `"enabled":true`. Explicitly list approved automatic collectors in `waves_auto_sources`. The two included auto policies are `bls-qcew-annual` for the reviewed 2024–2025 county/industry rows and `ror-registry` for seven reviewed registry IDs. Both also poll on a 30-day cadence. A new geography, time scope, record ID or field key sends the changed scope back to review. Historical release checks and review-mode changes retain private receipts and leave the published projection intact. The daily run records probe failures and deferrals, and retry state is distinct from a successful source revision.

```
python3 -B ops/commons_wave_run.py RUN_DIR/checks --source ror-registry --source bls-qcew-annual --stage-auto ror-registry --stage-auto bls-qcew-annual
```

This command rehearses both live collectors into local SQL with an isolated run directory. Production changes to the D1 databases, Worker, installed checkout and recurring opt-in require the release scope described in [Regional data release](regional-data-release.md).

When a source must be held, set `commons_sources.active=0` for its exact track and source ID. The records API and source catalog omit held rows and send `Cache-Control: no-store`. Reloading a snapshot preserves that state. Handle any matching numeric projections and directory entry under the same release scope. Track the reason and reinstate only after the source is cleared again.

## 340B Drug Pricing Program

The `drug-pricing-340b` track projects HRSA's 340B OPAIS Covered Entity Daily Export for the nine counties: one `340b-registration` record per 340B ID (parents and child sites, participating or terminated) and one `340b-contract-pharmacy` record per contract, ended contracts included. Hospital registrations (`hrsa-340b-hospitals`) use `facility:<CCN>` subjects and appear in the hospital reporting view under "340B drug pricing program". Health centers, clinics and grantees (`hrsa-340b-other-entities`) are in the reviewed records view. Contracts between covered entities registered outside the nine counties and pharmacies inside them (`hrsa-340b-outside-entities`) are placed in the pharmacy's county and carry the entity's reported location; they have no registration records. Counties come from Census street matches, ZIP codes inside one county, or reviewed one-address lookups, in `county-evidence.csv`. Contact names, telephone numbers and comments are never projected. The export has no download URL, so `scripts/regional-data/waves/drug-pricing-340b/collect.py --fetch` presses the OPAIS button in headless Chromium. The refresh policy only flags the source for review every 7 days. See that folder's README for the steps.

The registration records retain the state attached to each OPAIS NPI or Medicaid billing number. Shared numbers describe billing relationships and can appear on registrations at several addresses.

The OPAIS collector archives each successful fetch by source date and SHA-256. The [refresh procedure](../scripts/regional-data/waves/drug-pricing-340b/README.md#refreshing) identifies the shared workspace archive and explains how to replay a reviewed export.

The CMS final-rule payment remedy projects the published amount once per reviewed Medicare provider, including explicit zeros. Medicaid Exclusion File records identify fee-for-service carve-in in the published quarter. HRSA audit records retain the audit year, findings and corrective action reported by the agency. Hospital disclosures preserve each filing's scope and can be found by linked county and Medicare facility. The hospital view sends `hospital_links=1` with the same filters to its JSON and CSV exports. The HCRIS source exposes Medicare DSH adjustment and patient percentages, Medicaid and Medicare SSI day shares, and provider control as reported in each cost report. It includes reports for six OPAIS parents outside the region with participating regional child sites. The [policy track](../scripts/regional-data/waves/drug-pricing-340b-policy/README.md) provides dated manufacturer notices and federal, Pennsylvania and New Jersey policy records.

Stage the 340B sources locally:

```
python3 -B ops/commons_wave_data.py RUN_DIR/records \
  drug-pricing-340b:hrsa-340b-hospitals \
  drug-pricing-340b:hrsa-340b-other-entities \
  drug-pricing-340b:hrsa-340b-outside-entities \
  drug-pricing-340b-remedy:cms-340b-opps-remedy-2018-2022 \
  drug-pricing-340b-dsh:cms-hcris-hospital-dsh \
  drug-pricing-340b-integrity:hrsa-340b-medicaid-exclusion \
  drug-pricing-340b-integrity:hrsa-340b-covered-entity-audits \
  drug-pricing-340b-disclosures:irs-340b-hospital-disclosures \
  drug-pricing-340b-disclosures:hospital-publisher-340b-disclosures \
  drug-pricing-340b-policy:federal-340b-contract-pharmacy \
  drug-pricing-340b-policy:manufacturer-340b-contract-pharmacy-policies \
  drug-pricing-340b-policy:340b-esp-manufacturer-notice-index \
  drug-pricing-340b-policy:pa-340b-contract-pharmacy-policy \
  drug-pricing-340b-policy:nj-340b-contract-pharmacy-policy
```

## Hospital coverage and complete standard charges

The [hospital coverage matrix](https://thevalleydesk.org/discover/data?view=hospital-coverage) identifies reporting evidence for each site and county, including shared Medicare providers, reporting organizations and licensed properties. Its JSON and CSV endpoint is `/api/data/v1/hospital-coverage`. The live views count current inpatient sites and retain other roster entries with their status. The matrix and its site identities are built from `scripts/regional-data/hospital-coverage/`. Stage it with `python3 -B ops/hospital_coverage_sql.py RUN_DIR/hospital-coverage.sql` and apply the reviewed site-coverage migration to the Commons database for the first release.

The [full-price explorer](https://thevalleydesk.org/discover/data?view=prices) lists reviewed machine-readable files by publisher, hospital location and county. Its JSON endpoint is `/api/data/v1/hospital-prices`. A file can serve several sites. The price data release counts source rows, including records with several negotiated rates. It includes billing-code lookup, uncoded rows and exact source references. File-level decisions in `scripts/regional-data/hospital-full-prices/file-status.json` govern local indexed access. The earlier two-code comparison remains available under its original record IDs. Full-file releases require a new review when source bytes, terms or permitted fields change.

The inpatient rate schedules view at `/discover/data?view=rate-schedules` and its JSON endpoint `/api/data/v1/hospital-rate-schedules` publish the reviewed Jefferson and Independence code relationships. The view reads the versioned, rate-free projection from `scripts/regional-data/hospital-payers/published-schedules.json`. Both read paths require the same active indexed hospital source and file hash in D1. The release needs no schema migration or payer-file upload. The [offline procedure](../scripts/regional-data/hospital-payers/rate-comparison-procedure.md) defines reproduction and the limits of agreement evidence.

Rebuild the price data as described in `scripts/regional-data/hospital-full-prices/README.md`. Pack a cleared release with `pack_release.py RELEASE PACKS`; it refuses private or unlisted source objects. The generated `price-release.json` pins the Worker to the reviewed release. After approval, `publish_release.py PACKS --target MERGED_SHA --notes-file RELEASE_NOTES` publishes the data assets to this repository after verifying the size and SHA-256 of every uploaded asset. The nightly job checks eligible sources using its existing settings. The price release itself is versioned and independently reproducible.

For a spreadsheet with one row per current inpatient site, use `/api/data/v1/hospital-coverage?format=csv&layout=sites`. The default evidence CSV also contains the source identities, reporting scopes, and unresolved source subjects.

The price reader also links to independent Hospital Ledger standardized extracts. Each reviewed Medicare provider has a complete compressed JSON Lines download, a source reference, and a SHA-256 digest. The original-file index and the independent extracts retain their respective reporting periods and fields. See `scripts/regional-data/waves/hospital-price-extracts/README.md` for the extraction, verification and release commands.

## Institution identity and county decisions

A hospital site (roster ID), a Medicare provider (CCN), a financial reporter (cost-report provider or IRS filer EIN) and an organization are separate entities with their own identifiers in `migrations-data/0006_institution_identity.sql`. Links between them carry a relationship, the dates the evidence covers (report or return periods) or the month a dated snapshot was published, the source and an evidence URL and locator. Each cost report and IRS return is one row in `institution_reports`, so it counts once however many sites lead to it.

Counties are kept by geographic use: `as_filed` (the cost report's county cell), `provider_file` (CMS Provider of Services for the quarter the report ends), `located` (the address that places the report or site) and `mailing` (the IRS return). Each has a decision, evidence and a status. No agency field is preferred: Reading Hospital (390044) is located in Berks by its address, against its filed county, and leaves the regional comparison; Ancora (314005) and Bryn Mawr (390139) keep their filed counties against the provider file. The adjudications are in `scripts/regional-data/institution-identity/county-decisions.json`; the provider-file counties come from the 2026-12-13 cross-check in `provider-file-counties.csv`. A located county that no second record or review confirms, and a mailing county the return does not verify, stay `unresolved`. The finance comparison, its export, the IRS filer tables and the hospital profile flag them.

`GET /api/data/v1/institutions` lists entities (`kind`, `county_status`) and answers one entity by `id`, `ccn`, `ein` or `site` with its identifiers, links, reports and county decisions; `format=csv` gives one row per decision with an `UNRESOLVED` flag. `GET /api/data/v1/hospital-finances?cms_metric=…&cms_county=…&format=csv` exports the cost-report comparison with each report's county decision. Without the identity rows the views fall back to the reported county and the export marks `county_status` as `not_loaded`.

Stage and check locally, then release under the release scope:

```sh
python3 -B ops/commons_identity.py RUN_DIR/identity.sql --receipt RUN_DIR/identity-receipt.json
python3 -B -m unittest discover -s ops -p 'test_regional_commons_identity.py'
```

1. Apply `0006_institution_identity.sql` alone to `valley-desk-data` (it creates new tables only).
2. Load the cost-report datasets from PR 143 if not already loaded, then `RUN_DIR/identity.sql` with `wrangler d1 execute valley-desk-data --remote --file`. The import replaces every identity row.
3. Deploy, then check `/api/data/v1/institutions?county_status=unresolved`, a site profile and the finance CSV.

Rerun the stage and load whenever the roster, the cost-report projection, the IRS snapshot or a reviewed input changes.

## Institutional history

Reviewed changes at hospital sites are kept in `migrations-data/0008_institutional_history.sql`. Each event separates its stages (announcement, service change, last patient, provider termination, property sale, contract succession, reinstatement, name change) with the reviewed date, its precision, its status, the date it was knowable from public evidence and its sources. It also names the original, receiving and related roster sites, organizations, competing evidence and related research. A `site_relationship` only names the hospital, for example as a study site; a `finding` is research about the change. The two are kept apart on every surface.

Readers start from `/discover/data?view=history` or a hospital profile (`?view=hospital-coverage&site=<roster ID>`), filter by county, service, change and an as-of date, and open an event at `?view=history&event=<event_id>`. Programs use `/api/data/v1/history` (filters `site`, `county`, `service`, `category`, `stage`, `research`, `as_of`, `date_from`, `date_to`, `page`, `size`) and `/api/data/v1/history/{event_id}`, as JSON or with `format=csv` (one row per stage, with citations and knowable-from dates). `_mapping` describes every parameter. MCP clients use `query_history`. Responses are not cached, so a withdrawn event leaves at once. With `as_of`, only events with a stage that had begun and was public by that date are listed, and each stage reports `as_of_state`.

The review writes `scripts/regional-data/history/reviewed-events.jsonl`, one record per line. `ops/commons_history.py` checks each record against the reviewed-event format, refuses unknown fields, checks roster matches against the coverage matrix and stages only records whose decision is `publish`. Held and rejected records are counted and never written. The private register identifier and the reviewer's name stay out of the public tables. A missing input file stages nothing.

```sh
python3 -B ops/commons_history.py RUN_DIR/history.sql            # default input: scripts/regional-data/history/reviewed-events.jsonl
python3 -B ops/commons_history.py RUN_DIR/history.sql --input test/fixtures/history/reviewed-events.fixture.jsonl   # test fixture only
```

The SQL replaces every history table in one import. For the first release apply migration 0008 to `valley-desk-data`, then import the staged file. Each page and API row reads one `history_events` row per event; filters use the site, county, stage and research indexes. Measure rows read on production before and after the first load.
