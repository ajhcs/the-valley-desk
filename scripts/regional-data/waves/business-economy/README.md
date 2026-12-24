# business-economy

County rows 2015-2025 for BLS QCEW, BEA CAGDP1/CAINC1 and Census BFS. Rebuild: `python3 build_trends.py RAW` (RAW holds qcew/, bea/, bfs/ and manifest.jsonl).
`build_projection.py` is the older 2024-2025 pilot replay and no longer reproduces records.jsonl. `collect_qcew.py` still fetches only 2024-2025;
its refresh needs `YEARS` widened to 2015..newest. State and national comparison rows are in `tables/economy-trends.py`.
BFS: `applications_per_week` is calculated (applications / 52 or 53 weeks). QCEW 2015-2016 use NAICS 2012, 2017-2021 NAICS 2017, 2022+ NAICS 2022.
