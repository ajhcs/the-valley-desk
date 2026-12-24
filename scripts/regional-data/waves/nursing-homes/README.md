# Nursing homes in the nine counties

Medicare-certified nursing homes in Bucks, Chester, Delaware, Montgomery and Philadelphia counties in Pennsylvania and Burlington, Camden, Gloucester and Mercer counties in New Jersey. One record per facility, 241 facilities, taken from CMS files at data.cms.gov: the Payroll Based Journal daily nurse staffing file for April to June 2026, the Form 671 facility characteristics (2026 Q3), the skilled nursing facility enrollment and owner files (November 2026), the skilled nursing facility cost reports (2022 to 2024, for beds) and the Provider Information file (November 2026, for star ratings).

Run `python3 project.py CACHE_DIR` with the eight CMS files named in the script header in `CACHE_DIR`. `geocodes.csv` holds the Census geocoder results; a position is kept only when the geocoder's county agrees with the staffing file's county.

`star_ratings` holds the overall, health inspection, staffing and quality measure ratings from [Provider Information](https://data.cms.gov/provider-data/dataset/4pq5-n9py) (processing date November 1, 2026), joined on the CMS Certification Number. All 241 homes are in that file. 240 have an overall rating. A rating CMS left blank is null and keeps the CMS footnote and reason: Trenton Gardens (315324) has no ratings because it is a special focus facility, and Fairview Rehab and Care Center (395782) has no quality measure rating because CMS could not validate its data.

A footnote can also sit beside a rating. With one star, footnotes 20 (quality measures) and 23 to 25 (staffing) mean CMS lowered the rating instead of scoring the measures. Those ratings carry `lowered_by_cms`: quality measures at 395277 and 395282, staffing at 395753. A one-star staffing or quality measure rating also takes a star off the overall rating, to a minimum of one. Code meanings come from the [CMS data dictionary](https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/nursing_home/NH_Data_Dictionary.pdf) and the [Technical Users' Guide](https://www.cms.gov/medicare/provider-enrollment-and-certification/certificationandcomplianc/downloads/usersguide.pdf) (September 2026).

CMS ranks health inspections within each state, so those stars do not compare a Pennsylvania home with a New Jersey one.

What is not here: inspection results, penalties, and the separate long-stay and short-stay quality ratings. CMS publishes them in the same catalog.

Staffing is hours paid per resident per day over the 91 days of the quarter, summed over days and divided by the summed daily census. Beds come from the latest cost report for the facility (the date is on the record); 7 facilities have none. 14 facilities appear in the staffing file but not in the Medicare skilled nursing facility enrollment file (no owners and no address, so no position).
