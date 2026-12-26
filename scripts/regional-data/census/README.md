# Census data (lane `census`)

Everything here is built from public Census Bureau bulk files on www2.census.gov (no API key; the Census API itself
now redirects keyless requests to a key page, so it is not used) and the City of Philadelphia's public boundary layers.

| Step | Script |
|---|---|
| Download and keep the region's rows | `../tables/census_acs_fetch.py RAW_DIR all` (steps `geo tb5 tb1 seq5 seq1 geo2020`) |
| One reviewed table per dataset | `../tables/acs-*.py RAW_DIR [OUT]` (share `census_acs_lib.py`, `census_acs_build.py`) |
| Tract to town and neighborhood lookup | `../tables/census-tract-lookup.py RAW_DIR` → `census-tract-lookup.csv.gz` (values) and `census-tract-lookup-wide.csv.gz` (one row per tract, with `display_name`) |
| Philadelphia tract overlap (needs shapely, pyshp, pyproj, run once) | `census_philadelphia_tract_areas.py RAW_DIR census-philadelphia-tract-areas.csv` |

`RAW_DIR/manifest.jsonl` holds URL, retrieval time, bytes and SHA-256 for every download. National table files are
streamed and only the region's rows are kept (the file itself is not kept); small files are kept whole.

## Sources by period
- 2020-2024 five-year, 2021-2024 one-year: table-based summary files, `summary_file/<year>/table-based-SF/data/{5YR,1YR}Data/acsdt{5y,1y}<year>-<table>.dat`.
- 2015-2019 five-year, 2019 one-year: sequence-based summary files, `summary_file/2019/data/5_year_seq_by_state/...` and `1_year_seq_by_state/...` for Pennsylvania, New Jersey and the United States, with `ACS_{5,1}yr_Seq_Table_Number_Lookup.txt` to find each table's cells. 2015-2019 tracts are 2010 tracts (geo_type `tract-2010`).
- 2020-2024 labels, universes and units: `ACS20245YR_Table_Shells.txt`. The 2019 one-year and 2015–2019 five-year tables keep lines matching the 2024 label plus B08301 line 010. Its five components are unchanged and exclude taxis in both releases. The 2019 line 016 stays separate and is omitted here. The Census Bureau added ride-hailing to that question in 2024. See the [ACS definitions, page 109](https://www2.census.gov/programs-surveys/acs/tech_docs/subject_definitions/2024_ACSSubjectDefinitions.pdf#page=109) and [comparison guidance](https://www.census.gov/programs-surveys/acs/guidance/comparing-acs-data/2024.html).
- Tract/town lookup: 2020 block assignment files (`baf2020`), 2020 redistricting block counts (`pa2020.pl.zip`, `nj2020.pl.zip`), Census 2020 Gazetteer (one name), TIGER/Line 2020 tracts, City of Philadelphia `Planning_Districts` and `neighborhoods` layers.

## Rules
- Estimate and 90% margin are stored as `value`, `low` = estimate - margin, `high` = estimate + margin. They are **never clipped at zero** (D279); many small counts have a negative `low`. Displays must stop counts at zero and say so.
- Census codes: -666666666 and -222222222 in the estimate (too few sample cases) become `suppressed`; -999999999 and -888888888 become `missing`; -333333333 (median in an open-ended interval) becomes `missing` with mark `open-ended`; a margin of -555555555 (controlled estimate) leaves `low` and `high` empty. Nothing is replaced by zero.
- A place with a blank row for a table (one-year files list places not tabulated for that table) gets no rows.
- `unit` names what is counted: people, households, workers, renter households; medians are dollars or years. The `universe` key in each `commons/acs-*.json` gives, for each table, its title, the Census Bureau's universe line ("who is counted") and the unit. The first line of every table is labelled `Total: <universe>`.
- Age bands differ by table (Census Bureau definitions): health insurance (B27010) under 19, 19-34, 35-64, 65 and over; disability (B18101) under 18, 18-64, 65 and over; poverty (B17001) under 5, 5, 6-11, 12-14, 15, 16-17, 18-24, 25-34, 35-44, 45-54, 55-64, 65-74, 75 and over. Labels print the bands; "children" and "adults" mean different ages in different tables.
- Poverty ages 18-24 include college students living off campus (the Census Bureau counts them by their own income). `acs-school-enrollment` (B14006) gives poverty by school enrollment, and B17001 lines for ages 25 and over are in `acs-2024-poverty`.
- Row-limit choices: `acs-language` uses the collapsed table C16001 (B16001 has 119 lines); `acs-poverty-by-race` keeps total, below poverty and at or above poverty for the nine race and ethnicity groups at tract level (all 59 lines would be 962,000 rows) and `acs-poverty-by-race-age` keeps all 59 lines for counties, states and the nation.
- One-year files: counties, states, the nation and the few large towns the Census Bureau tabulates (7 in 2019 to 2023, 6 in 2024). No 2020 one-year file exists in the regular series.
- Tract lookup: shares of a tract's 2020 population and land area in each town come from blocks (one block of 21 people in tract 34007611400 lies in Pine Valley borough, which the ACS frame does not list; it is named from the Census Gazetteer and is not one of the 351 towns). Residents for the flags are the ACS civilian noninstitutionalized population (B27010 line 1), as the issue directs; the 2020 Census count, which includes group quarters, is given beside it.
