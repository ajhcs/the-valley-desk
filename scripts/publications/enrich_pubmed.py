"""Fetch PubMed records (E-utilities efetch, XML) for every directory paper that has a PMID.

usage: enrich_pubmed.py IDS_JSONL RAW_DIR [--limit N]
IDS_JSONL has one object per line with keys id, pmid. At most 3 requests a second, no key.
Batches of 200 PMIDs are sorted, so batch N always holds the same PMIDs for one id list.
"""
import argparse
import os

from enrich_common import Limiter, chunks, http, read_ids, store

URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi'
BATCH = 200


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('ids')
    parser.add_argument('raw')
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()
    pmids = sorted({row['pmid'] for row in read_ids(args.ids) if row.get('pmid')}, key=int)
    limiter = Limiter(3)
    for number, group in chunks(pmids, BATCH):
        if args.limit and number >= args.limit:
            break
        name = 'pubmed-%05d.xml' % number
        if os.path.exists(os.path.join(args.raw, name + '.gz')):
            continue
        data = {'db': 'pubmed', 'retmode': 'xml', 'id': ','.join(group)}
        status, payload = http(URL, data=data, limiter=limiter)
        if status != 200 or b'</PubmedArticleSet>' not in payload:
            raise SystemExit('bad reply for batch %d: %s' % (number, status))
        store(args.raw, name, URL + '?db=pubmed&retmode=xml&id=' + group[0] + ',...(%d ids)' % len(group),
              status, payload)
        print(name, len(group), len(payload), flush=True)


if __name__ == '__main__':
    main()
