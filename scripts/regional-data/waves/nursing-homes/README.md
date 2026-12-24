# Nursing homes in the nine counties

Medicare-certified nursing homes in Bucks, Chester, Delaware, Montgomery and Philadelphia counties in Pennsylvania and Burlington, Camden, Gloucester and Mercer counties in New Jersey. One record per facility, 241 facilities, taken from CMS files at data.cms.gov: the Payroll Based Journal daily nurse staffing file for April to June 2026, the Form 671 facility characteristics (2026 Q3), the skilled nursing facility enrollment and owner files (November 2026) and the skilled nursing facility cost reports (2022 to 2024, for beds).

Run `python3 project.py CACHE_DIR` with the seven CMS files named in the script header in `CACHE_DIR`. `geocodes.csv` holds the Census geocoder results; a position is kept only when the geocoder's county agrees with the staffing file's county.

What is not here: Care Compare star ratings, inspection results and penalties. Those files sit on the Provider Data Catalog, which refused automated requests. Ratings are recorded as "not collected" on every record.

Staffing is hours paid per resident per day over the 91 days of the quarter, summed over days and divided by the summed daily census. Beds come from the latest cost report for the facility (the date is on the record); 7 facilities have none. 14 facilities appear in the staffing file but not in the Medicare skilled nursing facility enrollment file (no owners and no address, so no position).
