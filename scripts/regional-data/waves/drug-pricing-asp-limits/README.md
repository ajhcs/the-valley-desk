# Medicare Part B payment limits by quarter

One record per billing code (HCPCS Level II drug codes and the CPT-coded vaccines and immune globulins that CMS prices with them) holding every quarter of CMS's *Medicare Part B Payment Limit* file from January 2021 to January 2027: the payment limit, dosage, coinsurance percentage, and vaccine and blood limits where printed.

- **Why**: a page showing the latest limit needs the limit in force on each hospital file's own date. The newest file (January 2027) is preliminary and has not started, so every quarter carries `effective_from`, `effective_to` and, for January 2027, `preliminary: true`. `in_force_quarters` lists the quarters that have started.
- **Vaccines and CPT codes** (D081): CMS prints vaccine limits in the same file, so the quarters list is filled for them too. The older loader's `in_effect_quarters` came only from HCPCS Level II lists and was empty for CPT codes.
- **A code that left the list** (for example Q4205) keeps its earlier quarters and its `latest_quarter_listed`.
- **Revisions**: CMS revises quarters after the fact. The record holds the newest copy of each quarter; `file_revised` is in `quarters.json` (date from the file name).
- **Not read**: short descriptions (CPT text), and the "Drugs not payable under Part B" lists.
- Rebuild: `python3 -B project.py RAW` with the CMS zip files from the page named in `sources.json` in RAW.
