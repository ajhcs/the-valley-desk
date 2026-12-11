# 340B Medicare outpatient drug payment remedy

CMS final rule CMS-1793-F sets a one-time reimbursement remedy for 340B outpatient drugs affected by Medicare OPPS payment reductions from January 1, 2018 through September 27, 2022. Addendum AAA publishes the amounts by six-character provider number. The CMS rule allows post-publication technical corrections. The published amounts describe the final rule and do not establish actual cash receipts, recurring program savings or prescription volumes. [CMS final rule and Addendum AAA](https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices/cms-1793-f)

The collector reads the Section 508 payment table and joins its exact CMS provider numbers to the [reviewed nine-county roster](../../hospital-coverage/roster/README.md). Each provider contributes one record even when several sites share its CCN. The reporting county comes from the roster's reporting-facility link, or from a single county shared by all links. Every linked roster site and its evidence stays with the record. Amounts apply to the provider, so a county assignment does not allocate funds across sites or establish where patients received care. Historical providers retain their own CCNs and published amounts.

The [coverage report](coverage.json) records **70 matched providers across all nine counties**. CMS publishes positive amounts for 30 and zeros for 40. Thirteen rows link only to historical providers. Of 104 current inpatient sites, 72 link to a provider row, 24 have a CCN without a matching row, and eight lack a reviewed CCN. The report lists 43 unmatched CCNs across the full roster without inferring dollar amounts. Rounding can leave the sum of annual amounts slightly different from the published total. The `lump_sum_remedy_usd` field preserves that total. The two other 2022 amounts retain the periods printed in the source.

**A published $0 is a payment result.** CMS excepted children's hospitals, PPS-exempt cancer hospitals, and rural sole community hospitals from the original drug payment adjustment. Children's Hospital of Philadelphia (393303) and St. Christopher's Hospital for Children (393307) both have $0 in Addendum AAA and participating registrations in the December 10, 2026 OPAIS projection. [CMS 2018 rule summary](https://www.cms.gov/newsroom/fact-sheets/cms-issues-hospital-outpatient-prospective-payment-system-and-ambulatory-surgical-center-payment), [CMS 2022 rule summary](https://www.cms.gov/newsroom/fact-sheets/cy-2022-medicare-hospital-outpatient-prospective-payment-system-and-ambulatory-surgical-center-0)

**A positive historical amount can appear without a current registration under that CCN.** Examples in the December 10 projection include Fox Chase (390196, $55,908.26), Lansdale (390012, $23,734.41), Chester County (390179, $21,868.80), Inspira Elmer (310069, $2,476.50), Inspira Woodbury (310081, $114.88), and Roxborough (390304, $56.41). The published payment and the current registration belong to different dates and sources. [CMS final Addendum AAA](https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices/cms-1793-f#downloads), [OPAIS daily export](https://340bopais.hrsa.gov/Reports/)

## Reproduce and stage

Run from the repository root. The collector checks the ZIP and the selected member against the SHA-256 values in [inputs.json](inputs.json). Use `--check` to reproduce the projection without writing.

```sh
mkdir -p .discovery-work/340b-remedy
curl -fLSs https://www.cms.gov/files/zip/nfrm-opps-remedy-340b-acquired-drug-payment-addendum-aaa.zip \
  -o .discovery-work/340b-remedy/cms-1793-f-addendum-aaa.zip
python3 -B scripts/regional-data/waves/drug-pricing-340b-remedy/collect.py \
  .discovery-work/340b-remedy/cms-1793-f-addendum-aaa.zip --check
python3 -B ops/commons_wave_data.py .discovery-work/340b-remedy/staged \
  drug-pricing-340b-remedy:cms-340b-opps-remedy-2018-2022
```

The refresh policy checks for a publisher change every 90 days and queues review if the checked source changes.
