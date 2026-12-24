"""Second Europe PMC pass: ask by DOI (any source) for papers the PMID pass did not return.

usage: enrich_epmc_gaps.py IDS_JSONL RAW_DIR
Reads the epmc-pmid-*.json.gz replies already in RAW_DIR, lists directory papers whose PMID or DOI
was not returned, and fetches those by DOI in batches of 30 as epmc-gap-NNNNN.json.
"""
import glob
import gzip
import json
import os
import re
import sys

from enrich_common import Limiter, chunks, read_ids
from enrich_epmc import fetch


def main(ids_path, raw):
    got_pmid, got_doi = set(), set()
    for path in glob.glob(os.path.join(raw, 'epmc-*.json.gz')):
        for r in json.load(gzip.open(path))['resultList']['result']:
            if r.get('pmid'):
                got_pmid.add(r['pmid'])
            if r.get('doi'):
                got_doi.add(r['doi'].lower())
    missing = sorted({r['doi'] for r in read_ids(ids_path)
                      if r.get('doi') and (r['pmid'] not in got_pmid if r.get('pmid') else r['doi'].lower() not in got_doi)
                      and r['doi'].lower() not in got_doi})
    print(len(missing), 'papers not yet returned by Europe PMC')
    limiter = Limiter(3)
    for number, group in chunks(missing, 30):
        if any(re.search(r'["\\\r\n]', d) for d in group):
            raise SystemExit('unexpected DOI delimiter')
        fetch(limiter, raw, 'epmc-gap-%05d.json' % number, ' OR '.join('DOI:"%s"' % d for d in group), len(group))


if __name__ == '__main__':
    main(*sys.argv[1:3])
