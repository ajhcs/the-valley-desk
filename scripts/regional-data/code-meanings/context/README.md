# Context around the drug prices

These folders hold public sources that place the drug-price ratios in `../drugs/` in context: who lives in the region, what illness it carries, what Medicare spends, what hospitals' drugs cost them, who pays, what patients owe and how the hospitals perform. Eight agents built them in parallel on December 15–16, 2026. An independent audit then rebuilt each folder, re-derived at least three key figures from the raw files with its own code, and checked for stray writes. Its fixes are applied below.

Each folder has its own `sources.json`, a `build_<name>.py` with a `--check` mode, `test_<name>.py` and a README with rules and limits. Downloads sit in the private folder `/workspace/build/builderbob/tvd-code-meanings-20261215/raw/context/<name>/`. Published outputs total about 5.6 MB.

| Folder | What it adds | Headline |
| --- | --- | --- |
| `hospital_prices` | The seven price files the first archive lacked, archived privately; their bytes match the Commons hashes | All 75 files now feed Phases 1 and 2. Virtua's URLs are withheld, as the Commons withholds them |
| `population` | ACS 2020–2024 county population, 65+, coverage; CMS Medicare enrollment, August 2025 and 2026 | 5.91 million people; 1.21 million Medicare beneficiaries, 44.6% in Medicare Advantage (Philadelphia 60.2%) |
| `disease` | U.S. Cancer Statistics county incidence and mortality; CDC PLACES; FDA-label indications for the 113 drugs | 167,766 new cancers (2019–2023). Cancer drugs are 43.2% of the drug set's spending |
| `geovar` | Medicare Geographic Variation 2014–2024 and carrier drug payments by state | No public county Part B drug series exists after 2013. The treatments proxy rose 118% in the region |
| `hcris` | Drug cost-to-charge ratios from cost reports, and an estimated cost relative to Medicare's payment | Median drug CCR 0.229 across 42 in-region hospitals. The estimate's median of hospital medians is 1.00 |
| `enrollment` | Medicare Advantage by parent and plan type; PA HealthChoices and NJ FamilyCare; a map from payer names in the ratios to these groups | 67% of negotiated rows map to a payer with public enrollment; 28% have none (administrators, single employers) |
| `patient_cost` | Medicare coinsurance per drug, unit and quarter; Medicare Advantage Part B drug cost-sharing and out-of-pocket limits | 135 of 136 individual MA plans charge 0–20%. Median in-network out-of-pocket limit $7,100 |
| `quality` | Star ratings, OP-35 chemotherapy ED visits and admissions, cancer-hospital measures | 73 of 75 files map to a CCN; 49 carry a star rating; median 3 stars |
| `hospital_status` | Current CMS name, hospital type, Medicare status and overall rating for every hospital in the nine counties | 77 open hospitals (46 acute or cancer), 6 transplant programs; ratings for every rated open hospital, VA included |
| `program_340b` | The 340B status of the hospital behind each of the 75 price files, from the OPAIS registrations of its CCN in the committed 340B waves (no download) | 29 files participating, 3 ended (Kennedy), 1 not yet started (Chestnut Hill), 40 none, 1 outside the region (Princeton), 1 unmapped (Devereux) |

## Rules shared across folders

- **Region**: nine counties. Pennsylvania: Bucks, Chester, Delaware, Montgomery and Philadelphia. New Jersey: Burlington, Camden, Gloucester and Mercer.
- **Price file to hospital**: one mapping, `hcris/ccn-crosswalk.json`, reviewed by name and address. `quality` adds it to the coverage matrix's sites. Out-of-region hospitals reached through a price file (Penn Medicine Princeton) are kept but left out of regional summaries.
- **Rights**: published files carry aggregates only, never raw price rows, CPT descriptors or the URLs of publishers the Commons marks lookup-only.

## Applied audit fixes

- `hcris`: the regional summary is now limited to in-region hospitals, and a part-year report is flagged `short_period`.
- `quality`: uses the shared CCN mapping, so Princeton gets its rating and the Temple campus files their parent's.
- `population`: a controlled ACS estimate's margin is `null` (not applicable) rather than 0.
- `geovar`: the README explains how CMS's drug flag for skin substitutes distorts the carrier "drug" trend.
- `enrollment`:
  - Totals rows are no longer listed as carriers.
  - Plans named as administrators count as having no public enrollment.
- `hospital_prices`: Virtua URLs are withheld.
- All folders: the `retrieved` dates now record the day each download actually finished.

## What still cannot be had from public sources

- Drug volume by hospital: hospital outpatient claims by HCPCS code need a CMS data agreement.
- 340B ceiling prices: confidential by statute.
- Commercial large-group and self-funded enrollment by carrier.
- Marketplace drug cost-sharing: Pennie and GetCoveredNJ data sit behind a SERFF user agreement. That agreement was not accepted on your behalf.
- A county Part B drug series after 2013.
- Payer-side Transparency in Coverage files for the region: mostly not openly reachable, found earlier.
- Two smaller blocks:
  - NCI State Cancer Profiles county exports: disallowed by robots.txt. U.S. Cancer Statistics files were used instead.
  - The 2007–2013 Geographic Variation drug file: no download is listed.

## Rebuild

From each folder (`RAW` is `/workspace/build/builderbob/tvd-code-meanings-20261215/raw`):

```sh
python3 -I build_population.py --check
python3 -I build_disease.py RAW --check
python3 -I build_geovar.py --check
python3 -I build_hcris.py RAW --check
/workspace/cache/builderbob/medsci-runtime/20261111/pdf/bin/python -I -B build_enrollment.py --check   # needs PyMuPDF
python3 -I build_patient_cost.py RAW --check
python3 -I build_quality.py --check
python3 -I build_hospital_prices.py --raw RAW --archive /workspace/build/builderbob/tvd-code-meanings-20261215/prices-extra/hospital-prices/v1 --check
python3 -B build_program_340b.py --check    # reads only committed files, through ops/unified_hospitals.py and ops/unified_340b.py
python3 -B -m unittest test_<name>
```

`hcris`, `enrollment` and `program_340b` read `../drugs/hospital-drug-ratios.jsonl`, so rebuild them after Phase 2 changes (`hcris` pins the ratio file's hash in its `sources.json`). Rebuild `program_340b` after a 340B wave refresh or a change to the file-to-CCN links.
