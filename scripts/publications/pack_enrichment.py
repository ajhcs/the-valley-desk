"""Reduce the collected paper facts to what a directory record shows, one gzipped JSON Lines file per year.

usage: pack_enrichment.py SUBJECTS_DIR FACTS_GZ LISTINGS_JSONL OUT_DIR

SUBJECTS_DIR and FACTS_GZ come from enrich_subjects.py and enrich_build.py. A key is written only when it has a value,
so apply_enrichment.py leaves the record's own value alone for every key that is missing.
"""
import gzip
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from enrich_names import keyword_key
from project import plain

REGISTRY = Path(__file__).resolve().parents[2] / 'src/content/public-directory-institutions.json'
COLLECTED = '2026-12-23'
NOTICES = {'ErratumIn': 'correction', 'crossref:correction': 'correction', 'crossref:erratum': 'correction',
           'crossref:corrigendum': 'correction', 'crossref:addendum': 'addendum', 'RetractionIn': 'retraction',
           'crossref:retraction': 'retraction', 'ExpressionOfConcernIn': 'expression of concern',
           'crossref:expression_of_concern': 'expression of concern', 'crossref:removal': 'removal', 'crossref:withdrawal': 'withdrawal'}
STATES = {'awaiting': 'awaiting', 'not-indexed': 'not indexed'}


def tidy(values, seen=()):
    """Plain one-line text, each label once whatever its capitals or plural. Typeset formulas repeat the words beside them."""
    out, seen = [], set(seen)
    for value in values:
        text = plain(re.sub(r'\$\$.*?\$\$', ' ', value, flags=re.S))
        if text and (key := keyword_key(text)) and key not in seen:
            seen.add(key)
            out.append(text)
    return out


def subject(folder, name):
    with gzip.open(Path(folder) / f'{name}.jsonl.gz', 'rt', encoding='utf-8') as stream:
        return {row['id']: row for row in map(json.loads, stream)}


def notices(row):
    """Corrections, concerns and retractions of one paper, one entry per notice, linked to the notice itself."""
    out = {}
    for n in row['notices']:
        kind = NOTICES.get(n['type'])
        if not kind:
            continue
        doi = n.get('doi') or next(iter(re.findall(r'doi: (10\.\S+?)\.?$', n.get('source') or '')), None)
        url = f'https://doi.org/{doi.lower()}' if doi else f"https://pubmed.ncbi.nlm.nih.gov/{n['pmid']}/" if n.get('pmid') else None
        if url and (kind, url) not in out:
            out[kind, url] = {'type': kind, 'url': url}
    return [out[key] for key in sorted(out)]


def main(folder, facts_path, listings_path, out_dir):
    registry = {r['id']: r for r in json.loads(REGISTRY.read_text())}
    with open(listings_path, encoding='utf-8') as stream:
        listings = {row['k']: row['r'] for row in map(json.loads, stream)}
    with gzip.open(facts_path, 'rt', encoding='utf-8') as stream:
        placed = {row['id']: row['institutions']['counties'] for row in map(json.loads, stream)}
    s = {name: subject(folder, name) for name in ('mesh', 'funding', 'journal', 'dates', 'notices', 'citations', 'authors')}
    cited_here = defaultdict(list)
    for identifier, row in s['citations'].items():
        for target in row['references']['in_directory']:
            if target in listings and target != identifier:
                cited_here[target].append(identifier)
    files, counts, review = defaultdict(list), Counter(), []
    for identifier in sorted(listings):
        old, row = listings[identifier], {'id': identifier}
        mesh, date, note, cite, people = (s[k][identifier] for k in ('mesh', 'dates', 'notices', 'citations', 'authors'))
        row['terms'] = tidy(h['name'] for h in mesh['headings'])
        row['major'] = [t for t in tidy(h['name'] for h in mesh['headings'] if h['major']) if t in row['terms']]
        headings = set(row['terms'])
        row['keywords'] = tidy((k['text'] for k in mesh['keywords'] if k['heading'] not in headings), map(keyword_key, headings))
        if not row['terms'] and not row['keywords']:
            row['keywords'] = old['terms']  # The publisher's own page gave these.
        row['indexing'] = STATES.get(mesh['state'])
        if date['published'] and date['published'] <= COLLECTED and (not old['published'] or date['precision'] == 'month' and len(old['published']) == 10):
            row['published'] = date['published'][:7] if date['precision'] == 'month' else date['published']
        row['venue'] = s['journal'][identifier]['name'] if s['journal'][identifier]['name'] != old['venue'] else None
        row['issn_l'] = s['journal'][identifier]['issnl']
        row['funders'] = tidy(f['name'] for f in s['funding'][identifier]['funders'])
        row['cited_by'] = next(([c['count'], c['date'] or COLLECTED] for c in cite['cited_by'] if c['source'] == 'europepmc'), None)
        row['cites'] = sorted(t for t in cite['references']['in_directory'] if t in listings and t != identifier)
        row['cited_here'] = sorted(cited_here[identifier])
        row['notices'] = notices(note)
        row['retracted'] = note['retracted'] and not old['retracted'] or None
        oa = note['open_access'] or {}
        if oa.get('open') and oa.get('url') and (old['open_access'] or {}).get('status') != 'open':
            row['open_access'] = {'status': 'open', 'license': oa['license'], 'url': oa['url']}

        # Institutions: add one only when an affiliation names it at a place in the nine counties; parents follow.
        listed = set(old['institutions'])
        found = set(s_ for a in people['authors'] for s_ in a['institutions']) - listed
        added = {slug for slug in found if placed[identifier].get(slug)}
        if found - added:
            review.append({'id': identifier, 'listed': sorted(listed), 'unplaced': sorted(found - added)})
        parents = set()
        for slug in listed | added:
            slug = registry[slug]['parent']
            while slug:
                parents.add(slug)
                slug = registry[slug]['parent']
        row['add_institutions'] = sorted(added)
        row['add_parents'] = sorted(parents - listed - added)
        counties = {c for slug in added for c in placed[identifier][slug]}
        if not old['counties'] and not counties:
            # An institution with one site in the region settles the county (README, pilot inclusion).
            named = {slug for a in people['authors'] for slug in a['institutions']} & listed
            counties = {registry[slug]['sites'][0]['county'] for slug in named if len(registry[slug]['sites']) == 1}
        row['add_counties'] = sorted(counties - set(old['counties']))
        # Authors: match by position, which holds only when both lists have the same length.
        final = listed | added | parents
        if people['source_count'] == old['author_count'] and not people['truncated']:
            at = [[slug for slug in a['institutions'] if slug in final] for a in people['authors']]
            if len(old['authors']) < old['author_count'] and people['source'] != 'crossref':
                row['authors'] = [[plain(a['name']), a['orcid']] for a in people['authors']]
            if len(old['authors']) == old['author_count'] or 'authors' in row:
                row['author_institutions'] = [[i, slugs] for i, slugs in enumerate(at) if slugs]
        row = {k: v for k, v in row.items() if v or k in ('id', 'terms')}
        counts.update(row.keys())
        files[(row.get('published') or old['published'] or '0000')[:4] if (old['published'] or '')[:4] in ('2023', '2024', '2025', '2026') else 'other'].append(row)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for name, rows in sorted(files.items()):
        text = ''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n' for r in rows)
        (out / f'{name}.jsonl.gz').write_bytes(gzip.compress(text.encode(), 9, mtime=0))
    print(json.dumps(counts))
    return review


if __name__ == '__main__':
    unplaced = main(*sys.argv[1:5])
    if len(sys.argv) > 5:
        Path(sys.argv[5]).write_text(''.join(json.dumps(r) + '\n' for r in unplaced))
