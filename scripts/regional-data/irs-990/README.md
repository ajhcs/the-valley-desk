# IRS Form 990 hospital filings

Reviewed returns of the filing organizations that run, or are the parent of, hospitals in and near the nine counties.

## Files
- `roster.json` one row per filer. `role` is `hospital-operator`, `parent-system` or `university`; `files_outside_region` marks filers whose hospitals are mostly outside the nine counties (national parents, regional networks). Amounts always cover the whole filing organization.
- `filings.json`, `amounts.json`, `measures.json` one row per return, its amounts, and the measure catalogue. `not_reported_lines` and `nothing_reported_lines` list Schedule H lines the filer left blank (`nothing_reported`: the printed subtotal equals the other parts); `replaced_by` names the later return that replaces this one. The loader turns them into `marks` on the observation (`not reported`, `nothing reported`, `short year, N months`, `replaced by a later return`); a blank line stays a null value.
- `reviewed-amounts-digest.json` SHA-256 of the amounts of the 358 returns of the first review. A test proves they never change.
- `return-status.json` filed time (`ReturnTs`), months covered and Schedule H line states for every return.
- `hospital-card-returns.json`, `hospital-card-evidence.json`, `einstein-group-relation.json` for each of the 77 open hospital cards: return loaded, does not file (reason and evidence level), or the return that covers it.
- `filer-hospital-counties.json`, `filer-relations.json` hospital counties per filer (Schedule H Part V), kept apart from the mailing county.
- `pay-derived.json`, `pay-coverage.json`, `ownership-share-status.json`, `filer-scope.json`.
- `unavailable-returns.json`, `scan-checks.json`, `source-check.json`.
- Scripts: `added_returns.py` (find and extract returns not yet held), `derived_tables.py`, `hospital_cards.py`, `pay_rows.py`, `fetch.py`.

## Source checks (2026-12-23)
- The IRS yearly indexes were last modified 2026-12-17. `index_2026.csv` lacks three returns that are in ZIP 2026_TEOS_XML_11D (Inspira, Capital Health, Willingboro, year ended 2025-12-31).
- 335 held returns come from public copies (GivingTuesday and NCCS mirrors of the IRS e-files). 186 of them also exist in the IRS archive and were compared with it: 145 are byte-identical, 41 differ in formatting and build time only, none differs in a value. The other 149 have no IRS original available here (130 from 2011 to 2016, 16 in Deflate64 members, 3 not found). A 20-return sample with all four headline totals is in `source-check.json`.
- The three scanned returns (Kennedy 2018-06, Lourdes 2019-12, Willingboro 2019-12): revenue, expenses, assets and liabilities were read from page 1 of each IRS PDF and match the reviewed cells (`scan-checks.json`).
- 2011 to 2016 yearly indexes and ZIPs are not published by the IRS (404).

## Line descriptions, changes between years, whole-university returns

- `line-descriptions.json`: a plain-language description of each line the finance pages use (shown in "What each line counts").
- `line_changes.py` (`--check` to verify) writes `line-changes.json`: returns whose opening assets differ from the previous closing assets (restated) and returns where charity care plus Medicaid, or total community benefits, moved more than twofold. Each carries the filer's Schedule O reason from `change-explanations.json`, or exactly "Filer gives no reason".
- `filer-scope.json` holds a display name and flag for returns that cover a whole university; `mark_filer_scope.py` copies that text to the `filer_scope` field of pay and bond records of the same filer.

## Scanned expense names

`scan-expenses.json` pairs the printed labels on page 10, Part IX lines 24a–24e with column A dollars. Labels retain printed truncation. The finance drawing joins this supplement by IRS file, filer, period, source and total expenses. It leaves the reviewed amounts and amendment status intact. These 2018 and 2019 forms end line 24 at 24e, “All other expenses”. Only lines 24a–24d carry names chosen by the filer. No allocation across functions is inferred. These additions appear in return details and downloads and do not enter the D1 observations.
