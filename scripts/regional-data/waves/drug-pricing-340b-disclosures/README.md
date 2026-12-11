# Regional hospital disclosures about 340B

This wave adds 19 source-supported disclosures about 340B in the nine-county hospital roster. Eight come from public IRS returns and 11 from hospital or health-system publications. Organization, system and obligated-group records are stored once at their original reporting scope. The hospital reporting view and its JSON and CSV exports can find them through verified hospital and county links. The same linked site must satisfy both filters when both are selected. Temple's hospital-specific savings disclosure and Cooper's system-level remedy disclosure are visible under their linked hospital CCNs.

## Coverage

`coverage.json` reconciles all 104 current inpatient sites across the nine counties. Kensington's EIN, 231381447, is in the roster crosswalk. Its Schedule H lists the same hospital name and street address as Pennsylvania's independent licensing record. The EIN identifies the filing organization.

The review searched 430 checksum-verified electronic returns, including all 358 in the hospital filing ledger and 72 supplemental filings. The supplemental receipts preserve the index references, exact XML URLs and file hashes. Three paper returns lack a verified narrative review.

The [exact-EIN follow-up](ein-followup.json) searched the retained 2019–2026 IRS bulk indexes and GivingTuesday's historical electronic filing index for all 23 remaining verified EINs. It recovered 19 documents for three filers: three Forms 990 each for Einstein Medical Center Montgomery and Einstein Medical Center, and nine Forms 990 and four Forms 990-T for Robert Wood Johnson University Hospital at Hamilton. None contained a 340B disclosure. Twenty EINs returned no match in the searched indexes. Earlier paper filings and filings under a group EIN require separate evidence. [IRS Form 990 data downloads](https://www.irs.gov/charities-non-profits/form-990-series-downloads), [GivingTuesday 990 Infrastructure](https://990-infrastructure.gtdata.org/)

The issuer review checked 29 document files listed in `credit-document-checks.json`, then searched for additional first-party program narratives and financial disclosures. The repository has credit-source relationship evidence for 63 roster sites. Ten sites have a direct reviewed disclosure or a corroborated filing relationship to a reviewed disclosure. A site missing from these results has no qualified disclosure in the reviewed material. The count describes source coverage, and cannot establish that every hospital publicly disclosed information or that a hospital without a match had zero 340B activity.

## What the values mean

- The $130 million in Temple's FY2023 announcement is the hospital's stated annual 340B drug savings. The announcement leaves the calculation basis unspecified. [Temple Health](https://www.templehealth.org/about/news/in-the-media/temple-university-hospital-included-in-philadelphia-inquirer-article-about-340b-program)
- Kensington Hospital reported six years of pharmacy revenue on Form 990. The FY2018 value appears in other revenue. Five later values appear in program service revenue. The published amount in each case is the total-revenue column of the 340B pharmacy line. [IRS Form 990 data downloads](https://www.irs.gov/charities-non-profits/form-990-series-downloads)
- The University of Pennsylvania Health System's $129 million and the Cooper Health System's $28.249 million describe each system's accounting for the one-time Medicare remedy. The Cooper amount was recognized for calendar 2023 and paid in January 2024. These system-reported amounts can overlap CCN-level CMS Addendum AAA amounts, so they must never be added to amounts in the remedy track. [Penn annual financial report](https://finance.upenn.edu/wp-content/uploads/Penn-Division-of-Finance-FY24-Annual-Report.pdf#page=9), [Cooper audited financial statements](https://app.fac.gov/dissemination/report/pdf/2024-12-GSAFAC-0000381228#page=26)
- Qualitative disclosures and proposed uses carry a null dollar amount. Einstein's FY2018 disclosure appears in Schedule H supplementary text about Part V, line 11. Its matching FY2024 statement is in Schedule O. A planned project describes the intention the issuer published.

## Replay

Collect the verified original XML files in two separate cache directories on the workspace volume. The base input is the existing IRS history collector's `xml/` cache. For the supplemental input, use the exact `source_url` and `OBJECT_ID` in `supplemental-receipts.json` to save each file as `<OBJECT_ID>.xml`. Never commit raw returns. The collector verifies file hashes, EINs, fiscal end dates and reported amount cells, and checks for 340B mentions requiring further review. Issuer facts in `disclosures.json` were reviewed at the linked document locators and include a source digest where the original file download succeeded. The Main Line and Nazareth pages were reviewed using the publicly indexed publisher documents. Direct byte retrieval for those two was unavailable in this environment.

From the repository root, replay and compare the expected records and coverage.

```sh
python3 -B scripts/regional-data/waves/drug-pricing-340b-disclosures/collect.py IRS_XML_DIR SUPPLEMENTAL_XML_DIR --output-dir REVIEW_OUTPUT
cmp REVIEW_OUTPUT/records.jsonl scripts/regional-data/waves/drug-pricing-340b-disclosures/records.jsonl
cmp REVIEW_OUTPUT/coverage.json scripts/regional-data/waves/drug-pricing-340b-disclosures/coverage.json
```

The refresh policy queues a source review. The issuer records contain original factual summaries, reported amounts and document locators. The raw documents stay with their publishers.
