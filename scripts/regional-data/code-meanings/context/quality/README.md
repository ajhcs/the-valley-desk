# Hospital quality context

`out/hospital-quality.json` puts CMS Care Compare quality figures next to the 75 indexed hospital price files in `../../price-files.json`. The join key is the CMS Certification Number (CCN). It adds context to the Phase 2 drug-price ratios. It does not adjust or explain them.

## What it holds

- **Overall star rating** (1–5) for every hospital CMS rates, with the CMS footnote when there is no rating.
- **OP-35**: admissions (`OP_35_ADM`) and ED visits (`OP_35_ED`) within 30 days for patients receiving outpatient chemotherapy, calendar 2024. Each is a risk-standardized rate per 100 patients, where lower is better. Each hospital has its interval, patient count and CMS comparison with the national rate. The national rate and the national, Pennsylvania and New Jersey counts of hospitals better, no different and worse are included.
- **PPS-exempt cancer hospital measures** for Fox Chase Cancer Center (CCN 390196), the region's only PCH:
  - PCH-30/31 (chemotherapy admissions and ED visits);
  - PCH-36 (readmissions) and PCH-37;
  - end-of-life care, PCH-32 to PCH-35;
  - PCH-42 (patient engagement);
  - infection SIRs and staff vaccination;
  - patient-survey star ratings.
  National rates are included where CMS publishes them.
- **`price_files`**: one row per price-file id with its roster sites and CCNs. Scope is `facility` when the CCN is the site's own reporting facility. It is `provider` when the site only shares the CCN, as Temple's Jeanes, Episcopal and Women & Families campuses share 390027. Provider-scope figures describe the whole CCN, not the campus.
- `summary`, `benchmarks` and the text of every CMS footnote used.

## Sources and licences

The CMS Provider Data Catalog release of November 12, 2026 was downloaded on December 15, 2026. It is a U.S. Government work with no restriction on reuse. Every file is pinned with its size and sha256 in `sources.json`. Raw files are in `/workspace/build/builderbob/tvd-code-meanings-20261215/raw/context/quality/`.

| Dataset | ID | Use |
| --- | --- | --- |
| Hospital General Information | xubh-q36u | Star rating, type, ownership. Same URL and sha256 as the Commons pin `commons/cms-hospital-overall-stars-2026-11.json` |
| Unplanned Hospital Visits – Hospital / National / State | 632h-zaca, cvcs-xecj, 4gkm-5ypv | OP-35. The hospital file matches the Commons readmissions pin, which keeps only READM rows |
| PCH Complications and Unplanned Visits – Hospital / National | z8ax-x9j1, jfnd-nl7s | PCH-30, 31, 36, 37 |
| PCH Palliative Care – Hospital / National | qoeg-w7ck, qigt-w5cx | PCH-32 to 35 |
| PCH Patient Engagement – Hospital / National | 1su6-zfft, 4dyz-5kt1 | PCH-42 |
| PCH Safety and HAI – Hospital | k653-4ka8 | Infection SIRs, staff vaccination, PCH-43 |
| PCH HCAHPS – Hospital | iy27-wz37 | Patient-survey star ratings only |
| Footnote Crosswalk | y9us-9xdf | Footnote text |

The file-to-CCN join reads the checked-in `hospital-coverage/matrix.json` and `hospital-coverage/roster/identities.jsonl`. The output records their sha256 values.

## Rules

- `build_quality.py` checks every raw file's size and sha256 before reading it.
- Only six-digit CCNs are joined. Subunit identifiers such as `39T111` and `31S032A` are listed as `other_identifiers` and are never converted to a parent CCN.
- "Not Available", "Not Applicable" and blank become `null`, with a `status`. Any other non-numeric text stops the build. Footnotes are split on commas.
- Every star rating is cross-checked against the Commons projection of the same pin (`waves/hospital-quality*/records.jsonl`). A mismatch stops the build.
- Medians count each CCN once and are unweighted. Rates are risk-standardized, so they are not pooled into a regional rate.
- The output is deterministic: keys and rows are sorted and there are no timestamps. `--check` compares a fresh build with `out/`.

```sh
python3 -I build_quality.py            # write out/
python3 -I build_quality.py --check    # compare
python3 -B -m unittest test_quality    # 14 tests
```

## Results

- 69 of the 75 price files map to a CCN, for 56 distinct CCNs. 50 of those CCNs are in Hospital General Information.
- **Star ratings:** 45 files have a CCN with a star rating. The 36 rated CCNs split as 4 five-star, 8 four-star, 12 three-star and 12 two-star, with a median of 3. None has one star. All 50 ratings match the Commons.
- **Unrated hospitals:** 14 CCNs have no rating. 8 are psychiatric or children's hospitals outside the rating programs (footnote 19). 4 report too few measures (footnote 16): Rothman, Physicians Care, Wills Eye and Eagleville. Fox Chase and ChristianaCare West Grove have no result for this period (footnote 5).
- **OP-35:** 29 files have a CCN with an OP-35 rate. 21 CCNs report a rate. The national rates are 10.7 admissions and 5.4 ED visits per 100 patients.
  - Admissions: median 10.5 (range 8.9–14.8). Three hospitals are worse than the national rate: Penn Presbyterian 14.8, Jefferson Northeast 14.1 and Cooper 13.2. 18 are no different, and 14 have too few cases.
  - ED visits: median 5.0 (range 3.6–6.0). HUP (3.6) and Temple University Hospital (4.3) are better than the national rate. 19 are no different.
- **Fox Chase (PCH), compared with the national rate:**
  - PCH-30/31: CMS suppressed both for July 2024 to June 2025 (footnote 4). The national rate is also "Not Available".
  - Chemotherapy in the last 14 days of life: 11.2% (national 4.7%).
  - ICU admission in the last 30 days of life: 45.9% (34.4%).
  - Not admitted to hospice: 35.9% (36.5%).
  - Hospice for less than 3 days: 33.0% (25.8%).
  - Readmissions (PCH-36): 23.1%, no different from the national rate of 22.1%.
  - Goals-of-care documentation (PCH-42): 70% (73%).
  - Patient-survey summary star rating: 4.
  - CAUTI SIR: 2.505.

All key figures were recounted from the raw CSVs by a separate read (gawk and plain `csv`) and match.

## Known limits

- Six files have no CCN: Inspira Woodbury (`31S032A`), Princeton House (`31S010`), Moss-Magee Elkins Park (`39T142A`), Temple's Northeastern and Fox Chase outpatient campuses, and Devereux.
- Six CCNs are rehabilitation or long-term care hospitals: Lawrence, Bryn Mawr Rehab, Moss-Magee, St. Mary Rehab, Kindred and Philadelphia Post-Acute. They are not in Hospital General Information. Their own Care Compare datasets are not pulled here.
- OP-35 is a 2024 measure, and the star rating is a November 2026 snapshot. The price files are mostly dated 2026.
- OP-35 counts chemotherapy patients only. It says nothing about other infused drugs such as infliximab or IVIG, and nothing about price.
- 10 files join only at provider scope, so their figures belong to a wider CCN:
  - Temple 390027: Jeanes, Episcopal, and Women & Families.
  - Jefferson Northeast 390115: Frankford and Bucks.
  - Jefferson's NJ CCN 310086: two Kennedy files.
  - Virtua 310022: Marlton.
  - Thomas Jefferson 390174: Methodist.
  - Kindred 392027: Havertown.
- Rothman's four files are one facility, 390322.
- `JEFFERSON STRATFORD HOSPITAL` is the CMS name for 310086. The price files call it Kennedy University Hospital.
