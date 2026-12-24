# Hospital quality reference lookups

- `cms-footnote-crosswalk-2026-11`: CMS's 32-row footnote list (dataset y9us-9xdf): the words for every footnote number printed on a quality figure.
- `cms-irf-footnotes-2026-09`: the eight IRF footnote texts (IRF dictionary Table 10). IRF footnote numbers differ from the general crosswalk.
- `cms-measure-population-2026-11`: for each of the 229 measure ids in the region's quality records, who is counted, in CMS's wording (hospital data dictionary Oct 2026; public reporting guide Nov 2026), whether CMS states the patient group, and whether a national comparison is published. CMS has suppressed the national comparison and intervals for the 30-day death, readmission, excess-days and hip/knee complication measures until July 2027. The text is in `measure-population.json`; where the two documents do not state a group (maternal health) the record says so.

```
python3 -B scripts/regional-data/waves/hospital-quality-reference/project.py CACHE_DIRECTORY   # needs y9us-9xdf.csv
```
