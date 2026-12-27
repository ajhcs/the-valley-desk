# Enrollment weights for negotiated drug rates

These tables connect filed names in `drugs/hospital-drug-ratios.jsonl` to public enrollment groups. A group count cannot tell us how many people were covered by a specific hospital contract. Several labels may point to the same count. Do not sum their counts or use them as independent weights. It covers the nine Valley Desk counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania, and Burlington, Camden, Gloucester and Mercer in New Jersey.

## Files

| File | Contents |
| --- | --- |
| `out/ma-enrollment.json` | Medicare Advantage enrollment for December 2026 by county, parent organisation, plan type (HMO, PPO, D-SNP, C-SNP, I-SNP, employer group, PACE) and plan, plus Medicare eligibles and MA penetration by county |
| `out/medicaid-enrollment.json` | Pennsylvania HealthChoices Southeast by MCO and county (October 2026), Community HealthChoices and LIFE by county (July to September 2026), NJ FamilyCare by county and eligibility group (November 2026), and CMS plan-level counts for both states (July 2024) |
| `out/payer-map.json` | Each distinct named combination of payer, plan and plan type in the negotiated ratio rows, mapped to an enrollment group, or marked `no_public_enrollment` or `unclear` with a reason. It also holds the public commercial market data |
| `sources.json` | The 11 pinned downloads: URL, path, bytes, SHA-256, publisher, period and licence basis |
| `build_enrollment.py`, `payer_rules.py`, `xlsx_rows.py` | The build, the name rules and a small standard-library `.xlsx` reader |
| `test_enrollment.py` | Unit tests for the parsers, the arithmetic checks and the name rules |

Build: `/workspace/cache/builderbob/medsci-runtime/20261111/pdf/bin/python -I -B build_enrollment.py` (add `--check` to compare without writing). PyMuPDF reads the state PDF reports. Tests: `python3 -B -m unittest test_enrollment`. Two runs give byte-identical outputs.

## Sources and licences

All sources are free public government files. Nothing was purchased.

- **CMS:**
  - Monthly enrollment by contract, plan, state and county (CPSC) for December 2026.
  - The Special Needs Plan Comprehensive Report for December 2026, used only for each plan's SNP type and D-SNP integration status.
  - MA state and county penetration for December 2026.
  - The Medicaid Managed Care Enrollment Report, Table 4, by programme and plan (July 1, 2024).

  All are U.S. federal public-use data.
- **Pennsylvania DHS:**
  - The Monthly Physical Health Managed Care Program Enrollment Report for October 2026, released November 24, 2026.
  - The Act 54 report on CHC and LIFE enrollment for the third quarter of 2026.
- **New Jersey DMAHS:** NJ FamilyCare enrollment for November 2026.
- **Pennsylvania Insurance Department:** The ACA rate filing page, which gives 2026 market share by company for the individual and small-group markets.
- **New Jersey DOBI:** Individual market enrollment summary, off-marketplace members and small-employer covered lives, all for the first quarter of 2026. This was the latest quarter posted on December 15, 2026.

Only counts, names and percentages are reused. No CPT or other AMA or AHA text appears here, and no hospital price rows are published.

## Rules

- **Medicare Advantage** includes every CMS organisation type except stand-alone Part D plans.
  - CMS prints `*` for 1–10 enrollees. Those cells are counted in `suppressed_cells` and left out of every total.
  - Plan type comes from the SNP report's type for SNP plans. Other employer-only plans are labelled "Employer group" with their type. All remaining plans use CMS's plan type.
- **Pennsylvania Southeast.**
  - Every county row must add to its total.
  - Every MCO column must add to the zone total.
  - Each zone total must match the report's market share page.
  - The column order is checked against the header.
- **NJ FamilyCare and CHC.** Rows must add to their totals. The three NJ eligibility groups must add to the statewide total on page 1. CHC county rows must add to the grand total.
- **Payer names.** Matching uses names only.
  - The payer name decides the insurer first. The plan name is used only when the payer name is generic, or when it marks workers' compensation or a transplant network.
  - A line in the ratio file's `self_pay_supplemental` plan group (self-pay, Medigap, military, VA and other federal programs) is the line `self_pay_supplemental`, whatever the insurer.
  - Medicare, commercial and Medicaid terms supply evidence for the coverage line. The ratio file can also identify Medicare or Medicaid. Its residual group alone cannot establish commercial coverage. A brand, HMO or PPO alone does not distinguish [Medicare Advantage](https://www.medicare.gov/health-drug-plans/health-plans/your-health-plan-options/PPO) from [Marketplace coverage](https://www.healthcare.gov/choose-a-plan/plan-types/).
  - A filed plan can identify a [specialty network](https://cignalifesource.com/public/cignalifesource/cigna-lifesource-transplant-network), workers’ compensation, auto coverage or a [rental network](https://docushare-web.apps.external.pioneer.humana.com/Marketing/docushare-app?file=5028868#page=4). These have no matching public enrollment. The payer directory and this product crosswalk answer different questions.
  - Keep the original payer and plan spelling. The Health Partners label “All plan types” does not support a Medicaid assignment. Inspira Life’s “Commercial” and Jefferson Health Partners’ misspelled “Commerical” are commercial, because the plan says so. [HealthSpring](https://www.hcsc.com/newsroom/news-releases/2026/completes-rebranding-supplement-plans-healthspring) also sells supplement plans. VA CCN and VACCN identify [VA Community Care](https://www.uhcprovider.com/content/dam/provider/docs/public/resources/edi/Payer-List-UHC-Affiliates-Strategic-Alliances.pdf#page=2). An [embassy arrangement](https://www.pennmedicine.org/global-medicine/financial-information) cannot be attributed to UnitedHealthcare from the word “United” in a country name.
  - The same plan words get the same group whichever Blue plan is named. “INDEPENDENCE BLUE CROSS HMO/PPO” states no type of coverage, so it is unknown under all 51 Blue Cross and Blue Shield spellings.
  - Words for the same type of coverage count the same. PPACA is the Affordable Care Act, so it is commercial like ACA, exchange and QHP. “Indem_Trad”, “Trad Indemnity” and “Traditional” all mean indemnity. Horizon’s “State Benefit Plan” is New Jersey’s State Health Benefits Program (SHBP). A brand or network type alone (Omnia, HMO, Local Plus) still states nothing.
  - Today’s Options is Medicare. A provider presentation from about 2007, [archived from HRSA’s site](https://webarchive.library.unt.edu/eot2008/20090114025218/http:/ruralhealth.hrsa.gov/RHC/TodaysOptions.htm), describes a Medicare Advantage private fee-for-service plan offered by Pyramid Life under a CMS contract. Three other files label it “TODAYS OPTIONS / MEDICARE”. No enrollment count is matched to it.
  - Community Behavioral Health, also filed as “City of Philadelphia Behavioral Health”, runs Philadelphia’s HealthChoices behavioral health plan. It is Medicaid. Other behavioral health networks are not.
  - The World Trade Center Health Program is federal and stays with military and VA rates.
  - A name is `clear` when both the insurer and the line are named and a public count exists for them in the region. Medicaid names also need the state to be clear.
  - `line_differs_from_ratios` flags names where this line's plan group disagrees with the ratio file's `plan_group`.

## Results

**Medicare, December 2026:**
- The nine counties have 1,220,435 Medicare eligibles.
- CMS counts 541,539 of them in MA, 44.4%. Philadelphia is highest at 59.7% and Chester lowest at 32.0%.
- The CPSC file publishes 538,793 MA enrollees, with 6,903 cells suppressed.
- That leaves an estimated 678,896 in Original Medicare.

Parent organisations by published MA enrollment:

| Parent organisation | Enrollees | Share |
| --- | ---: | ---: |
| CVS Health (Aetna) | 152,081 | 28.2% |
| Independence Health Group (IBC, AmeriHealth, Keystone First VIP Choice) | 131,805 | 24.5% |
| UnitedHealth Group | 71,751 | 13.3% |
| Humana | 53,675 | 10.0% |
| Health Care Service Corporation (Cigna HealthSpring) | 33,048 | 6.1% |
| Thomas Jefferson University (Jefferson Health Plans) | 26,031 | 4.8% |

By plan type: HMO 179,978, PPO 125,689, employer group PPO 103,579, D-SNP 105,230, C-SNP 10,220, I-SNP 2,638 and PACE 2,043.

**Medicaid:**
- **HealthChoices Southeast, October 2026: 792,807 members.**

  | MCO | Members | Share |
  | --- | ---: | ---: |
  | Keystone First | 421,637 | 53% |
  | Jefferson Health Plans EverWell (formerly Health Partners) | 237,628 | 30% |
  | UnitedHealthcare | 85,752 | 11% |
  | UPMC | 28,411 | 4% |
  | Geisinger | 19,379 | 2% |

  Philadelphia alone has 493,841 members.
- **Community HealthChoices, July to September 2026:** 166,113 participants in the five Pennsylvania counties, 114,336 of them in Philadelphia.
- **NJ FamilyCare, November 2026:** 333,640 enrollees in the four New Jersey counties, with Camden largest at 135,969. Statewide there are 1,790,241.
- **NJ FamilyCare plans statewide, July 2024:**

  | Plan | Enrollees |
  | --- | ---: |
  | Horizon NJ Health | 860,036 |
  | UnitedHealthcare | 275,064 |
  | Amerigroup (Wellpoint) | 167,805 |
  | Aetna Better Health | 93,872 |
  | Wellcare (Fidelis) | 74,456 |

**Commercial market shares (ACA individual and small-group markets only):**
- **Pennsylvania 2026, statewide:**
  - Individual market: Keystone Health Plan East has 21.1% and QCC 5.5%, both Independence companies. UPMC Health Network has 20.7% and Highmark Inc. 15.8%.
  - Small group: Independence Assurance has 23.0% and Keystone Health Plan East/AmeriHealth HMO 20.5%. UPMC Health Network has 22.6%.
- **New Jersey, first quarter of 2026:**
  - Individual market: 534,623 members. Horizon has 246,495, Oscar 147,985 and AmeriHealth 128,668.
  - Small employer market: 156,510 covered lives. Horizon has 99,127, Oxford (UnitedHealthcare) 40,082 and AmeriHealth 17,301.

### December 27 review of the 647-code panel

The 77 files contain 152,591 named negotiated rows across 956 payer and plan pairs. The 22,813 additional grouped rows have no named-plan mapping.

| Status | Named rows | Share of named rows | Payer and plan pairs |
| --- | ---: | ---: | ---: |
| `clear` | 85,298 | 55.90% | 504 |
| `no_public_enrollment` | 32,213 | 21.11% | 212 |
| `unclear` | 35,080 | 22.99% | 240 |

Of the unclear rows, 28,599 lack a supported type of coverage. The rest identify a type but leave another question open, such as which insurer or state. The 29 named pairs in `self_pay_supplemental` account for 4,728 rows outside negotiated medians. All 956 final pairs agree with their ratio groups.

After reviewing the input names, run `python3 -B plan_group_corrections.py` inside this folder. This writes the rules used for both passes of the [price build](../../expansion/README.md). Rebuild the base and expanded files from their pinned inputs. Regenerate this map and the insurer labels. Require no further change to the correction table on the next pass. The December 27 table contains 273 entries.

Key figures were checked by a second, independent read of the raw files:
- An awk pass over the extracted CMS CSVs, covering the MA totals, the parent totals, the suppressed cells and the eligibles.
- PyMuPDF word extraction from the state PDFs, covering the Southeast table, the Camden rows and the CHC rows.

## Known limits

- **Commercial lives.** Most commercial lives are in large-group and self-funded employer plans. No public source here counts them by carrier, county or state. The commercial data covers only the statewide ACA individual and small-group markets. Pennsylvania publishes percentages, not member counts. KFF and GAO summaries and the CMS MLR files were not pulled.
- **Medicaid plans by county.**
  - New Jersey does not publish FamilyCare enrollment by plan and county. Plan shares exist only statewide, and only for July 2024 from CMS.
  - Pennsylvania CHC has no public counts by MCO and county.
  - The CMS 2024 file lists no Aetna Better Health plan in Pennsylvania HealthChoices.
- **Mapping limits.**
  - MA parent names follow CMS's December 2026 parent field. For example, Cigna's MA plans report Health Care Service Corporation, and Keystone First VIP Choice reports Independence Health Group.
  - Mapping does not know which state the hospital is in, because price files carry no state.
  - Behavioral health plans and CHIP are listed but not weighted, except Community Behavioral Health, which uses its July 2024 CMS count.
- **Retrieval date.** The downloads are recorded as retrieved on 2026-12-15, as the workflow requires. They finished just after midnight local time, early on 2026-12-16.
