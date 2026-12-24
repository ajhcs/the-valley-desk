"""Write the per-subject gzipped JSON Lines files (keyed by the site's own paper id) from paper-facts.

usage: enrich_subjects.py FACTS_GZ LISTINGS_JSONL OUT_DIR
Files written (one object per paper, sorted by id, gzip mtime 0 so reruns give the same bytes):
  mesh.jsonl.gz          subject headings with major marks, kept apart from author keywords (D082 D028 D130)
  funding.jsonl.gz       grants and canonical funder names (D116)
  journal.jsonl.gz       ISSN / ISSN-L, one display name, publication types, abstract-supplement flag (D265 D282)
  dates.jsonl.gz         publication date with precision (D126)
  notices.jsonl.gz       retractions, corrections, open access now, check dates (D230)
  citations.jsonl.gz     citation counts with source and date, references kept as counts and in-directory links (D109)
  authors.jsonl.gz       full author list up to 200 with matched institution ids (D154 D178)
  institutions.jsonl.gz  institution ids with parents added, county where one site settles it (D288 D205)
  coverage.json          shares of papers with each field, overall and by year
"""
import collections
import gzip
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from enrich_names import alnum, canonical_funder, keyword_key, slug  # noqa: E402

REGISTRY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'content',
                        'public-directory-institutions.json')
SUPPLEMENT = re.compile(r'^\s*(abstract supplement|supplement abstracts?|abstracts? (of|from) the )', re.I)
# Abstracts are stored only where the licence lets anyone reuse and republish them (no NC, no ND).
PERMISSIVE = re.compile(r'^(cc0|cc by|cc by-sa|public domain)$', re.I)


def writer(out_dir, name):
    return gzip.GzipFile(os.path.join(out_dir, name), 'wb', mtime=0)


def dump(obj):
    return (json.dumps(obj, ensure_ascii=False, separators=(',', ':'), sort_keys=True) + '\n').encode()


def main(facts_path, listings_path, out_dir):
    registry = {r['id']: r for r in json.load(open(REGISTRY))}
    listings = {}
    for line in open(listings_path):
        row = json.loads(line)
        r = row['r']
        listings[row['k']] = {'counties': r.get('counties') or [], 'institutions': r.get('institutions') or [],
                              'type': r.get('type'), 'title': r.get('title'), 'terms': r.get('terms') or [],
                              'retracted': r.get('retracted'), 'published': r.get('published'), 'venue': r.get('venue')}
    facts = [json.loads(line) for line in gzip.open(facts_path)]
    facts.sort(key=lambda f: f['id'])
    os.makedirs(out_dir, exist_ok=True)

    # One key per journal: the ISSN-L. Any other ISSN seen next to an ISSN-L on some paper, and any exact
    # title (ignoring capitals and punctuation), is mapped to that ISSN-L so a paper that arrives with only
    # a print ISSN, or only a title, lands on the same journal.
    to_issnl, name_to_issnl, ambiguous = {}, {}, set()
    for f in facts:
        j = f['journal']
        if not j.get('issnl'):
            continue
        for value in (j.get('issn'), j.get('essn'), *(j.get('crossref_issn') or ())):
            if value:
                to_issnl.setdefault(value, j['issnl'])
        name = alnum(j.get('title') or '')
        if name:
            if name_to_issnl.setdefault(name, j['issnl']) != j['issnl']:
                ambiguous.add(name)
    for name in ambiguous:
        del name_to_issnl[name]

    def journal_key(f):
        j = f['journal']
        if j.get('issnl'):
            return 'issnl:' + j['issnl']
        for value in (j.get('issn'), j.get('essn'), *(j.get('crossref_issn') or ())):
            if value in to_issnl:
                return 'issnl:' + to_issnl[value]
        name = alnum(j.get('title') or f.get('site_venue') or '')
        if name in name_to_issnl:
            return 'issnl:' + name_to_issnl[name]
        for value in (j.get('issn'), j.get('essn'), *(j.get('crossref_issn') or ())):
            if value:
                return 'issn:' + value
        return 'name:' + name if name else None

    names = collections.defaultdict(collections.Counter)
    for f in facts:
        key = journal_key(f)
        if key:
            names[key][f['journal'].get('title') or f.get('site_venue')] += 1
    display = {k: sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] for k, c in names.items()}
    # Several ISSN-L / ISSN keys can share a spelling-insensitive name; list them for the owner (D265).
    by_name = collections.defaultdict(set)
    for k, n in display.items():
        by_name[alnum(n)].add(k)

    # Canonical funder list, and which Crossref funder DOI goes with which name.
    funder_names = collections.defaultdict(collections.Counter)
    cover = collections.defaultdict(collections.Counter)
    total = collections.Counter()
    files = {n: writer(out_dir, n + '.jsonl.gz') for n in
             ('mesh', 'funding', 'journal', 'dates', 'notices', 'citations', 'authors', 'institutions')}
    cited_in_directory = collections.Counter()
    for f in facts:
        for ref in f['refs']['in_directory']:
            cited_in_directory[ref] += 1
    hdr = collections.Counter()
    heading_counts = collections.Counter()
    major_total = 0
    for f in facts:
        pid = f['id']
        site = listings.get(pid, {})
        year = (f['date']['published'] or '')[:4] or 'none'
        total[year] += 1
        total['all'] += 1

        def has(field):
            cover[field][year] += 1
            cover[field]['all'] += 1

        m = f['mesh']
        checked = f['checked']
        files['mesh'].write(dump({
            'id': pid, 'state': m['state'], 'n_headings': len(m['headings']),
            'headings': [{'ui': h['ui'], 'name': h['name'], 'major': h['major'], 'qualifiers': h['qualifiers']} for h in m['headings']],
            'keywords': [{'text': k['text'], 'heading': k['heading']} for k in m['keywords']],
            'indexing': m['indexing_method'], 'status': m['fetched_status'],
            'source': 'pubmed' if f['sources']['pubmed'] else ('europepmc' if f['sources']['europepmc'] else None),
            'checked': checked['pubmed'] or checked['europepmc']}))
        hdr[len(m['headings'])] += 1
        if m['headings']:
            has('mesh_headings')
            if any(h['major'] for h in m['headings']):
                has('mesh_major_mark')
        if m['state'] == 'awaiting':
            has('mesh_awaiting')
        if m['keywords']:
            has('author_keywords')

        # funding
        funders = {}
        for g in f['grants']:
            c = canonical_funder(g['agency']) if g['agency'] else None
            if c:
                entry = funders.setdefault(c[0], {'id': c[0], 'name': c[1], 'parent': c[2], 'grants': [], 'source': set()})
                if g['id'] and g['id'] not in entry['grants']:
                    entry['grants'].append(g['id'])
                entry['source'].add(g['source'])
        epmc_had = bool(funders)
        for cf in f['funders_crossref']:
            if not cf.get('name'):
                continue
            c = canonical_funder(cf['name'])
            if not c:
                continue
            entry = funders.setdefault(c[0], {'id': c[0], 'name': c[1], 'parent': c[2], 'grants': [], 'source': set()})
            for a in cf['award']:
                if a and a not in entry['grants']:
                    entry['grants'].append(a)
            entry['source'].add('crossref')
            if cf.get('doi'):
                funder_names[c[0]][cf['doi']] += 1
        for e in funders.values():
            e['source'] = sorted(e['source'])
        grants = [{'agency': g['agency'], 'id': g['id'], 'country': g['country'], 'source': g['source']} for g in f['grants']]
        files['funding'].write(dump({'id': pid, 'funders': sorted(funders.values(), key=lambda e: e['id']), 'grants': grants,
                                     'n_funders': len(funders), 'funder_source': 'grants' if epmc_had else ('crossref' if funders else None),
                                     'checked': checked['pubmed'] or checked['europepmc']}))
        if funders:
            has('funder')
        if grants:
            has('grants_pubmed_europepmc')
        if any(g['id'] for g in grants):
            has('grant_number')
        if f['funders_crossref']:
            has('funder_crossref')

        # journal
        j = f['journal']
        key = journal_key(f)
        title = f['journal'].get('title') or f.get('site_venue')
        types = f['pubtypes']
        supplement = bool(SUPPLEMENT.match(site.get('title') or '')) or any(t in types for t in ('Congress', 'Abstract', 'Meeting Abstract'))
        files['journal'].write(dump({
            'id': pid, 'journal_key': key, 'name': display.get(key, title), 'issn': j.get('issn'), 'essn': j.get('essn'),
            'issnl': j.get('issnl'), 'nlm_id': j.get('nlmid'), 'iso': j.get('iso'), 'site_name': f.get('site_venue'),
            'pubtypes': types, 'crossref_type': f['crossref_type'], 'abstract_supplement': supplement}))
        if j.get('issnl'):
            has('issnl')
        if j.get('issnl') or j.get('issn') or j.get('essn') or j.get('crossref_issn'):
            has('any_issn')
        if types:
            has('pubtypes')

        # dates
        d = f['date']
        files['dates'].write(dump({'id': pid, 'published': d['published'], 'precision': d['precision'], 'basis': d['basis'],
                                   'electronic': d['electronic'], 'journal_issue': d['journal_issue'], 'earliest_day': d['earliest_day']}))
        if d['published']:
            has('date')
        if d['precision'] == 'day':
            has('date_day')

        # notices / open access / abstract licence
        oa = f['open_access']
        files['notices'].write(dump({
            'id': pid, 'retracted': f['retracted_now'], 'is_retraction_notice': f['is_retraction_notice'],
            'expression_of_concern': f['expression_of_concern'], 'corrected': f['corrected'], 'notices': f['notices'],
            'open_access': {'open': oa.get('europepmc_open_access'), 'in_pmc': oa.get('in_pmc'), 'license': oa.get('license'),
                            'free_text': oa.get('free_text_kind'), 'url': oa.get('free_text_url')} if oa else None,
            'abstract': {'exists': f['abstract']['exists'], 'license': f['abstract']['license'],
                         'storable': bool(f['abstract']['license'] and PERMISSIVE.match(f['abstract']['license']))},
            'checked': {k: v for k, v in checked.items() if v}}))
        if oa:
            has('open_access_status')
        if f['abstract']['exists']:
            has('abstract_exists')
            if f['abstract']['license'] and PERMISSIVE.match(f['abstract']['license']):
                has('abstract_licence_allows_storage')
        if f['retracted_now']:
            has('retracted_now')
        if f['notices']:
            has('any_notice')

        # citations / references
        refs = f['refs']
        cb = f['cited_by']
        files['citations'].write(dump({
            'id': pid,
            'cited_by': [dict(count=v, source=s, date=checked[s if s != 'europepmc' else 'europepmc'])
                         for s, v in (('europepmc', cb['europepmc']), ('crossref', cb['crossref'])) if v is not None],
            'references': {'listed': max([v for v in refs['total'].values() if v is not None] or [0]),
                           'with_doi_or_pmid_ids': refs['with_doi'], 'in_directory': refs['in_directory'],
                           'in_directory_count': len(refs['in_directory'])},
            'cited_by_in_directory': cited_in_directory.get(pid, 0)}))
        if cb['europepmc'] is not None:
            has('cited_by_europepmc')
        if cb['crossref'] is not None:
            has('cited_by_crossref')
        if max([v for v in refs['total'].values() if v is not None] or [0]) > 0:
            has('reference_list')
        if refs['in_directory']:
            has('refs_in_directory')

        # authors
        a = f['authors']
        files['authors'].write(dump({
            'id': pid, 'author_count': a['site_author_count'], 'source_count': a['source_count'], 'listed': a['listed'],
            'truncated': a['source_count'] > a['listed'], 'source': a['source'],
            'authors': [{'name': x['name'], 'orcid': x['orcid'], 'institutions': x['inst']} for x in a['list']]}))
        if a['listed']:
            has('author_list')
            if a['listed'] >= (a['site_author_count'] or 0) or a['listed'] == 200:
                has('author_list_complete')
        if any(x['inst'] for x in a['list']):
            has('author_institution')
        if any(x['orcid'] for x in a['list']):
            has('author_orcid')

        # institutions with parents, county
        inst = f['institutions']
        listed = set(site.get('institutions') or [])
        merged = set(listed)
        for s in list(listed):
            p = registry[s]['parent'] if s in registry else None
            while p:
                merged.add(p)
                p = registry[p]['parent']
        merged |= set(inst['with_parents'])
        counties = site.get('counties') or []
        fill, basis = [], None
        if not counties:
            singles = sorted(s for s in (listed | set(inst['matched_direct'])) if s in registry and len(registry[s]['sites']) == 1)
            fill = sorted({registry[s]['sites'][0]['county'] for s in singles})
            basis = ['single site: ' + s for s in singles] if fill else None
        files['institutions'].write(dump({
            'id': pid, 'listed': sorted(listed), 'with_parents': sorted(merged), 'added_parents': sorted(merged - listed),
            'matched_from_authors': inst['matched_direct'], 'county_site_settled': fill, 'county_basis': basis,
            'counties_on_site': counties}))
        if fill:
            has('county_filled_by_single_site')
        if counties:
            has('county')
        if merged - listed:
            has('parents_added')
    for h in files.values():
        h.close()
    # coverage
    years = sorted(y for y in total if y not in ('all',))
    out = {'total': total['all'], 'by_year_total': {y: total[y] for y in years},
           'fields': {field: {'all': cover[field]['all'], 'share_all': round(cover[field]['all'] / total['all'], 4),
                              'by_year_share': {y: round(cover[field][y] / total[y], 3) for y in years if total[y] >= 100}}
                      for field in sorted(cover)},
           'headings_per_paper_histogram': {str(k): hdr[k] for k in sorted(hdr)},
           'journal_names_sharing_a_spelling': sum(1 for v in by_name.values() if len(v) > 1)}
    json.dump(out, open(os.path.join(out_dir, 'coverage.json'), 'w'), indent=1)
    json.dump({k: dict(v) for k, v in funder_names.items()}, open(os.path.join(out_dir, '..', 'funder-doi-by-name.json'), 'w'))
    print(json.dumps(out['fields'], indent=0)[:3000])


if __name__ == '__main__':
    main(*sys.argv[1:4])
