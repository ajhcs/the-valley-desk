# Publisher dates and reuse terms

`commons-dataset-dates.json` holds, for 49 Commons datasets read on 2026-12-23: the publisher's date, the page
that states it, the reuse terms, the page that states those, and a note on what each date means.

A date is always the publisher's own, never the day we loaded the data. Where a publisher states no date or
terms the value is empty and the note names the page that was read. A date a page was edited or reviewed is
not a release date. Datasets read live take their date from the publisher's portal at each load, so the date
here is only the one seen on 2026-12-23.

The dates go into `publisher_release_date` in `../commons/<dataset>.json`, and the terms into `license` in
`../seed.json`.
