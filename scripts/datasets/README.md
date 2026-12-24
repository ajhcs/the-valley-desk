# Datasets pipeline (phase 1)

Builds dataset listings from two sources: accessions in our papers (Europe PMC annotations, classified from PMC full text) and DataCite datasets whose creators carry a regional institution ROR. Python 3 standard library only. Each stage caches to disk and skips finished work.

```sh
export TVD_DATASETS_WORK=/workspace/build/builderbob/tvd-datasets-phase1   # private, mode 0700
export PATH=/workspace/build/builderbob/tvd-datasets-phase1/bin:$PATH        # node -> Node 24, for wrangler
export CLOUDFLARE_ACCOUNT_ID=...   # export runs one read-only SELECT against production D1
PHASE0=/workspace/build/builderbob/tvd-datasets-phase0 python3 -I -B scripts/datasets/run.py
python3 -I -B scripts/datasets/validate.py
```

| Stage | Script | Output in the work directory |
|---|---|---|
| export | `s1_export.py` | `papers.json` (visible publications with a PMCID) |
| annotations | `s2_annotations.py` | `annotations/`, `candidate-mentions.jsonl` |
| fulltext | `s3_fulltext.py` | `fulltext/<PMCID>.json.gz` (text blocks only, gzip) |
| classify | `s4_classify.py` | `mentions-classified.jsonl` (rules v3) |
| repos | `s5_repos.py` | `repo-cache/` (GEO, BioProject, SRA, assembly, dbGaP, EGA, PRIDE, RCSB, EMDB, BioStudies, DataCite) |
| datacite | `s6_datacite.py` | `datacite-inst/` |
| build | `build.py`, `datacite_rules.py` | `datasets.jsonl`, `dataset-sources.json`, `reuse-decisions.jsonl`, `code-candidates.jsonl`, `spot-check-50.jsonl`, `build-stats.json` |
| validate | `validate.py` | exit status |
| report | `report.py` | `report.md` |

Requests use the generic User-Agent `valley-desk-research/1.0`, at most 3 concurrent requests per host, about 3 per second to NCBI, and backoff on errors and 429s. Caches keep only the fields the listings need; contact names, emails and phone numbers are not stored.

Classification starts from the phase 0 rules. An explicit reuse cue takes precedence over a deposit cue. The build checks public release dates and conflicting publication claims against the repository’s own citations. The private reuse evidence records citation coverage separately from the decision.

DataCite records need a health or biomedical signal in their title, description or subjects. The build reports exclusions by source and rule. Generic supplements are excluded from both sources.

**Verified** requires a repository submitter or DataCite creator with a regional registry match. Company names need a matching regional location. County attribution uses registry home counties. **Listed** identifies datasets whose producing paper supplies the regional connection.

For a historical recall build, set `TVD_DATASETS_REPLAY` to the prior immutable `reuse-decisions.jsonl`. The build rechecks only the prior date-based rejections. Missing public dates preserve the previous rejection. Build metadata records the replay status and any regional medical-creator rescue.

`paper_provenance` records whether each paper produced the dataset or is linked to it. The producing label requires a matching repository citation or explicit evidence in the paper. A repository title or a supported paper description can supply the summary when a repository description is missing.

## License, size and registration date

`listing-metadata.jsonl.gz` holds what each repository states for 1,398 datasets and 2,127 software listings, read on
2026-12-23. `apply_listing_metadata.py LISTINGS OUT` adds it to current listings and writes the files for
`ops/load-research.py`. The nightly job keeps a license read from a repository's own file until GitHub names one.
