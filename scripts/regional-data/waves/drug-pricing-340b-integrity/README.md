# 340B Medicaid designations and audit results

This wave joins public HRSA Office of Pharmacy Affairs records to the Valley Desk's nine-county OPAIS geography. It uses the 340B ID as filed. Hospitals continue to use the reporting CCN as their Commons subject. The audited 340B ID remains visible for historical records.

| Commons source | Coverage |
| --- | --- |
| `hrsa-340b-medicaid-exclusion` | Eight quarterly Medicaid Exclusion File workbooks from 2025 Q1 through 2026 Q4. One record per regional 340B registration and quarter, with the worksheet row, billed state, NPIs, and Medicaid numbers retained together for each listing. |
| `hrsa-340b-covered-entity-audits` | All 15 annual public covered-entity audit tables, FY2012 through FY2026, screened for regional matches. The annual FY2026 table only includes findings HRSA had finalized by its publication date. Each published audit row appears once, including a row that lists multiple audited IDs. |

The release contains 5,566 registration-quarters for 883 distinct 340B IDs. All nine counties have published listings in each quarter. The eight workbooks contributed 10,922 matched worksheet rows. Of 2,479 published audits across the 15 annual tables, 32 had supported regional links, in seven counties. One audit lists two regional IDs.

HRSA prepares each workbook before its quarter starts, so a workbook can list a registration whose termination takes effect on or before the quarter's first day. `registration_ended_by_quarter_start` marks those rows: the reported termination date is on or before the quarter start, with no later participation start. The release has 115 such rows, including 64 Kennedy IDs and 10 Einstein Montgomery IDs in 2025 Q1, all terminated on January 1, 2025. Listings show them as "Ended by quarter start". Leave them out of counts of registrations active during a quarter unless another record shows a return.

An appearance in the Medicaid Exclusion File describes a **fee-for-service carve-in listing** for the selected quarter and billed jurisdiction. A site may list several combinations of billing state and identifier. An absent row cannot establish a carve-out or a managed-care designation. The start and termination dates in the file describe the site's 340B registration rather than its period in the Medicaid Exclusion File. The quarter dates reflect the workbook selected in OPAIS. [HRSA Medicaid Exclusion File](https://340bopais.hrsa.gov/ReportsMedicaidExclusionFile), [HRSA duplicate discount guidance](https://www.hrsa.gov/opa/program-requirements/medicaid-exclusion)

The quarter join checks each 340B ID against the regional OPAIS projection and corroborates its geography using its site state and ZIP5. New Jersey workbook values with a missing leading zero are padded for comparison and kept as published in the record. The reviewed exceptions have evidence in `reviewed-mef-locations.json`. Older workbook addresses in Philadelphia can resolve to the same county as the current registration. A Phoenixville cancer center row reports `842 Main Street` and `PR`. The exact registration ID and the publisher's matching program, medical office building, and suite corroborate the location at `824 Main Street` in Pennsylvania. The workbook entries remain visible alongside the location evidence.

The audit results join the exact published IDs and the state of the registered entity. Two reviewed historical links use the CMS hospital roster or an independently documented Camden facility address. The original audit ID is preserved. Findings, sanctions, and corrective action statuses are summarized from HRSA's public rows. Historical or later corrective actions, such as a closure date after the audit year, are preserved. A missing regional audit row carries no compliance inference. Contact details from the underlying tables are excluded. [HRSA audit results by fiscal year](https://www.hrsa.gov/opa/program-integrity#Audit-results)

## Reproduce the reviewed projection

Keep publisher files in a review cache outside the repository. The raw files contain national records. `inputs.json` records their names, archived quarter dates and SHA-256 hashes. `coverage.json` reports the national table sizes, number of regional matches by county or audit year, and the location exceptions.

From this directory, use the saved files to rerun the projection:

```sh
python3 -B collect.py CACHE
```

To check determinism or inspect changes, replay to a separate destination:

```sh
python3 -B collect.py CACHE --out REVIEW
cmp records.jsonl REVIEW/records.jsonl
cmp coverage.json REVIEW/coverage.json
```

For a new review, use a fresh cache. The OPAIS report is served by a form rather than a static URL. `PLAYWRIGHT_FROM` identifies a directory containing the Playwright Node dependency. The BuilderBob browser wrapper sets the environment for its installed Chromium.

```sh
PLAYWRIGHT_FROM=/workspace/cache/builderbob/global-tools/npm/lib/node_modules \
  browser-env node fetch-mef.mjs CACHE \
  2025-Q1 2025-Q2 2025-Q3 2025-Q4 2026-Q1 2026-Q2 2026-Q3 2026-Q4
python3 -B fetch-audits.py CACHE
```

After reviewing the publisher changes, update the pinned digests in `inputs.json` and compare regional counts, audited IDs and recorded discrepancies. Submit changed source data for review before loading it. The refresh entries flag both sources for review.
