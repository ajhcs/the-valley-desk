# Regional data commons

The data commons is one query layer over the values inside the reviewed regional datasets. Readers use it at `/discover/data`, programs at `/api/data/v1` (filters in the style of the NCI Genomic Data Commons, JSON or CSV), and agents through the MCP tools `find_measures`, `query_data` and `query_places`. Values live in their own D1 database, `valley-desk-data` (binding `VALLEY_DATA_DB`, schema in `migrations-data/`), so the commons' size and load stay apart from the directory.

## What loads

Each regional dataset has a reviewed mapping in `scripts/regional-data/commons/<slug>.json`:

- `include`: whether its values may load. Only datasets whose publisher terms allow republication are included.
- `license_basis`: the publisher terms relied on, with their URL. `PENDING` blocks loading.
- `notice`: the publisher's required credit and disclaimer. The API returns it with every value and the explorer shows it.
- `kind`: `observations` (a measure for a geography, period and optional strata, with an interval and suppression flag) or `places` (a site with a name, category, address, county, coordinates and reviewed attributes).
- How the publisher's fields map to measures, geographies, periods and strata. Every geography rolls up to one of the nine counties; rows outside them are dropped.

Owner names, contact people and other fields not listed in a mapping are never loaded.

As of 2026-12-01, 33 datasets are included: CDC (PLACES county, tract and place; COVID-19 deaths; drug poisoning mortality), Census ACS (five tables, counties and tracts), Open Data Pennsylvania (overdose deaths; influenza and RSV), NJ Open Data (licensed facilities; Naloxone365 pharmacies), DVRPC (forecasts; regional health indicators), the PA DOH hospital list, and, by the owner's decision on 2026-12-01, the City of Philadelphia datasets, the PA DEP water datasets (non-commercial use) and County Health Rankings (non-profit use), each with its publisher's notice. NJDEP contaminated sites stay link-only because its agreement requires the full metadata and original coordinate system with any redistribution. The tree-canopy polygons and the two PDF reports have no values to load. `src/data/commons-datasets.ts` mirrors the `include` flags for the Worker; a test keeps them in step.

## Loading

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

## Hospital finances

The CMS 2024 Hospital Provider Cost Report loads six reported dollar measures. A facility ID is `facility:<CMS Certification Number>`. The county field locates the reporting provider. The observation period preserves the reported fiscal start and end dates, and `other` carries the CMS report record number. The release year identifies the file. The fiscal period identifies the report. Blank source fields stay null and signed amounts are preserved. See the [CMS methodology](https://data.cms.gov/resources/hospital-provider-cost-report-methodology).

The IRS Form 990 listing links to the annual index and XML batches. The reviewed examples cover two filing organizations, CHOP and Cooper. Their tax periods and the IRS index year are distinct. Schedule H Part I belongs to the filing EIN. Part V identifies facilities separately. A future Commons filing import should retain the EIN, exact tax period, Object ID, original or amended status, and archive member. Facility and county links should cite independent evidence before assigning geographic context to a filing.
