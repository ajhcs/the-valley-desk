# Clinical studies directory

ClinicalTrials.gov is the authority for the study title, type, conditions, NCT identifier, overall status, facility and facility status. All three registered study types and every reported status are in scope. The site shows local facilities, first posted and last updated dates, and a link to the live registry. Contacts, investigators and phone numbers are never requested. Eligibility text, outcome wording and the full intervention descriptions stay in the registry and are reached by the link; the collector keeps a copy of the eligibility text beside the run for review only.

Run the collector with a mode-0700 directory and retain the exact response files. It walks the Pennsylvania and New Jersey location indexes through their advertised unique totals and checks that the registry version stays fixed. It matches reported facility and city to the institution reference where available, recognizes Philadelphia, and otherwise requires a single-county Census ZCTA. County conflicts and unsupported locations do not qualify. Keep the import files private because they retain the original registry facility text. [ClinicalTrials.gov API](https://clinicaltrials.gov/data-api/api) · [Census geography](https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html)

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

### Public site labels and recruitment

The study and combined directory APIs use the public site label in both `sites[].facility` and `sites[].display_name`. Older responses could include the raw registry text in `facility`. Source files and stored records retain it for review. The flat site export uses the public label too. It omits match evidence when a label is withheld or replaced.

The importer and refresh also withhold contact information, trailing clinician credentials, and unreviewed labels that the collector flags as possible personal names. They also check the text before a credential, role or generational suffix so a clinic name appended to a personal name cannot conceal the match. The rule allows numbered investigator codes, professional corporations and hospitals named after a person. A reviewed organization or an explicit coordinating office can keep its label. These display decisions preserve the original registry text, site classifications, institution credits, counties and statuses. The search index uses the same public labels.

`status` on a study covers the entire registration. Each `sites[].status` belongs to that site alone. A null value means the site status is unknown. For study lists filtered by county, site text or `local_recruiting=1`, `matching_sites` contains the sites meeting those conditions together. `sites` still contains all Delaware Valley sites. An institution filter selects studies and cannot establish that a particular recruiting site belongs to that institution. The flat export calls the two fields `overall_status` and `status`. In both formats `last_updated` dates the registry record and `checked` dates the Desk source check. Neither establishes current local availability. There is no separate site verification date.

A label is hidden because it is a person's name or stands for a clinic nobody named, and for no other reason. Some real places are shaped like a name: Camilla Hall, Heart House, Rehab After Work. A name-shaped label is shown only on proof (`SiteNames.place_evidence`):

- a word that names a service or a building and is no family name (counseling, dental, outpatient, apartments), with at most one other unexplained word beside it, since a full name takes two;
- "The" in front, or a numbered building such as Two Liberty Place;
- an entry in `REVIEWED_PLACES` in `build_site_names.py`, read by hand with its source, and only in the city it was checked for.

How often a label repeats across studies proves nothing: doctors' names repeat as often as clinics' names. A name-shaped label ending in "Site" or "Study" shows as "Site name not published". Anything else stays hidden. Names with a capital inside (O'Brien, McDonald, Smith-Jones), accented names and "Office of" before a name are treated as names.

### Site label refresh

For a privacy correction, apply directory migration `0065` before switching the writer. It invalidates cached responses and outstanding study writes in the transaction that changes a study. Keep readers on the last verified safe projection or withhold affected views until the correction passes. Version 1 alone cannot distinguish an earlier classification from a corrected one.

Before any write, reconcile the [daily runner](daily-directory.md#directory-runner), active imports, pending receipt, refresh progress and directory revision. Keep the writer lock through verification. Retain the bookmark and private recovery evidence. A recount can erase progress needed to finish a committed batch.

The original collector format lacks site classifications. The current loader writes an explicit display label for each legacy site. It uses the collector’s name rules and withholds uncertain person-like labels without assigning an identity. A private `site_labels_version` in the listing JSON marks a completed keyword and label refresh. This field lives in the existing record. Migration `0065` is still required for cache invalidation and the daily writer’s revision check.

Refresh **every stored study**, including those with unchanged registry dates. Daily deltas can skip unchanged listings or hold a large batch. Before the refresh the new Worker withholds unclassified facility names, including real clinics. Its text queries require separate evidence for every term in the title, identifier, topic, conditions, counties or institutions of each unrefreshed study. City and ZIP filters continue to work. Do not treat this interim behavior as the final index.

1. Use a private, consistent SQLite export of the target directory with listings and study details. Retain the prior state for rollback. The command reads the export only. Its output contains raw source labels, must stay private and must have a new filename.

   ```sh
   python3 -B ops/refresh_study_labels.py "$snapshot" --hide-only --emit "$private_dir/study-labels.sql"
   ```

2. Rehearse the SQL on an isolated migrated copy. Each statement updates one listing’s record and keywords together. The existing trigger updates full-text search. A changed record, keyword set or extended detail skips the stale update. No removal or visibility setting changes. The default `--hide-only` preserves existing masks. Reserve `--restore-places` for a separate review of each proposed disclosure. If an oversized row needs the chunked loader, reconcile its collector input with the protected listings first. A raw reimport can undo a mask.
3. Audit a fresh post-import SQLite copy. The command exits nonzero on pending changes. Regenerate a plan from that copy if any optimistic guards skipped changed records.

   ```sh
   python3 -B ops/refresh_study_labels.py "$after" --hide-only
   ```

4. Require zero pending changes, stable study and site counts, unchanged source dates and status fields, and preserved removals. On an isolated writable copy, run `INSERT INTO research_search(research_search,rank) VALUES('integrity-check',1);` to compare the FTS index against stored content. Check a named clinic, a person label and a placeholder in both text and site searches. Then complete the [full directory recount](research-rollout.md#journal-and-study-refresh) before accepting the release.

5. Replay the collector with `--previous` pointing to the current protected listing records. The collector keeps restrictions for matching site labels within each study. Review changed or returning facilities separately. Generate flat exports from that reconciled run and compare the public label, site filter, text search and export. Retire stale copies. Keep the corrected projection, writer protections and cache invalidation through rollback.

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

### Study comparisons

The first unfiltered [study list](/discover/works?kind=study#studies) has three views. The server keeps links for the two recruitment filters in place until the drawing loads. The drawing uses two projections of `research_visible`. Each has a fixed key under the current directory generation. Publication settings, study visibility and removals apply to both. Filters and individual study choices stay in the URL fragment.

- `/api/directory/drawings/studies` returns registrations marked recruiting overall and first posted at least five years before their own source check. The initial selection is fifteen years. Years measure time since first posting. The rust segment measures time since the last registry update when that gap exceeds one calendar year at the source check. The county selection restricts the sites used to answer the local question. If no selected site reports recruiting and any selected site lacks a status, the local answer remains unclear.
- `/api/directory/drawings/studies/cohorts` loads only when a historical comparison opens. Each row in `studies` holds the NCT identifier, first posting date, source check date, indexes into the condition `dictionary`, and the overall status for the early-ending comparison. The final field is null outside that comparison. The early-ending view includes interventional and observational studies posted from 2010 through 2019. The denominator includes terminated, completed, recruiting, enrolling by invitation, active but no longer recruiting and suspended records. If either group still has ongoing or suspended studies, the finished-only view withholds both percentages. The two condition families use the term rules in `drawings/studies/model.js`.
- The conditions view counts each registration once in every matching family under the 79 classification rules in `drawings/studies/conditions.js`. The study totals above the bars include unmatched registrations. The two five-year windows end before the latest source check year. An additional link opens the HIV and AIDS records first posted on August 31, 2001. The date identifies a registry posting batch. It cannot date treatment or enrollment.

Run `test/drawing-studies.test.mjs` and `test/public-directory-opening-reads.test.ts` for the drawing build, cohort rules, visibility changes, and public projections.
