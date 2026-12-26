# CMS hospital oversight

The November 2026 Hospital All Owners and Hospital Enrollments files, the Q3 2026 Hospital Change of Ownership file, and the CMS Hospital 2567s workbook retrieved December 2, 2026 supply these records. The Q3 2026 Provider of Services hospital file supplies county FIPS codes by CMS Certification Number (CCN). Retaining terminated providers makes earlier surveys of closed hospitals discoverable. The regional scope includes Bucks, Chester, Delaware, Montgomery and Philadelphia counties in Pennsylvania and Burlington, Camden, Gloucester and Mercer counties in New Jersey.

| Source | Unit and coverage |
| --- | --- |
| Hospital All Owners | 205 organizational relationships for 62 CCNs in nine counties. Enrollment ID links the hospital to the organization and its reported role. The reporting month describes the snapshot. The association date belongs to the relationship. CMS also collects individuals and their contact information. This projection selects organizational rows and a specified set of institutional fields. |
| Hospital Change of Ownership | Six buyer/seller transactions matched a regional CCN in the cumulative file covering changes from January 2016 through Q3 2026. Their effective dates span November 2016 to September 2023 and their linked facilities span four counties. Transactions are counted once. Buyer and seller CCNs are both retained. |
| CMS Form 2567 | 735 survey events for 91 CCNs across all nine counties, with regional survey dates from January 13, 2010 through September 2, 2026. The workbook has 3,005 regional tag rows. Each event lists the published tag code, description, type and source-row count. CMS labels initial-comment memo tags separately from cited standards and conditions. Narrative statements are available in the publisher's workbook. |

The county locates the reporting provider. The change-of-ownership record names the regional party used for that lookup. It can include a counterparty in another county. For historical surveys, the collector verifies the survey state and ZIP against the provider file or verifies a Philadelphia city address in Philadelphia County. A missing record supplies no evidence of a clean survey history or an absence of ownership changes.

Run `python3 collect.py /workspace/tmp/builderbob/tvd-hospital-oversight` to regenerate the three sources. The collector accepts archived inputs in that directory or downloads missing files. The input manifest identifies the exact distributions and SHA-256 digests. CMS updates the workbook behind a stable download URL. Reproducing this release after a replacement requires the retained matching workbook. New source bytes require review and a new manifest. The refresh policies probe the three public landing pages for review.

## Survey visit outcomes (added December 23, 2026)

The outcome projection covers 735 CMS Form 2567 visits. Of the 425 visits classified as deficiencies cited, 416 have a citation tag and nine have a finding in A0000 opening text alone. Another 289 have opening text stating compliance or no deficiencies. The remaining 21 visits are marked not stated, because they have no citation tag and no A0000 text. Most of them have an opening comment under another tag, usually reporting compliance with one set of rules. This projection does not read those comments. Tags ending in 0000 are opening comments, even if the workbook calls them a standard. A description explicitly identifying a noncitation also excludes a tag.

Each `*_tags_cited` field counts source rows for that level after excluding opening comments. Six visits contain 44 repeated standard rows. The inspection chart counts each distinct code and level once per visit. The survey records give each tag’s `source_rows` for comparison.

The published fields distinguish a posted comment from a posted finding and include the classification rule. Only the opening text of A0000 contributes to the text classification. The projection verifies both input digests before reading the data. Visit narratives remain outside the public records.
Run `python3 -I project_outcomes.py CACHE_DIR` with the pinned `qcor.xlsx` and `pos.csv` in CACHE_DIR.

## Owner history (added December 23, 2026)

`project_owner_history.py` adds `cms-hospital-owner-history` (376 records): for each hospital and each November release from 2022 to 2026, the Medicare enrollment, its organization owners and whether the hospital has an organization owner, is independent (only individual directors and officers listed) or is government. Hospitals enrolled under a suffixed number (for example 390115A) are matched on the base number. `owner-releases.json` names the five release files. Run `python3 -I project_owner_history.py CACHE_DIR`. The county of Ancora Psychiatric Hospital (314005) is set to Camden because the Medicare provider file places it in Atlantic County.
