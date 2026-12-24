# CMS long-term care hospital quality: every provider measure

The CMS September 23, 2026 long-term care hospital (LTCH) provider release lists 72 result rows for each of the three local LTCHs (Select Specialty Willingboro, Kindred Philadelphia, Good Shepherd Penn Partners): 17 measure families with their counts, rates, intervals and comparison categories. This track holds all 216 rows. Ids keep the `hospital-quality-ltch:<ccn>:<measure code>` form. Kindred's shared CCN 392027 also covers Kindred Havertown, so those results are for the reporting provider, not one campus.

Only the falls measure (L_012_01) has a title verified in this repository. CMS's LTCH data dictionary was not retrievable (data.cms.gov refused this collector), so other families carry their code in `measure_label` ("CMS LTCH measure L_xxx_xx"). Component wording (numerator, denominator, SIR, interval limits) is the same convention as the IRF dictionary. LTCH footnote wording is not loaded; the general crosswalk is in `hospital-quality-reference`.

```
python3 -B scripts/regional-data/waves/hospital-quality-ltch/project.py CACHE_DIRECTORY
```

[CMS provider data](https://data.cms.gov/provider-data/dataset/fp6g-2gsn)
