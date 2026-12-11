# 340B Drug Pricing Program participation

HRSA's 340B Office of Pharmacy Affairs Information System (OPAIS) lists every hospital, health center and grantee registered to buy outpatient drugs at 340B ceiling prices, each registered child site, and each contract pharmacy that dispenses 340B drugs on an entity's behalf. These records come from the **Covered Entity Daily Export (JSON)** that OPAIS published on December 10, 2026. The file's latest record edit is dated December 9, 2026. The file is pinned by SHA-256 in `inputs.json`.

| Source | Records |
| --- | --- |
| `hrsa-340b-hospitals` | 820 registrations (649 participating; 28 parent hospitals and their child sites under 28 CCNs) and 1,750 contracts (984 active, 750 ended, 16 not yet started) with 615 pharmacies |
| `hrsa-340b-other-entities` | 445 registrations (292 participating) for health centers, look-alikes, Ryan White, STD, TB, family planning and hemophilia grantees, and 2,812 contracts (1,501 active, 1,273 ended, 38 not yet started) with 747 pharmacies |

Each source holds two record types:

- **`340b-registration`**: one record for each 340B ID, whether it is a parent entity or a child site, and whether it is participating, terminated, or due to start later. The period runs from the most recent participation start date to the termination date. A record that re-registered after a termination keeps that termination date in its fields, with no period end. Hospitals use `facility:<CCN>` as their subject, so they line up with CMS quality, cost report and oversight records. Other entities use `hrsa-340b:<340B ID>`, or the parent's ID when OPAIS gives one. Non-hospital sites in this export carry no parent ID, so each is its own subject.
- **`340b-contract-pharmacy`**: one record for each OPAIS contract ID, including ended contracts. HRSA keeps ended contracts in the export, so contract history can be reconstructed. `contract_status` is `active`, `ended` or `future` as of the export date. The pharmacy county is filled in only where the county evidence places the pharmacy inside the nine counties.

**Not included:** HRSA also publishes each entity's authorizing official, primary contact, telephone numbers and free-text comments, and each pharmacy's telephone number. These are not projected. Shipping addresses are counted but not copied. The export has no ceiling prices, purchase volumes, savings or Medicaid carve-in status, so none appear here.

## Region and county evidence

OPAIS has no county field. `county-evidence.csv` places each street address:

1. **Census street address (Current_Current):** a Census Geocoder batch match. The match must be exact, or the matched ZIP code must equal the reported one.
2. **ZIP code inside one county (2020 ZCTA land area):** the reported ZIP code's 2020 ZCTA has land in only one county.
3. **Unresolved:** neither rule applies. Entities at these addresses are left out.

A covered entity is regional when its own street address resolves to one of the nine counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania, and Burlington, Camden, Gloucester and Mercer in New Jersey. A regional child site of a parent outside the region, such as a Nemours or ChristianaCare site, is included under the parent's CCN. Contract pharmacies anywhere in the country are kept when the entity is regional. Contracts between entities outside the region and pharmacies inside it are not included yet.

The December 10 projection used 1,307 candidate addresses in Pennsylvania and New Jersey: 674 Census street matches, 521 single-county ZIP codes, 5 reviewed decisions in `reviewed-addresses.csv`, and 107 unresolved. Most unresolved addresses are outside the region. Five entity addresses that may be regional stay out until someone reviews them:

| 340B ID | Entity | Reported address |
| --- | --- | --- |
| DSH390035 | St. Luke's Quakertown Hospital | 3000 St Luke's Drive, Quakertown 18951 |
| RRC390231-22 | Abington Memorial Hospital | 1010 Horsham Rd, North Wales 19454 |
| PED393303-19 | The Children's Hospital of Philadelphia | 819 Baltimore Pike, Glen Mills 19342 |
| DSH390027CU | Temple University Hospital | Oaks Medical Building, Phoenixville 19460 |
| STD19373 | Community Education Center (terminated) | 500 Cheyney Road, Thornton 19373 |

To place one, add its exact reported address to `reviewed-addresses.csv` with the county and the evidence, then rerun `--geography`.

## Refreshing

OPAIS has no stable download URL. The Reports page streams the file when the button is pressed, so `fetch-opais.mjs` presses it in headless Chromium.

```sh
python3 collect.py /workspace/tmp/builderbob/tvd-340b-opais --fetch            # inspect the new export
python3 collect.py /workspace/tmp/builderbob/tvd-340b-opais --fetch --accept   # pin it in inputs.json
python3 collect.py /workspace/tmp/builderbob/tvd-340b-opais --geography        # rebuild county-evidence.csv
python3 collect.py /workspace/tmp/builderbob/tvd-340b-opais                    # rebuild records.jsonl
```

The cache directory keeps the pinned export and the Census ZCTA relationship file. Each new export changes the source revision. Before a new projection is committed and loaded, review its county evidence, and look into any large drop in registrations or contracts. The refresh policy (`refresh.json`, review mode, every 7 days) only flags the source for review. It does not collect.

## Reuse

HRSA built OPAIS to publish this registry. The daily reports are offered to public users who need bulk extracts (see the [Daily Reports help page](https://340bopais.hrsa.gov/help/Reports/DailyReports.htm)). The data are registration records that covered entities submit and HRSA maintains. Credit HRSA's Office of Pharmacy Affairs. HRSA's current website copyright page could not be retrieved automatically when this source was reviewed; check it before republishing beyond the Commons.
