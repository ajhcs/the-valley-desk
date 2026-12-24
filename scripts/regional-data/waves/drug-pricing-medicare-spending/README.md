# National Medicare drug spending by drug, to the first half of 2026

- **Part B** (one record per billing code, `records-cms-part-b-spending-by-drug.jsonl`): calendar years 2020-2024 from CMS's annual file, 2025 (all four quarters) and January-June 2026 from CMS's quarterly file (released November 19, 2026). `rank_by_2025_spending` ranks codes by 2025 spending (D215: the drug page can rank by 2025 instead of 2024).
- **Part D** (one record per brand and generic name, all manufacturers combined, `records-cms-part-d-spending-by-drug.jsonl`): same periods. Part D spending is gross cost before rebates.
- 2026 covers six months and is marked `partial_year`. A blank count is null: CMS withholds small counts.
- Names are as CMS publishes them (a trailing `*` marks a name CMS shortened or grouped); full names are in the `drug-pricing-drug-names` track.
- **Not here:** Pennsylvania and New Jersey figures. CMS publishes Part B drug spending by drug nationally only. State figures exist for Part D by prescriber geography and for office-billed Part B services (Physician and Other Practitioners by Geography and Service); they are not loaded here.
- Rebuild: `python3 -B project.py RAW` with the four CSV files named in `project.py`.

## State and national geography (December 23, 2026)

`project_geography.py` adds `records-cms-part-d-geography-by-drug.jsonl` (4,504 brand and generic pairs, 2019 to 2024, Pennsylvania, New Jersey and the nation) and `records-cms-part-b-drug-services-by-geography.jsonl` (793 drug billing codes, same years and areas, by place of service). CMS publishes both by state only; there is no county level. The rows come from the data.cms.gov data API (files in WORK/raw/cmsgeo, listed in raw/manifest.jsonl). Suppressed values are null. Service descriptions are not copied.
