"""Identity registry extractor (source kind S9).

Formats, recognized from the bytes:
  NPPES NPI Registry API (version 2.1) JSON responses     -> npi, organizations only (NPI-2)
  IRS Exempt Organizations Business Master File state CSV -> ein
Each name a registry gives for a key becomes one registry_identifier record. Coverage says whether the
artifact is a complete universe: an IRS state file is (exempt organizations on file with an address in that
state); an API search response never is. Only complete universes can show that a name maps to exactly one key
(COLLECTION-SPEC.md §3.5). Dollar columns are never read.
"""
import json, re

from common import ExtractError, V, header_index, new_run, observation, open_artifact, corpus_artifacts

NAME = 'registry'
BMF_COLUMNS = ['EIN', 'NAME', 'ICO', 'STREET', 'CITY', 'STATE', 'ZIP', 'GROUP', 'SUBSECTION', 'AFFILIATION',
               'CLASSIFICATION', 'RULING', 'DEDUCTIBILITY', 'FOUNDATION', 'ACTIVITY', 'ORGANIZATION', 'STATUS',
               'TAX_PERIOD', 'ASSET_CD', 'INCOME_CD', 'FILING_REQ_CD', 'PF_FILING_REQ_CD', 'ACCT_PD', 'ASSET_AMT',
               'INCOME_AMT', 'REVENUE_AMT', 'NTEE_CD', 'SORT_NAME']
BMF_USED = ['EIN', 'NAME', 'STREET', 'CITY', 'STATE', 'ZIP', 'SUBSECTION', 'AFFILIATION', 'GROUP', 'NTEE_CD', 'SORT_NAME']
# name_kind: 'legal' only for independent organizations (AFFILIATION 3). In group exemptions NAME can be the
# parent's name ('group_listing'). SORT_NAME is often not the organization's name at all, so it is kept only as
# a typed field. Only 'legal' names ever resolve by machine (validate.py).


def address(*parts):
    return V.norm(', '.join(p.strip() for p in parts if p and p.strip())) or None


def sniff(p):
    with open(p, 'rb') as f:
        head = f.read(4096)
    s = head.lstrip(b'\xef\xbb\xbf \t\r\n')
    if s[:1] == b'{':
        return 'nppes_api'
    if s.split(b'\n', 1)[0].strip().decode('ascii', 'replace') == ','.join(BMF_COLUMNS):
        return 'irs_eo_bmf'
    return None


def nppes(run, sha, p, anomalies):
    d = json.load(open(p, encoding='utf-8'))
    if not isinstance(d, dict) or not isinstance(d.get('results'), list) or 'Errors' in d:
        raise ExtractError(f'artifact {sha[:12]} is not an NPPES API result list')
    for i, r in enumerate(d['results']):
        if r.get('enumeration_type') != 'NPI-2':
            continue
        npi = str(r.get('number', ''))
        if not V.npi_ok(npi):
            anomalies['bad_npi'] = anomalies.get('bad_npi', 0) + 1; continue
        b = r.get('basic') or {}
        loc = [a for a in r.get('addresses') or [] if a.get('address_purpose') == 'LOCATION']
        addr = address(loc[0].get('address_1'), loc[0].get('address_2'), loc[0].get('city'), loc[0].get('state'),
                       (loc[0].get('postal_code') or '')[:5]) if loc else None
        tax = [t.get('code') for t in r.get('taxonomies') or [] if t.get('primary')]
        typed = {'id_kind': 'npi', 'registry': 'nppes', 'status': b.get('status'),
                 'state': (loc[0].get('state') or None) if loc else None,
                 'organizational_subpart': b.get('organizational_subpart'),
                 'parent_organization_name': V.norm(b['parent_organization_legal_business_name']) if b.get('parent_organization_legal_business_name') else None,
                 'parent_organization_ein': b.get('parent_organization_ein'),
                 'primary_taxonomy': tax[0] if tax else None, 'last_updated': b.get('last_updated')}
        names = [('legal', b.get('organization_name'), f'/results/{i}/basic/organization_name')]
        names += [('other', o.get('organization_name'), f'/results/{i}/other_names/{j}/organization_name')
                  for j, o in enumerate(r.get('other_names') or [])]
        for kind, name, ptr in names:
            if name and V.norm(name):
                yield observation(run, 'registry_identifier', sha, {'kind': 'json_pointer', 'pointer': ptr},
                                  {'entity_text': V.norm(name), 'id_value': npi, 'address_text': addr},
                                  dict(typed, name_kind=kind), None, 'S9')
    run['coverage'].append({'artifact': sha, 'format': 'nppes_api', 'complete': False,
                            'note': 'an API search response is never a complete universe',
                            'result_count': d.get('result_count'), 'anomalies': anomalies})


def bmf(run, sha, p, anomalies):
    import csv
    states = set()
    with open(p, encoding='utf-8', newline='') as fh:  # strict
        rd = csv.reader(fh)
        ix = header_index(next(rd), BMF_USED, 'IRS EO BMF')
        for row_no, row in enumerate(rd, 1):
            g = lambda c: row[ix[c]]
            e = g('EIN').strip()
            if not re.fullmatch(r'\d{9}', e):
                anomalies['bad_ein'] = anomalies.get('bad_ein', 0) + 1; continue
            states.add(g('STATE').strip())
            aff = g('AFFILIATION').strip()
            typed = {'id_kind': 'ein', 'registry': 'irs_eo_bmf', 'subsection': g('SUBSECTION').strip(),
                     'affiliation': aff, 'group': g('GROUP').strip(), 'ntee': g('NTEE_CD').strip() or None,
                     'state': g('STATE').strip() or None, 'sort_name': V.norm(g('SORT_NAME')) or None}
            addr = address(g('STREET'), g('CITY'), g('STATE'), g('ZIP')[:5])
            loc = {'kind': 'csv_row', 'row': row_no, 'key': {'EIN': e}}
            yield observation(run, 'registry_identifier', sha, loc, {'entity_text': V.norm(g('NAME')), 'id_value': e,
                                                                       'address_text': addr},
                              dict(typed, name_kind='legal' if aff == '3' else 'group_listing'), None, 'S9')
    run['coverage'].append({'artifact': sha, 'format': 'irs_eo_bmf', 'complete': True, 'id_kind': 'ein',
                            'universe': 'irs_eo_bmf', 'states': sorted(s for s in states if s), 'anomalies': anomalies,
                            'note': 'exempt organizations on the IRS file; for-profit and non-exempt organizations are absent'})


def extract(root, shas):
    arts = corpus_artifacts(root)
    run = new_run(NAME, __file__, shas)
    plan = []
    for sha in sorted(shas):
        p, _ = open_artifact(root, sha, arts)
        kind = sniff(p)
        if kind is None:
            raise ExtractError(f'artifact {sha[:12]} is not a recognized registry format')
        plan.append((kind, sha, p))

    def gen():
        for kind, sha, p in plan:
            yield from (nppes if kind == 'nppes_api' else bmf)(run, sha, p, {})
    return run, gen()
