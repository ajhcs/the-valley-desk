# Disease context for the Phase 2 drugs

This folder adds disease context to the 50 Part B drugs in `../../drugs/drug-set.json`. It answers two questions:

- How much of each relevant disease does each of the nine counties have?
- Which conditions is each drug labelled to treat?

The answers are in two files in `out/`:

| File | Contents |
| --- | --- |
| `county-burden.json` | Cancer incidence and mortality for all sites and 19 sites, by county, with PA, NJ and U.S. reference rates and a nine-county total. CDC PLACES adult prevalence for 15 measures. |
| `drug-conditions.json` | For each drug: the FDA label set ids that were read, its condition categories with the matched phrases, and links from each category to cancer sites and PLACES measures. Also spending by condition group. |

## Sources

All sources are listed in `sources.json`, with URL, bytes and SHA-256. Raw files are kept privately under `RAW/context/disease/`.

| Source | What is used | Licence |
| --- | --- | --- |
| U.S. Cancer Statistics public-use ASCII file, CDC and NCI (`USCS-1999-2023-ASCII.zip`) | County incidence for 2019–2023 and mortality for 2020–2024, all races, age-adjusted, with 95% limits, counts and person-years. The same file supplies the state (`BYAREA`) and U.S. (`BYSITE`) rows. | CDC public domain, with attribution and no-endorsement notice |
| CDC PLACES county data, 2024 release (`fu4u-a9bh`) and 2025 release (`swc5-untb`) | Adult prevalence, age-adjusted and crude. These reuse the Commons pins `commons/cdc-fu4u-a9bh.json` and `commons/cdc-swc5-untb.json`. Those pins keep no local snapshot, so their query was run again. | CDC public domain |
| CDC PLACES county data, 2023 release (`h3ej-a9ec`) | Chronic kidney disease (`KIDNEY`) and cervical screening. Neither appears in the newer releases. | CDC public domain |
| FDA labels (SPL) from NLM DailyMed, 47 set ids | The Indications and Usage section only | FDA labeling for public use; openFDA republishes it as CC0. Only category ids and short matched phrases are published. |

**State Cancer Profiles was not used.** The task named NCI State Cancer Profiles, but its `robots.txt` (fetched 2026-12-15) disallows `/incidencerates/` and `/deathrates/`. Those are the only paths that serve its CSV exports. The U.S. Cancer Statistics file is the federal source behind the same registry counts (NPCR and SEER incidence, NCHS deaths). It is a plain public download.

## Rules

**Cancer**
- Rates are age-adjusted per 100,000, as published.
- `~` means fewer than 16 cases and is published as `suppressed: fewer_than_16`. Other suppression codes are named in the file.
- `vs_state` and `vs_us` compare a county's 95% limits with the reference rate:
  - `above`: the lower limit is above the reference.
  - `below`: the upper limit is below it.
  - `similar`: otherwise.
- The nine-county `region` row sums counts and person-years and gives a crude rate. It is not age-adjusted. It is null if any county is suppressed.

**PLACES**
- Every value from all three releases is kept, each with its release and BRFSS year.
- `latest` points to the value from the most recent survey year. On a tie, the newer release wins.
- For a like-for-like comparison across counties, use rows from one release. Pennsylvania has only five measures in the 2025 release.

**Drug conditions**
- Each billing code maps to one or more innovator labels, pinned by set id in `disease_spec.py`. Repackagers, BOTOX Cosmetic and subcutaneous co-formulations that bill under other codes are left out.
- Each label's Indications and Usage section is matched against fixed, case-insensitive phrase patterns, one list per category. The patterns are published in the output.
- "Limitations of Use" sentences are removed first.
- A cancer named only as the setting of a bone-protection use goes under `supportive_categories`, not `categories`. Examples are Prolia for men on androgen deprivation for prostate cancer, and Xgeva for skeletal events in myeloma.
- The six skin-substitute Q-codes have no FDA drug label. They are categorised as `chronic_wounds`.
- No CPT, AMA or AHA text is used.

## Rebuild

```sh
python3 -I -B fetch_disease.py RAW          # downloads and rewrites sources.json (the USCS zip is reused if present)
python3 -I -B build_disease.py RAW
python3 -I -B build_disease.py RAW --check  # byte-for-byte comparison
python3 -B -m unittest test_disease
```

Labels and PLACES queries return whatever is current. A fresh fetch can therefore change hashes. The build refuses any file whose bytes or SHA-256 differ from `sources.json`.

## Results (built 2026-12-15)

**Cancer, 2019–2023 incidence and 2020–2024 mortality**
- The nine counties had 167,766 new cancers and 54,205 cancer deaths.
- The crude rates are 569.4 and 183.4 per 100,000 person-years.
- All-sites incidence is above the state rate in Burlington (506.0), Camden (518.5) and Gloucester (532.2); New Jersey's rate is 483.0. It is below Pennsylvania's rate (458.3) in Philadelphia (435.1), Chester, Delaware and Montgomery.
- All-sites mortality is highest in Gloucester (159.5) and Philadelphia (158.5). Pennsylvania's rate is 149.6, New Jersey's 127.2 and the U.S. rate 143.3.
- Lung cancer incidence is above the state rate in Philadelphia (59.9), Gloucester (63.3), Camden and Burlington.
- Melanoma incidence runs from 7.7 in Philadelphia to 29.3 in Gloucester.
- Nine county cells are suppressed: Hodgkin lymphoma deaths in eight counties and cervical cancer deaths in Gloucester.

**PLACES, latest year, age-adjusted**
- Philadelphia has the highest prevalence on every chronic measure shown:
  - diabetes 14.4%
  - COPD 8.0%
  - arthritis 27.3%
  - current smoking 18.6%
  - vision disability 7.6%
  - chronic kidney disease 3.3% (BRFSS 2021)
- Chronic kidney disease is 2.4–2.8% in the other eight counties.

**Drugs**
- Of the 50 drugs, 44 map to 47 labels, all with categories. The other six are skin substitutes.
- Shares of the set's $41.5 billion in 2024 Part B spending, by condition group:
  - cancer: 15 drugs, 44.5%. This includes J0897 denosumab through Xgeva's bone-complication indications.
  - blood disorders: 7 drugs, 13.4%
  - eye: 4 drugs, 12.9%
  - neurology: 9 drugs, 11.0%
  - chronic wounds (skin substitutes): 6 codes, 11.1%
  - rheumatology: 7 drugs, 8.0%
  - vaccines and other infection: 6 drugs, 7.6%

  A drug can fall in several groups, so the shares overlap.
- Keytruda alone spans 17 cancer categories.

The key figures above were checked by a second read of the raw files with `awk` and `jq`. That read is independent of the parser.

## Known limits

- **Cancer data.** The cancer rates are for all ages and all races, while the drug set is Medicare Part B. No age-65+ or Medicare-only county series is included.
- **PLACES estimates.** They are model-based, for adults. Years differ between releases.
- **No PLACES data for several conditions.** PLACES has no measure for osteoporosis, macular degeneration, inflammatory bowel disease, multiple sclerosis, myasthenia gravis, immune deficiency or wounds. `VISION` (vision disability) and `DIABETES` are only proxies.
- **No county vaccination coverage.** None is included for the COVID-19, influenza and pneumococcal vaccines.
- **Labels, not use.** Categories come from what the label says, not from off-label use or how often each indication is used. A drug with many indications counts fully in each group.
- **Phrase matching.** It was reviewed for all 47 labels on 2026-12-15. A new label version may add indications that no pattern covers. Rerun the build and review `evidence` after a refresh.
- **Code mappings.** J0897 reads both Prolia and Xgeva. J1561 reads both Gamunex-C and Gammaked. J1745 reads Remicade and Janssen's unbranded infliximab. Spending is not split between the products.
