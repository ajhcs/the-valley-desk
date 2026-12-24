# Hospital map positions and hospitals just outside the region

Two sources.

`hospital-map-positions` (19 records): reviewed positions for open hospitals that had no map position. 11 Pennsylvania positions are from the Pennsylvania Department of Health hospital list (PASDA, 2026-12); Ancora, Trenton Psychiatric and Select Specialty Willingboro are from NJ Office of GIS address points; 4 hospitals are from the Census geocoder; Aspen Hills (314023, Pemberton Township) has no position anywhere we could find and stays `unavailable`. Each record says its source, precision and the distance to a second source where there is one. `reviewed-positions.csv` is the table.

`cms-hospitals-near-region` (76 records): active Medicare hospitals in counties touching the 25-mile ring around the nine counties, marked `outside the region` and for distance only: 65 within 25 miles by straight-line distance to the nearest point of the nine counties (Census 2024 county outlines), and 11 with no position found, whose distance is unknown (some may be within 25 miles). Hospital type, ownership and certified beds are from the CMS Provider of Services file, Q3 2026. Maternity service: the Medicare measure (SM_7) is on the Provider Data Catalog, which refused automated requests, so it is `not collected`; for Pennsylvania hospitals the 2025 live births from the state hospital questionnaire are given where the state lists the hospital (`maternity-evidence.csv`). New Jersey, Delaware and Maryland have no maternity data here.

`build_outside_region.py` is the one-off builder (needs shapely, pyshp, pyproj and numpy); `project.py` writes the records from the three CSV files with the standard library alone.
