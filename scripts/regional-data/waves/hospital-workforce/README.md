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
