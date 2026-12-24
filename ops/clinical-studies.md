# Clinical studies directory

ClinicalTrials.gov is the authority for the study title, type, conditions, NCT identifier, overall status, facility and facility status. All three registered study types and every reported status are in scope. The site shows local facilities, first posted and last updated dates, and a link to the live registry. Contacts, investigators and phone numbers are never requested. Eligibility text, outcome wording and the full intervention descriptions stay in the registry and are reached by the link; the collector keeps a copy of the eligibility text beside the run for review only.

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


## Added study detail (December 2026)

The collector asks the registry for sponsor and sponsor class, collaborators, enrollment count and type, minimum and maximum age, sex, healthy volunteers, eligibility text, interventions (type and name), primary outcomes, start, primary completion and completion dates, why stopped, study design, whether results are posted, and the registry's standard condition headings (`ConditionMeshTerm`, `ConditionAncestorTerm`). The total number of sites and countries comes from the full location list the registry returns with each study.

One run writes four files beside `clinical-studies.jsonl`:

- `clinical-studies.jsonl`: the original shape, which `ops/load-research.py` accepts unchanged. Its `institutions` now also carry the directory institutions found by the site-name rules below, and cities and counties follow the repairs below.
- `clinical-studies-extended.jsonl`: the same rows with every added field, and per site a `kind`, `display_name`, `flags`, `institution_ids`, `match` and `city_published`.
- `clinical-studies-eligibility.jsonl`: id and eligibility text (email addresses and phone numbers cut out).
- `clinical-site-review.jsonl`: site texts a person should decide. Nothing in it is applied.

`python3 scripts/trials/export_tables.py "$run_dir" "$out_dir"` writes `study-sites`, `study-institution-counties` and `condition-names` tables from the extended file.

### Site rules (`trial_sites.py`, `site_names.json`)

`site_names.json` is built from the names system by `build_site_names.py NAMES UNRESOLVED OUT`; edit the builder, not the output. A site text names an institution only on literal text evidence: an exact spelling the names system holds for study sites (`exact`), a label verified against a campus address (`reviewed`), a whole institution name found between word boundaries with no other organisation words left over (`phrase`), or the same after one abbreviation or one-word misspelling is repaired (`variant`, kept with both texts). A text that names an institution and something else is `doubtful` and listed for review. Each site carries its own institution ids and county, so a county page credits an institution only where a site is. Trials count under the names system's trial roll-up (`trial_credit`): a site named for Penn or Temple counts as the health system, Abington as Jefferson Health.

A site is a `placeholder` (a drug maker's investigational or research site, a numeric code, the sponsor's own name), an `office` (a research group's coordinating office) or a `person` (a Dr. or MD name, or a name on the reviewed list). Pages show "Site name not published" and "Site not named" for the first and last.

Cities: a trailing state and ZIP code is cut, and a misspelling is replaced by the spelling the registry uses at least 20 times for the same place. A city that is a known place in another county than its ZIP code's is a conflict. The site name decides if it can (a facility label known in the reference); otherwise the site is dropped and written to the review file. In a Philadelphia ZIP code, a city that is no Philadelphia neighbourhood in the registry's own rows is replaced by the ZIP code's usual city when the site name says Philadelphia. Exact repeats of the same name, city and ZIP code in one study are kept once. Blank ZIP codes stay blank.

### Topic by rule (`trial_detail.topic`, rule `mesh-v1`)

A study gets one of the site's nine topics from its standard condition headings, never from the title: imaging for a diagnostic study with an imaging test; rehabilitation for a rehabilitation heading or intervention; public health for screening, health-services research, vaccine, education or behavioural prevention, or a public-health heading; neuroscience for nervous-system or mental-disorder headings (not neoplasms, at most four headings); disease research for basic science or an observational study with no treatment; biomedical for basic science in healthy volunteers; otherwise clinical care. A study with no heading has no topic. Rows carry `topic_assigned_by: "rule mesh-v1"` and `topic_basis`.

### Flags

`stale_recruiting` is true for a recruiting, not-yet-recruiting or enrolling-by-invitation study whose last update is more than 12 months before the registry's data date. `lead_regional` names the institution when the lead sponsor's name matches one by the same rules.

## Storage of the added detail (migration 0063)

`ops/study_records.py` checks both row shapes and splits an extended row. Unknown keys fail the load.

- Listing record (`research_listings.record`): the original fields plus `sponsor`, `enrollment`, `sites_total`, `countries_total`, `topic`, and a site's `kind` and `display_name` when they differ from the default.
- `research_study_details(id, record)`: ages, sex, healthy volunteers, interventions, design, dates, why stopped, results posted, collaborators, standard headings, first three primary outcome names, lead institution, stale flag, topic rule.
- `research_study_places(study_id, county, institution)`: one row per institution and county that share a site. An institution and county together filter on it for studies that have rows.
- Not loaded: eligibility text, contacts, investigators, heading ancestors, topic basis, match evidence.

The nightly job reads `clinical-studies-extended.jsonl` when it exists and migration 0063 is applied, otherwise `clinical-studies.jsonl`. When more than 2,000 study rows change in one run it holds the study update, writes `study_hold` to the receipt and loads nothing for studies until the run is started with `--allow-study-update`.
