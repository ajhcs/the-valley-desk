# Medicare Advantage plans and enrollment in the nine counties

Source files: the CMS Monthly Enrollment by Contract/Plan/State/County (CPSC) files for December 2024, December 2025, June 2026 and December 2026, and the CMS 2027 plan crosswalk. Run `python3 project.py CACHE_DIR` (see `releases.json` for file names and URLs).

Scope: every plan CMS lists in a nine-county county in the December 2026 file, except stand-alone prescription drug plans. Individual-market plans have one record per plan, county and month. Employer-group plans have one record per plan and month, with the county table inside the record. CMS prints `*` for 10 or fewer members; those cells are recorded as suppressed with no number.

The 2027 crosswalk says what became of each plan number: ended, continues under the same number, or continues under a different number. It does not list new 2027 plans or service areas. January 2027 enrollment is not published yet; December 2026 is the newest month.
