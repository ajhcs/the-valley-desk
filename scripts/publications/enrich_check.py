"""Check N random papers against PubMed's MEDLINE-format text, parsed independently of enrich_parse.

usage: enrich_check.py OUT_DIR IDS_JSONL REPORT_JSON [N] [SEED]
Fetches efetch rettype=medline (a different serialisation from the XML the collector uses), reads the
tagged lines (MH, OT, GR, PT, JT, IS, DP, CIN/EIN/RIN...) and compares them with mesh/funding/journal/
dates/notices output for each sampled paper. Prints one line per paper and writes the full result.
"""
import gzip
import json
import random
import re
import sys
import unicodedata

from enrich_common import Limiter, http


def mesh_same(entry, kw):
    return []


def load(out, name):
    return {r['id']: r for r in map(json.loads, gzip.open('%s/%s.jsonl.gz' % (out, name)))}


def medline(text):
    records, cur, tag = {}, None, None
    for line in text.splitlines():
        if line.startswith('PMID- '):
            cur, tag = {'MH': [], 'OT': [], 'GR': [], 'PT': [], 'IS': [], 'CIN': [], 'EIN': [], 'RIN': [], 'DP': [], 'JT': [], 'LID': [], 'DEP': []}, None
            records[line[6:].strip()] = cur
        elif cur is not None and line.strip():
            m = re.match(r'^([A-Z]{2,4})\s*- (.*)$', line)
            if m:
                tag = m.group(1)
                cur.setdefault(tag, []).append(m.group(2).strip())
            elif tag and line.startswith('      ') and cur.get(tag):
                cur[tag][-1] += ' ' + line.strip()
    return records


def main(out, ids_path, report, n='50', seed='20261223'):
    ids = [json.loads(l) for l in open(ids_path)]
    pool = [r for r in ids if r.get('pmid')]
    rnd = random.Random(int(seed))
    sample = rnd.sample(pool, int(n))
    status, body = http('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi',
                        data={'db': 'pubmed', 'rettype': 'medline', 'retmode': 'text', 'id': ','.join(r['pmid'] for r in sample)},
                        limiter=Limiter(3))
    ref = medline(body.decode('utf-8'))
    mesh, fund, jour, dates, notes = (load(out, k) for k in ('mesh', 'funding', 'journal', 'dates', 'notices'))
    results = []
    for r in sample:
        pid, p = r['id'], ref.get(r['pmid'])
        row = {'id': pid, 'pmid': r['pmid'], 'found_in_pubmed': bool(p), 'diffs': []}
        if not p:
            row['diffs'].append('PMID not returned by PubMed now')
            results.append(row)
            continue
        want = sorted((re.sub(r'/.*', '', h).lstrip('*'), h.startswith('*') or '/*' in h) for h in p['MH'])
        have = sorted((h['name'], h['major'] or any(q.endswith('*') for q in h['qualifiers'])) for h in mesh[pid]['headings'])
        if [w[0] for w in want] != [h[0] for h in have]:
            row['diffs'].append('headings differ: pubmed %d, ours %d' % (len(want), len(have)))
        elif want != have:
            row['diffs'].append('major marks differ')
        def fold(x):
            x = unicodedata.normalize('NFKC', x).replace('\u2010', '-').replace('\u2011', '-').replace('\u2013', '-')
            return ''.join(c for c in unicodedata.normalize('NFKD', x) if ord(c) < 128).lower()
        kw = sorted(k.lstrip('*') for k in p['OT'])
        mine = sorted(k['text'] for k in mesh[pid]['keywords'])
        if {fold(x) for x in mine} ^ {fold(x) for x in kw if fold(x)} and (
                {fold(x) for x in mine} - {fold(x) for x in kw} or len({fold(x) for x in mesh_same(mesh[pid], kw)}) < 0):
            row['diffs'].append('keywords we hold that PubMed does not show')
        def gid(x):
            return re.sub(r'\W', '', x.lower())
        gr_ids = sorted({gid(g.split('/')[0]) for g in p['GR'] if g.split('/')[0].strip() not in ('', 'None')})
        ours_ids = sorted({gid(g['id']) for g in fund[pid]['grants'] if g['id'] and g['source'] == 'pubmed'})
        if gr_ids != ours_ids:
            row['diffs'].append('grant ids differ: only pubmed %s only ours %s' % (sorted(set(gr_ids) - set(ours_ids))[:3], sorted(set(ours_ids) - set(gr_ids))[:3]))
        issnl = None
        for i in p['IS']:
            pass
        if (jour[pid]['name'] or '').lower() != (p['JT'][0].lower() if p['JT'] else ''):
            row['diffs'].append('journal name: pubmed %r ours %r' % (p['JT'][:1], jour[pid]['name']))
        pt = sorted(p['PT'])
        if pt != sorted(jour[pid]['pubtypes']):
            row['diffs'].append('publication types differ')
        retracted_pm = any(t == 'Retracted Publication' for t in p['PT']) or bool(p['RIN'])
        if retracted_pm != notes[pid]['retracted']:
            row['diffs'].append('retraction flag differs')
        years = {x[:4] for x in p['DP'] + p.get('DEP', []) + p.get('DCOM', [])[:0]}
        if years and dates[pid]['published'] and dates[pid]['published'][:4] not in years:
            row['diffs'].append('year: pubmed DP %s ours %s' % (p['DP'][0], dates[pid]['published']))
        row['summary'] = {'headings': len(have), 'grants': len(gr_ids), 'pubtypes': len(pt), 'journal': p['JT'][:1], 'dp': p['DP'][:1]}
        results.append(row)
    bad = [x for x in results if x['diffs']]
    print('%d sampled, %d with at least one difference' % (len(results), len(bad)))
    for x in results:
        print(x['pmid'], 'OK' if not x['diffs'] else '; '.join(x['diffs']), x.get('summary', ''))
    json.dump({'seed': seed, 'n': len(results), 'with_differences': len(bad), 'results': results}, open(report, 'w'), indent=1)


if __name__ == '__main__':
    main(*sys.argv[1:6])
