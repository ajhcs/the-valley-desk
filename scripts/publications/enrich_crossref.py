"""Fetch Crossref metadata (funders, reference list, citation count, licence, ISSN, notices) by DOI.

usage: enrich_crossref.py IDS_JSONL RAW_DIR [--limit N]
Public pool, no key or contact address: one request in flight and one start a second (the
pool's published limit). 100 DOIs a request through filter=doi:...; a DOI that contains a comma
is fetched alone from /works/{doi}.
"""
import argparse
import glob
import gzip
import json
import os
import urllib.parse

from enrich_common import Limiter, chunks, http, read_ids, store

SELECT = ('DOI,funder,reference,references-count,is-referenced-by-count,ISSN,issn-type,license,'
          'relation,update-to,updated-by,published,issued,type,container-title,abstract')
BASE = 'https://api.crossref.org/works'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('ids')
    parser.add_argument('raw')
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()
    dois = sorted({r['doi'] for r in read_ids(args.ids) if r.get('doi')})
    odd = [d for d in dois if ',' in d]
    dois = [d for d in dois if ',' not in d]
    # DOIs an earlier run (any batch size) already stored are not asked for again.
    have = set()
    for path in glob.glob(os.path.join(args.raw, 'crossref-[0-9r]*.json.gz')):
        have.update(i['DOI'].lower() for i in json.load(gzip.open(path))['message']['items'])
    dois = [d for d in dois if d.lower() not in have]
    print(len(dois), 'DOIs still to fetch', flush=True)
    limiter = Limiter(1)
    for number, group in chunks(dois, 100):
        if args.limit and number >= args.limit:
            break
        name = 'crossref-r%05d.json' % number
        if os.path.exists(os.path.join(args.raw, name + '.gz')):
            continue
        query = urllib.parse.urlencode({'filter': ','.join('doi:' + d for d in group), 'rows': 100,
                                        'select': SELECT})
        status, payload = http(BASE + '?' + query, limiter=limiter)
        if status != 200:
            raise SystemExit('bad reply %s for %s' % (status, name))
        store(args.raw, name, BASE + '?filter=doi:' + group[0] + ',...(%d)' % len(group), status, payload)
        print(name, len(group), len(json.loads(payload)['message']['items']), flush=True)
    for doi in odd:
        name = 'crossref-single-%s.json' % urllib.parse.quote(doi, safe='')
        if os.path.exists(os.path.join(args.raw, name + '.gz')):
            continue
        status, payload = http(BASE + '/' + urllib.parse.quote(doi, safe='/') + '?select=' + SELECT,
                               limiter=limiter)
        store(args.raw, name, BASE + '/' + doi, status, payload)


if __name__ == '__main__':
    main()
