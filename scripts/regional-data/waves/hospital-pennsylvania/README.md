# Pennsylvania hospital finance and performance (PHC4)

Sources (Pennsylvania Health Care Cost Containment Council, last checked 2026-12-23 against https://www.phc4.org/reports-library/):

- `phc4-hospital-finance-2025`: Financial Analysis Fiscal Year 2025, Volume One (general acute care, released June 2026) and Volume Three (rehabilitation, long-term acute, psychiatric and specialty hospitals, released November 2026). 57 hospital records in the nine counties. Each record's `footnotes` lists the footnote numbers PHC4 printed beside the name; `footnote_texts` holds the printed wording for those numbers, copied from Volume One PDF page 30 and Volume Three PDF page 22 (both lists number the notes 1-14 identically; text is keyed by the record's own volume). `source_missing_code_meanings` holds the printed meaning of NR and NA. FY2025 is the newest finance report PHC4 lists; Volume Two covers ambulatory surgery centers (not hospitals). Earlier years FY2011-FY2024 are published on the same site.
- `phc4-hospital-performance-2024`: Hospital Performance Report 2024 (October 2023 - September 2024 data), 29 hospitals x 17 conditions.
- `phc4-hospital-performance-2025`: Hospital Performance Report 2025 (October 2024 - September 2025 data, released 2026-12-03), 29 hospitals x 17 conditions = 493 records in `records-phc4-hospital-performance-2025.jsonl`. County is the County column of each condition workbook. "St Luke's Grand View" is the 2025 report's name for the hospital listed as "Grand View Health" in the 2024 report and the finance report (PHC4 footnote 11, different name).

## Reproduction

    python -B project.py CACHE --output records.jsonl
    python -B project_hpr2025.py CACHE --output records-phc4-hospital-performance-2025.jsonl

Both need openpyxl 3.1.5 and pypdf in the existing environment, download only the files pinned in `files.json` and `files-hpr2025.json`, and stop on any SHA-256 difference. Replaying the same cache reproduces the records byte for byte.
