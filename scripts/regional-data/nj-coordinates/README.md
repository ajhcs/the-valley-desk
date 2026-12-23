# Reviewed New Jersey place coordinates

`verified.json` holds site points reviewed against the published Acute-Care Facilities and Naloxone365 address rows for Burlington, Camden, Gloucester and Mercer counties. Each point retains its source, precision and check date.

The Valley Desk derived this data by matching New Jersey Office of Information Technology, Office of GIS (NJOGIS) statewide address points and archived hospital points, plus selected coordinates published by facility and pharmacy operators, to the original place records. NJOGIS attribution and source links appear on each applicable row. [NJOGIS address points](https://www.nj.gov/njgin/edata/addresses/), [NJOGIS geocoding data and terms](https://www.nj.gov/njgin/edata/geocoding/)

The December 20, 2026 review covers 193 of 265 acute-care records and 85 of 111 Naloxone365 records. Listings in the same building can share a point. The coordinate precision field identifies the kind of placement, including shared building addresses and operator-published facility sites.

The normal Commons loader matches the full published identity and address before using a point. Changed addresses, new records and unresolved matches need their own supporting evidence. When you update `verified.json`, update its SHA-256 in both Commons mappings so release provenance identifies the coordinate file used. All publisher rows remain available.
