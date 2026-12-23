# CMS rehabilitation quality: major-injury falls

The CMS September 23, 2026 inpatient rehabilitation provider release reports the percentage of patients who experienced one or more falls with major injury during their IRF stay (I_013_01_OBS_RATE). The CMS data dictionary describes the measure and its numerator and denominator. The five included provider CCNs were checked against the roster and CMS publisher name and address: Lawrence, Kessler Marlton, Bryn Mawr, Magee and St. Mary. Values remain provider-scoped and describe this measure and reporting period only. Zero is retained as a reported value; missing scores and CMS footnotes remain explicit.

Rebuild from the complete pinned PA, NJ, DE source snapshots in `../work/enhancements-20261220/quality/` relative to the checkout:

```
python3 -B scripts/regional-data/waves/hospital-quality-irf/project.py CACHE_DIRECTORY
```

The source snapshots are verified against hashes and reported row counts before projection. [CMS provider data](https://data.cms.gov/provider-data/dataset/v9e4-nwhh) · [CMS data dictionary](https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/inpatient/IRF_Data_Dictionary.pdf)
