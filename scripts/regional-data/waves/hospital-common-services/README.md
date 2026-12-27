# Hospital common-service rates

For 24 common service codes (emergency and office visits, imaging, basic laboratory tests, two procedures and five MS-DRGs; see `../hospital-prices/common-services.json`) this track gives, for each price file and code, the count and median of the **gross**, **cash** and **negotiated** dollar amounts, with the setting (inpatient, outpatient or both) and, for negotiated amounts, the plan group (commercial_other, medicare, medicaid, unknown, self_pay_supplemental). It also gives the minimum and maximum. Codes only: no CPT, revenue-code or DRG descriptions.

Each record's `edition` is the SHA-256 and update date of the archived original the price-file pipeline pins for that file. Where only a newer file exists it would be a new edition with its own hash and date; today three files (Kensington, Select Specialty Willingboro, Kessler Marlton) have no archived original and no record.

Left out: the 14 files whose terms restrict reuse, and the one file outside the nine counties (CCN 310010). Negotiated amounts reported as a percentage or algorithm are not included; only dollar amounts are.

To reproduce the December edition, run `python3 -B project.py TABLE.json COUNTIES.json` with the archived December common-service table and county map. The script checks the SHA-256 of the final records before writing. The filing hashes alone cannot identify an edition because later plan classifications can move rates between groups.

Use `python3 -B ../../hospital-full-prices/common_services.py TABLE.json --files FILES.json --archive ROOT ...` to prepare a new table under the current rules. Review the changes to group counts, medians and coverage, then assign a new source ID and records file to the approved edition. Keep the December records and digest intact.
