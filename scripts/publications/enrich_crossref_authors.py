"""Fetch Crossref author lists for papers that neither PubMed nor Europe PMC could give one for.

usage: enrich_crossref_authors.py PAPER_FACTS_GZ RAW_DIR
Reads paper-facts.jsonl.gz (from enrich_build.py), takes papers whose author list is empty and that
have a DOI, and stores select=DOI,author replies in RAW_DIR/crossref-authors/. Run enrich_build.py again.
"""
import gzip
import json
import os
import sys
import urllib.parse

from enrich_common import Limiter, chunks, http, store

BASE = 'https://api.crossref.org/works'


def main(facts, raw):
    dois = []
    for line in gzip.open(facts):
        f = json.loads(line)
        if not f['authors']['listed'] and f['id'].startswith('doi:'):
            dois.append(f['id'][4:])
    dois = sorted(set(dois))
    print(len(dois), 'papers without an author list')
    limiter = Limiter(1)
    out = os.path.join(raw, 'crossref-authors')
    for number, group in chunks([d for d in dois if ',' not in d], 100):
        name = 'authors-%05d.json' % number
        if os.path.exists(os.path.join(out, name + '.gz')):
            continue
        query = urllib.parse.urlencode({'filter': ','.join('doi:' + d for d in group), 'rows': 100, 'select': 'DOI,author'})
        status, payload = http(BASE + '?' + query, limiter=limiter)
        store(out, name, BASE + '?filter=doi:' + group[0] + ',...(%d)&select=DOI,author' % len(group), status, payload)
        print(name, len(group), flush=True)


if __name__ == '__main__':
    main(*sys.argv[1:3])
