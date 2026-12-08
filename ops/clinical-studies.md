# Clinical studies directory

ClinicalTrials.gov is the authority for the study title, type, conditions, NCT identifier, overall status, facility and facility status. All three registered study types and every reported status are in scope. The site shows local facilities, first posted and last updated dates, and a link to the live registry. It leaves eligibility, contact and treatment information in the registry.

Run the collector with a mode-0700 directory and retain the exact response files. It walks the Pennsylvania and New Jersey location indexes through their advertised unique totals and checks that the registry version stays fixed. It matches reported facility and city to the institution reference where available, recognizes Philadelphia, and otherwise requires a single-county Census ZCTA. County conflicts and unsupported locations do not qualify. The first import file contains only the public field projection. [ClinicalTrials.gov API](https://clinicaltrials.gov/data-api/api) · [Census geography](https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html)

The Philadelphia facility label “The Trustees of the University of Pennsylvania” maps to the university. “University of Pennsylvania/Abramson Cancer Center” maps to Penn Medicine. These exact labels apply to Philadelphia sites in the registry. [University Secretary](https://secretary.upenn.edu/trustees-governance/use-university-name) · [Penn Medicine](https://www.pennmedicine.org/specialties/cancer)

Four exact registry labels have a verified campus in a ZIP code shared by multiple counties. Lankenau Institute for Medical Research (LIMR) and Alliance Cancer Specialists, PC, Wynnewood resolve to Montgomery County. Christiana Care Health System-Concord Health Center resolves to Delaware County. St. Luke's University Health Network - Upper Bucks resolves to Bucks County. Each mapping requires its matching city, state and ZIP, and still checks for a county conflict. [Lankenau](https://limr.mainlinehealth.org/about/our-location) · [Alliance Cancer Specialists](https://alliancecancer.com/location/alliance-cancer-specialists-at-main-line/) · [ChristianaCare](https://christianacare.org/us/en/facilities/concord) · [St. Luke's](https://www.slhn.org/locations/stlukes-hospital-upper-bucks-campus)

```sh
python3 scripts/trials/collect.py "$run_dir"
python3 scripts/trials/collect.py "$run_dir" --replay
python3 ops/load-research.py --studies "$run_dir/clinical-studies.jsonl" > "$run_dir/import.sql"
```

Release the reviewed code and projection through CI. Rehearse migration 0047, the same chunked loader used for publications, and the count refresh against isolated D1. Apply 0047 in a scoped migration directory that excludes the pending discovery migrations. Record a production Time Travel bookmark and start with study visibility off. Import the reviewed bytes in numbered chunks, reconcile counts and sample registry links, then deploy the Worker from checked main.

Enable visibility with `UPDATE study_visibility SET enabled=1 WHERE id=1` and run `ops/research-summary.sql` immediately. Check that study search, a county result, a study detail, API, feed, sitemap and MCP agree. Rollback sets the same row to `0` and refreshes counts before restoring an older Worker.

A later collection takes `--previous` to preserve added dates. Run the loader on new and changed rows. Investigate IDs absent from the new projection against their individual registry record before explicitly suppressing a listing. Use `--study-removals` with a JSON array of exact NCT IDs to suppress reviewed removals, refresh the counts, and confirm HTTP 410 and absence from reads.
