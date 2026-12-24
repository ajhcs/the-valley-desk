# Paper enrichment (enrich_*)

Collects, for every paper in the directory, what PubMed, Europe PMC and Crossref publish and the National Library of
Medicine's MeSH tree, and writes one gzipped JSON Lines file per subject, keyed by the site's own paper id.
Standard library only. Replies are kept whole under a raw directory (one gzip per request plus `manifest.jsonl` with URL,
time, size and SHA-256), so every later step can be replayed without the network.

Run order (IDS is one `{id, pmid, doi, year, published, type, venue, author_count, ...}` per line; LISTINGS is one
`{k, r}` per line with `r` the directory record):

```sh
python3 enrich_pubmed.py   IDS RAW/pubmed        # efetch XML, 200 PMIDs a request, 3 a second
python3 enrich_epmc.py     IDS RAW/epmc          # core records, 200 PMIDs / 30 DOIs a request (--reverse for a second worker)
python3 enrich_epmc_gaps.py IDS RAW/epmc         # DOI pass for papers the PMID pass missed
python3 enrich_crossref.py IDS RAW/crossref      # 100 DOIs a request, one request in flight
python3 enrich_inuse.py    RAW/pubmed inuse.json
python3 enrich_mesh.py     desc2026.xml inuse.json mesh-tree-2026.json.gz
python3 enrich_build.py    IDS LISTINGS RAW mesh-tree-2026.json.gz TMP     # TMP/paper-facts.jsonl.gz
python3 enrich_crossref_authors.py TMP/paper-facts.jsonl.gz RAW            # author lists no other source gave
python3 enrich_build.py    ... (again)           # picks the Crossref author lists up
python3 enrich_subjects.py TMP/paper-facts.jsonl.gz LISTINGS OUT
python3 enrich_check.py    OUT IDS REPORT.json 50 SEED                     # compare random papers with PubMed's own text
```

Rechecks (D230): `enrich_recheck.py retractions` (monthly) and `enrich_recheck.py recent` (quarterly).

| file | content | problems |
|---|---|---|
| mesh.jsonl.gz | `state` (headings / awaiting / not-indexed / none), every heading with UI, major mark and qualifiers, author keywords apart, each keyword's matching heading | D082 D028 D130 |
| funding.jsonl.gz | `funders` (one canonical name list, NIH institutes under NIH), raw `grants`, `funder_source` | D116 |
| journal.jsonl.gz | ISSN, ISSN-L, NLM id, one display `name` per journal key, publication types, `abstract_supplement` | D265 D282 |
| dates.jsonl.gz | `published`, `precision` (year / month / day), why, electronic and journal-issue dates | D126 |
| notices.jsonl.gz | retracted now, corrections, expressions of concern, open access now, abstract licence, check dates | D230 |
| citations.jsonl.gz | citation counts with source and date, reference totals, references that are directory papers | D109 |
| authors.jsonl.gz | author list up to 200 with ORCID and matched institution ids | D154 D178 |
| institutions.jsonl.gz | institutions with every ancestor added; county where a single-site institution settles it | D288 D205 |
| mesh-tree-2026.json.gz | MeSH 2026 reduced to headings in use and their ancestors, tree numbers and entry terms | D036 D099 |
| coverage.json | share of papers with each field, overall and by year | all |

Abstracts are never copied. `notices.abstract` says whether one exists and whether its licence (CC0, CC BY, CC BY-SA)
would allow storing it.

## Into the directory

```sh
python3 pack_enrichment.py OUT TMP/paper-facts.jsonl.gz LISTINGS enrichment [UNPLACED]   # enrichment/<year>.jsonl.gz
python3 apply_enrichment.py LISTINGS_WITH_KIND papers.jsonl                              # one full record per changed paper
python3 validate.py papers.jsonl
python3 ../../ops/load-research.py --publications papers.jsonl > papers.sql
```

`apply_enrichment.py` reads `{"kind": "publication", "record": {...}}` lines. Export them from the live directory right
before loading, so papers added since the collection keep their records. UNPLACED lists papers whose matched institution
names no place in the nine counties. They are left alone until someone reviews them.

The nightly and weekly jobs write the same fields for new papers through `selected_terms()` and `funders()` in
`project.py`. Citation counts, directory references and notices come only from this collection.

`enrichment/mesh-tree-2026.json.gz` holds the MeSH 2026 headings in use, their ancestors, tree numbers and entry terms.
No page reads it yet. A subject search that should include narrower headings can use it, with one exception to handle:
MeSH files pulmonary hypertension under Hypertension.
