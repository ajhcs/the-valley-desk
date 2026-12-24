# CMS PPS-exempt cancer hospital quality (Fox Chase)

CMS reports its eleven PPS-exempt cancer hospitals in separate files. The Hospital of the Fox Chase Cancer Center (CCN 390196, Philadelphia 42101) has: the HCAHPS survey (107 rows, 492 completed surveys, 31% response, summary 4 stars), complications and unplanned visits (PCH-36 30-day unplanned readmission 23.1 with a published 19.5-26.6 interval and "No different than the national rate"; PCH-37 prostate surgery complications 48.7 on 34 cases; PCH-30 and PCH-31 suppressed, footnote 4) and patient engagement (PCH-42, goals of care documented, 70 on 105 cases). Each record carries `fields.count`.

The CMS PCH infection file (k653-4ka8) and palliative care file (qoeg-w7ck) were not retrievable by this collector (data.cms.gov returned 403 and no earlier copy exists), so they are not loaded.

```
python3 -B scripts/regional-data/waves/hospital-quality-pch/project.py CACHE_DIRECTORY
```
