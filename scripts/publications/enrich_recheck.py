"""Scheduled re-checks (D230): monthly retraction sweep and quarterly refresh of recent papers.

usage:
  enrich_recheck.py retractions IDS_JSONL SINCE_YYYY-MM-DD OUT_JSONL
      Crossref lists every retraction notice registered since SINCE (filter update-type:retraction,
      from-update-date); the ones whose target DOI is a directory paper are written to OUT_JSONL.
  enrich_recheck.py recent IDS_JSONL YEARS OUT_IDS_JSONL
      Writes the subset of papers published in the last YEARS years; run enrich_pubmed.py,
      enrich_epmc.py and enrich_crossref.py on that file with a new dated RAW_DIR to re-read headings,
      open-access status and notices, then enrich_build.py / enrich_subjects.py.
"""
import datetime
import json
import sys
import urllib.parse

from enrich_common import Limiter, http, read_ids

BASE = 'https://api.crossref.org/works'


def retractions(ids_path, since, out):
    directory = {r['doi'].lower(): r['id'] for r in read_ids(ids_path) if r.get('doi')}
    limiter = Limiter(1)
    cursor, found, seen = '*', [], 0
    while True:
        query = urllib.parse.urlencode({'filter': 'update-type:retraction,from-update-date:' + since,
                                        'select': 'DOI,update-to,created', 'rows': 1000, 'cursor': cursor})
        status, body = http(BASE + '?' + query, limiter=limiter)
        message = json.loads(body)['message']
        items = message['items']
        if not items:
            break
        seen += len(items)
        for item in items:
            for update in item.get('update-to') or []:
                target = (update.get('DOI') or '').lower()
                if update.get('type') == 'retraction' and target in directory:
                    found.append({'id': directory[target], 'doi': target, 'notice_doi': item['DOI'],
                                  'notice_date': (update.get('updated') or {}).get('date-time')})
        cursor = message['next-cursor']
    with open(out, 'w') as stream:
        for row in sorted(found, key=lambda r: r['id']):
            stream.write(json.dumps(row) + '\n')
    print(seen, 'retraction notices since', since, '-', len(found), 'are for directory papers')


def recent(ids_path, years, out):
    cutoff = datetime.date.today().year - int(years)
    with open(out, 'w') as stream:
        n = 0
        for r in read_ids(ids_path):
            if r.get('year') and int(r['year']) > cutoff - 0:
                stream.write(json.dumps(r) + '\n')
                n += 1
    print(n, 'papers from', cutoff + 1, 'on')


if __name__ == '__main__':
    if sys.argv[1] == 'retractions':
        retractions(*sys.argv[2:5])
    else:
        recent(*sys.argv[2:5])
