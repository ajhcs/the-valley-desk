# Full drug names and ingredient keys for billing codes

One record per Medicare Part B billing code that CMS links to a National Drug Code in any quarterly NDC-HCPCS crosswalk (ASP, AWP, OPPS, COVID-19, PrEP and NOC files, 2021 to January 2027): the full brand and generic names, the ingredient list, and one **ingredient key** that is the same for the brand, its generics and its biosimilars.

- Names come from the FDA NDC Directory (openFDA, CC0), reached through the crosswalk's NDCs. They are never cut at 30 characters (the Medicare spending file's limit, D190).
- `display_name` carries no billing code (D306). A code shared by two brands (J0897: Prolia and Xgeva) lists up to three.
- `ingredient_key`: lower-case active moiety with salt words removed from the end (`cefazolin sodium` becomes `cefazolin`) and the four-letter biosimilar suffix removed (`bevacizumab-awwb` becomes `bevacizumab`; the suffix is kept in `biologic_suffixes`). Combination products join their moieties with ` + `.
- `product_kind`: `brand`, `generic` (ANDA only), `biosimilar-or-suffixed-biologic`, `unbranded-or-mixed`, or `unknown` when no NDC matched.
- J2426 reads Invega Sustenna (the old file attached Invega Hafyera, D303).
- Codes with no matching NDC (vaccines CMS lists without NDCs, skin substitutes, some old products) keep CMS's crosswalk name and a generic name from the HCPCS Level II descriptor where there is one; `name_basis` says which. CPT descriptors are never read.
- Rebuild: `python3 -B project.py RAW` (RAW/asp = CMS zips, RAW/fda = openFDA NDC zip and the January 2027 HCPCS file).
