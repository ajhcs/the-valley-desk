# business-economy

County rows 2015-2025 for BLS QCEW, BEA CAGDP1/CAINC1 and Census BFS. Rebuild: `python3 build_trends.py RAW` (RAW holds qcew/, bea/, bfs/ and manifest.jsonl).
`build_projection.py` is the older 2024-2025 pilot replay and no longer reproduces records.jsonl. `collect_qcew.py` still fetches only 2024-2025;
its refresh needs `YEARS` widened to 2015..newest. State and national comparison rows are in `tables/economy-trends.py`.
## Business applications

Use the [Census reporting year](https://www.census.gov/econ/bfs/pdf/bfs_county_data_dictionary.pdf#page=2) for each annual count. The county workbook includes statistical noise. For Pennsylvania, New Jersey and the U.S., sum each published weekly count once. These counts are rounded. Keep the sources separate.

Divide by weeks covered and round to two decimal places. [Census combined the last two weeks of 2020](https://www.census.gov/econ/bfs/pdf/previous_announcements.pdf#page=6) under week 52. The 52 observations span 371 days, from December 29, 2019 through January 2, 2021. The average uses 53 weeks. The final 2020 observation cannot establish a separate total for either week. The table builder and comparison share the dates in `bfs-calendar.json`. Check the [weekly intervals](https://www.census.gov/econ/bfs/csv/date_table.csv) against the county calendar before extending the series.

QCEW 2015-2016 use NAICS 2012, 2017-2021 NAICS 2017, 2022+ NAICS 2022.
