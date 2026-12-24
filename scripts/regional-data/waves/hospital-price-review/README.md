# Hospital price file facts (December 2026)

Facts for readers about the hospital price files, read from the hospitals' own files and pages on 2026-12-23. Each source is a separate partition:

- `price-file-review-2026-12`: one record per price file (91): the file date and where the date came from (the hospital's own update date, `last_updated_on` inside the file, or a date in the file name or address; never the day we fetched it), with the county of the hospital.
- `price-gap-reasons-2026-12`: one reason per open hospital without an insurer drug median (32).
- `ledger-download-dates-2026-12`: the 56 standardized downloads with the hospital file's date, the day Hospital Ledger read it, and whether the hospital's file header is newer now.

Internal reviews (the terms question for 14 files, plan-group corrections, high-ratio line review) are not published here: the plan-group corrections are applied in `code-meanings/plan-group-corrections.json`, the rate rule fix in `code-meanings/drug_prices.py`, and the terms question is the owner's decision.

Rebuild: `python3 project.py WORK/price-files/out` (standard library only).
