# Hospital reporting coverage

The unit of the matrix is one roster entry and one reporting domain. The roster carries the state directory or supplemental publisher evidence, physical address, county, operational status and inclusion in the current inpatient denominator. Historical hospitals, programs and outpatient campuses have separate entries. County totals count each included physical site once.

Each match carries the source and subject IDs, reporting scope, source record URL and locator, and the evidence for the site association. A provider can report for several sites. An organization, establishment, property or bond issue can relate to a hospital without reporting the individual hospital’s finances, injuries, consumption or credit rating. When multiple sites share a provider identifier, documents joined on that identifier retain provider scope. A named campus can have a separate documented relationship.

A matched cell has at least one reported value or assessment. A lookup-only cell has a publisher lookup or a record with no reportable value. A CMS cost report counts as financial evidence only when at least one of its amounts is reported; zero and negative amounts count, and a filing whose amounts are all blank stays linked as a record without a value. A provider with several reports in one source has a value when any of them does. A site with an expressly documented program exclusion is marked not applicable. An unlinked source subject remains in the unmatched list. The price domain specifies indexed machine-readable files, selected billing-code prices, normalized price extracts and file-only lookups separately. The source record and its reporting period govern interpretation of a value.

When CMS publishes the same cost reports in the finance wave and the primary numeric series, the checklist uses the primary series once. Each report must agree on its edition, report number, provider, county and source URL. The two series must agree on whether the provider has any reported amounts in that county. Both series remain available through the Commons.

For quality measures, a provider with reported values links to a reportable measure in the group. Workplace injury counts use establishment injury records. The workforce track also carries payroll staffing and paid hours, which do not establish injury coverage or patient care staffing.

For an IRS Schedule H association, the evidence link goes to the archive of the return naming the hospital. This link documents a relationship for that filing period. The separate financial record may cover a different year. The figures apply to the filing organization, which can report for several sites or an entire university. For bonds, the filer and issuer can differ.

Run from the checkout root with Python 3.11 or later. The default build and checks use only checked-in source projections.

```sh
python3 -B scripts/regional-data/hospital-coverage/build.py
python3 -B scripts/regional-data/hospital-coverage/build.py --check
python3 -B -m unittest discover -s scripts/regional-data/hospital-coverage -p 'test_coverage.py'
```

To rebuild individual inputs:

- Run `roster/collect.py --cache CACHE` from this directory using the verified state registry, CMS enrollment and supplemental crosswalk inputs. The roster producer documents its fetch and source snapshot options in `--help`.
- Run `python3 -B project_inputs.py baseline [COST_REPORT_2024.csv|-] [UNPLANNED_HOSPITAL_VISITS.csv]` here to reconstruct the compact hospital lists for the existing numeric datasets. Without the cost-report file (or with `-`) the cost-report rows come from the kept CMS source lines (`../waves/hospital-utilization/cost-report-rows.json`); the tests rebuild them that way, and from the CMS files when `TVD_CMS_COST_REPORTS` names their folder. Without the second file the checked-in readmissions rows are kept. The producer checks the publisher hashes and original dataset filters. Cost-report rows are placed by the Commons county rule (`../waves/hospital-utilization/cost_report_county.py`) and carry their CMS report numbers. A report in the 2024 location supplement that the primary edition already carries is counted once, under the primary edition, whose locator names the supplement record.
- Run `python3 -B project_inputs.py prices PUBLIC_CATALOG.json` here with the released complete price catalog. It checks the public factual-price projection and preserves file-level publication status, numeric coverage, and the release tag.
- Run `python3 -B ../waves/hospital-quality-linked/project.py CACHE` here for CMS quality rows whose reporting address is outside the region. CACHE holds the pinned raw CMS inputs enumerated by both quality waves. The site's source-backed CCN associates the reporting provider with its local campus. The linked rows retain the original reporting county in the fields and leave regional observation FIPS empty.
- Rebuild the relevant reviewed wave and its source-specific linkage file when a publisher revises a source. Each JSON line under `links/` requires `site_id`, `source_id`, `subject_id`, `scope`, `evidence_url` and `source_locator`. Unknown sites or subjects stop the matrix build.

## Review the remaining inpatient gaps

Save the [public site export](https://thevalleydesk.org/api/data/v1/hospital-coverage?format=csv&layout=sites) before and after a release. Run `python3 -B gaps.py after.csv remaining.csv --previous before.csv > changes.json` here. The queue lists sites missing one category first. The comparison reports added or removed sites separately and keeps each category's prior and current status. A withdrawn source must also disappear from this public export.

The four-category check requires at least one matched record in each of prices, quality, finance and capacity. The count includes a verified payer rate for a specific service, a dated safety measure, a financial report at its stated scope or the capacity of a named unit. Check scopes and dates on the individual hospital page before comparing sites. Use the separate full-file criterion for hospital price transparency coverage.

Build new reviewed records with the [hospital evidence importer](../waves/hospital-evidence/README.md). Retain the publisher artifact and checksum, cross-check the exact facility or reporting unit, and document any differences from the site roster. Record publisher-only lookups, disclosures that have been held and unconfirmed matches separately. The source refresh list requests review when an edition changes. Rebuild the matrix and compare public exports after each approved update.
