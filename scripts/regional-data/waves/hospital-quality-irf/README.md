# CMS rehabilitation hospital quality: every provider measure

The CMS September 23, 2026 inpatient rehabilitation (IRF) provider release lists 65 result rows for each of the five local rehabilitation hospitals (Lawrence, Kessler Marlton, Bryn Mawr, Magee, St. Mary): 15 measure families, each with its numerator, denominator or volume, rate, risk-standardized rate and 95% interval, comparison category and footnote where CMS gives them. This track holds every row (325 records), not only falls with major injury. Record ids keep the `hospital-quality-irf:<ccn>:<measure code>` form, so the five falls records from the earlier load keep their ids.

Measure titles and component meanings come from the CMS IRF QRP Data Dictionary v7.0 (September 2026), Table 9; footnote wording is in `hospital-quality-reference`. Each record's `fields.count` is the figure's patient, stay, episode, day or health-worker count (denominator, volume, MSPB episodes or device/patient days). Categories ("Worse than the National Rate") are kept as `performance_category` with no numeric value. A "Not Available" result is `unavailable`; a reported zero is a value. Encompass Health Rehabilitation Hospital of Concordville (393057) is not in the CMS IRF file at all.

Rebuild from the pinned PA, NJ, DE API snapshots named in `inputs.json` (`CACHE_DIRECTORY` holds the three files):

```
python3 -B scripts/regional-data/waves/hospital-quality-irf/project.py CACHE_DIRECTORY
```

[CMS provider data](https://data.cms.gov/provider-data/dataset/v9e4-nwhh) · [CMS data dictionary](https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/inpatient/IRF_Data_Dictionary.pdf)
