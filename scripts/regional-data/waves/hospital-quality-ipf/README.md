# CMS inpatient psychiatric facility quality

CMS's November 12, 2026 IPF facility release reports quality measures for Medicare-certified inpatient psychiatric facilities and psychiatric units. The reporting subject is the CMS provider, not necessarily a physical campus. Records preserve CMS's value, denominator and footnote and each measure's own period. Missing and suppressed values remain unavailable; a reported zero is a value. Measures describe distinct populations and periods and do not establish overall hospital quality.

The projection includes facilities already associated with a reviewed roster CCN. Eleven formerly quality-only gaps were checked against the CMS name and address: Aspen Hills, Hampton, Northbrook, Haven West Chester, Brooke Glen, Horsham, Belmont, Fairmount, Friends, Haven Philadelphia and Malvern. The state and federal names have minor abbreviations or legal-name differences. Shared CCNs remain provider-scoped. Other associations derive from the existing reviewed roster and have not been separately verified by this review.

To replay, retain complete PA, NJ and DE API snapshots named in `inputs.json` and run:

```
python3 -B scripts/regional-data/waves/hospital-quality-ipf/project.py CACHE_DIRECTORY
```

The snapshot hashes and source counts are checked before writing. Snapshot acquisition and candidate review are in `../work/enhancements-20261220/quality/` relative to the checkout. The underlying CMS dataset and dictionary: https://data.cms.gov/provider-data/dataset/q9vs-r7wp. Source rows are embedded in each observation for denominator, footnote, confidence interval and date provenance.

[CMS footnotes](https://data.cms.gov/provider-data/topics/hospitals/about-data) distinguish too few cases to publish (1, suppressed), unavailable results for the period (5), and no qualifying cases (7). The last two remain unavailable. [CMS measure descriptions](https://data.cms.gov/provider-data/topics/hospitals/psychiatric-unit-services) explain restraint and seclusion hours per 1,000 patient care hours. The paired treatment columns distinguish care offered or provided from care provided. The original descriptions remain in each source row.
