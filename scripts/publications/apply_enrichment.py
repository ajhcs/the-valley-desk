"""Add the packed paper facts to current directory records and write the changed ones for ops/load-research.py.

usage: apply_enrichment.py LISTINGS_JSONL OUT_JSONL

LISTINGS_JSONL holds one {"kind": "publication", "record": {...}} per line, as read from research_listings. A paper the
collection does not know, and every value it lacks, stays as it is. Names already on the site are kept: only a byline the
site had cut short takes the source's full list.
"""
import glob
import gzip
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGISTRY = HERE.parents[1] / 'src/content/public-directory-institutions.json'
CHECKED = '2026-12-23'
SHOWN = 30


def facts():
    out = {}
    for path in sorted(glob.glob(str(HERE / 'enrichment' / '*.jsonl.gz'))):
        with gzip.open(path, 'rt', encoding='utf-8') as stream:
            for row in map(json.loads, stream):
                out[row['id']] = row
    return out


def connection(record, added, registry):
    """The evidence sentence again, with the institutions PubMed's affiliations add."""
    named = sorted({s for a in record['authors'] for s in a.get('institutions', [])} & set(record['institutions']) | set(added))
    parents = sorted(set(record['institutions']) - set(named))
    text = ('An author affiliation on the PubMed record names ' if len(named) == 1 else 'Author affiliations on the PubMed record name ')
    text += ', '.join(registry[s]['name'] for s in named)
    if parents:
        text += ', with ' + ', '.join(registry[s]['name'] for s in parents) + ' linked by the institution reference'
    return text if text.endswith('.') else text + '.'


def apply(old, new, registry, titles):
    """One record with the collected facts. `titles` maps every current paper id to (title, published)."""
    record = dict(old)
    record['terms'] = new['terms']
    record['major_terms'] = new.get('major', [])
    record['keywords'] = new.get('keywords', [])
    record['funders'] = new.get('funders', [])
    for key in ('indexing', 'issn_l', 'published', 'venue', 'open_access', 'retracted', 'notices'):
        if key in new:
            record[key] = new[key]
    if 'cited_by' in new:
        record['citations'] = {'count': new['cited_by'][0], 'source': 'Europe PMC', 'checked': new['cited_by'][1]}
    link = lambda ids: [{'id': i, 'title': titles[i][0]} for i in ids if i in titles]
    if cites := link(new.get('cites', [])):
        record['cites'] = cites
    here = sorted((i for i in new.get('cited_here', []) if i in titles), key=lambda i: (titles[i][1] or '', i), reverse=True)
    if here:
        record['cited_here'] = {'count': len(here), 'papers': link(here[:SHOWN])}
    institutions = {*old['institutions'], *new.get('add_institutions', []), *new.get('add_parents', [])}
    record['institutions'] = sorted(institutions)
    if 'add_counties' in new:
        record['counties'] = sorted({*old['counties'], *new['add_counties']})
        record['label'] = 'Verified'
    if 'author_institutions' in new and ('authors' in new or len(old['authors']) == old['author_count']):
        people = ([{'name': name, 'orcid': orcid, 'regional': False} for name, orcid in new['authors']] if 'authors' in new
                  else [dict(a) for a in old['authors']])
        if 'authors' in new:
            # The names the site already has stay, suffixes such as Jr included, and so does each regional mark.
            names = {person['name']: person for person in people}
            for author in old['authors']:
                same = names.get(author['name']) or names.get(author['name'].rsplit(' ', 1)[0])
                if same:
                    same.update(name=author['name'], regional=author['regional'] or same['regional'])
                elif author['regional']:
                    people = []  # Another spelling of the whole byline: keep the site's.
                    break
        if len(people) == old['author_count']:
            for index, slugs in new['author_institutions']:
                people[index].update(regional=True, institutions=sorted(slugs))
            record['authors'] = people
    if 'add_institutions' in new or 'add_parents' in new:
        record['connection'] = connection(record, new.get('add_institutions', []), registry)
        if record['pmid']:
            record['source'] = f"https://pubmed.ncbi.nlm.nih.gov/{record['pmid']}/"
    if record != old:
        record['checked'] = max(old['checked'], CHECKED)
    return record


def main(listings, out):
    registry = {r['id']: r for r in json.loads(REGISTRY.read_text())}
    with open(listings, encoding='utf-8') as stream:
        records = [row['record'] for row in map(json.loads, stream) if row['kind'] == 'publication']
    titles = {r['id']: (r['title'], r['published']) for r in records}
    known, counts = facts(), Counter()
    with open(out, 'w', encoding='utf-8') as stream:
        for old in sorted(records, key=lambda r: r['id']):
            if old['id'] not in known:
                counts['not collected'] += 1
                continue
            record = apply(old, known[old['id']], registry, titles)
            if record == old:
                counts['unchanged'] += 1
                continue
            counts['changed'] += 1
            counts.update(k for k in record if record[k] != old.get(k))
            stream.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + '\n')
    print(json.dumps(counts))


if __name__ == '__main__':
    main(*sys.argv[1:3])
