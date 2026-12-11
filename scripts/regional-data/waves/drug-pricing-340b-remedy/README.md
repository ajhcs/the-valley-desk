# 340B Medicare outpatient drug payment remedy

CMS final rule CMS-1793-F sets a one-time reimbursement remedy for 340B outpatient drugs affected by Medicare OPPS payment reductions from January 1, 2018 through September 27, 2022. Addendum AAA publishes the amounts by six-character provider number. The CMS rule allows post-publication technical corrections. The published amounts describe the final rule and do not establish actual cash receipts, recurring program savings or prescription volumes. [CMS final rule and Addendum AAA](https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices/cms-1793-f)

The collector reads the Section 508 payment table and joins its exact CMS provider numbers to the [reviewed nine-county roster](../../hospital-coverage/roster/README.md). Each provider contributes one record even when several sites share its CCN. The reporting county comes from the roster's reporting-facility link, or from a single county shared by all links. Every linked roster site and its evidence stays with the record. Amounts apply to the provider, so a county assignment does not allocate funds across sites or establish where patients received care. Historical providers retain their own CCNs and published amounts.

The [coverage report](coverage.json) records **70 matched providers across all nine counties**. CMS publishes positive amounts for 30 and zeros for 40. Thirteen rows link only to historical providers. Of 104 current inpatient sites, 72 link to a provider row, 24 have a CCN without a matching row, and eight lack a reviewed CCN. The report lists 43 unmatched CCNs across the full roster without inferring dollar amounts. Rounding can leave the sum of annual amounts slightly different from the published total. The `lump_sum_remedy_usd` field preserves that total. The two other 2022 amounts retain the periods printed in the source.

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
