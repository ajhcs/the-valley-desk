# Hospital history

Three sources, rebuilt by `project.py` from `inputs/`:

- `hospital-system-statements`: a sentence, quoted exactly, in which a named page says which system runs a hospital. A start or end date is kept only when the page states it.
- `hospital-closures`: the date each Medicare number ended (Provider of Services file, Q3 2026) and, where a page says so, what happened and when. Rows without a quote say only what Medicare says.
- `hospital-births-by-year`: births from the state tables for that same year, or Medicare's labor-and-delivery question for 2025. A hospital missing from a table has no number, not zero. Years with no table are left out.

`check_quotes.py PAGES_DIR` confirms that every quote is in the saved page, character for character.
