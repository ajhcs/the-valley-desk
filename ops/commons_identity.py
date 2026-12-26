"""Stage institution identities, dated links and county decisions for the Data Commons.

A hospital site (campus), a Medicare provider, a financial reporter and a price-file host are
different things with different identifiers. No owner or health-system entity is built: no input here
is evidence of ownership or control, and a shared price-file host supports only a hosting link. This builds them, and the dated links between them, from the
checked-in inputs only:

- the reviewed hospital roster (`scripts/regional-data/hospital-coverage/roster/`) and the price
  index hosts in the coverage matrix and price corpus;
- the CMS cost reports projected in `scripts/regional-data/waves/hospital-utilization/records.jsonl`
  (the same 224 reports the three cost-report datasets load), with their reviewed locations;
- the reviewed IRS Form 990 filers and returns (`scripts/regional-data/irs-990/`);
- `scripts/regional-data/institution-identity/`: the CMS Provider of Services county for the quarter
  each report ends, the adjudicated addresses and the price-file hosts.

Each financial report is one row whatever the number of sites linked to it, so it counts once.
Each county is stored by its geographic use (as filed, provider file, located, mailing) with a
decision, evidence and a status. A county that no reviewed evidence confirms stays `unresolved`.
The output is one SQL file that replaces every identity row in a single D1 import.
"""
import argparse
import csv
import json
import re
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit

from commons_wave_data import valid_url
from daily_d1 import quote
from regional_commons import COUNTIES

ROOT = Path(__file__).resolve().parents[1]
ROSTER = ROOT / 'scripts/regional-data/hospital-coverage/roster'
COVERAGE = ROOT / 'scripts/regional-data/hospital-coverage'
UTILIZATION = ROOT / 'scripts/regional-data/waves/hospital-utilization/records.jsonl'
IRS = ROOT / 'scripts/regional-data/irs-990'
IDENTITY = ROOT / 'scripts/regional-data/institution-identity'
OSHA_TABLE = ROOT / 'scripts/regional-data/waves/hospital-workforce/establishment-hospitals.csv'
OSHA_URL = 'https://www.osha.gov/itadata'
COST_REPORT_DATASET = 'regional:cms-hospital-cost-report-{}'
IRS_DATASET = 'regional:irs-990-hospital-filings'
KINDS = {'site', 'medicare_provider', 'financial_reporter', 'price_file_host'}
USES = {'as_filed', 'provider_file', 'located', 'mailing'}
DECISIONS = {'placed', 'outside_region', 'confirmed', 'conflicts', 'missing', 'placeholder', 'retained', 'unverified'}
STATUSES = {'resolved', 'unresolved'}
# A filed county cell that names no county: blank ('missing'), or a placeholder such as "U.S.A." ('placeholder').
PLACEHOLDER_COUNTY = {'USA', 'U.S.A.'}


def filed_cell(raw):
    """'missing' for a blank county cell, 'placeholder' for a non-county placeholder, else None."""
    text = raw.strip().upper()
    return 'missing' if not text else 'placeholder' if text in PLACEHOLDER_COUNTY else None
# Counties outside the nine that the inputs name: Provider of Services, adjudicated addresses and
# IRS mailing addresses. Unknown FIPS codes keep an empty name rather than a guess.
OTHER_COUNTIES = {
    '34001': ('Atlantic', 'NJ'), '34009': ('Cape May', 'NJ'), '34011': ('Cumberland', 'NJ'),
    '34023': ('Middlesex', 'NJ'), '34025': ('Monmouth', 'NJ'), '34029': ('Ocean', 'NJ'),
    '34033': ('Salem', 'NJ'), '34035': ('Somerset', 'NJ'), '42011': ('Berks', 'PA'),
    '42071': ('Lancaster', 'PA'), '42077': ('Lehigh', 'PA'), '42095': ('Northampton', 'PA'),
}
ALL_COUNTIES = {**OTHER_COUNTIES, **COUNTIES}
FIPS_BY_NAME = {(name.casefold(), state): fips for fips, (name, state) in ALL_COUNTIES.items()}
STATE_BY_CCN_PREFIX = {'31': 'NJ', '39': 'PA'}


class IdentityError(ValueError):
    pass


def lines(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def county_name(fips):
    return ALL_COUNTIES.get(fips or '', ('', ''))[0]


def filed_fips(value, state):
    return FIPS_BY_NAME.get((re.sub(r'\s+county$', '', value or '', flags=re.I).casefold(), state))


def published_month(url):
    """The publication month in a CMS file path (`/files/2026-10/`), the date a snapshot was observed."""
    match = re.search(r'/files/(\d{4}-\d{2})/', url or '')
    return match.group(1) if match else None


def house(address):
    match = re.match(r'\s*(\d+)', address or '')
    return match.group(1) if match else None


class Build:
    def __init__(self):
        self.entities, self.identifiers, self.links, self.reports, self.counties = {}, {}, {}, {}, {}
        self.notes = defaultdict(list)

    def entity(self, id, kind, name, state, source, url, locator):
        if id not in self.entities:
            self.entities[id] = {'id': id, 'kind': kind, 'name': name, 'state': state, 'source': source,
                                 'source_url': url, 'source_locator': locator}
        return id

    def identifier(self, entity_id, namespace, value, url, locator, role=''):
        self.identifiers[(namespace, value, entity_id)] = {'entity_id': entity_id, 'namespace': namespace, 'identifier': value,
                                                         'role': role, 'source_url': url, 'source_locator': locator}

    def link(self, from_id, to_id, relationship, source, url, locator, valid_from=None, valid_to=None, observed=None):
        self.links[(from_id, to_id, relationship)] = {
            'from_id': from_id, 'to_id': to_id, 'relationship': relationship, 'valid_from': valid_from, 'valid_to': valid_to,
            'observed': observed, 'source': source, 'evidence_url': url, 'evidence_locator': locator}

    def county(self, entity_id, use, fips, decision, status, method, url, locator, decided, report_id='', published='', note=''):
        self.counties[(entity_id, report_id, use)] = {
            'entity_id': entity_id, 'report_id': report_id, 'use': use, 'county_fips': fips or None,
            'county_name': county_name(fips), 'published_value': published or '', 'decision': decision, 'status': status,
            'method': method, 'evidence_url': url, 'evidence_locator': locator, 'decided': decided, 'note': note}


def roster_sites(build):
    sites = {s['site_id']: s for s in lines(ROSTER / 'sites.jsonl')}
    for site in sites.values():
        build.entity('site:' + site['site_id'], 'site', site['name'], site['state'], 'hospital-roster',
                     site['source_url'], site['source_locator'])
        build.identifier('site:' + site['site_id'], 'roster-site', site['site_id'], site['source_url'], site['source_locator'])
        if site.get('state_facility_id'):
            build.identifier('site:' + site['site_id'], 'state-facility', site['state_facility_id'], site['source_url'], site['source_locator'])
    return sites


def cost_reports(build, decided, located_reviews):
    """One financial reporter per CCN with cost reports, one row per report, county decisions per report."""
    with (IDENTITY / 'provider-file-counties.csv').open(encoding='utf-8', newline='') as source:
        pos = {row['report']: row for row in csv.DictReader(source)}
    records = {r['source_record_id']: r for r in lines(UTILIZATION) if r['source_id'].startswith('cms-hospital-utilization-')}
    if set(records) - set(pos):
        raise IdentityError('cost reports without a Provider of Services county: ' + ', '.join(sorted(set(records) - set(pos))))
    by_ccn = defaultdict(list)
    for report_id, row in sorted(pos.items(), key=lambda item: (item[1]['ccn'], item[1]['report_end'], item[0])):
        record = records.get(report_id)
        fields = (record or {}).get('fields', {})
        ccn = row['ccn']
        state = fields.get('state') or STATE_BY_CCN_PREFIX.get(ccn[:2], '')
        release = row['release']
        dataset = COST_REPORT_DATASET.format(release)
        url = (record or {}).get('source_url') or next((r['source_url'] for r in records.values() if r['fields']['release_year'] == int(release)), '')
        report = {
            'id': f'cms-cost-report:{report_id}', 'reporter_id': f'reporter:cms-cost-report:{ccn}', 'source': dataset,
            'source_record_id': report_id, 'period_start': (record or {}).get('period_start'), 'period_end': row['report_end'],
            'in_commons': int(record is not None), 'source_url': url,
            'source_locator': f'{release} Hospital Provider Cost Report, rpt_rec_num {report_id}, Provider CCN {ccn}, CMS row {row["cms_row"]}',
            'name': fields.get('facility_name_as_reported') or row['reporting_name'], 'state': state}
        build.reports[report['id']] = report
        by_ccn[ccn].append((report, row, record))
    for ccn, items in by_ccn.items():
        latest = items[-1][0]
        reporter = build.entity(f'reporter:cms-cost-report:{ccn}', 'financial_reporter', latest['name'], latest['state'],
                                'cms-cost-report', latest['source_url'], f'Hospital Provider Cost Report, Provider CCN {ccn}')
        build.identifier(reporter, 'cms-cost-report-provider', ccn, latest['source_url'], f'Provider CCN {ccn} in the Hospital Provider Cost Report')
        provider = build.entity(f'provider:{ccn}', 'medicare_provider', latest['name'], latest['state'], 'cms-ccn',
                                latest['source_url'], f'CMS Certification Number {ccn}')
        build.identifier(provider, 'cms-ccn', ccn, latest['source_url'], f'Provider CCN {ccn} in the Hospital Provider Cost Report')
        starts = [r['period_start'] for r, _, _ in items if r['period_start']]
        build.link(reporter, provider, 'files_cost_report_for', 'cms-cost-report', latest['source_url'],
                   f'{len(items)} cost reports under Provider CCN {ccn}: rpt_rec_num ' + ', '.join(r['source_record_id'] for r, _, _ in items),
                   valid_from=min(starts) if starts else None, valid_to=max(r['period_end'] for r, _, _ in items))
        for report, row, record in items:
            located_county(build, reporter, report, row, record, decided, located_reviews.get(ccn))
        # The provider's own Provider of Services county, as of the latest quarter screened.
        last = items[-1][1]
        pos_url = last['pos_url']
        status = build.counties[(reporter, items[-1][0]['id'], 'located')]['status']
        located = build.counties[(reporter, items[-1][0]['id'], 'located')]['county_fips']
        build.county(provider, 'provider_file', last['pos_county_fips'], 'confirmed' if last['pos_county_fips'] == located else 'conflicts',
                     status, 'CMS Provider of Services county code for the quarter the latest report ends', pos_url,
                     f'Provider of Services {last["pos_quarter"]}, row {last["pos_row"]}, CCN {ccn}, city {last["pos_city"]}', decided,
                     published=last['pos_city'])
    return by_ccn


def located_county(build, reporter, report, row, record, decided, review):
    ccn, state = row['ccn'], report['state']
    raw = row['filed_county']
    filed = filed_fips(raw, state)
    fields = (record or {}).get('fields', {})
    pos_fips = row['pos_county_fips']
    rid = report['id']
    cms_url, cms_locator = report['source_url'], f'rpt_rec_num {row["report"]}, CMS row {row["cms_row"]}, County'
    pos_locator = f'Provider of Services {row["pos_quarter"]}, row {row["pos_row"]}, CCN {ccn}, city {row["pos_city"]}'
    if review:
        fips, status, method = review['county_fips'], 'resolved', review['method']
        url, locator, note = review['evidence_url'], review['evidence_locator'], review['finding']
    elif fields.get('county_evidence_url'):
        fips, status = (record or {}).get('county_fips'), 'resolved'
        method = 'Reviewed location record matching the CCN, state, city, street and five-digit ZIP'
        url = fields['county_evidence_url']
        locator = '|'.join([ccn, state, fields.get('city', ''), fields.get('street_address', ''), (fields.get('zip_code') or '')[:5]])
        note = {'missing': 'The county cell is blank; the reviewed location record places the report.',
                'placeholder': f'The county cell reads "{raw.strip()}", a placeholder that names no county; '
                               'the reviewed location record places the report.'}.get(
            filed_cell(raw), 'The reviewed location record places the report.')
    elif filed and filed == pos_fips:
        fips, status = filed, 'resolved'
        method = 'Filed county agrees with the CMS Provider of Services file for the quarter the report ends'
        url, locator, note = row['pos_url'], pos_locator, ''
    else:
        fips, status = filed or (record or {}).get('county_fips'), 'unresolved'
        method = 'Filed county, not confirmed by a second record'
        url, locator = cms_url, cms_locator
        note = ('The filed county and the CMS Provider of Services county differ and no address review has decided between them.'
                if filed and pos_fips else 'No second record confirms the filed county.')
    decision = 'placed' if fips in COUNTIES else 'outside_region'
    if decision == 'outside_region' and report['in_commons']:
        raise IdentityError(f'{rid}: located outside the region but loaded in the commons')
    # One county rule: a loaded report is placed where the Commons rule (cost_report_county.py) put it.
    if record is not None and status == 'resolved' and fips != record['county_fips']:
        raise IdentityError(f'{rid}: located in {fips} but the Commons rule places it in {record["county_fips"]}')
    if decision == 'placed' and not report['in_commons'] and status == 'resolved':
        raise IdentityError(f'{rid}: located in the region but missing from the commons')
    build.county(reporter, 'located', fips, decision, status, method, url, locator, decided, rid, note=note)
    as_filed = filed_cell(raw) or ('confirmed' if filed == fips else 'conflicts')
    build.county(reporter, 'as_filed', filed, as_filed, status, 'County cell in the CMS cost report', cms_url, cms_locator,
                 decided, rid, published=raw)
    build.county(reporter, 'provider_file', pos_fips, 'confirmed' if pos_fips == fips else 'conflicts', status,
                 'CMS Provider of Services county code for the quarter the report ends', row['pos_url'], pos_locator,
                 decided, rid, published=row['pos_city'])


def site_providers(build, sites):
    """Site to Medicare provider links, site identifiers, and site links to IRS filers by EIN."""
    filers = {f['ein'] for f in json.loads((IRS / 'roster.json').read_text())}
    for item in lines(ROSTER / 'identities.jsonl'):
        site_id = 'site:' + item['site_id']
        namespace, value = item['namespace'], item['identifier']
        if item['site_id'] not in sites:
            raise IdentityError(f'identity for an unknown roster site: {item["site_id"]}')
        if namespace == 'cms-ccn':
            provider = build.entity('provider:' + value, 'medicare_provider', sites[item['site_id']]['name'],
                                    sites[item['site_id']]['state'], 'cms-ccn', item['source_url'], item['source_locator'])
            build.identifier(provider, 'cms-ccn', value, item['source_url'], item['source_locator'])
            build.link(site_id, provider, item['relationship'], 'hospital-roster', item['source_url'], item['source_locator'],
                       observed=published_month(item['source_url']))
        elif namespace == 'ein' and value in filers:
            build.link(site_id, 'reporter:irs-990:' + value, item['relationship'], 'hospital-roster', item['source_url'], item['source_locator'])
        elif namespace != 'price-file':
            build.identifier(site_id, 'irs-ein' if namespace == 'ein' else namespace, value, item['source_url'], item['source_locator'], item['relationship'])


def irs_filers(build, sites, decided, mailing_reviews):
    roster = {f['ein']: f for f in json.loads((IRS / 'roster.json').read_text())}
    filings = json.loads((IRS / 'filings.json').read_text())
    by_ein = defaultdict(list)
    for filing in sorted(filings, key=lambda f: (f['ein'], f['period_end'], f['return_id'])):
        by_ein[filing['ein']].append(filing)
    for ein, returns in sorted(by_ein.items()):
        filer = roster[ein]
        latest = returns[-1]
        reporter = build.entity('reporter:irs-990:' + ein, 'financial_reporter', filer['name'], filer['mailing_state'], 'irs-990',
                                latest['archive'], f'Form 990 filer EIN {ein}, return {latest["return_id"]}')
        build.identifier(reporter, 'irs-ein', ein, latest['archive'], f'{latest["member"]} /Return/ReturnHeader/Filer/EIN')
        facilities = {}
        for filing in returns:
            report_id = 'irs-990:' + filing['return_id']
            locator = (f'{filing["member"]} /Return/ReturnHeader/Filer/USAddress' if filing['source_format'] == 'xml'
                       else f'Verified scan {filing["return_id"]}, page 1 heading')
            build.reports[report_id] = {
                'id': report_id, 'reporter_id': reporter, 'source': IRS_DATASET, 'source_record_id': filing['return_id'],
                'period_start': filing['period_start'], 'period_end': filing['period_end'], 'in_commons': 1,
                'source_url': filing['archive'], 'source_locator': f'Form 990 return {filing["return_id"]} ({filing["source_format"]})'}
            mailing = ', '.join(p for p in (filing.get('mailing_city'), ' '.join(p for p in (filing.get('mailing_state'), filing.get('mailing_zip')) if p)) if p)
            fips = filing.get('county_fips')
            build.county(reporter, 'mailing', fips, 'retained' if fips else 'unverified', 'resolved' if fips else 'unresolved',
                         'Mailing address on the return', filing['archive'], locator, decided, report_id, published=mailing,
                         note='' if fips else 'The mailing county was not verified for this filing period.')
            for facility in filing['facilities']:
                key = (facility['state'], (facility.get('zip') or '')[:5], house(facility.get('address')))
                held = facilities.setdefault(key, {'facility': facility, 'returns': []})
                held['returns'].append(filing)
        review = mailing_reviews.get(ein)
        last = build.counties[(reporter, 'irs-990:' + latest['return_id'], 'mailing')]
        build.county(reporter, 'mailing', last['county_fips'], last['decision'], last['status'],
                     'Mailing address on the latest return', last['evidence_url'], last['evidence_locator'], decided,
                     published=last['published_value'], note=review['finding'] if review else last['note'])
        for (state, zip5, number), held in sorted(facilities.items(), key=lambda item: item[0]):
            matches = [s for s in sites.values() if s['state'] == state and (s.get('zip') or '')[:5] == zip5 and number and house(s.get('address')) == number]
            facility = held['facility']
            if len(matches) != 1:
                build.notes['unlinked_schedule_h_facilities'].append(f'{ein}: {facility["filed_name"]}')
                continue
            dated = held['returns']
            build.link(reporter, 'site:' + matches[0]['site_id'], 'lists_facility_schedule_h', 'irs-990', dated[-1]['archive'],
                       f'Schedule H Part V Section {facility["section"]}, {facility["filed_name"]}, {facility.get("address", "")}, '
                       f'{facility["city"]} {zip5}; returns ' + ', '.join(f['return_id'] for f in dated),
                       valid_from=min(f['period_start'] for f in dated), valid_to=max(f['period_end'] for f in dated))


def price_file_hosts(build, sites):
    """Hosts whose cms-hpt.txt index lists the price files of two or more roster sites: hosting only."""
    reviewed = json.loads((IDENTITY / 'price-file-hosts.json').read_text())['hosts']
    corpus = {f['id']: f for f in json.loads((COVERAGE / 'price-corpus.json').read_text())['files']}
    matrix = json.loads((COVERAGE / 'matrix.json').read_text())
    by_host = defaultdict(list)
    for site in matrix['sites']:
        for match in site['domains']['prices']['matches']:
            file = corpus.get(match.get('record_locator')) if match.get('source_id') == 'hospital-price-corpus' else None
            if file:
                by_host[urlsplit(file['index']).hostname].append((site['id'], file))
    for item in reviewed:
        host = item['host']
        members = sorted(by_host.get(host, []), key=lambda pair: (pair[0], pair[1]['id']))
        if len({site for site, _ in members}) < 2:
            raise IdentityError(f'{host}: a shared price-file host needs two or more roster sites in its index')
        index = members[0][1]['index']
        locator = f'cms-hpt.txt index at {host}; the website calls itself {item["site_name"]}'
        entity = build.entity('price-file-host:' + host, 'price_file_host', host, None, 'price-index', index, locator)
        build.identifier(entity, 'price-index-host', host, index, locator)
        for site_id, file in members:
            build.link('site:' + site_id, entity, 'price_file_hosted_by', 'price-index', file['index'],
                       f'cms-hpt.txt at {host} lists {file["name"]}: {file["mrf_url"]}. Hosting only, not ownership or control.')


def site_counties(build, sites, decided):
    """A site is placed by its roster address. A reviewed provider address that contradicts it is flagged."""
    located = {}
    for (entity, report, use), row in build.counties.items():
        if use == 'located' and entity.startswith('reporter:cms-cost-report:'):
            located[entity.removeprefix('reporter:cms-cost-report:')] = row  # Reports are added in period order: keep the latest.
    for site in sites.values():
        site_id = 'site:' + site['site_id']
        fips = site['county_fips']
        own = [link['to_id'].removeprefix('provider:') for link in build.links.values()
               if link['from_id'] == site_id and link['relationship'] == 'reporting-facility']
        conflict = [ccn for ccn in own if ccn in located and located[ccn]['status'] == 'resolved'
                    and located[ccn]['county_fips'] != fips]
        note = ''
        status = 'resolved'
        if conflict:
            status = 'unresolved'
            note = 'The reviewed address of Medicare provider ' + ', '.join(conflict) + ' places it in another county.'
        build.county(site_id, 'located', fips, 'placed' if fips in COUNTIES else 'outside_region', status,
                     'Roster address and county',
                     site['source_url'], site['source_locator'], decided, note=note)


def osha_establishments(build):
    """OSHA establishment numbers that the reviewed table ties to a hospital's Medicare provider.

    The table gives every number a hospital or a reason it has none; only the ties are identifiers.
    The role says what the number covers: the hospital, a department, or a whole company."""
    with OSHA_TABLE.open(newline='') as handle:
        for row in csv.DictReader(handle):
            provider = 'provider:' + row['hospital_ccn']
            if row['hospital_ccn'] and provider in build.entities:
                build.identifier(provider, 'osha-establishment', row['establishment_id'], OSHA_URL,
                                 f"{row['names_filed']}, {row['street_address']}, {row['city']}, {row['state']}; {row['match_basis']}",
                                 row['link_kind'])


def build_identity():
    reviewed = json.loads((IDENTITY / 'county-decisions.json').read_text())
    decided = reviewed['decided']
    build = Build()
    sites = roster_sites(build)
    cost_reports(build, decided, reviewed['located'])
    site_providers(build, sites)
    irs_filers(build, sites, decided, reviewed['mailing'])
    price_file_hosts(build, sites)
    osha_establishments(build)
    site_counties(build, sites, decided)
    validate(build)
    return build


def validate(build):
    ids = set(build.entities)
    for entity in build.entities.values():
        if entity['kind'] not in KINDS or not entity['name'] or not valid_url(entity['source_url']):
            raise IdentityError(f'invalid entity {entity["id"]}')
    for link in build.links.values():
        if link['from_id'] not in ids or link['to_id'] not in ids:
            raise IdentityError(f'link to an unknown entity: {link["from_id"]} -> {link["to_id"]}')
        if not valid_url(link['evidence_url']) or (link['valid_from'] and link['valid_to'] and link['valid_from'] > link['valid_to']):
            raise IdentityError(f'invalid link {link["from_id"]} -> {link["to_id"]}')
    for item in build.identifiers.values():
        if item['entity_id'] not in ids or not valid_url(item['source_url']):
            raise IdentityError(f'invalid identifier {item["namespace"]}:{item["identifier"]}')
    for report in build.reports.values():
        if report['reporter_id'] not in ids or not valid_url(report['source_url']):
            raise IdentityError(f'invalid report {report["id"]}')
        located = [use for (entity, rid, use) in build.counties if rid == report['id'] and use in ('located', 'mailing')]
        if len(located) != 1:
            raise IdentityError(f'{report["id"]}: needs exactly one placement decision')
    for row in build.counties.values():
        if (row['use'] not in USES or row['decision'] not in DECISIONS or row['status'] not in STATUSES
                or row['entity_id'] not in ids or not valid_url(row['evidence_url'])
                or (row['report_id'] and row['report_id'] not in build.reports)):
            raise IdentityError(f'invalid county decision {row["entity_id"]} {row["report_id"]} {row["use"]}')
    if len({(r['source'], r['source_record_id']) for r in build.reports.values()}) != len(build.reports):
        raise IdentityError('a financial report appears twice')


def value(v):
    if v is None:
        return 'NULL'
    if isinstance(v, int):
        return str(v)
    return quote(str(v))


TABLES = {
    'institution_entities': ('id', 'kind', 'name', 'state', 'source', 'source_url', 'source_locator'),
    'institution_identifiers': ('entity_id', 'namespace', 'identifier', 'role', 'source_url', 'source_locator'),
    'institution_links': ('from_id', 'to_id', 'relationship', 'valid_from', 'valid_to', 'observed', 'source', 'evidence_url', 'evidence_locator'),
    'institution_reports': ('id', 'reporter_id', 'source', 'source_record_id', 'period_start', 'period_end', 'in_commons', 'source_url', 'source_locator'),
    'institution_counties': ('entity_id', 'report_id', 'use', 'county_fips', 'county_name', 'published_value', 'decision', 'status',
                             'method', 'evidence_url', 'evidence_locator', 'decided', 'note'),
}


def rows(build):
    return {
        'institution_entities': sorted(build.entities.values(), key=lambda r: r['id']),
        'institution_identifiers': sorted(build.identifiers.values(), key=lambda r: (r['entity_id'], r['namespace'], r['identifier'])),
        'institution_links': sorted(build.links.values(), key=lambda r: (r['from_id'], r['to_id'], r['relationship'])),
        'institution_reports': sorted(build.reports.values(), key=lambda r: r['id']),
        'institution_counties': sorted(build.counties.values(), key=lambda r: (r['entity_id'], r['report_id'], r['use'])),
    }


def stage(build, batch=100):
    """One import that replaces every identity row; the tables are always read together."""
    statements = [f'DELETE FROM {table};' for table in reversed(list(TABLES))]
    for table, columns in TABLES.items():
        data = rows(build)[table]
        for start in range(0, len(data), batch):
            values = ','.join('(' + ','.join(value(r.get(c)) for c in columns) + ')' for r in data[start:start + batch])
            statement = f'INSERT INTO {table}({",".join(columns)}) VALUES {values};'
            if len(statement.encode()) > 100_000:
                return stage(build, max(1, batch // 2))
            statements.append(statement)
    return '\n'.join(statements) + '\n'


def receipt(build):
    data = rows(build)
    counties = data['institution_counties']
    return {
        'rows': {table: len(items) for table, items in data.items()},
        'entities': {kind: sum(e['kind'] == kind for e in data['institution_entities']) for kind in sorted(KINDS)},
        'reports': {'cms_cost_reports': sum(r['source'].startswith('regional:cms-') for r in data['institution_reports']),
                    'cms_in_commons': sum(r['source'].startswith('regional:cms-') and r['in_commons'] for r in data['institution_reports']),
                    'irs_returns': sum(r['source'] == IRS_DATASET for r in data['institution_reports'])},
        'unresolved': sorted(f'{c["entity_id"]} {c["report_id"]} {c["use"]}'.strip() for c in counties if c['status'] == 'unresolved'),
        'conflicts': sorted(f'{c["entity_id"]} {c["report_id"]} {c["use"]}'.strip() for c in counties if c['decision'] == 'conflicts'),
        'outside_region': sorted(f'{c["entity_id"]} {c["report_id"]}'.strip() for c in counties if c['decision'] == 'outside_region'),
        'notes': {k: sorted(v) for k, v in build.notes.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('output', type=Path, help='SQL file to write')
    parser.add_argument('--receipt', type=Path, help='Optional JSON receipt with row counts and every unresolved decision')
    args = parser.parse_args()
    build = build_identity()
    args.output.write_text(stage(build), encoding='utf-8')
    summary = receipt(build)
    if args.receipt:
        args.receipt.write_text(json.dumps(summary, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: summary[k] for k in ('rows', 'entities', 'reports')} | {'unresolved': len(summary['unresolved'])}, indent=2))


if __name__ == '__main__':
    main()
