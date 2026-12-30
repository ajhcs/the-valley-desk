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

As of 2026-12-24, 79 datasets are included: the four injury and care-location sources below, plus CDC (PLACES county, tract and place for the 2025 release, county and tract for the 2024 release; COVID-19 deaths; drug poisoning mortality), Census ACS (fourteen tables for counties, tracts, 351 towns, the two states and the nation) and a tract lookup, Open Data Pennsylvania (overdose deaths; influenza and RSV), NJ Open Data (licensed facilities; Naloxone365 pharmacies), DVRPC (forecasts; regional health indicators; transit accessibility priority scores), HRSA (health center sites), the PA DOH hospital list, the CMS and IRS hospital finance sources, CMS overall quality stars, HCAHPS patient experience, 30-day readmission and healthcare-associated infection measures and 2022–2023 cost reports, and, by the owner's decision on 2026-12-01, the City of Philadelphia datasets, the PA DEP water datasets (non-commercial use) and County Health Rankings (non-profit use), each with its publisher's notice. NJDEP contaminated sites stay link-only because its agreement requires the full metadata and original coordinate system with any redistribution. The tree-canopy polygons and the two PDF reports have no values to load. `src/data/commons-datasets.ts` mirrors the `include` flags for the Worker; a test keeps them in step.

## Injury surveillance and care locations

The CDC Mapping Injury, Overdose, and Violence datasets expose county counts and rates and separate tract reporting areas. A reporting area keeps the CDC identifier and its tract member list. Only areas whose members all belong to one regional county enter the Commons. Each record retains its analysis date and actual trailing period. Suppressed death counts keep the publisher's 1–9 interval, and unstable modeled rates remain suppressed. [CDC methodology](https://www.cdc.gov/injury-violence-data/about/index.html)

The Pennsylvania nursing-home roster uses the publisher's facility IDs and recorded counties. The December 1 CMS opioid treatment provider release keeps National Provider Identifiers and published addresses. Counties come from street-address matches or county directories, with coordinates shown for exact Census matches. The CMS CSV is pinned by content digest. [PA Open Data](https://data.pa.gov/d/xgn8-z9eg) · [CMS provider dataset](https://data.cms.gov/provider-characteristics/medicare-provider-supplier-enrollment/opioid-treatment-program-providers)

The dialysis clinic list is a reviewed table built from the CMS quarterly file. `scripts/regional-data/tables/cms-dialysis-facilities.py` keeps the CMS reason for each missing star rating, and marks ratings that rest on 2024 performance (availability code 281). CMS next updates the file on 2027-01-20. To refresh it, download the new file, run the builder, geocode any new clinic into `cms-dialysis-facilities.points.csv` and update the release dates and counts in the mapping and card. [CMS dialysis file](https://data.cms.gov/provider-data/dataset/23ew-n7w9)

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

### Reviewed tables

[Offline staging with Polars and R](../scripts/regional-data/tables/native/README.md) is available for the standard observation tables. Use `--table-engine native-audit` with explicit IDs for independent statistical checks. The scheduled loader uses Python and keeps its existing review gates.

Publishers that offer only ZIP, Excel, PDF or several yearly files are read once into `scripts/regional-data/tables/<slug>.csv.gz` by the builder beside it, `<slug>.py`, which takes a folder of raw downloads and writes the same bytes every time. The mapping names the file in `reviewed_table`; every table has the same columns (`TABLE_VALUES` or `TABLE_SITES` in `ops/regional_commons.py`). The loader stops when columns, keys, status and value disagree or when any row would be dropped. A load reads only the repository file, so refreshing one means downloading again, running its builder and reviewing the diff.

`observations.marks` (migration `0019`) says what qualifies a value: unreliable, preliminary, modeled, calculated, or a sentence such as `short report: 92 days, not twelve months`. It is not part of the key, so a marked year stays in its series. A reviewed table writes marks in its `other` column and the loader moves them; `other_dimensions` in the mapping is the pattern of the parts that really split a measure, and `drop_other` lists words to leave out. A live mapping takes marks from a flag column with `quality: {field, marks}`. `units` gives unit text by measure key, `city_constant` a city for site lists without one, and `expected_counties` and `expected_rows` stop a load that lost a county or rows.

Apply `0019` before running this loader or deploying this Worker. The first load of a dataset that moved from a live source to a reviewed table is held for review once, because its field names changed.

`ops/regional_commons.py` fetches each dataset's in-region rows with its reviewed source configuration (`profiles.json`) and the freshness checker's approved-URL rules, maps them and writes one SQL file per dataset that replaces its rows in a single D1 import. ACS tables stream the Census summary file and keep the region's counties and tracts. A load stops before writing when a dataset's rows fall by more than a quarter, no rows map, or a field the mapping needs is missing.

- Review without D1: `python3 ops/regional_commons.py OUT [regional:id ...]` stages SQL and a receipt. Add `--allow-pending` to stage datasets not yet cleared.
- Load: `python3 ops/regional_commons.py OUT --load [regional:id ...]` (`--force` reloads current datasets).
- After any load made another way: `python3 ops/stored_answers.py --write`. It rebuilds the stored organization lines and area histories of the sources that changed. The loaders and the nightly job run it themselves. Until it runs, pages read the changed sources live, which is correct but slow; a full live read holds up the whole database for seconds. After a correction made by hand that leaves a source's revision, load date and row count as they were, add `--force`: without it the old stored lines still count as current.

Every attempted Commons refresh writes `source-changes.json` and `source-changes.md` beside its receipt. The reports compare publisher field names and types, row counts, source dates, geographic coverage and measure coverage with the last successful load. All eight service lists also compare application IDs, coordinate counts and row counts for each county against the published list. Routine changes in individual service listings are reported. The PA hospital roster requires review of any removed ID or county count decline. A source edition available only to month precision keeps its month in the report and leaves the exact date empty. A failed check retains the prior baseline. The existing nightly loader keeps private baselines under `commons-source-baselines/` in its state directory and advances each one only after D1 readback. A manual load defaults to `OUT/source-baselines/`. Pass `--monitor-state PATH` to reuse the same local baseline across run directories. For older releases, the monitor uses the published count and date, and the published rows for the detailed Pennsylvania roster. Full publisher schema and general county and measure coverage comparisons begin after the first verified baseline.

An incomplete or unparseable response stops the load. Field removal or type changes, loss of county or measure coverage, a large count drop, a publisher release date regression, and loss of Pennsylvania hospital IDs or county rows hold the candidate for review. For CMS hospital cost report history, review any previously negative amount that becomes missing, suppressed, zero or positive at the same report key, including a publisher restatement. The JSON report lists the prior and proposed amounts under `negative_values_lost`. New negative amounts and revisions that remain negative do not trigger this check. After reconciling a hold, an authorized load can use `--reviewed-change TOKEN` with the one reviewed dataset and the token from its report. The token binds the exact candidate to the release it would replace. A new candidate or a newer baseline requires a fresh review. Local staging without a D1 baseline validates the publisher response and writes the candidate report.
- Nightly: with `commons-config.json` containing `{"enabled":true}` in the daily job's state directory, the regional freshness step checks new datasets and those whose reviewed metadata or publisher date changed or whose last full check was at least seven days ago. A corrected credit goes through the same source checks. When the rows match, a metadata release keeps them in place. Failures are listed in the receipt and the daily line. Other datasets still load.

Use the optional `hold` array for included dataset IDs to skip. The configuration also accepts `enabled`, `waves_enabled` and `waves_auto_sources`. An empty hold list leaves all datasets eligible. Holding every included ID records a held step and skips the Commons refresh, waves and stored answers. Unknown or repeated IDs, malformed hold lists and unexpected keys fail the enabled step before database access.

Omitting CLI IDs selects every included dataset. In Python, `refresh(..., ids=None)` selects all and `refresh(..., ids=[])` selects none. Use `--allow-pending` only for local staging. A forced reload of a withdrawn dataset requires naming that single dataset explicitly.

## Service lists and missing coordinates

Migration `0022_place_coordinate_gaps.sql` adds an optional index for county pages that show missing coordinates. A record qualifies when either latitude or longitude is null. The county totals still include every record. Preserve the SQL predicate in `serviceFrame` when changing the query, and check the page and count plans after any change. The reader also runs without the index. For a rollback, record `DROP INDEX IF EXISTS places_coordinate_gaps` in a subsequent migration and retain the applied migration history.

## Release

1. Create the database: `wrangler d1 create valley-desk-data`, then add its binding (`VALLEY_DATA_DB`, `migrations_dir: "migrations-data"`) to `wrangler.jsonc`.
2. Apply `migrations-data/0001_valley_data_commons.sql` with `wrangler d1 migrations apply valley-desk-data --remote`.
3. Load: `python3 ops/regional_commons.py RUN_DIR --load`.
4. Deploy, then check `/api/data/v1/datasets`, a measure page, a CSV download and the MCP tools. Measure rows read for typical and widest queries.
5. Fast-forward the daily job checkout and add `commons-config.json` to its state directory.

Queries are bounded: observations need a measure or dataset at the top level of the filter, pages hold at most 1,000 rows, `from` stops at 50,000, exact counts stop at 10,000 (reported as a lower bound), facets are computed only when 10,000 or fewer rows match, and `DATA_RATE_LIMITER` allows 120 queries a minute per address. Counts and facets on values-only fields skip the joins to measures and geographies, and sites read in name order from the `(dataset_id, name, id)` index (`migrations-data/0002`).

Rows read in production on 2026-12-01, after tuning: one measure for two counties under 10; a tract measure across all counties about 2,000 for a 1,000-row page and 1,460 for its count; a whole ACS table about 3,000 for a page and 10,000 for its count, with facets skipped; a page of stream sites by name about 200–500.

## Selecting and replaying a page

Use `/api/data/v1/measures?q=sleep` to find a measure. Unified `/search` indexes datasets and directs measure requests to the measure catalog. The county card supplies an `observations_template` with one required measure ID. Replace the placeholder and submit the complete `filters` tree once.

The 340B ledger at `/api/data/v1/340b/events` orders by descending year, dated days first within a year, year-only or fiscal-year entries next and undated records last. Record ID breaks ties. Read `date_precision` and `date_basis` before comparing periods. A county and facility must match the same reviewed link or the same directly reported pair. One disclosure can cover multiple counties. Use its unique `record_id` once and preserve its reported scope. An unstated amount stays blank in CSV and null in JSON. Follow JSON `next` or the CSV `Link` header with `rel="next"`. The `next_after` value or CSV `X-Next-After` header is specific to the filters and release. After a generation change, start again without `after`.

This observation request selects Philadelphia for the 2022 survey year.

```sh
curl --get 'https://thevalleydesk.org/api/data/v1/observations' \
  --data-urlencode 'filters={"op":"and","content":[{"op":"=","content":{"field":"measure_id","value":"cdc-swc5-untb/sleep-ageadjprv"}},{"op":"=","content":{"field":"county","value":"Philadelphia"}},{"op":"=","content":{"field":"period","value":"2022"}}]}' \
  --data-urlencode 'sort=value:desc' --data-urlencode 'size=1'
```

Both `observations` and `places` accept `filters`, `fields`, `sort`, `from`, `size`, `facets` and `format` (`json` or `csv`). GET uses comma lists and a JSON-encoded filter. POST uses an application/json object with the filter tree and arrays or comma lists. Put all selectors in the POST body. `format` can also appear in the URL. Find supported fields, limits and operators at `/api/data/v1/_mapping`.

- Use a top-level equality or `in` condition on `dataset_id` for places. Observations also accept `measure_id`. A nested `county` field takes a name or FIPS. Keep identifiers quoted, especially 18-digit IRS return IDs. An empty string in a stratum selects the exact blank.
- Conflicting duplicate URL parameters, repeated JSON keys, unknown selectors and disjoint equality or inclusion lists on the same field under AND return 400. Identical URL parameters collapse. The campaign tags `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` and `gclid` are ignored.
- JSON echoes the normalized `selection`. Follow `page_api` for that page or `detail_api` for the same order and offset with all columns. When the GET URL would exceed 16 KiB, POST the returned `post_body` as `application/json` to `post_api`. Remove `fields` for all columns or add `"format":"csv"` for CSV. These queries read current data. For a historical citation, save each row’s `provenance` URL, which includes its release when recorded. Compare source releases between pages.
- MCP `query_data.api` carries filters only. Use `page_api` to reproduce the page. Exact empty filters omit the explorer `url` because its blank controls would broaden the selection.
- An explicit field list preserves the requested projection with `dataset_id`. For projected observations, match `observation_context[i]` to `observations[i]` on the same page using the zero-based index. The context carries the seven key fields, unit, marks, value status and provenance URL. Review marks even for reported amounts. An earlier return can have a reported value and a replacement warning for the same fiscal period.
- CSV retains the selected columns and the source notice header. Its `Link` header with `rel="describedby"` points to the full JSON page for URLs up to 8,192 characters. For longer requests, POST the same body without `fields` and with `format=json`. Include key fields, unit, marks and value status in exports intended to stand alone.
- Pages default to 100 rows and cap at 1,000. `from` starts at zero and may reach 50,000. Above 10,000 matches the count is a lower bound and facets are skipped. Narrow large queries by period or geography.

## Provenance and valid comparisons

Every value has a trace at `/api/data/v1/provenance?measure_id=…&geo_id=…&period=…` (strata as published; `as_of=YYYY-MM-DD` reads the release in force at the end of that day; `release=<id>` reads one release; `dataset_id` alone gives the release history). The MCP tool `trace_value` returns the same. Migration `migrations-data/0007_value_provenance.sql` adds the tables; the loader fills them in the same import that replaces a dataset, and keeps its earlier statements until a database has 0007.

- **Release**: one load of one dataset (`commons_releases`). The next load marks it superseded and keeps it. Migration 0007 backfills one release per dataset already loaded (`recorded_by='backfill'`), dated to the dataset's last load before release tracking began, not its first: earlier loads were not recorded. The API says so on each backfilled release (`loaded_note`) and in an `as_of` answer before it, and a measure page whose release in force is backfilled says so beside its load date. Values that a release changes or removes move to `commons_value_versions` under the release that published them; keys it adds are recorded as absent from the earlier one.
- **Measure provenance**: the publisher's native row fields (locator), the loader's transformation and its limits, written when they change (`commons_measure_provenance`).
- **Reviewed rules**: `scripts/regional-data/provenance/` holds the release register (`releases.json`: series, editions, checked release combinations), boundary definitions (`geography.json`) and comparison rules (`comparability.json`: scope, unit class, period kind per dataset, the 176 cost-report decisions, none admitted). `src/data/commons-validity.ts` applies them; every view withholds a difference, ratio, sum, per-capita figure, rank, trend or association the data cannot support, with a one-line reason. A new dataset needs an entry in both files (`ops/test_regional_provenance.py` checks).
- **Boundaries**: `tract` and `block-group` are 2020 Census boundaries; every tract ID is in the 2024 frame (`scripts/regional-data/coverage/geography.json`, 1,449 tracts). Publisher 2010 IDs (`geoid10`) load as `tract-2010` and `block-group-2010` and are never compared with 2020 areas. The frame's 351 municipal subdivisions are reference only.
- **Withdrawal**: `python3 -B ops/commons_provenance.py withdraw regional:ID "reason" > withdraw.sql`, review, then apply like a staged load. The dataset leaves every surface; its release is marked withdrawn and its values stay readable with `as_of`. A release at or before a withdrawal reads only the values the withdrawal kept.
- **Same-day releases**: a release ID is `dataset@<day>-<content digest>` and releases record the day they loaded, ordered by `seq`. `as_of` answers with the last release loaded by the end of that day (UTC) and lists every release loaded that day in `same_day_releases`; read an earlier one with `release`. The same content loaded again after a later release or a withdrawal gets the next ID (`…@<rev>.2`); a staged file for a superseded or withdrawn ID fails as a whole and changes nothing.
- **Publisher codes**: a mapping's `missing_codes` (Philadelphia's `-99999`) never become values, intervals or bounds. An earlier release that served one as a number (the 2026-12-08 Philadelphia releases did) keeps it in `commons_value_versions`, but every trace (`as_of`, `release`, `versions[]`, `trace_value`) reads it as null, names the fields in `coded_as_missing` and says in a note that the publisher's code is not a measurement; the code is never returned as a number. The codes are every `missing_codes` any description of the measure names. Explicit suppression (`suppressed`, including the City's combined flags such as "Suppressed; Preliminary estimate") is `suppressed=1`. A code without a suppression flag is loaded as missing (`value` null, `suppressed=0`) when the mapping sets `load_missing_codes`, and the measure's limitations count those values; its `except` names rows outside scope. Health of the City (checked 2026-12-13): 298 unflagged coded rows load as missing; 5 rows the City flags Non-residential (ZIP code 19112, no resident population) are not loaded. Flags the Commons does not carry (unreliable, preliminary) are named in the measure's limitations.
- **Repeated publisher rows**: `strata.other` must name every column that splits a metric (Health of the City: cause of death, drug, shooting type, lead level, AQI category, smoking type, *C. auris* case type, syphilis category; `strata.blank` lists placeholders such as "NA"). An exact repeat loads once. With `conflicting_rows: "withhold"`, a combination the publisher repeats with different numbers is not loaded and its measure's limitations count it.

The release steps are in [Release order for identity, provenance and history](#release-order-for-identity-provenance-and-history). Measure rows read for a value trace and a dataset history.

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

**Hospital finance and coverage refresh.**
1. Rebuild the CMS finance slice with `python3 -B scripts/regional-data/waves/healthcare-finance/project.py --cost-reports-only --cost-reports RAW_DIR` (the retained `CostReport_YYYY_Final.csv` files; their sha256 must match `waves/hospital-utilization/releases.json`). Status is `reported` only when at least one amount is present; a filing with every amount blank stays listed as `unavailable`. Zero and negative amounts are values. `TVD_CMS_COST_REPORTS=RAW_DIR python3 -B -m unittest discover -s scripts/regional-data/waves/healthcare-finance` rebuilds every record from the pinned rows and compares them.
2. Rebuild the 2024 coverage input with `python3 -B scripts/regional-data/hospital-coverage/project_inputs.py baseline COST_2024.csv`, then `python3 -B scripts/regional-data/hospital-coverage/build.py` and `build.py --check`. Every cost-report row is placed by the Commons county rule (`waves/hospital-utilization/cost_report_county.py`). The 2024 location supplement is counted once, under the primary edition, by report number; its records stay loaded.
3. The CMS rows the steps above select are also kept, line for line, in `scripts/regional-data/waves/hospital-utilization/cost-report-rows.json`. After any change to `releases.json`, the reviewed locations or the county rule, regenerate it with `python3 -B scripts/regional-data/waves/hospital-utilization/cost_report_rows.py RAW_DIR`, then repeat steps 1 and 2 and rebuild the matrix. Run `npm run test:regional-data` both without and with `TVD_CMS_COST_REPORTS=RAW_DIR`: CI rebuilds every CMS-derived record from the kept lines, and only the run with the files proves the kept lines are the files' own.
4. Identity entities are `site`, `medicare_provider`, `financial_reporter` and `price_file_host`. `price_file_hosted_by` records hosting of a price-file index only, not ownership, control, a system or a reporting relationship (`institution-identity/price-file-hosts.json`).

## Institution identity and county decisions

A hospital site (roster ID), a Medicare provider (CCN), a financial reporter (cost-report provider or IRS filer EIN) and a price-file host (the website that serves a hospital's price-transparency index, a hosting relationship only, never ownership or a system) are separate entities with their own identifiers in `migrations-data/0006_institution_identity.sql`. Links between them carry a relationship, the dates the evidence covers (report or return periods) or the month a dated snapshot was published, the source and an evidence URL and locator. Each cost report and IRS return is one row in `institution_reports`, so it counts once however many sites lead to it.

Counties are kept by geographic use: `as_filed` (the cost report's county cell), `provider_file` (CMS Provider of Services for the quarter the report ends), `located` (the address that places the report or site) and `mailing` (the IRS return). Each has a decision, evidence and a status. A blank as-filed cell is `missing`; a cell that names no county, such as "USA" or "U.S.A.", is `placeholder`. No agency field is preferred: Reading Hospital (390044) is located in Berks by its address, against its filed county, and leaves the regional comparison; Ancora (314005) and Bryn Mawr (390139) keep their filed counties against the provider file. The adjudications are in `scripts/regional-data/institution-identity/county-decisions.json`; the provider-file counties come from the 2026-12-13 cross-check in `provider-file-counties.csv`. A located county that no second record or review confirms, and a mailing county the return does not verify, stay `unresolved`. The finance comparison, its export, the IRS filer tables and the hospital profile flag them.

`GET /api/data/v1/institutions` lists entities (`kind`, `county_status`) and answers one entity by `id`, `ccn`, `ein` or `site` with its identifiers, links, reports and county decisions; `format=csv` gives one row per decision with an `UNRESOLVED` flag. `GET /api/data/v1/hospital-finances?cms_metric=…&cms_county=…&format=csv` exports the cost-report comparison with each report's county decision. The JSON response counts distinct reporting CCNs in `facilities` and the subset with at least one unsuppressed numeric amount in `providers_with_value`, across files for the selected measure and county. A zero counts. Without the identity rows the views fall back to the reported county and the export marks `county_status` as `not_loaded`.

Stage and check locally, then release under the release scope:

```sh
python3 -B ops/commons_identity.py RUN_DIR/identity.sql --receipt RUN_DIR/identity-receipt.json
python3 -B -m unittest discover -s ops -p 'test_regional_commons_identity.py'
```

The identity import goes in after 0006 and before the deploy: the running Worker does not read these tables, so the new Worker never serves the `not_loaded` fallback. See [Release order for identity, provenance and history](#release-order-for-identity-provenance-and-history). The import replaces every identity row. Rerun the stage and load whenever the roster, the cost-report projection, the IRS snapshot or a reviewed input changes.

## Institutional history

Reviewed changes at hospital sites are kept in `migrations-data/0008_institutional_history.sql`. Each event separates its stages:
- announcement
- service change
- last patient
- provider termination
- property sale
- contract succession
- reinstatement
- name change
- other milestones

The event also names its original, receiving and related roster sites, organizations, competing evidence and related research. A `site_relationship` only names the hospital, for example as a study site. A `finding` is research about the change. The two are kept apart on every surface.

### Four dates, kept apart

- **Announced:** the date of the event's own `announcement` stage.
- **Planned:** `planned`, the intended or expected date given in advance, with its own sources and public date. A plan never shows that a stage happened, began or was completed.
- **Happened:** the stage's `date_start`..`date_end` at its precision.
  - A `point` happened on one day inside that range, so a date inside the range does not show it had happened yet.
  - An `interval` (exact days) was under way throughout.
- **Public:** `knowable_from`, the earliest publication date among the stage's own sources. Null means no source is dated. Such a stage is never counted as public, at any date.

A source published before a stage could have happened can only announce a plan. The loader and the validator reject it as evidence, so it must be cited under `planned`.

A point stage whose evidence was published before the last day of its dates must state, in `evidence_reports_occurrence`, what that evidence reports as already done. Without that statement the record fails validation.

### Where readers and programs find it

- **Readers** start from `/discover/data?view=history` or a hospital profile (`?view=hospital-coverage&site=<roster ID>`). They filter by county, service, change and an as-of date, and open an event at `?view=history&event=<event_id>`.
- **Programs** use `/api/data/v1/history` and `/api/data/v1/history/{event_id}`, as JSON or with `format=csv` (one row per stage).
  - Filters: `site`, `county`, `service`, `category`, `stage`, `research`, `as_of`, `date_from`, `date_to`, `page`, `size`.
  - `_mapping` describes every parameter.
- **MCP clients** use `query_history`.
- Responses are not cached, so a withdrawn event leaves at once.

### How as_of works

- A stage counts as public on a date (`as_of_public`, state `occurred` or `underway`) only when both hold on that date:
  - its own evidence had been published;
  - its first possible day had passed.
- Other states never count:
  - `planned`: only the plan was public.
  - `within_bounds`: inside its dates, with no evidence yet.
  - `not_yet_knowable`: had happened, but the evidence was published later.
  - `public_date_unknown`: had happened, but no source is dated.
- A list filter with `as_of` needs the filtered stage itself to be public.
- A site filter with `as_of` needs one of that site's own stages, or an event-wide stage, to be public. A successor site's later stage therefore cannot pull an earlier event onto its timeline.
- Summaries, notes and sources are always the full record as reviewed. On an as_of view, stages and sources not yet public are marked as later information, and the CSV lists them in `as_of_later_sources`.

### What stays private

Keep the reviewed events and the separate decision log outside the checkout. This includes records awaiting approval and all holds. Public CI generates fictional examples. For private verification, set `TVD_HISTORY_INPUT` to the absolute path of the reviewed JSONL and `HISTORY_REVIEW_NOTES` to the separate decision log. Never pass the notes to the loader. Keep SQL, logs and checksums in the private release directory.

The loader requires an explicit nonempty input, validates roster links and rejects unrecognized fields and private review text. It stages only records recommended for publication and omits the recommendation. A complete input with every event held withdraws all events. Use a fresh output path and stop on any failure.

```sh
set -eu
: "${TVD_HISTORY_INPUT:?Specify private event input}" "${HISTORY_REVIEW_NOTES:?Specify private decision log}"
export TVD_HISTORY_INPUT HISTORY_REVIEW_NOTES
python3 -B -m unittest discover -s scripts/regional-data/history
node --import tsx/esm --test test/data-commons-history-dates.test.ts
sha256sum "$TVD_HISTORY_INPUT" "$HISTORY_REVIEW_NOTES"
```

### Release

`decision: publish` is a review recommendation. Keep all holds in place. The private test compares every decision and ID with the separate review log. Before production, obtain Cole's approval of the exact event list and input hash. If the input changes, repeat verification and approval. Hold both 0008 and the import until then.

1. From the approved commit run `python3 -B ops/commons_history.py RUN_DIR/history.sql --input "$TVD_HISTORY_INPUT"` and record the printed `published`, `held` and `revision`. Verify the published IDs against the approved list and count every hold.
2. Load locally first:
   - apply `migrations-data/0008_institutional_history.sql`, then the staged file, to a local D1 (`--local --persist-to <run dir>`);
   - check `/api/data/v1/history?size=200`: the event count and stage count equal those of the `publish` records;
   - check that each held event returns 404 on the API, the page and in `query_history`;
   - on `?view=history&event=closure:jennersville-2021&as_of=2025-08-01`, the West Grove opening shows as planned, not public; on `2025-08-13` it is public;
   - `?view=history&as_of=2011-01-01` does not list `maternity:brandywine-2008`, and Lourdes Willingboro shows 1 of 2.
3. On production, with `CLOUDFLARE_ACCOUNT_ID` pinned, apply migration 0008 alone (no other pending migration). Then import the staged file. The SQL replaces every history table in one import.
4. Each page and API row reads one `history_events` row per event, and filters use the site, county, stage and research indexes. Measure rows read on production before and after the first load, then check the same pages on the live site after the 1–2 minute edge lag.

To withdraw an event, record the hold in both private files, verify and approve the revised list, restage and reimport. Pages, API and MCP drop it at once.

## Release order for identity, provenance and history

One order for the release that adds migrations 0006, 0007 and 0008. History (0008 and its import) waits for Cole's approval and may follow later; the rest of the release does not depend on it. Every production step is **PENDING** and needs the owner's go-ahead; none has run. Steps marked *(finance)* or *(history)* use the command that workstream confirms; the commands below are the current ones. PR 143's cost-report and utilization reloads are a completed prerequisite (2026-12-13).

Rehearse first on a local copy, from a production-shaped database and from an empty one: `rehearse.py` in the release evidence applies the migrations one at a time (`--history-last` holds 0008 and history to the end, as below), runs every load below interrupted, whole and twice, runs the Worker against each state and checks tracts, boundaries, orphans and publisher codes.

1. **PENDING — hold the nightly job.** Do the release between two 08:10 UTC runs with `daily.lock` free. After 0007 the job's current checkout would load datasets without recording releases, and the Philadelphia files are due again on 2026-12-15 with `-99999` values; it must not run until step 11.
2. **PENDING — bookmark.** `wrangler d1 time-travel info valley-desk-data --json > RUN_DIR/bookmark-data-before.json` (and the same for `the-valley-desk`), plus `wrangler deployments list` and `/api/health` for the Worker rollback.
3. **PENDING — migrations, one at a time.** For each of 0006 and 0007: copy `wrangler.jsonc` and only that file into `RUN_DIR/m<N>/migrations-data/`, check that `wrangler d1 migrations list valley-desk-data --remote --config RUN_DIR/m<N>/wrangler.jsonc` lists only it, then apply with the same `--config`. Migrations 0041–0045 belong to the other database and stay unapplied. After 0007, `SELECT count(*), sum(recorded_by='backfill') FROM commons_releases` equals the dataset count. The running Worker reads none of the new tables. Migration 0008 waits for step 8.
4. **PENDING — identity** *(finance)*. `python3 -B ops/commons_identity.py RUN_DIR/identity.sql --receipt RUN_DIR/identity-receipt.json`, then `wrangler d1 execute valley-desk-data --remote --file RUN_DIR/identity.sql`.
5. **PENDING — deploy** the merge commit as in `docs/OPERATIONS.md` (`PUBLIC_ORIGIN` build, `BUILD_SHA`, `CLOUDFLARE_ACCOUNT_ID` pinned). Wait 1–2 minutes for the edge, then check `/api/health`.
6. **PENDING — healthcare-finance records** *(finance)*. `python3 -B ops/commons_wave_data.py RUN_DIR/records healthcare-finance:cms-hospital-cost-report-2022 healthcare-finance:cms-hospital-cost-report-2023 --load`.
7. **PENDING — hospital coverage** *(finance)*. `python3 -B ops/hospital_coverage_sql.py RUN_DIR/coverage.sql`, then import it.
8. **PENDING — history** *(history; only after Cole approves the published events, which may be after steps 9–12)*. Apply 0008 alone as in step 3, then import the exact SQL verified locally from the approved private input as above. Until then the history views and `query_history` answer with no events: the Worker serves without the 0008 tables (rehearsed).
9. **PENDING — full provenance refresh.** `python3 -B ops/regional_commons.py RUN_DIR/commons <every included regional:id> --load --force` (ids first). Each dataset is one import; a failed source keeps its last good release and is listed in the receipt. Rerun the failed ids; a rerun the same day reuses the same release. The refresh replaces Philadelphia's `-99999`, loads the Health of the City subgroups, keys water samples by `SAMPLE_SID` and loads the 2010 IDs as `tract-2010` and `block-group-2010`.
10. **PENDING — geography cleanup**, after `philadelphia-heat-vulnerability` and `philadelphia-neighborhood-food-retail` have reloaded: `wrangler d1 execute valley-desk-data --remote --file scripts/regional-data/provenance/geography-cleanup.sql`. It moves the archived 2010 values to the 2010 types, then deletes only 2020-type geographies no current or archived value uses. It is safe to rerun.
11. **PENDING — nightly checkout.** With `daily.lock` free and the checkout clean, `git checkout --detach <merge sha>` there, `browser-env npm ci` if `package-lock.json` changed, and `python3 -B -m unittest discover -s ops -p 'test_daily*.py'`.
12. **PENDING — post-release checks.**
    - `SELECT count(*) FROM geographies WHERE type='tract'` is 1,449; `tract-2010` and `block-group-2010` are present; no geography of a county-subdivision type exists.
    - `SELECT count(*) FROM observations WHERE -99999 IN (value, low, high)` is 0, and the three Philadelphia filters from the 2026-12-13 check return `total: 0`.
    - `SELECT dataset_id FROM commons_releases WHERE recorded_by='backfill' AND status='current' AND mapping_sha256 IS NULL` lists only datasets whose refresh failed. A dataset reloaded on the day of its last load with the same content keeps its backfilled release, now described (`mapping_sha256` set, with a note); `SELECT count(*) FROM measures WHERE id NOT IN (SELECT measure_id FROM commons_measure_provenance)` is 0.
    - No orphans: `commons_value_versions` and `commons_measure_provenance` rows name an existing release, archived and current `geo_id`s exist in `geographies`, `observations_incoming` is empty.
    - `/api/data/v1/provenance` for a Philadelphia value, a heat-vulnerability tract with `as_of` before the refresh, and a release history; `/api/data/v1/institutions?county_status=unresolved`; `/api/data/v1/hospital-finances?cms_metric=net-patient-revenue&format=csv`; `/api/data/v1/history`; a hospital profile, desktop and mobile.
    - Coverage: 2022 and 2023 show 85 and 86 inpatient sites with CMS financial values, 95 of 104 sites have financial evidence, the four all-blank cost-report filings read `unavailable`, and Reading 390044 is absent from current evidence but present in the identity audit history.
    - Measure rows read for a value trace, a release history, the finance CSV and the history list.

**Rollback.** Before step 5, restore the bookmark from step 2 (`wrangler d1 time-travel restore valley-desk-data --bookmark …`); the running Worker never read the new tables. After step 5, redeploy the previous Worker version first, then restore the bookmark if data must go back too: the main Worker ignores the new tables but would show the refreshed rows (2010 types, Health of the City subgroups, sample IDs) as plain rows. Keep the nightly job held until the checkout and the database agree.

**API documentation.** The Commons routes are documented by `/api/data/v1/_mapping`, which describes every parameter of `/provenance`, `/institutions`, `/hospital-finances` and `/history` (a test checks them against each handler). The OpenAPI document at `/api/openapi.json` covers `/api/directory` and, since this release, `/api/data/v1/provenance`; the other Commons routes are not in it.

**Compatibility limits.**
- Water samples: `id` is the state's `SAMPLE_SID` without the collector's login (`private_key_part` in the mapping). Links and `id` filters with the state's full ID return nothing. Eleven pairs differ only in the login; one sample of each ends in `~2`, and `reviewed_pairs` ties each member to its ID by the state's record number (`COLLECTION_ID`), so neither takes the other's ID if one is withdrawn. The loader stops, with counts only, if an ID has an unknown form, could belong to two samples, or now stands for another sample: its number differs from the one in the ID (`SIS_ID`) or in `pa-water-quality-sample-records.csv.gz`. Rebuild that file with each reviewed edition, so it covers new samples. The last release then stays up. To settle it, compare the rows in the state's file and correct the mapping. Never move an ID to another sample. Deploy the new `water-sampling` graphic data and reload the dataset together, and update the nightly job's checkout first, or the next nightly run restores the full IDs. An `id` filter with an earlier `OBJECTID` returns nothing; the publisher had already reassigned most of them. Each sample keeps the `OBJECTID` of its release as the attribute "Publisher object ID (reassigned between releases)", never as a link. 47 samples appear in two publisher rows that differ only in `MONITORING_POINT_VALUE` (the monitoring point's name, not loaded) and `OBJECTID`; each loads once, from the row with the lower `OBJECTID` (`repeated_key` in the mapping).
- Health of the City: values that were one row per metric now carry their subgroup in `other` (for example `count_deaths` by cause); the earlier single row was the first subgroup's number and stays readable only through the release history.
- Philadelphia vital statistics: suppressed rows read `value=null, suppressed=1` instead of `-99999`; Health of the City values coded `-99999` without suppression read `value=null, suppressed=0` (not reported); combinations the City repeats with different numbers (natality teen births 2024–2025, undated mortality rows) are not published.
- For Pennsylvania nursing homes, replace the directory coverage filter that included December 1, 2026 with `time_span=Current facility roster`. Read the publisher date from `source_updated` in the Commons. The source page and dataset ID stay the same. The facility `id` is now a whole number (`105502`). The publisher served it as a decimal (`105502.00000000`) until its December 22, 2026 update. `whole_number_key` in the mapping gives both formats one ID, and the change report compares published IDs by the same rule. An `id` filter with the earlier decimal form returns nothing. No other table links to these IDs; staffing and star ratings use the CMS certification number. The state lists eight homes by operating company; `reviewed_names` shows each home's Medicare name with the state's wording in `Name note`, and applies only while the state's wording is the one reviewed.
- Heat-vulnerability and food-retail values use `tract-2010:` and `block-group-2010:` IDs. Links with `tract:` or `block-group:` IDs for those datasets return nothing.

## Using the question picker and coverage explorer

Start at /discover/data with a question and an optional county. Links open the
selected tool with its own county parameter. Medicare cost reports use the
facility county. IRS filings cover whole returns and can have a different mailing
county. The source directory searches dataset titles, identifiers and publishers.

The coverage page at /discover/data?view=coverage and /api/data/v1/coverage use
the same evidence checks. Choose the reporting unit before the question. The
response lists available questions, the selected denominator, county totals,
and evidence or gaps for each entry. Text search and the status filter narrow
the results while keeping the full county denominator in JSON and CSV.
See /api/data/v1/_mapping for filters and export limits.

The Census list in scripts/regional-data/coverage/geography.json supplies the
reference areas. Municipalities can be looked up before municipal estimates are
loaded. The explorer requires no change to the regional mappings or geography
cleanup. No simulation output is used. An empty selection gives no percentage.
A hospital counts once by site even when one filing covers several sites.
