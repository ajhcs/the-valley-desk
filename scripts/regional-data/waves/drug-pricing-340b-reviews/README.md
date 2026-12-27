# 340B reviewed views

Derived records that answer review items on the 340B pages. Run `python3 -B collect.py` after the sibling tracks change. `extract_notice_dates.py` (needs pypdf) reads the dates stated inside the 36 manufacturer notices, saved from 340B ESP, and writes `notice-dates.json`.

| Record type | Records | Answers |
|---|---|---|
| `340b-audit-cleaned`, `340b-audit-label-map` | 32 + 1 | D268: one list of 8 finding groups beside the published labels; the matched registration for each audit; the CAMcare print (CH0211280) beside the registration CH021280; Urban Health Solutions' two audits linked as one organization; Crozer-Chester noted as absent from the export. No trend: 1 to 6 audits a year, none in 2015. |
| `340b-disclosure-grouped` | 19 | D192: each amount under its kind (program revenue, Medicare remedy payment, savings claim, none). |
| `340b-manufacturer-notice-dated` | 36 | D192: Dates found by a rule in the extracted text. A notice with no readable text is marked unread. A search with no match leaves the effective date unknown. The directory date is kept apart. |
| `340b-remedy-summary`, `340b-remedy-comparison` | 1 + 3 | D220 and D274: the one payment for 2018 to 2022 apart from current counts; Cooper, Penn and Temple comparisons with what each includes. |
| `340b-dsh-at-cap` | 6 | D055: hospitals whose adjustment is exactly the 12% cap, with the patient percentage and its year end. |
| `340b-dsh-register-conflict` | 1 | D219: St. Luke's Upper Bucks register reason against its cost reports. |

The finding groups are the collector's wording choice and are marked as such. Penn's system total is compared with four hospitals only; the rest of the gap is not explained.
