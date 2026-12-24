# public-safety

- `records.jsonl`: New Jersey State Police 2023 county index crime (`build.py`).
- `records-fbi-return-a-county-index-crime.jsonl`: FBI Return A master files 2021-2025 for all nine counties (`build_return_a.py RAW`).
  One record per county-year with the seven index offenses, agencies listed / with a record / reporting 12, 1-11 and 0 months, agency-months
  reported against possible, and a coverage note. Counts cover only reported agency-months; nothing is scaled. A county-year with no reported
  month is `unavailable` (Philadelphia 2021). Years before 2023 are largely partial in Pennsylvania (NIBRS transition): read the coverage fields.
  Agencies that serve two counties ("BUCKS, MONTGOMERY") are not counted in either county; their number is in each record.
  Not county totals: CIUS Table 10 (sheriffs only) and Table 8 (cities) were downloaded but are not used.
- Check against NJSP 2023: Burlington 6,635 vs 6,637 offenses, Gloucester 5,112 vs 5,104, Mercer 8,200 vs 8,502, Camden 13,869 vs 14,901. The FBI file holds fewer agency-months than NJSP for Camden and Mercer.
- Check against OpenDataPhilly incidents (UCR general codes 100-700), violent / property: 2022 15,232 / 66,386 vs FBI 16,443 / 68,075; 2023 14,668 / 78,200 vs 15,449 / 79,321; 2024 13,498 / 70,980 vs 14,266 / 71,263; 2025 12,023 / 65,746 vs 13,056 / 69,230. FBI is 1-8% higher (definitions differ).
