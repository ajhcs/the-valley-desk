# Hospital Ledger standardized hospital prices

Hospital Ledger publishes a CC0 data service derived from hospital disclosures. Its “Use it” section includes per-hospital JSON. The source repository identifies AGPL licensing for code, CC0 for public data outputs, and CC BY-SA for the upstream TPAFS discovery list. This release uses the publisher’s factual API outputs. It contains a separate price series from the hospital-submitted files indexed elsewhere in the Commons. [Publisher and reuse statement](https://hospitalledger.com/) · [Pinned repository license explanation](https://github.com/barkleesanders/hospital-ledger/blob/12dfcff09ae83e04d30bb1683b43a67d98a0b2b3/README.md#license) · [Standardization method](https://github.com/barkleesanders/hospital-ledger/blob/12dfcff09ae83e04d30bb1683b43a67d98a0b2b3/scripts/slim_parsed.py#L298-L398)

## Scope

The December 2, 2026 review covered 79 distinct provider identifiers. The November 2026 CMS Hospital General Information snapshot supplied 67 regional identifiers. The state licensing crosswalk supplied another 12 distinct six-character CMS reporting-facility identifiers in the nine counties. An identifier for a satellite or a closed historical site entered the review only when independently present in that CMS cohort. Every input includes its provider identity evidence and county. [Regional CMS snapshot](../hospital-quality/) · [Regional site crosswalk](../../hospital-coverage/roster/)

The public price index contained 66 of the 79 identifiers. The review matched 56 source files to a reporting facility or named campus across all nine counties. Six price files cited a different provider or campus. The other four exclusions cover a facility closed before retrieval, a draft workbook, webpage text parsed as charges, and hospital financing parameters parsed as payer rates. Each rejected candidate retains its lookup, file identity and review reason in the inventory. The 13 identifiers missing from the secondary index have separate unavailable records. [Scope and file-specific receipts](inputs.json)

The two Bryn Mawr entries point to each other's files. The St. Luke's Grand View entry points to Allentown campus, while Upper Bucks links the Upper Bucks file. The Capital Health Hopewell entry cites the Regional Medical Center NPI. The Regional Medical Center entry cites MultiCare; the Pennsylvania Physicians Care Surgical Hospital entry cites Quail Creek. Named campus scopes include Temple Episcopal, Virtua Voorhees, Upper Bucks and Kindred Philadelphia. No prices are assigned from a rejected file. [NJ provider identifiers](https://www.nj.gov/health/healthcarequality/health-care-professionals/njddcs/Appendix%20C%20-%20NJ%20HealthCAP%20Data%20Dictionary%20and%20Extract%20File%20Layout_v2.8.pdf#page=126) · [Sources and scope](inputs.json)

The publisher’s December 2 national coverage report counted 3,873 CMS-required providers with live files. Of these, 3,852 had indexed prices, three had zero prices and 18 lacked an indexed file. Another 1,740 priced providers fell outside the required/live population. These denominators apply to the publisher’s national index. [Hospital Ledger coverage](https://hospitalledger.com/api/coverage)

## Released fields

The 56 complete gzip JSONL files contain all 508,717 standardized source items in original array order. Each record carries the source array index, coding-system label, identifier when present in identifier form, setting, billing class, source gross/cash and negotiated bounds, payer-entry count, and up to five dollar rates with payer names. Hospital Ledger can truncate payer names and omits plan identities and service units. The schema defines the fields, selection and timestamp semantics. The release omits source descriptions and narrative text placed into identifier fields by the original parser. The projection keeps the financial fields on all 16,232 rows whose source identifier fell outside those formats. The ordinal makes every such row resolvable against the dated, hashed input. [Release schema](schema.json)

The Commons inventory links each complete file, SHA-256 and byte length. The 1,544 selected service rows form a browseable subset. The projection includes monetary observations with an identifier from files of at most 500 items. For larger files, it selects the two imaging codes previously used in the Commons (70450 and 71046), plus DRG-coded 193–195, 291–293 and 469–470 when present. It preserves the source's code-type label. A rate can refer to an inpatient case, an individual service or a daily rate. The source update date, when provided, and the secondary publisher's fetch timestamp are distinct from a service or policy effective date. [Projection](project.py) · [Hospital Ledger API index](https://hospitalledger.com/api/prices-index)

## Rebuild

Run the following from the repository root. Use an empty release directory and place the source-cache and release output under the working volume. A changed source requires a new identity and file review. Index and national coverage digests, identifiers, source URLs, individual API response hashes, review decisions and the upstream code revision are in the tracked inputs. The local hospital site crosswalk supplies exact-campus links separately.

```sh
python3 scripts/regional-data/waves/hospital-price-extracts/project.py \
  /workspace/build/builderbob/tvd-hospital-gaps-20261202/hospital-ledger-research \
  /workspace/build/builderbob/tvd-hospital-gaps-20261202/ledger-release --fetch
```

The release catalog includes checksums, byte counts, source dates, coverage denominators and selected-item counts by provider. The release tag embeds the first 24 hexadecimal digits of the catalog SHA-256. The schema digest is part of the catalog. The publisher verifies existing draft assets by SHA-256 and byte length before upload and verifies every uploaded asset before publication.
