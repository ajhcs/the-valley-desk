# CMS long-term care hospital quality: major-injury falls

CMS's September 23, 2026 long-term care hospital provider release reports the percentage of patients with one or more falls with major injury during their LTCH stay (L_012_01_OBS_RATE). CMS's dictionary describes the measure and its numerator and denominator. The three provider CCNs were checked against the roster and CMS names and addresses: Select Willingboro, Kindred Philadelphia and Good Shepherd Penn Partners. Pennsylvania's documented shared CCN also associates Kindred Havertown; the measure remains for the shared reporting provider and does not establish a campus-specific rate. Reported zero is a value; missing scores and footnotes remain explicit. The Good Shepherd LTCH is the reporting provider at this address; the measure is not a rehabilitation-unit rate.

Rebuild using the complete pinned PA, NJ and DE snapshots in `../work/enhancements-20261220/quality/` relative to the checkout:

```
python3 -B scripts/regional-data/waves/hospital-quality-ltch/project.py CACHE_DIRECTORY
```

The source snapshots are verified against hashes and reported row counts before projection. [CMS provider data](https://data.cms.gov/provider-data/dataset/fp6g-2gsn) · [CMS data dictionary](https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/long_term_care_hospital/LTCH_Data_Dictionary.pdf)
