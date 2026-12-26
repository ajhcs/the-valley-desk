# CDC PLACES county coverage, 2025 edition

[The Valley Desk edition](https://thevalleydesk.org/discover/data/answers/county-coverage/2025) covers five Pennsylvania counties and four New Jersey counties. Both prevalence forms must be available in every county for the same survey year. Read the CDC credit and notice in answer.json before reuse. The original CDC data are public domain. Reformatting does not imply endorsement.

Rebuild offline in this extracted directory with Python 3.12 and SQLite 3.37 or newer. Run with assertions enabled. Each file in raw is a captured public response or its retrieval metadata. The first step verifies SHA-256 hashes and compares reported values and limits against the CDC subset. Later steps use base R, XlsxWriter 3.2.9 and openpyxl 3.1.5, then PyArrow 27 and DuckDB 2.

    python3 -B reconcile.py
    Rscript --vanilla check.R
    python3 -B sheet.py
    python3 -B columnar.py

The independent R check starts with the captured Desk CSV. Workbook checks reopen the saved workbook. DuckDB compares every Parquet field with SQLite. The workbook has no refresh connection. Excel and Google Sheets rendering have not been tested. Check data equality across versions because binary containers may differ. The Desk recorded the source on December 25, 2026. See answer.json for exact timestamps. External links can change.

Run query.sql against places.sqlite or duck.sql in DuckDB from the directory containing places.parquet. Select SLEEP, AgeAdjPrv and county code 42017 to recover 38.6% (95% interval 32.5–44.3) for Bucks in the 2022 survey. DIABETES uses 2023 and has no Bucks estimate in this release. Keep the missing estimate and limits empty. The grid contains 720 combinations, including 350 unavailable cells. Percentage values are already in percent units. Keep FIPS identifiers as text. Never sum prevalence estimates or convert adjusted estimates into counts. The 2025 release cannot establish a local trend.
