"""Fetch Europe PMC core records for every directory paper.

usage: enrich_epmc.py IDS_JSONL RAW_DIR [--limit N]
Papers with a PMID are asked for in batches of 200 (EXT_ID, source MED); papers without one,
in batches of 30 by DOI (any source). Replies are kept whole; nothing is filtered here.
Europe PMC asks for no key; this uses 3 requests a second from one thread.
"""
import argparse
import json
import os
import re

from enrich_common import Limiter, chunks, http, read_ids, store

URL = 'https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST'


def fetch(limiter, raw, name, query, expect):
    if os.path.exists(os.path.join(raw, name + '.gz')):
        return
    data = {'query': query, 'resultType': 'core', 'format': 'json', 'pageSize': 1000}
    status, payload = http(URL, data=data, limiter=limiter)
    reply = json.loads(payload)
    if status != 200 or reply.get('hitCount', 0) > 1000:
        raise SystemExit('bad reply for %s: %s %s' % (name, status, reply.get('hitCount')))
    store(raw, name, URL + ' ' + query[:120] + '...', status, payload)
    print(name, expect, reply.get('hitCount'), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('ids')
    parser.add_argument('raw')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--reverse', action='store_true', help='work from the last batch (a second worker)')
    args = parser.parse_args()
    rows = read_ids(args.ids)
    limiter = Limiter(3)
    pmids = sorted({r['pmid'] for r in rows if r.get('pmid')}, key=int)
    batches = list(chunks(pmids, 200))
    for number, group in (reversed(batches) if args.reverse else batches):
        if args.limit and number >= args.limit:
            break
        query = '(' + ' OR '.join('EXT_ID:' + p for p in group) + ') AND SRC:MED'
        fetch(limiter, args.raw, 'epmc-pmid-%05d.json' % number, query, len(group))
    dois = sorted({r['doi'] for r in rows if r.get('doi') and not r.get('pmid')})
    for number, group in chunks(dois, 30):
        if args.limit and number >= args.limit:
            break
        if any(re.search(r'["\\\r\n]', d) for d in group):
            raise SystemExit('unexpected DOI delimiter')
        query = ' OR '.join('DOI:"%s"' % d for d in group)
        fetch(limiter, args.raw, 'epmc-doi-%05d.json' % number, query, len(group))


if __name__ == '__main__':
    main()
