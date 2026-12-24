# MS-DRG relative weights by version

One record per MS-DRG code with CMS IPPS Table 5 for versions 32 to 44 (FY 2015 to FY 2027): title, MDC, type, relative weight (10% cap applied where CMS prints it, and the weight before the cap), geometric and arithmetic mean length of stay, and the post-acute and special-pay flags.

- A weight is a relative number (1.0 is the average Medicare stay), not a price. Every version lists its fiscal year and the dates it applies (October 1 to September 30).
- **Null weights (D284):** codes 998 (principal diagnosis invalid) and 999 (ungroupable) have no weight in any version. CMS prints nothing or a dot; the record holds `null`, never 0.
- **Retired (D191):** `retired` is true when the code is not in the newest version (v44, FY 2027). 70 codes are retired within v32 to v44. 57 more codes that hospitals still post were retired before v32 and have no record here: CMS's older Table 5 files for FY 2008 to FY 2014 were not found at a predictable address.
- Where CMS published a correction-notice sheet, it replaces the final-rule sheet (`sheets-used.json`); CMS pays on the corrected weights. The v42 to v44 weights match the lab's code-meaning weights in all 2,310 cases checked.
- Rebuild: `python3 -B project.py RAW` with the ten-plus `vNN.zip` files (needs openpyxl).
