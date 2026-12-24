"""Merge the raw PubMed, Europe PMC and Crossref replies into one record per directory paper.

usage: enrich_build.py IDS_JSONL LISTINGS_JSONL RAW_DIR MESH_LOOKUP_GZ OUT_DIR
  IDS_JSONL       one {id, pmid, doi, year, published, type, venue, author_count, ...} per paper
  LISTINGS_JSONL  one {k, r} per paper: r is the directory record (authors, institutions, counties, terms)
  RAW_DIR         holds pubmed/, epmc/, crossref/ as written by enrich_pubmed/epmc/crossref
  MESH_LOOKUP_GZ  output of enrich_mesh.py (may be absent on the first pass: use "-")
  OUT_DIR         gets paper-facts.jsonl.gz (everything merged) for enrich_subjects.py

Merging rules are the ones described in each output field's comment; every value keeps its source.
"""
import glob
import gzip
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import enrich_parse as P  # noqa: E402
from enrich_names import keyword_key  # noqa: E402

REGISTRY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'content',
                        'public-directory-institutions.json')
MAX_AUTHORS = 200


def read_gz(path):
    with gzip.open(path) as stream:
        return stream.read()


def manifest_dates(raw):
    """file name -> retrieval date (UTC, day)."""
    out = {}
    path = os.path.join(raw, 'manifest.jsonl')
    if os.path.exists(path):
        for line in open(path):
            row = json.loads(line)
            out[row['file']] = row['retrieved'][:10]
    return out


def load_sources(raw):
    pubmed, pubmed_date = {}, {}
    dates = manifest_dates(os.path.join(raw, 'pubmed'))
    for path in sorted(glob.glob(os.path.join(raw, 'pubmed', 'pubmed-*.xml.gz'))):
        for pmid, rec in P.parse_pubmed(read_gz(path)).items():
            pubmed[pmid] = rec
            pubmed_date[pmid] = dates.get(os.path.basename(path))
    epmc_pmid, epmc_doi, epmc_date = {}, {}, {}
    dates = manifest_dates(os.path.join(raw, 'epmc'))
    for path in sorted(glob.glob(os.path.join(raw, 'epmc', 'epmc-*.json.gz'))):
        day = dates.get(os.path.basename(path))
        for (kind, key), rec in P.parse_epmc(read_gz(path)).items():
            (epmc_pmid if kind == 'pmid' else epmc_doi).setdefault(key, rec)
            epmc_date[(kind, key)] = day
    crossref, crossref_date = {}, {}
    dates = manifest_dates(os.path.join(raw, 'crossref'))
    for path in sorted(glob.glob(os.path.join(raw, 'crossref', 'crossref-*.json.gz'))):
        day = dates.get(os.path.basename(path))
        try:
            found = P.parse_crossref(read_gz(path))
        except (KeyError, ValueError):
            continue
        for doi, rec in found.items():
            crossref[doi] = rec
            crossref_date[doi] = day
    cr_authors = {}
    for path in sorted(glob.glob(os.path.join(raw, 'crossref-authors', 'authors-*.json.gz'))):
        cr_authors.update(P.parse_crossref_authors(read_gz(path)))
    return pubmed, pubmed_date, epmc_pmid, epmc_doi, epmc_date, crossref, crossref_date, cr_authors


def site_precision(date):
    return P.precision(date) if date else None


def dates_for(row, pm, ep, cr):
    """Date with its precision. The site's own `published` is kept; supported precision is derived.

    A day is trusted when it comes from an electronic-publication date, from PubMed's journal date with
    an explicit day, or when it is not the 1st (a month-only journal date is stored as the 1st).
    """
    site = row.get('published') or None
    candidates = []  # (date, source, trusted)
    if pm:
        for d in pm['article_dates']:
            candidates.append((d, 'pubmed electronic date', True))
        if pm['pubdate']:
            candidates.append((pm['pubdate'], 'pubmed journal date', True))
    if ep:
        if ep.get('electronicDate'):
            candidates.append((ep['electronicDate'], 'europepmc electronic date', True))
        for key in ('firstPublicationDate', 'printDate'):
            if ep.get(key):
                candidates.append((ep[key], 'europepmc ' + key, not ep[key].endswith('-01')))
    if cr and cr['issued'] and cr['issued'][0]:
        d = '-'.join('%02d' % p if i else str(p) for i, p in enumerate(cr['issued']))
        candidates.append((d, 'crossref issued', not d.endswith('-01')))
    candidates = [c for c in candidates if c[0] and re.fullmatch(r'\d{4}(-\d\d){0,2}', c[0])]
    trusted = {d for d, _, t in candidates if t and len(d) == 10}
    day_known = {d for d, _, _ in candidates if len(d) == 10}
    coarse = {d for d, _, _ in candidates if len(d) < 10}
    basis_day = None
    if site and len(site) == 10:
        if site in trusted:
            precision, basis = 'day', 'a source gives this day'
        elif site.endswith('-01') and (site[:7] in coarse or site in day_known):
            precision, basis = 'month', 'no source shows more than the month; the 1st is the stored default'
        else:
            precision, basis = 'day', 'site date; no source repeats it'
    elif site:
        precision, basis = P.precision(site), 'site date kept at the precision the publisher gave'
    else:
        pick = sorted(candidates, key=lambda c: (not c[2], -len(c[0]), c[0]))
        if pick:
            site = pick[0][0]
            precision = 'day' if pick[0][2] and len(site) == 10 else ('month' if len(site) >= 7 else 'year')
            site = site if precision == 'day' else site[:7 if precision == 'month' else 4]
            basis = 'no date on the site; filled from ' + pick[0][1]
        else:
            precision, basis = None, 'no date in any source'
    return {'published': site, 'precision': precision, 'basis': basis,
            'electronic': (pm['article_dates'][0] if pm and pm['article_dates'] else (ep or {}).get('electronicDate')),
            'journal_issue': (pm['pubdate'] if pm else None) or (ep or {}).get('dateOfPublication'),
            'earliest_day': min(trusted) if trusted else None, 'all': sorted({c[0] for c in candidates})}


def main(ids_path, listings_path, raw, mesh_path, out_dir):
    from mechanical_affiliations import AffiliationRules  # the project's literal affiliation rules
    rules = AffiliationRules(REGISTRY, None)
    registry = rules.inst
    pubmed, pubmed_date, epmc_pmid, epmc_doi, epmc_date, crossref, crossref_date, cr_authors = load_sources(raw)
    print('pubmed', len(pubmed), 'epmc', len(epmc_pmid), len(epmc_doi), 'crossref', len(crossref), flush=True)
    mesh = {}
    if mesh_path != '-':
        mesh = json.loads(read_gz(mesh_path))['descriptors']
    by_name, by_term = {}, {}
    for ui, d in mesh.items():
        by_name[keyword_key(d['n'])] = ui
        for term in d['e']:
            by_term.setdefault(keyword_key(term), ui)
    listings = {}
    for line in open(listings_path):
        row = json.loads(line)
        listings[row['k']] = row['r']
    rows = [json.loads(line) for line in open(ids_path)]
    pmid_site = {r['pmid']: r['id'] for r in rows if r.get('pmid')}
    doi_site = {r['doi'].lower(): r['id'] for r in rows if r.get('doi')}

    os.makedirs(out_dir, exist_ok=True)
    with gzip.GzipFile(os.path.join(out_dir, 'paper-facts.jsonl.gz'), 'wb', mtime=0) as sink:
        for row in rows:
            site_id = row['id']
            listing = listings.get(site_id) or {}
            pm = pubmed.get(row.get('pmid')) if row.get('pmid') else None
            ep = (epmc_pmid.get(row['pmid']) if row.get('pmid') else None) or (epmc_doi.get(row['doi'].lower()) if row.get('doi') else None)
            cr = crossref.get((row.get('doi') or '').lower())
            fact = {'id': site_id, 'sources': {'pubmed': bool(pm), 'europepmc': bool(ep), 'crossref': bool(cr)},
                    'checked': {'pubmed': pubmed_date.get(row.get('pmid')),
                                'europepmc': epmc_date.get(('pmid', row['pmid'])) if row.get('pmid') else epmc_date.get(('doi', (row.get('doi') or '').lower())),
                                'crossref': crossref_date.get((row.get('doi') or '').lower())}}
            # --- subject headings (D082, D028, D130) ---
            headings, state = [], 'none'
            if pm:
                headings = [{'ui': m['ui'], 'name': m['name'], 'major': m['major'],
                             'qualifiers': [q['name'] + ('*' if q['major'] else '') for q in m['qualifiers']]} for m in pm['mesh']]
                state = ('headings' if headings else 'awaiting' if pm['status'] in ('In-Process', 'Publisher', 'In-Data-Review')
                         else 'not-indexed')
                kw = [k for k in pm['keywords']]
            elif ep:
                headings = [{'ui': by_name.get(keyword_key(m['name'])), 'name': m['name'], 'major': m['major'],
                             'qualifiers': [q['name'] + ('*' if q['major'] else '') for q in m['qualifiers']]} for m in ep['mesh']]
                state = 'headings' if headings else 'not-indexed'
                kw = [{'text': k, 'major': False, 'owner': 'NOTNLM'} for k in ep['keywords']]
            else:
                kw = []
            heading_keys = {keyword_key(h['name']) for h in headings}
            keywords, seen = [], set()
            for k in kw:
                key = keyword_key(k['text'] or '')
                if not key or key in seen:
                    continue
                seen.add(key)
                ui = by_name.get(key) or by_term.get(key)
                keywords.append({'text': k['text'], 'heading': ui if key not in heading_keys else 'same-as-heading',
                                 'owner': k.get('owner')})
            fact['mesh'] = {'state': state, 'headings': headings, 'keywords': keywords,
                            'fetched_status': pm['status'] if pm else None, 'indexing_method': pm['indexing'] if pm else None,
                            'site_terms': listing.get('terms', [])}
            # --- funding (D116) ---
            grants, seen = [], set()
            for source, lst in (('pubmed', pm['grants'] if pm else []), ('europepmc', ep['grants'] if ep else [])):
                for g in lst:
                    key = (re.sub(r'\W', '', (g.get('agency') or '').lower()), re.sub(r'\W', '', (g.get('id') or '').lower()))
                    if key in seen or not (g.get('agency') or g.get('id')):
                        continue
                    seen.add(key)
                    grants.append({'agency': g.get('agency'), 'id': g.get('id'), 'country': g.get('country'), 'source': source})
            fact['grants'] = grants
            fact['funders_crossref'] = cr['funders'] if cr else []
            # --- journal (D265), types ---
            j = {}
            if pm:
                j = dict(pm['journal'], source='pubmed')
                j['essn'] = j['issn'] if j.get('issn_type') == 'Electronic' else None
                j['issn'] = j['issn'] if j.get('issn_type') == 'Print' else None
            if ep and ep['journal'].get('title'):
                e = ep['journal']
                j = {'title': j.get('title') or e['title'], 'iso': j.get('iso') or e['iso'], 'issn': j.get('issn') or e['issn'],
                     'essn': j.get('essn') or e['essn'], 'issnl': j.get('issnl'), 'nlmid': j.get('nlmid') or e['nlmid'],
                     'source': j.get('source') or 'europepmc'}
            if cr and not j.get('title') and cr['container']:
                j['title'], j['source'] = cr['container'], 'crossref'
            if cr:
                kinds = {t['type']: t['value'] if 'value' in t else None for t in cr['issn_type'] if isinstance(t, dict)}
                j.setdefault('issn', None)
                j['crossref_issn'] = cr['issn']
            fact['journal'] = j
            fact['site_venue'] = row.get('venue')
            fact['pubtypes'] = [t['name'] for t in pm['pubtypes']] if pm else (ep['pubtypes'] if ep else [])
            fact['crossref_type'] = cr['type'] if cr else None
            # --- dates (D126) ---
            fact['date'] = dates_for(row, pm, ep, cr)
            # --- notices, open access ---
            notices = []
            if pm:
                notices += [dict(n, source_name='pubmed') for n in pm['notices']]
            if cr:
                notices += [{'type': 'crossref:' + u['type'], 'doi': u['doi'], 'date': u['date'], 'source_name': 'crossref'} for u in cr['updated_by']]
                notices += [{'type': 'crossref-relation:' + k, 'doi': v, 'source_name': 'crossref'} for k, vs in cr['relation'].items() if k in ('is-retraction-of', 'is-retracted-by', 'has-correction', 'is-correction-of') for v in vs]
            fact['notices'] = notices
            types = set(fact['pubtypes'])
            fact['retracted_now'] = bool(
                'Retracted Publication' in types or any(n['type'] in ('RetractionIn', 'crossref:retraction', 'crossref-relation:is-retracted-by') for n in notices))
            fact['is_retraction_notice'] = bool('Retraction of Publication' in types)
            fact['expression_of_concern'] = bool(any(n['type'] in ('ExpressionOfConcernIn', 'crossref:expression_of_concern') for n in notices))
            fact['corrected'] = bool(any(n['type'] in ('ErratumIn', 'CorrectedandRepublishedIn', 'crossref:correction', 'crossref:erratum') for n in notices))
            oa = {}
            if ep:
                links = [u for u in ep['fullText'] if u['availability'] in ('OA', 'F')]
                oa = {'europepmc_open_access': ep['isOpenAccess'] == 'Y', 'in_pmc': ep['inPMC'] == 'Y', 'license': ep['license'],
                      'free_text_url': next((u['url'] for u in links if u['availability'] == 'OA' and (u['url'] or '').startswith('https://')), None),
                      'free_text_kind': 'open' if any(u['availability'] == 'OA' for u in links) else ('free' if links else None)}
            if cr:
                oa['crossref_licenses'] = [l['url'] for l in cr['license']][:3]
            fact['open_access'] = oa
            fact['abstract'] = {'exists': bool((pm or {}).get('has_abstract') or (ep or {}).get('has_abstract')),
                                'license': (ep or {}).get('license'), 'copyright': (pm or {}).get('abstract_copyright')}
            # --- citations, references (D109) ---
            fact['cited_by'] = {'europepmc': (ep or {}).get('citedByCount'), 'crossref': (cr or {}).get('cited_by')}
            ref_dois = set(cr['references']['dois']) if cr else set()
            ref_pmids = set()
            ref_total = {'crossref': cr['references']['count'] if cr else None, 'pubmed': pm['refs']['count'] if pm else None}
            if pm:
                ref_dois |= set(pm['refs']['dois'])
                ref_pmids |= set(pm['refs']['pmids'])
            fact['refs'] = {'total': ref_total, 'with_doi': len(ref_dois), 'in_directory': sorted(
                {doi_site[d] for d in ref_dois if d in doi_site} | {pmid_site[p] for p in ref_pmids if p in pmid_site}) }
            fact['refs']['in_directory'] = [i for i in fact['refs']['in_directory'] if i != site_id]
            # --- authors and institutions (D154, D178, D288, D205) ---
            authors_src = (pm['authors'] if pm else (ep['authors'] if ep else None)) or cr_authors.get((row.get('doi') or '').lower(), [])
            authors, direct = [], {}
            for a in authors_src[:MAX_AUTHORS]:
                insts = {}
                for aff in a['affiliations']:
                    hits, _outside = rules.claims(aff, '')
                    for slug, counties in hits:
                        insts.setdefault(slug, set()).update(counties)
                for slug, counties in insts.items():
                    direct.setdefault(slug, set()).update(counties)
                authors.append({'name': a['name'], 'orcid': a.get('orcid'), 'inst': sorted(insts)})
            fact['authors'] = {'list': authors, 'source_count': len(authors_src), 'listed': len(authors),
                               'site_author_count': row.get('author_count'), 'source': 'pubmed' if pm and pm['authors'] else ('europepmc' if ep and ep['authors'] else ('crossref' if authors_src else None))}
            chain = set(direct)
            for slug in list(direct):
                parent = registry[slug]['parent']
                while parent:
                    chain.add(parent)
                    parent = registry[parent]['parent']
            fact['institutions'] = {'matched_direct': sorted(direct), 'with_parents': sorted(chain),
                                    'counties': {k: sorted(v) for k, v in direct.items()}}
            sink.write((json.dumps(fact, ensure_ascii=False, separators=(',', ':')) + '\n').encode())
    print('written', len(rows))


if __name__ == '__main__':
    main(*sys.argv[1:6])
