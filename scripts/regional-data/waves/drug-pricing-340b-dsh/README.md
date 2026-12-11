# Medicare cost-report DSH percentages

This wave joins CMS Form 2552-10 HCRIS reports to the reviewed nine-county hospital roster by exact CMS Certification Number (CCN). Each CMS report has one row, even where several campuses share a reporting provider. The county reflects the supported roster link. Dates, report status codes, and the fiscal intermediary's receipt date remain as published. CMS releases the highest available status for each report, so the public archive can carry a settled or reopened version. [CMS cost-report release notes](https://www.cms.gov/data-research/statistics-trends-and-reports/cost-reports/hospital-2552-2010-form)

The projection uses Worksheet E, Part A, column 1. Line 30 is the Medicare SSI day share, line 31 the Medicaid day share, line 32 the DSH patient percentage, and line 33 the allowable DSH adjustment percentage. Values are in percentage points. Missing cells remain null and published zeros remain zero. The [coverage receipt](coverage.json) reports availability for each line and lists roster CCNs without a matching report. The December 11, 2026 capture contains 253 reports for 77 CCNs across all nine counties, including 123 reports with line 33. The FY2025 archive is partial. The FY2026 archive has no reports for this roster in the captured release. [CMS electronic reporting specifications](https://www.cms.gov/regulations-and-guidance/guidance/transmittals/downloads/r6p240s.pdf#page=15)

HRSA generally uses line 33 from the latest filed cost report for the applicable hospital category. Its DSH category requires a percentage greater than 11.75%. Sole community hospitals and rural referral centers have an 8% threshold, and other categories have separate requirements. A public cost report gives evidence about the percentage test. Ownership, purchasing rules, registration, and the version available at the relevant date also matter. A blank cell leaves the percentage unknown. [HRSA hospital registration instructions](https://www.hrsa.gov/opa/registration/hospital-registration-instructions)

Kennedy's public line 33 falls from 11.80% for the year ended June 2023 to 10.76% for the year ended June 2024. The public report lists receipt on December 20, 2024, consistent with OPAIS's January 2025 termination reason. Einstein Montgomery's year ended June 2024 report gives 11.76%, with receipt in April 2025. The public extract leaves the report version used for the January decision unverified. Lower Bucks shows 15.96% for its report ended December 2024 and lacks a participating CCN in the December 10, 2026 OPAIS projection. [CMS fiscal-year archives](https://www.cms.gov/data-research/statistics-trends-and-reports/cost-reports/cost-reports-fiscal-year), [OPAIS daily export](https://340bopais.hrsa.gov/Reports/)

## Replay

Download the pinned archives named in [inputs.json](inputs.json) into a workspace cache. The collector checks each SHA-256 and streams the report and numeric members. Run from the repository root.

```sh
python3 -B scripts/regional-data/waves/drug-pricing-340b-dsh/collect.py CACHE --check
python3 -B ops/commons_wave_data.py RUN_DIR/records drug-pricing-340b-dsh:cms-hcris-hospital-dsh
```
