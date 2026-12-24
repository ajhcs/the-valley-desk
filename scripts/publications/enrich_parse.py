"""Turn raw PubMed XML, Europe PMC JSON and Crossref JSON replies into small normalised dicts.

Nothing here touches the network. Abstract text is never copied out; only whether one exists and
the copyright statement that goes with it.
"""
import json
import re
import xml.etree.ElementTree as ET

EMAIL = re.compile(r'\b[\w.+%\-]+@[\w.\-]+\.[A-Za-z]{2,}\b')
MONTHS = {m: i for i, m in enumerate(
    ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], 1)}
NOTICE_TYPES = {'RetractionIn', 'RetractionOf', 'ErratumIn', 'ErratumFor', 'ExpressionOfConcernIn',
                'ExpressionOfConcernFor', 'CorrectedandRepublishedIn', 'CorrectedandRepublishedFrom',
                'RepublishedIn', 'RepublishedFrom', 'UpdateIn', 'UpdateOf', 'RetractionIn'}


def text(node):
    return ''.join(node.itertext()).strip() if node is not None else None


def ymd(node):
    if node is None:
        return None
    year, month, day = (text(node.find(tag)) for tag in ('Year', 'Month', 'Day'))
    if not year:
        return None
    if month and not month.isdigit():
        month = '%02d' % MONTHS.get(month[:3].lower(), 0) if MONTHS.get(month[:3].lower()) else None
    if not month:
        return year
    month = '%02d' % int(month)
    return '%s-%s' % (year, month) if not day else '%s-%s-%02d' % (year, month, int(day))


def medline_date(value):
    """'2023 Jan-Feb 01' / '2019 Winter' -> best honest date and precision."""
    match = re.match(r'(\d{4})(?:\s+([A-Za-z]{3}))?', value or '')
    if not match:
        return None
    month = MONTHS.get((match.group(2) or '').lower())
    return '%s-%02d' % (match.group(1), month) if month else match.group(1)


def precision(date):
    return None if not date else ('year', 'month', 'day')[min(date.count('-'), 2)]


def parse_pubmed(payload):
    root = ET.fromstring(payload)
    out = {}
    for art in root.findall('PubmedArticle'):
        cit = art.find('MedlineCitation')
        pmid = text(cit.find('PMID'))
        article = cit.find('Article')
        journal = article.find('Journal')
        info = cit.find('MedlineJournalInfo')
        issue = journal.find('JournalIssue')
        pub = issue.find('PubDate')
        pubdate = ymd(pub) if pub is not None and pub.find('Year') is not None else medline_date(text(pub.find('MedlineDate'))) if pub is not None else None
        mesh = []
        for heading in cit.findall('MeshHeadingList/MeshHeading'):
            d = heading.find('DescriptorName')
            mesh.append({'ui': d.get('UI'), 'name': text(d), 'major': d.get('MajorTopicYN') == 'Y',
                         'qualifiers': [{'ui': q.get('UI'), 'name': text(q), 'major': q.get('MajorTopicYN') == 'Y'}
                                        for q in heading.findall('QualifierName')]})
        keywords = []
        for lst in cit.findall('KeywordList'):
            for k in lst.findall('Keyword'):
                keywords.append({'text': text(k), 'major': k.get('MajorTopicYN') == 'Y', 'owner': lst.get('Owner')})
        grants = [{'agency': text(g.find('Agency')), 'id': text(g.find('GrantID')),
                   'acronym': text(g.find('Acronym')), 'country': text(g.find('Country'))}
                  for g in article.findall('GrantList/Grant')]
        authors = []
        for a in article.findall('AuthorList/Author'):
            collective = text(a.find('CollectiveName'))
            last, initials = text(a.find('LastName')), text(a.find('Initials'))
            name = collective or ' '.join(p for p in (last, initials) if p)
            if not name:
                continue
            orcid = None
            for ident in a.findall('Identifier'):
                if ident.get('Source') == 'ORCID':
                    found = re.search(r'\d{4}-\d{4}-\d{4}-\d{3}[\dX]', text(ident) or '')
                    orcid = found.group() if found else None
            affs = [EMAIL.sub('', text(af.find('Affiliation')) or '').replace('Electronic address:', '').strip(' .;')
                    for af in a.findall('AffiliationInfo')]
            authors.append({'name': name, 'orcid': orcid, 'collective': bool(collective),
                            'affiliations': [x for x in affs if x]})
        abstract = article.find('Abstract')
        data = art.find('PubmedData')
        history = {}
        for h in data.findall('History/PubMedPubDate'):
            history[h.get('PubStatus')] = ymd(h)
        notices = []
        for c in cit.findall('CommentsCorrectionsList/CommentsCorrections'):
            if c.get('RefType') in NOTICE_TYPES:
                notices.append({'type': c.get('RefType'), 'pmid': text(c.find('PMID')),
                                'source': text(c.find('RefSource'))})
        refs = {'pmids': [], 'dois': [], 'count': 0}
        for r in data.findall('ReferenceList/Reference'):
            refs['count'] += 1
            for i in r.findall('ArticleIdList/ArticleId'):
                if i.get('IdType') == 'pubmed':
                    refs['pmids'].append(text(i))
                elif i.get('IdType') == 'doi':
                    refs['dois'].append((text(i) or '').lower())
        issn = journal.find('ISSN')
        out[pmid] = {
            'pmid': pmid,
            'status': cit.get('Status'), 'indexing': cit.get('IndexingMethod'),
            'mesh': mesh, 'keywords': keywords, 'grants': grants,
            'pubtypes': [{'ui': p.get('UI'), 'name': text(p)} for p in article.findall('PublicationTypeList/PublicationType')],
            'journal': {'title': text(journal.find('Title')), 'iso': text(journal.find('ISOAbbreviation')),
                        'issn': text(issn), 'issn_type': issn.get('IssnType') if issn is not None else None,
                        'issnl': text(info.find('ISSNLinking')) if info is not None else None,
                        'nlmid': text(info.find('NlmUniqueID')) if info is not None else None,
                        'medline_ta': text(info.find('MedlineTA')) if info is not None else None},
            'pubdate': pubdate, 'pubdate_raw': text(pub.find('MedlineDate')) if pub is not None and pub.find('MedlineDate') is not None else None,
            'article_dates': [ymd(d) for d in article.findall('ArticleDate')],
            'history': history, 'pub_status': text(data.find('PublicationStatus')),
            'notices': notices, 'refs': refs, 'authors': authors,
            'has_abstract': bool(abstract is not None and text(abstract.find('AbstractText'))),
            'abstract_copyright': text(abstract.find('CopyrightInformation')) if abstract is not None else None,
            'language': [text(l) for l in article.findall('Language')],
            'title': text(article.find('ArticleTitle')),
            'ids': {i.get('IdType'): text(i) for i in data.findall('ArticleIdList/ArticleId')},
        }
    return out


def parse_epmc(payload):
    """Return {('pmid', x) or ('doi', y): trimmed record}."""
    out = {}
    for r in json.loads(payload)['resultList']['result']:
        ji = r.get('journalInfo') or {}
        jr = ji.get('journal') or {}
        rec = {
            'source': r.get('source'), 'id': r.get('id'), 'pmid': r.get('pmid'), 'pmcid': r.get('pmcid'),
            'doi': (r.get('doi') or '').lower() or None,
            'title': r.get('title'),
            'mesh': [{'name': m.get('descriptorName'), 'major': m.get('majorTopic_YN') == 'Y',
                      'qualifiers': [{'name': q.get('qualifierName'), 'major': q.get('majorTopic_YN') == 'Y'}
                                     for q in (m.get('meshQualifierList') or {}).get('meshQualifier', [])]}
                     for m in (r.get('meshHeadingList') or {}).get('meshHeading', [])],
            'keywords': (r.get('keywordList') or {}).get('keyword', []),
            'grants': [{'agency': g.get('agency'), 'id': g.get('grantId'), 'acronym': g.get('acronym')}
                       for lst in (r.get('grantsList') or {}).get('grant', []) for g in [lst]],
            'pubtypes': (r.get('pubTypeList') or {}).get('pubType', []),
            'journal': {'title': jr.get('title'), 'iso': jr.get('isoabbreviation'), 'issn': jr.get('issn'),
                        'essn': jr.get('essn'), 'nlmid': jr.get('nlmid')},
            'dateOfPublication': ji.get('dateOfPublication'), 'printDate': ji.get('printPublicationDate'),
            'firstPublicationDate': r.get('firstPublicationDate'), 'electronicDate': r.get('electronicPublicationDate'),
            'pubYear': r.get('pubYear'),
            'citedByCount': r.get('citedByCount'), 'isOpenAccess': r.get('isOpenAccess'), 'inPMC': r.get('inPMC'),
            'license': r.get('license'), 'hasReferences': r.get('hasReferences'),
            'has_abstract': bool(r.get('abstractText')),
            'comments': [{'type': c.get('type') or c.get('commentCorrectionType'), 'id': c.get('id'), 'source': c.get('source')}
                         for c in (r.get('commentCorrectionList') or {}).get('commentCorrection', [])],
            'dateOfRevision': r.get('dateOfRevision'), 'pubStatus': r.get('publicationStatus'),
            'fullText': [{'availability': u.get('availabilityCode'), 'style': u.get('documentStyle'),
                          'site': u.get('site'), 'url': u.get('url')}
                         for u in (r.get('fullTextUrlList') or {}).get('fullTextUrl', [])],
            'authors': [{'name': (a.get('collectiveName') or ' '.join(p for p in (a.get('lastName'), a.get('initials')) if p)),
                         'affiliations': [x.get('affiliation') for x in (a.get('authorAffiliationDetailsList') or {}).get('authorAffiliation', [])]}
                        for a in (r.get('authorList') or {}).get('author', [])],
        }
        if r.get('pmid'):
            out[('pmid', r['pmid'])] = rec
        if rec['doi']:
            out[('doi', rec['doi'])] = out.get(('doi', rec['doi'])) or rec
    return out


def parse_crossref(payload):
    reply = json.loads(payload)
    message = reply['message']
    items = message['items'] if 'items' in message else [message]
    out = {}
    for it in items:
        refs = it.get('reference') or []
        out[it['DOI'].lower()] = {
            'doi': it['DOI'].lower(), 'type': it.get('type'),
            'funders': [{'name': f.get('name'), 'doi': f.get('DOI'), 'award': f.get('award') or [],
                         'asserted_by': f.get('doi-asserted-by')} for f in it.get('funder') or []],
            'references': {'count': it.get('references-count', len(refs)),
                           'dois': sorted({(r['DOI'] or '').lower() for r in refs if r.get('DOI')})},
            'cited_by': it.get('is-referenced-by-count'),
            'issn': it.get('ISSN') or [], 'issn_type': it.get('issn-type') or [],
            'container': (it.get('container-title') or [None])[0],
            'license': [{'url': l.get('URL'), 'start': (l.get('start') or {}).get('date-time'),
                         'content_version': l.get('content-version')} for l in it.get('license') or []],
            'relation': {k: [x.get('id') for x in v] for k, v in (it.get('relation') or {}).items()
                         if k in ('is-correction-of', 'has-correction', 'is-retraction-of', 'is-retracted-by', 'is-preprint-of', 'has-preprint', 'is-version-of', 'has-version')},
            'update_to': [{'type': u.get('type'), 'doi': u.get('DOI'), 'label': u.get('label'),
                           'date': (u.get('updated') or {}).get('date-time')} for u in it.get('update-to') or []],
            'updated_by': [{'type': u.get('type'), 'doi': u.get('DOI'), 'label': u.get('label'),
                            'date': (u.get('updated') or {}).get('date-time')} for u in it.get('updated-by') or []],
            'published': (it.get('published') or {}).get('date-parts', [[None]])[0],
            'issued': (it.get('issued') or {}).get('date-parts', [[None]])[0],
            'has_abstract': bool(it.get('abstract')),
        }
    return out


def parse_crossref_authors(payload):
    out = {}
    for it in json.loads(payload)['message']['items']:
        people = []
        for a in it.get('author') or []:
            given, family = (a.get('given') or '').strip(), (a.get('family') or '').strip()
            initials = ''.join(w[0] for w in re.split(r'[\s.\-]+', given) if w)
            name = a.get('name') or ' '.join(p for p in (family, initials) if p)
            if not name:
                continue
            found = re.search(r'\d{4}-\d{4}-\d{4}-\d{3}[\dX]', a.get('ORCID') or '')
            people.append({'name': name, 'orcid': found.group() if found else None,
                           'affiliations': [x['name'] for x in a.get('affiliation') or [] if x.get('name')]})
        out[it['DOI'].lower()] = people
    return out
