# Hospital workplace injuries and illnesses

One record represents a reporting establishment’s annual OSHA Form 300A submission. The cohort uses the submitter’s NAICS code for general, psychiatric or specialty hospitals (622110, 622210 or 622310). It includes outpatient and administrative establishments classified in those industries. OSHA establishment IDs and CMS provider identifiers have different reporting scopes.

The source files cover calendar years 2016 through 2025. The 2025 file includes submissions received through August 31, 2026. Employer-reported counts include deaths, cases involving days away, transfer or restriction, other recordable cases, and days away or under restriction. The source reports average annual employees and total hours worked. Case disposition counts and injury or illness categories describe overlapping events. Source blanks remain null. Identical projected rows sharing a submission ID collapse to one record.

Each record identifies the county evidence. CMS supplies the county for matching street addresses, cities and states. Census geocoder matches supply the county for matching streets. Postal assignments require a 2020 Census ZIP Code Tabulation Area with land in a single county and a corroborating locality. The reviewed address file resolves two publisher spelling or truncation differences through hospital-specific records. Addresses with insufficient evidence remain outside the projection.

## Refresh and reproduce

Review the releases on the [OSHA ITA downloads page](https://www.osha.gov/itadata). The standard Commons probe received HTTP 403 from this page. The [Data.gov catalog entry](https://catalog.data.gov/dataset/osha-form-300a) pointed to the OSHA page but still described coverage through 2020 during the December 2026 review. Refresh is manual. The empty refresh policy leaves this source out of the nightly checks.

The collector verifies downloads against the SHA-256 values in `releases.json`. It also accepts local copies from the publisher. Save them in a workspace cache using the release key and the original extension, for example `2016.zip` and `2025.csv`. To reproduce the records from those files and the checked-in county assignments, run the following command from the repository root.

```bash
python3 -B scripts/regional-data/waves/hospital-workforce/project.py /workspace/path/to/cache --output /workspace/path/to/records.jsonl
```

To prepare new county evidence, pass `--geography-output /workspace/path/to/county-evidence.csv` instead of `--output`. This requests Census batch address matches using the Current and Census 2020 vintages and reads the pinned CMS and ZCTA files. A new cache obtains fresh Census matches. Review changes in county assignment and source coverage before replacing the checked-in evidence and records.

## Cost report staffing (added December 23, 2026)

`project_s3_staffing.py` adds `cms-hcris-s3-staffing`: Medicare cost report worksheet S-3 for hospitals in the nine counties, from the CMS HCRIS hospital releases for 2022, 2023 and 2024 (225 reports, 77 hospitals). Each record has employees on payroll in full-time equivalents (all lines, and line 14 alone, which is the figure in CMS's cost report public use file; 56 of 56 reports checked match it), interns and residents in full-time equivalents, and total paid hours from Part III. Several reports can exist for one hospital and fiscal year (as submitted, settled, reopened); each is kept with its status. Worksheet S-3 does not report nurses separately, so `nurse_fte` is empty on every record. Run `python3 -I project_s3_staffing.py CACHE_DIR` with the three zips and `pos.csv` in CACHE_DIR.

## Marks, hospital links and coverage

- After projection, run `python3 -B scripts/regional-data/waves/hospital-workforce/mark_reports.py /workspace/path/to/records.jsonl`. The Desk screens filings for missing hours or employees and for an average outside 200–4,000 hours per employee. Use `usable_for_rates` for the reviewed decision and `counts_in_totals` to exclude likely repeats with matching year, hours and injuries. Both flags must pass for a report to contribute to pooled rates. The site history lists years with a report passing both flags at the normalized address.
- The December 26, 2026 review aligns two rate decisions with the December 24 graphic. Only those two records include `passes_hours_screen` for the initial check. On all other records, `usable_for_rates` gives the original screen and the reviewed decision. HUP’s 2024 hours closely track 2023 despite lower reported staff, so the graphic retains the rate with a caution. Rothman’s 2025 hours rose about 101-fold, so the graphic withholds the rate even though the ratio passes. Each decision carries a `rate_review_date` and `rate_note`. The review in `rate-reviews.json` pins the two filings and both comparison filings to the release and reported values. Revisit the review if the source changes.
- The graphic selects a single filing per site and year before applying rate eligibility, preferring reports without a repeat flag, then greater hours and then higher summary ID. Its site list and grouping differ from all regional establishment records. Neither a rate decision nor a hospital link establishes the reliability or scope of a staff total. Employer filings are unchanged.
- `establishment-hospitals.csv` ties each of 313 OSHA establishment numbers to a hospital (by street address, or by hand) or gives the reason it has none; `commons_identity.py` stores them as `osha-establishment` identifiers.
- `hospital-injury-coverage.csv` lists, for each of 113 hospital cards, whether a report was found and, if not, why (public employer, too small, not found, unit of another number).
