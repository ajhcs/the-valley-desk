## Drug rows linked by code and by name

`drug_names.py` measures how much of the drug volume in the 75 hospital price
files is tied to named drug ingredients. It also links rows that carry no
usable drug code by reading their descriptions. Volume means price-file rows.
The public result is `drugs/name-coverage.json`. The per-row links, the
hand-check samples and the most frequent unlinked descriptions stay private,
because they quote hospital charge descriptions.

### Which rows count as drugs

A row is drug-like if it has any of these:

- an NDC;
- a drug HCPCS code (J codes, codes in the ASP or Part B drug lists,
  A9500-A9899, Q9950-Q9999, or a Level II descriptor that begins "Injection"
  but not "Injection procedure");
- a CPT code in the ASP or Part B lists (vaccines, immune globulins);
- a pharmacy revenue code (025x or 063x);
- a stated drug unit type.

Rows with none of these count only when their description names a drug and has
a strength or a dosage form.

Some HCPCS codes in the drug ranges or the ASP files are products, not drugs.
These are skin substitutes and wound matrices (Q4100-Q4399, which are in the
ASP files), platelet products and their pathogen test (Q9987-Q9988), an
enteral enzyme cartridge (Q9994) and DME supply codes (A9900-A9999). A row
that reports such a code is not a drug row unless it also reports a drug code.
156,257 rows that report one of these codes are left out for that reason.

### How a row is linked

Each row gets the first category that applies:

1. **code**: a code on the row yields RxNorm ingredients. This can be an NDC
   found in the pinned RxNorm release or the FDA NDC files, or a drug
   HCPCS/CPT code whose public descriptor or Part B generic name names an
   ingredient. An FDA product without substance names, as most products in the
   FDA excluded file are, borrows the ingredients common to the products under
   the same NDA, ANDA or BLA. Failing that, its FDA proprietary or
   nonproprietary name is matched against the dictionary. Monograph and
   unapproved "applications" are shared by unrelated products, so they are not
   used.
2. **history**: an NDC that none of those lists hold gets RxNorm ingredients
   from the FDA unfinished-drug files or from NLM RxNav NDC history (see below).
3. **name**: the description names a drug in the dictionary.
4. **code without ingredient**: a drug code links the row (a named HCPCS/CPT
   code, an FDA product, an ASP crosswalk NDC), but it names no RxNorm
   ingredient, and no history or name link applies.
5. **unlinked**: none of the above.

Only categories 1-3 tie a row to named ingredients. That is the headline share.

### Name dictionary

The dictionary is built from pinned files only:

- RxNorm prescribable ingredients (IN), precise ingredients (PIN) and brands
  (BN). Multiple-ingredient (MIN) names are not used.
- generated salt and ester readings ("ONDANSETRON HCL", "NAPROXEN SODIUM");
- brand names from FDA NDC NDA, BLA, ANDA and authorized-generic products.
  Products without substance names borrow them from other products under the
  same application number.
- a short curated list of pharmacy shorthand (NS, D5W, D20, LR, KCL, APAP,
  HCTZ, LIDO, BUPIV, EPI and similar), each pointing at RxNorm ingredients.

A name that two families claim at the same rank is dropped. The dictionary
holds 18,637 names; 2 were dropped this way.

### Matching rules

Matching is conservative:

- Longest name wins.
- A truncated word (HYDROCOD, PHENYLEPHR) or the first word of a longer name
  (CHOLESTYRAMINE) matches only if every name it could begin belongs to one
  ingredient family, and only when the description states a strength.
- A description with a lab, imaging, procedure or supply word does not link.
- A link needs a strength, a dosage form or a drug code or revenue code on
  the row.
- Common words and analytes (iron, zinc, calcium, sodium, glucose,
  hormones) link only with a strength or a drug code on the row.
- A name followed by FREE ("PHENYLALANINE FREE") does not link.
- A vaccine description whose only names are excipients does not link.
- **Diluent only.** Some descriptions name only a diluent or vehicle, such as
  saline, dextrose, water or lactated Ringer's (NS, D5W and similar). If such
  a description also has a word that is not a known form, unit, container or
  vehicle word, it does not link, and its reason is `diluent_only`. That other
  word is usually the drug, as in an antibiotic irrigation mixed in NS, a dye
  in NS or a research drug in D5W. Linking these rows to the diluent would
  miss the drug. 6,790 rows are left unlinked this way.
- D 5, D 10 and D 50 are not read as dextrose after VIT or VITAMIN, or before
  MCG, IU or UNITS.

Public descriptors (HCPCS long descriptors and FDA product names) are read
without the supply-word and diluent rules, because they are not hospital
shorthand.

### Results (rows)

| | rows | share of drug rows |
|---|---:|---:|
| drug-like rows | 4,741,538 | 100% |
| linked by code, with ingredients | 3,704,196 | 78.12% |
| linked by NDC history | 50,037 | 1.06% |
| linked by name | 735,030 | 15.50% |
| **tied to named ingredients (the three above)** | **4,489,263** | **94.68%** |
| code without ingredient | 103,174 | 2.18% |
| unlinked | 149,101 | 3.14% |

- **Headline.** 4,677,909 rows have a drug code or revenue code. Of these,
  94.61% are tied to named ingredients. By code alone the share is 79.18%, and
  by code or NDC history it is 80.25%.
- Another 2.21% of these rows have a drug code that names no ingredient. That
  makes 96.81% linked in any way. These rows are counted on their own and
  are not part of the headline.
- 63,629 more rows have no drug code or revenue code. They count as drug rows
  only because their description names a drug. They are all linked by name,
  so they are reported apart from the headline. Counting them, the share for
  all drug rows is 94.68%.
- 69 files have drug rows. The median file is at 86.2% by code and 95.9%
  overall. 38 files are at 95% or more, and 60 are at 90% or more. The lowest
  large file is Capital Health, at 35.2% by code and 82.2% overall.

These figures replace the earlier 97.17% on 4,857,390 rows, for four reasons:

- non-drug products are no longer drug rows;
- codes without ingredients are no longer counted as linked;
- diluent-only names no longer link;
- history links need RxNorm ingredients.

**Code without ingredient (103,174 rows).** 93,809 of these rows have only a
HCPCS/CPT drug code. Its public descriptor names nothing in the RxNorm
dictionary. Examples are vaccines billed by CPT code, radiopharmaceuticals and
contrast agents, cell and gene therapies, and withdrawn drugs. 9,364 rows have
an FDA product whose substances do not all map to RxNorm ingredients.

Code links by source:

| source | rows |
|---|---:|
| HCPCS/CPT drug codes | 2,422,431 |
| NDC via RxNorm | 2,379,606 |
| NDC via FDA substance names | 42,638 |
| NDC via FDA, ingredients borrowed by application | 57,262 |
| NDC via FDA, product name matched | 69,432 |
| NDC via ASP crosswalk | 2,231 |

Rows can have more than one code, so these counts overlap. They count rows
that report such a code, whether or not it yields an ingredient.

**Name links agree with codes.** 3,510,672 rows have both a code link with
ingredients and a name match:

- 95.38% name a subset of the code's ingredients;
- 3.93% overlap;
- 0.69% are disjoint.

### Hand checks

All samples are seeded, uniform random samples drawn after the changes above.
Each row was judged by reading its description.

| sample | rows | correct | partial | wrong |
|---|---:|---:|---:|---:|
| name links | 100 | 93 | 7 | 0 |
| NDC history links | 40 | 39 | 1 | 0 |
| name links that name only a diluent (a separate stratum) | 30 | 30 | 0 | 0 |

- A link that names only a diluent while the description names another drug
  counts as **wrong**. None of the 100 name links was one.
- The 7 partial name links are right, but each misses part of a mixture. The
  missed parts are:
  - bacitracin in a bacitracin-polymyxin ointment;
  - potassium phosphate in potassium and sodium phosphates;
  - the other vitamins in three multivitamin products, where the link named
    only the iron or vitamin K;
  - the other components of compound benzoin tincture;
  - the amino acids and calcium in a parenteral nutrition bag.
- The partial history link names glucose correctly. It also adds a vitamin D
  ingredient that the description does not name.
- Ingredient precision is 100% for both name and history links. Strict
  precision is 93.0% for name links and 97.5% for history links.

An independent review of the earlier version found that 11 of 40 sampled links
naming only a diluent were wrong. The diluent-only rule above is the fix. The
review also found 4 wrong links among 400 history links that it screened.

### NDCs that no pinned list holds

67,027 NDC occurrences on 418,772 rows hold no listing in RxNorm, the FDA NDC
files (finished and excluded) or the ASP crosswalk. By shape:

| shape | occurrences |
|---|---:|
| short (7-9 digits, often a charge number typed into the NDC column) | 33,033 |
| 11 digits | 17,128 |
| hyphenated | 14,598 |
| 10 digits | 2,268 |

Two more public sources give some of them RxNorm ingredients:

| source | occurrences with ingredients | rows |
|---|---:|---:|
| FDA NDC unfinished-drug file (pinned in `drugs/sources-ndc-extra.json`) | 498 (0.7%) | 1,417 (0.3%) |
| NLM RxNav `ndcstatus` with history (24,652 cached answers, digest pinned) | 17,629 (26.3%) | 67,912 (16.2%) |

The pinned FDA unfinished-excluded file adds nothing. Its products carry no
nonproprietary or substance names.

`vocab_extra/ndc_history.py` gives these as meanings for the NDC system:

- It skips placeholder names ("PROPRIETARY").
- A history link uses only the RxNorm ingredient RxCUIs from RxNav
  `historystatus`. The concept names that RxNav returns are never matched.
  This keeps out device names that contain an ingredient word, such as a
  glucose meter.
- An entry with no RxNorm ingredient is not a link. This leaves out bandages
  and compounding bases.
- If a row's history ingredients share nothing with the ingredients its
  description names, the history link is not used. These are usually NDCs
  that were typed wrongly. The row is unlinked with the reason
  `history_disjoint`; 1,941 rows are left out this way.

Rows that have both history ingredients and a name match:

| shape | rows | subset | overlap | disjoint |
|---|---:|---:|---:|---:|
| short | 3,225 | 91.1% | 2.7% | 1.1% |
| 10 digits | 1,158 | 83.2% | 9.8% | 3.2% |
| 11 digits | 29,484 | 82.7% | 8.3% | 5.1% |
| hyphenated | 18,111 | 86.6% | 3.6% | 2.0% |

The rest of each shape had no name match.

Some RxNav answers have status ALIEN. Their concept names come from the
vocabularies that list the NDC, and some of those are proprietary drug
compendia. `ndc_history.py` passes on a concept name only when the answer's
source list includes RxNorm or a U.S. government source (VANDF, MTHSPL,
MTHFDA). Otherwise it passes on only the RxCUIs, the status and the RxNorm
ingredients. No RxNav concept name is published.

### What is still unlinked (149,101 rows)

- 17,190 rows carry a lab, imaging or supply word and are left alone on
  purpose.
- 6,790 rows name only a diluent beside another word (see the matching rules).
- 1,941 rows have history ingredients that conflict with their description.
- The other 123,180 rows name nothing the dictionary knows:
  - pharmacy revenue-line charges that name no drug (025x/063x lines that
    give only the revenue code's subject);
  - compounding vehicles and house mixtures, such as mouthwash mixtures,
    cardioplegia and tumescent solutions;
  - dialysis and irrigation solutions sold by product line;
  - parenteral nutrition and multivitamins without a listed formula;
  - brachytherapy sources;
  - misspellings and withdrawn brands.

### Sources and notices

- RxNorm: courtesy of the U.S. National Library of Medicine. This product uses
  publicly available data from the U.S. National Library of Medicine (NLM),
  National Institutes of Health, Department of Health and Human Services. NLM
  is not responsible for the product and does not endorse or recommend this or
  any other product.
- RxNav answers were fetched at no more than 10 requests a second with a
  generic client identity, and are cached privately. The digest of the cache is
  pinned in `drugs/sources-ndc-extra.json`, and `ndc_history.py` refuses a cache
  that does not match it.
- FDA NDC Directory files (finished, excluded, unfinished, unfinished-excluded)
  are U.S. government works. FDA does not endorse this product.
- HCPCS Level II descriptors, ASP files and Part B Spending are from CMS. No
  revenue code or CPT descriptor text is reproduced here.

### Reproduce

```
python3 -B drug_names.py run RAW ARCHIVE OUT \
  --extra-archive EXTRA_ARCHIVE --ndc-extra RAW_ROOT --jobs 8
python3 -B drug_names.py publish OUT OUT/verdicts-names.jsonl \
  --history-verdicts OUT/verdicts-history.jsonl
python3 -B vocab_extra/ndc_history.py fetch NEED.json CACHE   # refresh RxNav answers
python3 -B vocab_extra/ndc_history.py manifest CACHE          # digest to pin
```

Two runs over the same inputs produce byte-identical links, samples and
aggregate (links sha256 `d9ca0927...`).
