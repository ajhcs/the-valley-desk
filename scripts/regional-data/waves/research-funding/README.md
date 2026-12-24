# research-funding

Who pays for research at the region's institutions, as the funders publish it.

| source id | what | rows | period |
|---|---|---|---|
| `nih-reporter-awards-fy2022`, `-fy2023`, `-fy2024`, `nih-reporter-awards` (FY2025), `-fy2026` | every NIH RePORTER project record of 28 reviewed recipient organisations, one partition per fiscal year | 14,300 (2,139 of them subprojects) | FY2022 to FY2026 |
| `nsf-ncses-herd` | total and federally financed R&D spending of 16 universities, NSF HERD Table 6 | 80 | FY2021 to FY2025 |
| `usaspending-assistance-obligations` | federal grants and cooperative agreements by awarding sub-agency, per recipient UEI | 819 | FY2022 to FY2025 |
| `nih-reporter-publication-links` | the 168 project-to-paper links of the first load, now with the PubMed title and date | 168 | |
| `nih-exporter-clinical-study-links` | one project-to-trial link | 1 | |

The wave loader allows 20,000 records per track and 12 MB per file, so awards are split by fiscal year into
`records-<source_id>.jsonl`; everything else is in `records.jsonl`. The full project-to-paper link table
(94,659 links) does not fit a wave and is not loaded here.

## Rebuild

```sh
python3 project.py RAW_DIR OUT_DIR      # RAW_DIR layout is described in project.py's docstring
```

The raw downloads are RePORTER `projects/search` with
`criteria.org_states` PA and NJ for each fiscal year, sorted by `appl_id` and paged to the advertised total
(unsorted paging repeats and skips rows). `usaspending-assistance.json.gz` holds, for each reviewed UEI and year,
the recipient's own record id (`recipient_id` ending `-C`) and the sub-agency totals for that id.

## Matching

A RePORTER organisation is matched by its organisation id (IPF code) and UEI, reviewed one by one in `ORGS` in
`project.py`; the script stops if a listed organisation shows a UEI outside the reviewed set. No match is made
on a name. Penn Medicine has no RePORTER organisation of its own (its work is awarded to the University of
Pennsylvania), and the Perelman School counts with the university, as the names rules say. The Research
Institute of Fox Chase is Temple Health's, not Temple University's. Only the Rutgers Camden organisation is
inside the nine counties: the other Rutgers organisations (New Brunswick, Piscataway, Newark) are not loaded.

## Reading the awards

* `award_amount_usd` is the money for one budget year of the project (RePORTER's Award Amount), not the cost of the project.
* A subproject record (`is_subproject` true) is one component of a multi-project grant. The parent record already
  holds the sum of its components (checked on all PA and NJ projects: in 455 of 575 multi-component grants the parent equals the sum of its components exactly, in 523 it is at least that), so
  `counts_toward_totals` is false for subprojects. Sum only records with `counts_toward_totals` true.
* `contact_pi_name` is the contact principal investigator exactly as RePORTER publishes it.
* The county comes from the directory site whose place equals the recipient's RePORTER city.
* `period_start`/`period_end` are the budget period.

## USAspending

`obligations_usd` is the sum of federal action obligations booked in the federal fiscal year (October to
September) for grants and cooperative agreements; a negative value is a net de-obligation. The NIH row of an
institution overlaps its RePORTER awards (`overlaps_nih_reporter_awards`). PCORI is not a federal agency and is not
in USAspending. FY2026 is left out: USAspending holds about a tenth of a normal year for it and no NIH rows yet.

## Gaps stated

* HERD has no row for CHOP, the research institutes, the hospitals or companies (it surveys colleges and universities),
  or for Salus and the University of the Sciences in these years.
* Penn State's Abington campus is in HERD but has no RePORTER organisation of its own.
