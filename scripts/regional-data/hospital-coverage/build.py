"""Rebuild the Commons hospital coverage matrix from reviewed site and source records."""
from argparse import ArgumentParser
from collections import defaultdict
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
WAVES = HERE.parent / 'waves'
DOMAINS = {
    'prices': 'Standard charges and payer rates', 'quality': 'Quality and patient experience',
    'ownership': 'Reported ownership', 'inspections': 'Hospital inspections',
    'capacity': 'Beds and utilization', 'staffing': 'Patient care staffing',
    'energy': 'Energy, emissions and onsite systems', 'finance': 'Hospital and organizational finances',
    'ratings': 'Bond and issuer ratings', 'workforce': 'Workplace injuries and illnesses',
    'chna': 'Community health needs assessments', 'leapfrog': 'Leapfrog Hospital Safety Grade',
}
SCOPES = {'site', 'provider', 'organization', 'property', 'establishment', 'bond_issue', 'reporting_unit'}
COUNTIES = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
PRICE_CORPUS = 'hospital-price-corpus'
NORMALIZED_PRICES = 'hospital-ledger-standardized-prices-2026-12'
LEAPFROG = 'leapfrog-hospital-safety-grade-lookup'
COST_REPORT_PREFIX = 'regional:cms-hospital-cost-report-'
# Reviewed-location copies of reports that a primary cost-report edition now places itself.
SUPPLEMENTS = {'cms-hospital-finance-location-supplement-2024'}

REVIEWED_EVIDENCE = {
    'hospital-price-evidence': 'prices', 'hospital-capacity-evidence': 'capacity',
    'hospital-quality-evidence': 'quality', 'hospital-finance-evidence': 'finance',
}

# Record types with a more specific meaning than their parent track.
RECORD_DOMAINS = {
    **REVIEWED_EVIDENCE,
    'hospital-price-extract-inventory': 'prices', 'hospital-price-extract-item': 'prices',
    'hospital-price-file': 'prices', 'hospital-standard-charge': 'prices', 'hospital-payer-rates': 'prices',
    'hospital-condition-outcomes': 'quality', 'hospital-survey': 'inspections',
    'organizational-relationship': 'ownership', 'ownership-transaction': 'ownership',
    'hospital-capacity': 'capacity', 'inpatient-unit-capacity': 'capacity',
    'hospital-emergency-utilization': 'capacity', 'hospital-cost-report-utilization': 'capacity',
    'hospital-maternity-utilization': 'capacity', 'hospital-license-capacity': 'capacity',
    'hospital-license-survey': 'inspections', 'quarterly-hospital-staffing': 'staffing',
    'occupational-injury-summary': 'workforce',
    'issuer-reported-credit-rating': 'ratings', 'hospital-financial-report': 'finance',
    'hospital-provider-cost-report': 'finance', 'state-hospital-financial-report': 'finance',
    'hospital-consolidated-debt': 'finance', 'hospital-bond-proceeds': 'finance',
    'form-990-part-vii-compensation': 'finance', 'form-990-schedule-j-compensation': 'finance',
    'healthcare-bond-financing': 'finance', 'tax-exempt-bond-filing': 'finance',
    'hospital-financing-authorization': 'finance', 'hospital-bond-exchange-offer': 'finance',
    'public-filing-credit-rating': 'ratings', 'assessment': 'chna', 'assessment_and_implementation_strategy': 'chna',
}
TRACK_DOMAINS = {'hospital-quality': 'quality', 'hospital-quality-linked': 'quality', 'hospital-quality-va':'quality', 'hospital-quality-ipf':'quality', 'hospital-quality-irf':'quality', 'hospital-quality-ltch':'quality', 'hospital-quality-pch':'quality',
                 'hospital-energy': 'energy', 'hospital-safety-grades': 'leapfrog', 'health-measures': 'quality'}
# Tables that help read other records and say nothing about one hospital.
REFERENCE_RECORDS = {'property-hospital-link', 'published-grid-electricity-factor'}
DEFAULT_SCOPES = {
    'prices': 'reporting_unit', 'quality': 'provider', 'ownership': 'provider', 'inspections': 'provider',
    'capacity': 'reporting_unit', 'staffing': 'site', 'energy': 'property', 'finance': 'reporting_unit',
    'ratings': 'bond_issue', 'workforce': 'establishment', 'chna': 'reporting_unit', 'leapfrog': 'reporting_unit',
}
NAMES = ('facility_name_as_reported', 'hospital_name_as_reported', 'name_as_reported', 'property_name',
         'establishment_name', 'subject_name', 'filing_organization', 'borrower', 'issuer_name')
GOOD = {'values', 'document'}
AVAILABLE_ORDER = {'not_applicable': 0, 'unavailable': 0, 'lookup': 1, 'document': 2, 'values': 3}
ADDRESS_WORDS = {
    'NORTH': 'N', 'SOUTH': 'S', 'EAST': 'E', 'WEST': 'W', 'ROAD': 'RD', 'STREET': 'ST', 'AVENUE': 'AVE',
    'DRIVE': 'DR', 'BOULEVARD': 'BLVD', 'HIGHWAY': 'HWY', 'LANE': 'LN', 'PIKE': 'PIKE', 'PARKWAY': 'PKWY',
    'COURT': 'CT', 'PLACE': 'PL', 'CIRCLE': 'CIR', 'ROUTE': 'RTE', 'ONE': '1',
}
NAME_STOP = {'hospital', 'center', 'medical', 'the', 'and', 'at', 'of', 'health', 'healthcare', 'campus', 'rehabilitation',
             'corporation', 'inc', 'company', 'llc', 'regional', 'university', 'services', 'system', 'nursing'}


def read_jsonl(path):
    with path.open(encoding='utf-8') as stream:
        for line in stream:
            if line.strip():
                yield json.loads(line)


def address_key(state, address, postal):
    if not state or not address or not postal:
        return None
    zip5 = re.match(r'\d{5}', str(postal))
    if not zip5:
        return None
    tokens = re.findall(r'[A-Z0-9]+', address.upper())
    if not tokens:
        return None
    return (state.upper(), zip5[0], ' '.join(ADDRESS_WORDS.get(t, t) for t in tokens))


def name_tokens(name):
    return {w for w in re.findall(r'[a-z0-9]+', name.lower()) if len(w) > 1 and w not in NAME_STOP}


def is_amount(value):
    """A reportable number: zero and negative amounts count; blanks, flags and suppressed cells do not."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float('inf')


def cost_report_amounts(row):
    """The six USD amounts of one CMS cost report, in either track's record shape."""
    fields = row['fields']
    if isinstance(fields.get('amounts_usd'), dict):
        return list(fields['amounts_usd'].values())
    cells = [v for v in fields.values() if isinstance(v, dict) and 'value' in v]
    return [None if v.get('status') in ('suppressed', 'unavailable') else v['value'] for v in cells]


def availability(row):
    if row['status'] != 'reported':
        return 'unavailable'
    if row['record_type'] in REVIEWED_EVIDENCE:
        return 'values' if is_amount(row['fields'].get('value')) else 'unavailable'
    if row['record_type'] in ('inpatient-psychiatric-quality', 'inpatient-rehabilitation-quality',
                              'long-term-care-hospital-quality'):
        return 'values' if is_amount(row['fields'].get('value')) else 'unavailable'
    if row['record_type'] == 'hospital-provider-cost-report':
        # A filing proves a report exists, not that it has an amount. All six blank: no value.
        return 'values' if any(is_amount(v) for v in cost_report_amounts(row)) else 'unavailable'
    if row['record_type'] == 'hospital-price-extract-inventory':
        counts = row['fields']['items_with_field']
        monetary = [value for key,value in counts.items() if key.endswith('_usd') or key == 'with_payer_dollars']
        return 'values' if any(monetary) else 'lookup'
    if row['record_type'] == 'hospital-price-extract-item':
        fields = row['fields']
        money = any(isinstance(v,(int,float)) for k,v in fields.items() if k.endswith('_usd'))
        payer_money = any(isinstance(r.get('rate_usd'),(int,float)) for r in fields['top_payer_dollar_rates'])
        return 'values' if money or payer_money else 'lookup'
    if row['record_type'] in ('hospital-price-file', 'publisher_lookup', 'hospital_safety_grade_profile_lookup', 'hospital_survey_profile_lookup'):
        return 'lookup'
    if row['record_type'] == 'hospital_safety_grade_type_exclusion':
        return 'not_applicable'
    if row['record_type'] in ('assessment', 'assessment_and_implementation_strategy'):
        return 'document'
    return 'values'


def classifications(track, row):
    if row['record_type'] in REFERENCE_RECORDS:
        return []
    kind = row['record_type']
    domain = RECORD_DOMAINS.get(kind) or TRACK_DOMAINS.get(track)
    if domain:
        yield domain
    if kind == 'healthcare-bond-financing' and any(row['fields'].get(k) for k in ('ratings_as_of_closing', 'issuer_reported_ratings')):
        yield 'ratings'


def scope_for(domain, row):
    fields = row['fields']
    if row.get('record_type') in REVIEWED_EVIDENCE:
        scope = fields.get('reporting_scope')
        if scope not in {'site', 'provider', 'organization'} or domain != REVIEWED_EVIDENCE[row['record_type']]:
            raise ValueError('Unrecognized hospital evidence scope or domain')
        return scope
    if domain == 'chna':
        doc = fields.get('document_scope', '')
        return {'hospital_document': 'site', 'system_implementation_plan': 'organization'}.get(doc, 'reporting_unit')
    if domain == 'finance':
        if row['subject_id'].startswith(('irs-return:', 'filing-organization:', 'organization:', 'hospital-reporting-organization:')):
            return 'organization'
        if row['subject_id'].startswith('facility:'):
            return 'provider'
        if row['subject_id'].startswith('bond-issue:'):
            return 'bond_issue'
    if domain in ('capacity','inspections') and row['subject_id'].startswith(('nj:','pa:')):
        return 'site'
    if row['subject_id'].startswith('facility:') and domain == 'capacity':
        return 'provider'
    return DEFAULT_SCOPES[domain]


@dataclass
class SourceGroup:
    domain: str
    source_id: str
    subject_id: str
    scope: str
    evidence_url: str
    source_locator: str
    display_name: str | None
    availability: str = 'unavailable'
    counties: set = field(default_factory=set)
    addresses: set = field(default_factory=set)
    mrf_urls: set = field(default_factory=set)
    identity_keys: set = field(default_factory=set)
    visibility_source_ids: set = field(default_factory=set)
    coverage_basis: str | None = None


def add_wave_group(groups, domain, row):
    fields = row['fields']
    source, subject = row['source_id'], row['subject_id']
    key = (domain, source, subject)
    name = next((fields[k] for k in NAMES if isinstance(fields.get(k), str) and fields[k]), None)
    group = groups.setdefault(key, SourceGroup(*key, scope_for(domain, row), row['source_url'], row['source_locator'], name))
    if row['record_type'] in REVIEWED_EVIDENCE and group.scope != scope_for(domain, row):
        raise ValueError(f'Conflicting reporting scopes for {key}')
    if row.get('county_fips'):
        group.counties.add(row['county_fips'])
    if domain == 'leapfrog':
        group.coverage_basis = {
            'publisher_lookup': 'national_grade_lookup',
            'hospital_safety_grade_profile_lookup': 'grade_profile_lookup',
            'hospital_safety_grade_type_exclusion': 'grade_type_exclusion',
            'hospital_survey_profile_lookup': 'survey_profile_lookup',
        }[row['record_type']]
    level = availability(row)
    # The price file index describes the file even when it has no monetary rate.
    if domain == 'prices' and row['record_type'] in ('hospital-standard-charge', 'hospital-payer-rates'):
        is_monetary = any(isinstance(v, (int,float)) for k,v in fields.items() if k.endswith('_usd'))
        is_monetary |= any(any(isinstance(v, (int,float)) for k,v in rate.items() if k.endswith('_usd'))
                           for rate in fields.get('payer_rates', []))
        if not is_monetary:
            level = 'lookup'
    if level == 'not_applicable' or AVAILABLE_ORDER[level] > AVAILABLE_ORDER[group.availability]:
        if domain == 'quality' and level == 'values':
            # The first row of a provider's file may be suppressed or unavailable.
            group.evidence_url, group.source_locator = row['source_url'], row['source_locator']
        group.availability = level
    if row['record_type'] == 'hospital-price-extract-inventory':
        group.evidence_url = fields.get('full_extract_url') or row['source_url']
        group.display_name = fields.get('file_scope_name') or group.display_name
    if row['record_type'] == 'hospital-price-file':
        group.evidence_url = fields.get('index_url') or row['source_url']
        group.display_name = fields.get('hospital_name_as_reported') or group.display_name
        group.mrf_urls.update(filter(None,[fields.get('mrf_url'), *fields.get('mirror_urls', [])]))
    if domain == 'finance' and group.scope == 'organization' and subject.startswith(('filing-organization:', 'irs-return:')):
        ein = fields.get('ein') or fields.get('filer_ein')
        if isinstance(ein, str) and re.fullmatch(r'[0-9]{9}', ein) and (subject.startswith('irs-return:') or subject == 'filing-organization:' + ein):
            group.identity_keys.add(('ein', ein))
    if fields.get('nj_facility_id'):
        group.identity_keys.add(('nj-facility',fields['nj_facility_id']))
    if fields.get('nj_license_number'):
        group.identity_keys.add(('nj-hospital-license',fields['nj_license_number']))
    if domain == 'workforce':
        state = fields.get('state')
        addr = address_key(state, fields.get('street_address'), fields.get('postal_code') or fields.get('zip_code'))
        if addr:
            group.addresses.add((addr,name or ''))


def primary_cost_reports():
    """(release year, CMS report number) -> the primary cost-report input row that carries it."""
    reports = {}
    for r in read_jsonl(HERE/'numeric-subjects.jsonl'):
        year = r['source_id'].removeprefix(COST_REPORT_PREFIX)
        if year == r['source_id']:
            continue
        if not re.fullmatch(r'\d{4}', year) or not r.get('source_record_ids'):
            raise ValueError(f"Missing CMS edition or report numbers for {r['subject_id']}")
        for report in r['source_record_ids']:
            if (year, report) in reports:
                raise ValueError(f'CMS {year} report {report} appears twice in the coverage input')
            reports[(year, report)] = r
    return reports


def finance_rows(rows, source_ids, primary):
    """Use one coverage entry when the finance wave republishes a whole primary CMS edition."""
    expected = {key: r for key, r in primary.items() if r['source_id'].removeprefix('regional:') in source_ids}
    editions = {year for year, _ in expected}
    seen = {}
    for row in rows:
        source = row['source_id']
        if row['record_type'] != 'hospital-provider-cost-report' and not source.startswith('cms-hospital-cost-report-'):
            yield row
            continue
        year = str(row['fields'].get('release_year'))
        if (row['record_type'] != 'hospital-provider-cost-report' or source not in source_ids
                or source != 'cms-hospital-cost-report-' + year):
            raise ValueError(f'Inconsistent CMS cost-report edition for {source}')
        if year not in editions:
            yield row
            continue
        key = (year, row['source_record_id'])
        original = expected.get(key)
        if (not original or key in seen or row['subject_id'] != 'facility:' + row['fields']['cms_certification_number']
                or any(row[k] != original[k] for k in ('subject_id', 'county_fips', 'source_url'))):
            raise ValueError(f'Conflicting or repeated CMS cost report {key}')
        seen[key] = availability(row) == 'values'
    if expected.keys() != seen.keys():
        raise ValueError(f'Missing CMS cost reports {sorted(expected.keys() - seen.keys())}')
    for (year, report), original in expected.items():
        # The numeric input is grouped by provider and county, sometimes across several reports.
        if report == original['source_record_ids'][0]:
            has_value = any(seen[year, number] for number in original['source_record_ids'])
            if has_value != original['has_value']:
                raise ValueError(f"Conflicting CMS amount availability for {year} {original['subject_id']}")


def wave_groups(primary=None):
    groups, sources = {}, {}
    primary = primary or {}
    reconciled = defaultdict(list)
    for folder in sorted(WAVES.iterdir()):
        if not (folder / 'records.jsonl').is_file():
            continue
        if not (folder.name.startswith('hospital-') or folder.name in ('healthcare-finance','health-measures')):
            continue
        catalog = json.loads((folder/'sources.json').read_text())
        rows = (row for path in sorted(folder.glob('records*.jsonl')) for row in read_jsonl(path))
        if folder.name == 'healthcare-finance':
            rows = finance_rows(rows, {s['source_id'] for s in catalog}, primary)
        for row in rows:
            same = None
            if row['record_type'] == 'hospital-provider-cost-report' and row['source_id'] in SUPPLEMENTS:
                same = primary.get((str(row['fields']['release_year']), row['source_record_id']))
            if same:
                # The supplement report is already in the primary edition: count it once, there.
                if (same['subject_id'], same['county_fips']) != (row['subject_id'], row['county_fips']):
                    raise ValueError(f"{row['id']} disagrees with the primary cost-report input")
                reconciled[(same['source_id'], same['subject_id'])].append(row['id'])
                continue
            for domain in classifications(folder.name, row):
                add_wave_group(groups, domain, row)
        for entry in catalog:
            sid = entry['source_id']
            if sid in sources:
                raise ValueError(f'Duplicate source ID: {sid}')
            sources[sid] = dict(source_id=sid,title=entry['title'],url=entry['url'],track=folder.name)
    return groups, sources, reconciled


def numeric_groups(groups, sources, reconciled, filings):
    catalog = {s['id']:s for s in json.loads((HERE.parent/'seed.json').read_text())}
    for r in read_jsonl(HERE/'numeric-subjects.jsonl'):
        sid = r['source_id']
        key = ('finance', sid, r['subject_id'])
        locator = r['subject_id']
        if r.get('source_record_ids'):
            locator = f"rpt_rec_num {', '.join(r['source_record_ids'])}, Provider CCN {r['subject_id'].removeprefix('facility:')}"
            if r.get('county_evidence_url'):
                locator += f"; county from the reviewed location record {r['county_evidence_url']}"
            if reconciled.get((sid, r['subject_id'])):
                locator += '; same report as ' + ', '.join(sorted(reconciled[(sid, r['subject_id'])]))
        obj = groups.setdefault(key,SourceGroup(*key,'provider',r['source_url'],locator,r['name']))
        obj.counties.add(r['county_fips'])
        if r['has_value']:
            obj.availability = 'values'
        sources[sid] = dict(source_id=sid,title=catalog[sid]['title'],url=catalog[sid]['url'],track=None)
    sid = 'regional:irs-990-hospital-filings'
    sources[sid] = dict(source_id=sid,title=catalog[sid]['title'],url=catalog[sid]['url'],track=None)
    irs = HERE.parent/'irs-990'
    available = {identifier for identifier, values in json.loads((irs/'amounts.json').read_text()) if values}
    for r in filings.values():
        key = ('finance',sid,'irs-return:'+r['return_id'])
        group = SourceGroup(*key,'organization',r['archive'],r['return_id'],r['name'])
        group.availability = 'values' if r['return_id'] in available else 'document'
        if r['county_fips'] in COUNTIES:
            group.counties.add(r['county_fips'])
        group.identity_keys.add(('ein', r['ein']))
        # Schedule H also preserves independently reviewed return-specific links.
        for facility in r['facilities']:
            if facility['state']=='NJ' and facility.get('state_license'):
                group.identity_keys.add(('nj-hospital-license',facility['state_license']))
        groups[key] = group


def price_groups(groups, sources, price_input):
    if not price_input.is_file():
        return
    catalog = json.loads(price_input.read_text())
    sources[PRICE_CORPUS] = {'source_id': PRICE_CORPUS,'title':'Hospital standard-charge files','url':catalog['url'],'track':None}
    for row in catalog['files']:
        subject = 'price-file:' + row['id']
        key = ('prices', PRICE_CORPUS, subject)
        group = SourceGroup(*key,'reporting_unit',row['index'] or row['mrf_url'],row['id'],row['name'])
        group.availability = 'values' if row['numeric_charge_rows'] and row['full_price_status'] != 'lookup_only' else 'lookup'
        group.mrf_urls.update([row['mrf_url'],*row.get('mirrors',[])])
        group.counties.update(row['counties'])
        groups[key] = group


def roster_indices(sites, identities):
    by_id = defaultdict(list)
    by_address = defaultdict(list)
    for site in sites.values():
        addr = address_key(site['state'],site['address'],site['zip'])
        if addr:
            by_address[addr].append(site)
        by_id[('state-site',site['site_id'])].append((site['site_id'],site['source_url'],site['source_locator'],'licensed-facility'))
    for identity in identities:
        sid = identity['site_id']
        if sid not in sites:
            raise ValueError(f'Unknown site in roster identity {sid}')
        key = (identity['namespace'], str(identity['identifier']))
        by_id[key].append((sid,identity['source_url'],identity['source_locator'],identity['relationship']))
    return by_id, by_address


def source_keys(group):
    subject = group.subject_id
    # The normalized extract covers its identified publisher file, which can
    # belong to just one of several hospitals sharing the CMS provider number.
    if group.source_id == NORMALIZED_PRICES:
        return
    yield ('state-site',subject)
    if ':' in subject:
        prefix, value = subject.split(':',1)
        ns = {'facility':'cms-ccn','nj-hospital':'nj-facility'}.get(prefix,prefix)
        yield ns, value
        yield ns, subject
    yield from sorted(group.identity_keys)


def best_by_site(entries):
    by_site = {}
    for e in entries:
        # Explicit reviewed links follow registry, matching-address deductions last.
        if e[0] not in by_site:
            by_site[e[0]] = e[1:]
    return by_site


def direct_links(group, identities, addresses):
    for key in source_keys(group):
        entries = identities.get(key, [])
        for site_id,url,loc,relationship in entries:
            scope = group.scope
            if scope == 'site' and key[0] == 'cms-ccn' and (len(entries) > 1 or relationship == 'shared-reporting-unit'):
                scope = 'provider'
            if relationship == 'shared-price-file':
                scope = 'reporting_unit'
            yield site_id, scope, url, loc
    for addr,name in sorted(group.addresses):
        candidates = addresses.get(addr,[])
        if len(candidates) == 1 and name_tokens(name) & name_tokens(candidates[0]['name']):
            site = candidates[0]
            yield site['site_id'],group.scope,site['source_url'],f"{site['source_locator']}. Same street, ZIP and facility name token in publisher record."


def schedule_h_licenses(identities):
    """Only the reporting facility can use the card's first licensed-site listing."""
    licenses = set()
    for card in json.loads((HERE.parent/'irs-990'/'hospital-card-returns.json').read_text()):
        sites = {sid for sid, _, _, relation in identities.get(('cms-ccn', card['ccn']), [])
                 if relation == 'reporting-facility'}
        if len(sites) != 1:
            continue
        site, = sites
        for filer in card.get('filers', []):
            if filer['link'] == 'listed_in_schedule_h_part_v':
                licenses.add((site, filer['ein'], filer['first_listed_in_return'], filer['first_listed_year_end']))
    return licenses


def check_filer_link(link, filings, sites, licenses):
    """Check the site association separately from the financial record, which may cover another year."""
    locator = link['source_locator']
    number = re.search(r'\breturn (\d{18})\b', locator)
    filing = filings.get(number[1]) if number else None
    kind, _, identifier = link['subject_id'].partition(':')
    ein = identifier if kind == 'filing-organization' else filings.get(identifier, {}).get('ein')
    if (not filing or kind not in ('filing-organization', 'irs-return') or link['scope'] != 'organization'
            or not filing['schedule_h_present'] or filing['ein'] != ein or filing['archive'] != link['evidence_url']):
        raise ValueError(f"Invalid Schedule H citation for {link['site_id']} {link['subject_id']}")
    site = sites[link['site_id']]
    end, record = filing['period_end'], filing['return_id']
    start = f'EIN {ein}. Schedule H Part V '
    scope = ' The association is documented for that period. Financial figures cover the filing organization.'
    citations = []
    if (link['site_id'], ein, record, end) in licenses:
        citations.append(f"of return {record} (year ended {end}) lists this hospital's state license.")
    for item in filing['facilities']:
        # The roster address can include a gate or building after the street address.
        if (item['state'] == site['state'] and item['county_fips'] == site['county_fips']
                and item['city'].upper() == site['city'].upper() and item['address']
                and (site['address'].upper() + ' ').startswith(item['address'].upper() + ' ')):
            citations.append(f"lists {item['filed_name']}, {item['city'].title()} {item['state']} "
                             f"(return {record}, year ended {end}).")
    if not any(locator == start + citation + scope for citation in citations):
        raise ValueError(f"Unverified Schedule H site, period or scope for {link['site_id']} {record}")


def reviewed_links(path, sites, groups, sources, filings, identities):
    licenses = schedule_h_licenses(identities)
    pairs = {(g.source_id,g.subject_id) for g in groups.values()}
    links = defaultdict(list)
    for p in sorted(path.glob('*.jsonl')):
        for r in read_jsonl(p):
            key = (r['source_id'], r['subject_id'])
            if (r['site_id'] not in sites or r['scope'] not in SCOPES or not r['evidence_url'].startswith('https://')
                    or not r['source_locator'] or key not in pairs):
                raise ValueError(f'{p.name}: invalid reviewed link {r}')
            if p.name == 'irs-990-filers.jsonl':
                check_filer_link(r, filings, sites, licenses)
            links[key].append((r['site_id'],r['scope'],r['evidence_url'],r['source_locator']))
            # A publisher can retire a lookup URL without changing its disclosure page.
            # Retain only explicitly reviewed legacy lookups under the same withdrawal gate.
            if owner := r.get('lookup_source_id'):
                group = groups.get(('prices', PRICE_CORPUS, r['subject_id']))
                if (r['source_id'] != PRICE_CORPUS or not group or group.availability != 'lookup'
                        or group.evidence_url != r['evidence_url']
                        or sources.get(owner, {}).get('track') != 'hospital-prices'
                        or not any(g.domain == 'prices' and g.source_id == owner for g in groups.values())):
                    raise ValueError(f'{p.name}: invalid historical lookup {key}')
                group.visibility_source_ids.add(owner)
    # Both projects refer to the exact same tax return, including its reporting period.
    for source_id, subject in sorted(pairs):
        baseline = ('regional:irs-990-hospital-filings', subject)
        if subject.startswith('irs-return:') and baseline in pairs and source_id != baseline[0]:
            links[baseline].extend(links[(source_id,subject)])
    return links


def no_data_note(domain):
    if domain == 'ratings':
        return 'No rating disclosure linked to this site or its documented borrower.'
    if domain == 'chna':
        return 'No facility or participating-group assessment linked to this site.'
    if domain == 'energy':
        return 'No linked property or establishment in the reviewed energy sources.'
    if domain == 'quality':
        return 'No quality record linked by a reviewed facility or reporting-provider identity.'
    return 'No reviewed source record linked to this site.'


def build(roster_dir, link_dir, price_input):
    sites = {}
    for site in read_jsonl(roster_dir/'sites.jsonl'):
        if site['site_id'] in sites or site['county_fips'] not in COUNTIES:
            raise ValueError(f"Invalid roster identity {site['site_id']}")
        sites[site['site_id']] = site
    if not sites:
        raise ValueError('Empty hospital roster')
    identities, addresses = roster_indices(sites,read_jsonl(roster_dir/'identities.jsonl'))
    groups, sources, reconciled = wave_groups(primary_cost_reports())
    filings = {r['return_id']: r for r in json.loads((HERE.parent/'irs-990'/'filings.json').read_text())}
    numeric_groups(groups, sources, reconciled, filings)
    price_groups(groups, sources, price_input)
    reviewed = reviewed_links(link_dir, sites, groups, sources, filings, identities)
    # A health system's or university's own return covers no single hospital, so it is not an unlinked hospital source.
    parents = {('ein', r['ein']) for r in json.loads((HERE.parent/'irs-990'/'roster.json').read_text())
               if r['role'] in ('parent-system', 'university')}
    linked = defaultdict(lambda: defaultdict(list))
    unmatched = []
    url_sites = defaultdict(list)
    url_sources = defaultdict(set)
    for key,group in sorted(groups.items(), key=lambda pair: (pair[1].source_id==PRICE_CORPUS, pair[0])):
        match = [*reviewed[(group.source_id,group.subject_id)],*direct_links(group,identities,addresses)]
        if group.domain == 'leapfrog' and group.subject_id == 'publisher:the-leapfrog-group':
            match = [(sid,'reporting_unit',group.evidence_url,'National publisher lookup; site participation and grade not asserted.')
                     for sid,s in sites.items() if s['in_hospital_denominator']]
        if group.source_id == PRICE_CORPUS:
            for url in sorted(group.mrf_urls):
                match.extend(url_sites[url])
                group.visibility_source_ids.update(url_sources[url])
        elif group.domain == 'prices':
            for url in group.mrf_urls:
                url_sites[url].extend(match)
                url_sources[url].add(group.source_id)
        hits = best_by_site(match)
        visibility = {'visibility_source_ids': sorted(group.visibility_source_ids)} if group.source_id == PRICE_CORPUS else {}
        if group.coverage_basis:
            visibility['coverage_basis'] = group.coverage_basis
        if group.domain == 'prices':
            basis = 'file_lookup'
            if group.availability == 'values':
                basis = {PRICE_CORPUS:'indexed_mrf',NORMALIZED_PRICES:'normalized_prices'}.get(group.source_id,'selected_codes')
            visibility['coverage_basis'] = basis
        for sid,(scope,url,loc) in hits.items():
            if group.domain == 'prices' and len(hits) > 1:
                scope = 'reporting_unit'
            linked[sid][group.domain].append(dict(source_id=group.source_id,subject_id=group.subject_id,scope=scope,
                evidence_url=url,evidence_locator=loc,record_url=group.evidence_url,record_locator=group.source_locator,display_name=group.display_name,availability=group.availability,**visibility))
        if not hits and not (group.domain == 'finance' and group.identity_keys & parents):
            note = 'Source reporting unit has no verified link to a roster site.'
            evidence = group.evidence_url
            county = next(iter(group.counties)) if len(group.counties) == 1 else None
            if group.subject_id == 'facility:390044':
                # Q3-2026 CMS Provider of Services identifies this CCN in Berks.
                county = None
                evidence = 'https://data.cms.gov/sites/default/files/2026-10/e5a8afbb-a1f4-4d3b-bdb9-3968e194da0e/Hospital_and_other.DATA.Q3_2026.csv'
                note = 'CMS cost report county conflicts with the provider location. CMS Provider of Services lists 390044 in West Reading, Berks County (42011).'
            unmatched.append(dict(domain=group.domain,source_id=group.source_id,subject_id=group.subject_id,scope=group.scope,
                evidence_url=evidence,record_url=group.evidence_url,record_locator=group.source_locator,display_name=group.display_name,**visibility,county_fips=county,
                note=note))
    final_sites = []
    for sid,site in sorted(sites.items()):
        cells = {}
        for domain in DOMAINS:
            matches = linked[sid][domain]
            if domain == 'leapfrog' and any(m['coverage_basis'] in {'grade_type_exclusion','grade_profile_lookup'} for m in matches):
                matches = [m for m in matches if m['coverage_basis'] != 'national_grade_lookup']
            if any(m['availability'] == 'not_applicable' for m in matches):
                status,note = 'not_applicable','Published hospital type falls outside the Leapfrog Safety Grade methodology.'
            elif any(m['availability'] in GOOD for m in matches):
                status,note = 'matched',None
            elif matches:
                status = 'lookup_only'
                note = ('Hospital profile available at the publisher. The Commons has no grade or survey participation observation.' if domain == 'leapfrog' and any(m['coverage_basis']=='grade_profile_lookup' for m in matches) else
                        'National publisher lookup. The Commons has no grade or survey participation observation.' if domain == 'leapfrog' else
                        'The reporting unit or source file is identified; no reportable value was verified.')
            elif domain=='leapfrog' and not site['in_hospital_denominator']:
                status,note = 'not_applicable','Outside the current licensed inpatient hospital denominator.'
            else:
                status,note = 'no_match',no_data_note(domain)
            cells[domain] = dict(status=status,matches=matches)
            if note:
                cells[domain]['note'] = note
        final_sites.append(dict(id=sid, name=site['name'], county_fips=site['county_fips'],state=site['state'],
            address=site['address'],city=site['city'],zip=site['zip'],facility_type=site['facility_type'],
            site_kind=site['site_kind'],status=site['status'],in_hospital_denominator=site['in_hospital_denominator'],
            roster_url=site['source_url'],roster_locator=site['source_locator'],domains=cells))
    active_sources = {g.source_id for g in groups.values()}
    return dict(domains=[dict(id=i,label=label) for i,label in DOMAINS.items()],
                sources=[sources[i] for i in sorted(active_sources)],sites=final_sites,unmatched=unmatched)


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument('--output',type=Path,default=HERE/'matrix.json')
    cli.add_argument('--check',action='store_true')
    args = cli.parse_args()
    matrix = build(HERE/'roster',HERE/'links',HERE/'price-corpus.json')
    raw = json.dumps(matrix,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n'
    if args.check:
        if args.output.read_text() != raw:
            cli.exit(1,'Coverage matrix is stale.\n')
    else:
        args.output.write_text(raw,encoding='utf-8')
    print(f"{len(matrix['sites'])} sites, {len(matrix['unmatched'])} unmatched source units, {hashlib.sha256(raw.encode()).hexdigest()}")


if __name__ == '__main__':
    main()
