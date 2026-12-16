# County population and Medicare denominators

`out/county-population.json` gives each of the nine counties, and the region as a whole, the counts needed to put hospital drug prices in context: how many people live there, how many are 65 or older, how many have Medicare, Medicaid or other public coverage, how many have no insurance, and how many Medicare beneficiaries are in Original Medicare or Medicare Advantage.

Counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania; Burlington, Camden, Gloucester and Mercer in New Jersey.

## Files

| File | Contents |
| --- | --- |
| `sources.json` | The eight pinned downloads: URL, local path, bytes, SHA-256, period, publisher and licence basis |
| `build_population.py` | Checks each raw file's bytes and SHA-256, then writes `out/county-population.json`. `--check` rebuilds in memory and compares |
| `test_population.py` | Tests of the parsing and arithmetic rules and of the published file |
| `out/county-population.json` | One record per county, plus region totals. Every figure names its source id |

Run with `python3 -I build_population.py` (and `--check`). Run the tests from this folder with `python3 -B -m unittest`.

## Sources and licences

| Id | What | Period |
| --- | --- | --- |
| `acs-2024-b01003` | ACS table B01003, total population | 2020–2024 5-year |
| `acs-2024-b01001` | ACS table B01001, sex by age (for 65 and over) | 2020–2024 5-year |
| `acs-2024-b27010` | ACS table B27010, types of coverage by age (for the civilian total and the uninsured). The same table and file as the Commons pin `commons/acs-2024-health-insurance.json`. That pin records no hash and no raw copy was on disk, so the file was downloaded once and hashed here | 2020–2024 5-year |
| `acs-2024-c27006` | ACS table C27006, Medicare coverage by sex by age | 2020–2024 5-year |
| `acs-2024-c27007` | ACS table C27007, Medicaid/means-tested coverage by sex by age | 2020–2024 5-year |
| `acs-2024-b27003` | ACS table B27003, public coverage by sex by age | 2020–2024 5-year |
| `acs-2024-table-shells` | ACS 2024 5-year table shells. The build checks every line it sums against these labels | 2020–2024 5-year |
| `cms-medicare-monthly-enrollment-2026-08` | CMS Medicare Monthly Enrollment, the release running through August 2026 (catalog modified November 24, 2026) | January 2013 to August 2026 |

The ACS files are the Census Bureau's table-based summary files, downloaded without a key. The Census Data API now redirects keyless requests to a "missing key" page, so it was not used. Census data are open data. This product is not endorsed or certified by the Census Bureau. CMS enrollment data are a U.S. government work published on data.cms.gov, with no copyright restriction. CMS hides cells under 11 people as `*`; none of the figures used here is hidden.

## Rules

- **ACS figures** are sums of table lines, listed in each figure's `lines`.
  - Population 65 and over adds the 12 male and female age lines from 65 up in B01001. It counts everyone, including people in nursing homes.
  - Coverage figures count the civilian noninstitutionalized population. With Medicare and with Medicaid add the "with" line of each sex and age group. Public coverage adds the 18 "with public coverage" lines of B27003. Uninsured adds the four "no health insurance coverage" lines of B27010.
  - A person can have more than one type of coverage, so the coverage figures overlap and do not add up to the population.
  - The build stops if the civilian totals of B27010, C27006, C27007 and B27003 differ, or if B27010's age groups do not add up to its total.
- **Margins of error** (`moe_90`) are 90% margins. For a sum, the margin is the square root of the sum of squared margins, rounded half up to a whole person (the Census Bureau's approximation). The code -555555555 means a controlled estimate with no sampling error and counts as 0. Shares carry no margin.
- **Shares** are percentages to one decimal, rounded half up. Coverage shares divide by the civilian noninstitutionalized population. The 65-and-over share divides by the total population.
- **Medicare enrollment** uses the county rows. The latest month is the latest month present for all nine counties (August 2026). The comparison is the same month a year earlier (August 2025). The build stops if Original Medicare plus Medicare Advantage and other plans does not equal the total. `original_medicare_part_b` (Original Medicare beneficiaries with Part B) and `dual_eligible` (Medicare and Medicaid) are included because Part B drug payment applies to Original Medicare. Change is a percentage to two decimals.
- **Region totals** add the nine counties.

## Results

Key figures for the nine-county region:

| Figure | Value |
| --- | --- |
| Total population (ACS 2020–2024) | 5,909,682 |
| Population 65 and over | 1,012,615 (17.1%) |
| Civilian noninstitutionalized population | 5,843,066 |
| With Medicare | 1,055,863 (18.1%) |
| With Medicaid/means-tested coverage | 1,200,491 (20.5%) |
| With any public coverage | 2,076,874 (35.5%) |
| Uninsured | 313,174 ± 5,999 (5.4%) |
| Medicare beneficiaries, August 2026 | 1,210,472 (August 2025: 1,189,974; up 1.72%) |
| Original Medicare, August 2026 | 670,558 |
| Medicare Advantage and other plans, August 2026 | 539,914 (44.6%; August 2025: 44.6%) |
| Original Medicare with Part B, August 2026 | 558,444 |

Philadelphia stands apart: 60.2% of its 266,850 Medicare beneficiaries were in Medicare Advantage in August 2026, against 32.4% in Chester. 34.3% of Philadelphia's civilian population had Medicaid or other means-tested coverage, and 7.1% were uninsured. Mercer had the highest uninsured share (7.9%).

These totals were checked by a second, independent read of the raw files with `awk`.

## Known limits

- ACS figures describe 2020–2024 on average. The Medicare counts describe single months in 2025 and 2026. Do not divide one by the other as if they described the same moment.
- ACS counts fewer people with Medicare (1,055,863) than CMS enrolment (1,210,472). The ACS leaves out people in nursing homes and other institutions, and survey answers undercount Medicare and Medicaid.
- CMS's Medicare Advantage figure is "Medicare Advantage and other health plans". It includes cost plans and other non-Original arrangements.
- Margins of error for summed figures are approximations, and shares have no margins.
- The figures are county-level only. Hospital service areas cross county and state lines.
