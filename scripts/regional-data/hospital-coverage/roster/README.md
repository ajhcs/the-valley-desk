# Nine-county hospital site roster

The December 2, 2026 review covers Bucks, Chester, Delaware, Montgomery and Philadelphia counties in Pennsylvania and Burlington, Camden, Gloucester and Mercer counties in New Jersey. The denominator counts each named inpatient hospital or independently documented inpatient hospital campus. Each site retains the county of its physical address. Several sites can share a reporting provider, billing file or street address.

| Source scope | Current inpatient sites |
| --- | ---: |
| Pennsylvania DOH hospital directory | 59 |
| New Jersey DOH hospital license listings | 21 |
| Federal VA medical centers | 2 |
| New Jersey state psychiatric hospitals | 3 |
| Additional hospital-operated inpatient campuses | 19 |
| Total | 104 |

Bucks has 10 current inpatient sites, Chester 9, Delaware 5, Montgomery 18, Philadelphia 36, Burlington 9, Camden 7, Gloucester 3 and Mercer 7. The state directories are systematic. Supplemental campus review uses named sources from the hospitals, state agencies, CMS and the VA. A previously undocumented inpatient site can enter the roster on the same evidentiary basis.

The roster also retains nine documented former hospitals, nine historical Medicare hospital providers with a terminated certification, ten transplant programs and two outpatient price-file sites. Historical additions reconcile the source records in this release. The former certification field describes the reporting provider. Current services elsewhere or under another entity at the same address can have a separate row. A state program’s status applies to that program.

## Files

- `sites.jsonl` holds site identity, publisher name, address, county, facility type, status, denominator flag and source evidence. State directory keys retain the publisher’s exact FACID. Supplementary keys beginning with `campus-`, `historical-`, `program-`, `outpatient-` or `state-` are local identifiers. A null state facility ID indicates no independently verified state directory identifier for that site.
- `identities.jsonl` records each crosswalk relationship, namespace, exact identifier, source URL and locator. The scope of a provider-quality measure or a price file stays with its source. Multi-campus CCNs, enrollment suffixes and distinct-part unit codes are preserved.
- `reviewed-cms.csv` names the selected CMS POS or PECOS provider, enrollment and campus address. `reviewed-wave.csv` identifies the selected regional reporting subject. `reviewed-additional.jsonl` records links supported by state-published accreditation letters and building records. `supplemental.jsonl` supplies sourced hospital campuses, federal/state sites, historical providers and separately identified non-inpatient price-file locations. Location labels alone cannot generate a crosswalk. The additional review file also holds proposed NPI and EIN links and manual decisions.
- `snapshot.json` records the review date, downloads and source digests. The New Jersey ASP.NET search-result digest covers its regional names and counties because the surrounding form includes session state.

## Reproduction

From the repository root, use Python 3 with `requests` installed. Store fetched source files on the workspace volume. The command below fetches the directories, rebuilds the two review files, and records the reviewed source hashes.

```sh
python3 scripts/regional-data/hospital-coverage/roster/collect.py \
  --cache /workspace/build/builderbob/tvd-hospital-gaps-20261202/roster-refetch \
  --fetch --reviewed-on 2026-12-02
python3 -m unittest discover -s scripts/regional-data/hospital-coverage/roster -p 'test_*.py'
```

Omit `--fetch` for replay using the original downloaded files. Review changes from live directories against the dated manifest. The Pennsylvania facility directory is filtered by county and hospital type. Two hospital listings lack a survey link; their IDs are verified in PA DOH’s GIS data by source name, street number, ZIP and county. The New Jersey publisher's acute-care resource contains several facility types. The collector selects its hospital categories, then reconciles the regional facility names against the state's four hospital categories in its independent licensing portal. A listed license does not establish a new expiration date. CMS addresses and provider identities are checked against individually reviewed selectors, including second locations recorded through a parent enrollment. New or unresolved reporting subjects stay unmatched until supported by source evidence.

## Organizational NPIs and EINs

The `npi` and `ein` rows use the same site, identifier, source URL and locator fields as the other relationships. The locator names the corroborating record. Links apply to the listed organization and site, with shared organizations represented once per supported site.

- For NPIs, start with the reviewed CCN and CMS enrollment, including the separate additional-NPI table. Read Type 2 NPIs in the associated publisher MRF's metadata or a CMS-format filename. Accept a site link when at least one of those disclosures agrees with the active Type 2 NPPES record on organization name and practice street, state and ZIP. Published alternate organization names and additional practice locations can corroborate the match. Shared CCNs and MRFs can cover sites with different NPIs.
- For EINs, join a nine-digit tax ID in a reviewed publisher filename to the same identifier on a Form 990. Independently verified filings and regulatory documents can also support a manual EIN link. In the coverage matrix, Form 990 records and compensation use the EIN for organization-level attribution. The filing organization keeps its own reporting period and scope. Price rates still apply to the sites identified in the publisher's file.
- Conflicts and single-source candidates are recorded as `pending-review` in `reviewed-additional.jsonl`. Confirmations can use `reviewed-organizational-npi` or `reviewed-billing-organization` with both source references. Use `billed-under-parent-npi` for a campus covered by another organization's CMS enrollment. Use `reviewed-rejected` for a confirmed mismatch and `reviewed-unresolved` when the reviewed evidence still falls short. Manual decisions persist across collection. Pending, unresolved and rejected rows are excluded from the generated crosswalk. The Albert Einstein group-ruling filing has a different EIN from the two individual hospital billing entities and awaits supported site attribution.

The December 9 review checked 47 NPI candidates and 25 EIN candidates. It accepted 24 NPI links as proposed, assigned one CHOP psychiatric NPI to the correct Cedar Avenue campus, and accepted 17 EIN links. It rejected 15 NPI proposals, including the original CHOP main-campus proposal, and left eight NPI and eight EIN proposals unresolved. The review file records each disposition, the source or address conflict, and the remaining evidence needed. Registry address variants are limited to individually documented roster sites and streets.

A second pass on December 9 checked the open cases against the CMS hospital enrollment file and its additional practice addresses. A campus that CMS lists as a practice address of another organization's enrollment bills under that enrollment's NPI even when NPPES registers no practice there. Those links use `billed-under-parent-npi`, cite the CMS enrollment in the locator, and require an active Type 2 NPPES record without the site-address match. Nine links use it: Virtua Marlton, Jefferson Methodist, Jefferson Hospital for Neuroscience, Temple Episcopal, Temple Women & Families, Penn Medicine Rittenhouse, Suburban Behavioral Health, Malvern Ford Road and Moss-Magee Elkins Park. Jefferson Torresdale, Mercy Fitzgerald and Nazareth gained organizational NPIs; their CMS enrollments carry a CCN suffix that the automated CCN match skips. The former Mercy Philadelphia NPI proposed at HUP Cedar Avenue is rejected. St. John Vianney, the Behavioral Wellness Center at Girard and Encompass Lower Providence each have one NPPES record and no CMS hospital enrollment, and stay unresolved. Three NPI and eight EIN proposals remain unresolved.

A third pass on December 9 read two payer in-network rate file sets end to end: the Independence Blue Cross inter-plan files and the Highmark Blue Shield Pennsylvania local files. A payer provider group that lists the publisher's EIN together with the site's verified NPI is an independent second source for the billing organization. All eight unresolved EIN proposals met that test and are now `reviewed-billing-organization` links. Each locator names the payer, the file's update date, the JSON pointer of the provider group, the payer's business name for the entity and the file URL. Haven Behavioral Hospital of Philadelphia's group carries professional rates only. The payer's entity names for Lawrence Rehabilitation Hospital and Select Specialty Hospital–Willingboro differ from the current campus names. The three unresolved NPI proposals appear in neither file set and remain unresolved.

The roster tests verify the NPI checksum, EIN format and organization/address match against the dated NPPES response fields retained in `snapshot.json`. To refresh the evidence, run the following commands with the directory and CMS enrollment files from the roster reproduction step in the same workspace cache. Supply `--price-inputs /workspace/path/to/originals` to reuse available original price files. Use a fresh cache for a new NPPES observation. The first command resumes incomplete public-source fetches in that cache. The second writes the evidence and candidate decisions for review.

```sh
roster_cache=/workspace/build/builderbob/roster
python3 scripts/regional-data/hospital-coverage/roster/provider_identities.py --cache "$roster_cache" --fetch
python3 scripts/regional-data/hospital-coverage/roster/provider_identities.py --cache "$roster_cache" --reviewed-on 2026-12-09
python3 scripts/regional-data/hospital-coverage/roster/collect.py --cache "$roster_cache"
python3 scripts/regional-data/hospital-coverage/build.py
npm run test:regional-data
```

## Selected scope decisions

- Inspira Mullica Hill is a Gloucester County site. Its Medicare enrollment, including CCN 310069, identifies the hospital at 700 Mullica Hill Road. Jefferson Washington Township shares CCN 310086 with the Stratford and Cherry Hill locations. Ancora State Psychiatric Hospital is physically in Camden County. Confirming sources include the [CMS enrollment data](https://data.cms.gov/sites/default/files/2026-11/68a679e0-ec3c-4c6f-98cf-566084547755/Hospital_Enrollments_2026.11.12.csv), [CMS additional addresses](https://data.cms.gov/sites/default/files/2026-11/Hospital_Additional_Addresses_2026.11.12.csv) and [New Jersey Treasury project site description](https://nj.gov/www.nj.gov/treasury/dpmc/Assets/Files/advertisements/project-routine-advertisements/M1581-00SOW.pdf#page=8).
- The NJ psychiatric hospitals and VA medical centers have their own public directories. The Princeton House inpatient campus sits in Mercer County and its parent, Princeton Medical Center, sits in Middlesex. The public roster names the regional campus. [Princeton House](https://www.pennmedicine.org/practices/princeton-house-behavioral-health-inpatient)
- At 333 Cottman Avenue, Temple University Hospital provides outpatient care and the Hospital of the Fox Chase Cancer Center has its own inpatient hospital license. Each distinct priced service has its own identity. The Northeastern campus publishes a price file as an outpatient facility. [Temple cancer care](https://www.templehealth.org/services/cancer-care) and [Temple locations](https://www.templehealth.org/locations)
- The Philadelphia Post-Acute Partners LLC hospital and Penn Medicine's HUP-licensed inpatient rehabilitation hospital occupy different floors at 1800 Lombard Street. Each has a reviewed provider and file relationship. [Penn Medicine Rittenhouse](https://www.pennmedicine.org/locations/multispecialty-location/penn-medicine-rittenhouse)
- In the PA questionnaire, the Malvern Behavioral Health respondent is listed in Chester County. The state license and CMS provider for the hospital named Malvern Behavioral Health place it in Philadelphia. The questionnaire record retains its reported county and awaits a documented site-to-respondent relationship.
