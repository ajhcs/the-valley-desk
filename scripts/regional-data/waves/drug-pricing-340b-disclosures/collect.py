"""Replay reviewed 340B disclosures from the Commons filings and public documents."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
REGIONAL_DATA = HERE.parents[1]
TRACK = HERE.name
IRS_SOURCE = 'irs-340b-hospital-disclosures'
ISSUER_SOURCE = 'hospital-publisher-340b-disclosures'
NAMESPACE = '{http://www.irs.gov/efile}'
XML_NAMESPACES = {'irs': 'http://www.irs.gov/efile'}
PROGRAM = re.compile(r'\b340\s*[-–]?\s*b\b', re.IGNORECASE)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def read_lines(path):
    with path.open(encoding='utf-8') as source:
        return [json.loads(line) for line in source]


def xml_name(element):
    return element.tag.removeprefix(NAMESPACE)


def filing_node(element, path):
    xpath = '/'.join('irs:' + part for part in path.split('/'))
    return element.find(xpath, XML_NAMESPACES)


def program_mentions(node, path=''):
    if node.text and PROGRAM.search(node.text):
        yield path
    positions = Counter()
    for child in node:
        name = xml_name(child)
        positions[name] += 1
        yield from program_mentions(child, f'{path}/{name}[{positions[name]}]')


def filing_document(filing, path):
    body = path.read_bytes()
    if sha256(body).hexdigest() != filing['sha256']:
        raise ValueError(f'IRS filing digest mismatch: {path.name}')
    root = ET.fromstring(body)
    header = root.find(NAMESPACE + 'ReturnHeader')
    if header is None:
        raise ValueError(f'IRS filing lacks return header: {path.name}')
    ein = header.findtext(f'{NAMESPACE}Filer/{NAMESPACE}EIN')
    end = header.findtext(NAMESPACE + 'TaxPeriodEndDt') or header.findtext(NAMESPACE + 'TaxPeriodEndDate')
    if ein != filing['ein'] or not end or not end.startswith(filing['period_end']):
        raise ValueError(f'IRS filing identity or period mismatch: {path.name}')
    return root, end


def record(reference, source, subject, subject_type, start, end, url, locator, fields):
    return {
        'id': f'{TRACK}:{reference}',
        'source_id': source,
        'subject_id': subject,
        'subject_type': subject_type,
        'record_type': '340b-hospital-disclosure',
        'period_start': start,
        'period_end': end,
        'county_fips': None,
        'status': 'reported',
        'source_record_id': reference,
        'source_url': url,
        'source_locator': locator,
        'fields': fields,
    }


def irs_claim(root, filing, claim):
    object_id = filing['object_id']
    amount_locator = claim.get('amount_locator')
    amount = int(filing_node(root, amount_locator).text) if amount_locator else None
    locator = f"{filing['member']} / {claim['locator']}"
    if amount_locator:
        locator += f' and {amount_locator}'
    return record(
        f'irs:{object_id}', IRS_SOURCE, f'irs-return:{object_id}', 'organization-return',
        filing['period_start'], filing['period_end'], filing['archive'], locator,
        {
            'name_as_reported': filing['name'],
            'filer_ein': filing['ein'],
            'irs_object_id': object_id,
            'document_type': 'IRS Form 990',
            'document_section': claim['section'],
            'disclosure_kind': claim.get('kind', 'reported_program_use'),
            'amount_usd': amount,
            'amount_basis': claim.get('amount_basis'),
            'reporting_scope': 'filing_organization',
            'summary': claim['summary'],
            'document_sha256': filing['sha256'],
        },
    )


def reviewed_mention(root, object_id, claims):
    paths = {path.lstrip('/') for path in program_mentions(root)}
    claim = claims.get(object_id)
    if bool(paths) != bool(claim) or (claim and claim['locator'] not in paths):
        raise ValueError(f'Review the 340B narrative match for IRS object {object_id}: {sorted(paths)}')
    return claim


def verified_schedule_h_site(root, entry, sites, object_id):
    site_id = entry.get('site_id')
    if site_id is None:
        return None
    site = sites[site_id]
    facility = filing_node(root, entry['filer_site_locator'])
    if facility is None:
        raise ValueError(f'No Schedule H site in {object_id}')
    name = facility.findtext(f'.//{NAMESPACE}BusinessNameLine1Txt')
    address = facility.findtext(f'.//{NAMESPACE}AddressLine1Txt')
    zip_code = facility.findtext(f'.//{NAMESPACE}ZIPCd')
    def canonical_street(value):
        words = value.upper().replace('.', '').split()
        abbreviations = {'W': 'WEST', 'ST': 'STREET'}
        return ' '.join(abbreviations.get(word, word) for word in words)

    if (not name or name.upper() != entry.get('name_as_filed', site['name']).upper() or not address or not zip_code
            or canonical_street(address) != canonical_street(site['address']) or zip_code[:5] != site['zip']):
        raise ValueError(f'Schedule H does not corroborate roster site {site_id}')
    return site_id


def checked_returns(cache, supplemental, review):
    filings = read_json(REGIONAL_DATA / 'irs-990/filings.json')
    xml = [row for row in filings if row['source_format'] == 'xml']
    paper = [row for row in filings if row['source_format'] == 'pdf']
    extra = read_json(HERE / 'supplemental-receipts.json')
    claims = {row['object_id']: row for row in review['irs']}
    records = []
    coverage = {}
    sites = {
        row['site_id']: row
        for row in read_lines(REGIONAL_DATA / 'hospital-coverage/roster/sites.jsonl')
        if row['in_hospital_denominator']
    }

    for filing in xml:
        object_id = filing['object_id']
        root, end = filing_document(filing, cache / f'{object_id}.xml')
        claim = reviewed_mention(root, object_id, claims)
        coverage[object_id] = {
            'ein': filing['ein'], 'period_end': end, 'has_schedule_h': filing['schedule_h_present'],
            '340b_mention': claim is not None,
            'schedule_h_sites': [
                verified_schedule_h_site(root, link, sites, object_id)
                for link in (claim or {}).get('schedule_h_sites', [])
            ],
        }
        if claim:
            records.append(irs_claim(root, filing, claim))

    for entry in extra:
        row = entry['index']
        if 'error' in entry:
            continue
        object_id = row['OBJECT_ID']
        filing = {
            'ein': row['EIN'],
            'period_end': row['TAX_PERIOD'][:4] + '-' + row['TAX_PERIOD'][4:],
            'sha256': entry['sha256'],
        }
        if object_id in coverage:
            raise ValueError(f'Duplicate IRS object {object_id}')
        root, end = filing_document(filing, supplemental / f'{object_id}.xml')
        claim = reviewed_mention(root, object_id, claims)
        coverage[object_id] = {
            'ein': row['EIN'], 'period_end': end,
            'has_schedule_h': next(root.iter(NAMESPACE + 'IRS990ScheduleH'), None) is not None,
            '340b_mention': claim is not None,
            'schedule_h_sites': [verified_schedule_h_site(root, entry, sites, object_id)] if entry.get('site_id') else [],
        }
        if claim:
            filing.update({
                'name': row['TAXPAYER_NAME'], 'object_id': object_id, 'member': f'{object_id}_public.xml',
                'archive': entry['source_url'], 'period_end': end,
                'period_start': filing_node(root, 'ReturnHeader/TaxPeriodBeginDt').text,
            })
            records.append(irs_claim(root, filing, claim))

    if set(claims) != {row['fields']['irs_object_id'] for row in records}:
        raise ValueError('Reviewed IRS claims do not match the replayed filings')
    return records, coverage, paper, extra


def issuer_records(rows):
    return [
        record(
            f"issuer:{row['key']}", ISSUER_SOURCE, row['subject'], 'reporting-organization',
            row['period_start'], row['period_end'], row['url'], row['locator'],
            {
                'name_as_reported': row['name'],
                'document_type': row['document_type'],
                'document_publisher': row['publisher'],
                'document_date': row['document_date'],
                'disclosure_kind': row['kind'],
                'amount_usd': row['amount_usd'],
                'amount_basis': row['amount_basis'],
                'reporting_scope': row['scope'],
                'summary': row['summary'],
                'document_sha256': row['sha256'],
                'document_reuse_evidence_url': row.get('reuse_evidence_url'),
            },
        )
        for row in rows
    ]


def cohort_coverage(review, tax, paper, extra):
    roster = REGIONAL_DATA / 'hospital-coverage/roster'
    sites = [row for row in read_lines(roster / 'sites.jsonl') if row['in_hospital_denominator']]
    sites_by_id = {row['site_id']: row for row in sites}
    identifiers = defaultdict(lambda: defaultdict(set))
    for entry in read_lines(roster / 'identities.jsonl'):
        identifiers[entry['site_id']][entry['namespace']].add(entry['identifier'])
    active_ccns = {
        row['fields']['ccn']
        for row in read_lines(REGIONAL_DATA / 'waves/drug-pricing-340b/records.jsonl')
        if (row['source_id'] == 'hrsa-340b-hospitals' and row['record_type'] == '340b-registration'
            and row['fields']['participating'] and row['fields']['ccn'])
    }
    tax_by_ein = defaultdict(set)
    for object_id, filing in tax.items():
        tax_by_ein[filing['ein']].add(object_id)
    filed_credit = defaultdict(set)
    for link in read_lines(roster.parent / 'links/credit.jsonl'):
        if link['subject_id'].startswith('irs-return:'):
            object_id = link['subject_id'].removeprefix('irs-return:')
            if object_id in tax:
                filed_credit[link['site_id']].add(object_id)
    for object_id, filing in tax.items():
        for site_id in filing['schedule_h_sites']:
            filed_credit[site_id].add(object_id)
    credit_sources = defaultdict(set)
    for link in read_lines(roster.parent / 'links/credit-disclosures.jsonl'):
        credit_sources[link['site_id']].add(link['source_id'])

    issuer_by_site = defaultdict(set)
    for row in review['issuer']:
        for site_id in row['site_ids']:
            if site_id not in sites_by_id:
                raise ValueError(f'Unrecognized inpatient site in issuer review: {site_id}')
            issuer_by_site[site_id].add(row['key'])

    scope = []
    for site in sites:
        site_id = site['site_id']
        identities = identifiers[site_id]
        direct = set().union(*(tax_by_ein[ein] for ein in identities['ein']))
        linked = filed_credit[site_id]
        matches = direct | linked
        scope.append({
            'site_id': site_id,
            'name': site['name'],
            'county_fips': site['county_fips'],
            'verified_ccns': sorted(identities['cms-ccn']),
            'active_340b_registration_ccns': sorted(identities['cms-ccn'] & active_ccns),
            'verified_eins': sorted(identities['ein']),
            'direct_ein_matched_electronic_returns': len(direct),
            'schedule_h_linked_electronic_returns': len(linked),
            'reviewed_electronic_returns': len(matches),
            'reviewed_return_mentions': sorted(oid for oid in matches if tax[oid]['340b_mention']),
            'reviewed_issuer_disclosure_references': sorted(issuer_by_site[site_id]),
            'existing_credit_sources': sorted(credit_sources[site_id]),
        })

    eins = {ein for site in scope for ein in site['verified_eins']}
    followup = read_json(HERE / 'ein-followup.json')
    searched = followup['ein_reviews']
    candidates = {
        object_id: ein
        for ein, item in searched.items()
        for object_id in item['official_index_object_ids'] + item['givingtuesday_index_object_ids']
    }
    for object_id, ein in candidates.items():
        if object_id not in tax or tax[object_id]['ein'] != ein:
            raise ValueError(f'Follow-up IRS object {object_id} was not checked for EIN {ein}')
    return {
        'reviewed_on': review['reviewed_on'],
        'inpatient_sites': len(sites),
        'counties': dict(sorted(Counter(site['county_fips'] for site in scope).items())),
        'sites_with_verified_eins': sum(bool(site['verified_eins']) for site in scope),
        'distinct_verified_eins': len(eins),
        'verified_eins_with_electronic_returns': sorted(ein for ein in eins if tax_by_ein[ein]),
        'verified_eins_without_electronic_returns_in_corpus': sorted(ein for ein in eins if not tax_by_ein[ein]),
        'sites_with_electronic_return_evidence': sum(bool(site['reviewed_electronic_returns']) for site in scope),
        'sites_with_existing_credit_source_evidence': sum(bool(site['existing_credit_sources']) for site in scope),
        'sites_with_340b_disclosure_evidence': sum(
            bool(site['reviewed_return_mentions'] or site['reviewed_issuer_disclosure_references']) for site in scope
        ),
        'electronic_returns_reviewed': len(tax),
        'electronic_returns_with_schedule_h': sum(row['has_schedule_h'] for row in tax.values()),
        'electronic_return_period_end_min': min(row['period_end'] for row in tax.values()),
        'electronic_return_period_end_max': max(row['period_end'] for row in tax.values()),
        'supplemental_indexed_returns': len(extra),
        'supplemental_unavailable_returns': sorted(entry['index']['OBJECT_ID'] for entry in extra if 'error' in entry),
        'exact_ein_followup': {
            'reviewed_on': followup['reviewed_on'],
            'searched_eins': len(searched),
            'matched_returns': len(candidates),
            'eins_with_matches': sorted(set(candidates.values())),
            'eins_without_matches': sorted(searched.keys() - set(candidates.values())),
        },
        'paper_return_ids_without_verified_340b_narrative': sorted(row['return_id'] for row in paper),
        'sites': sorted(scope, key=lambda row: (row['county_fips'], row['site_id'])),
    }


def add_hospital_links(records, coverage):
    links = defaultdict(list)
    for site in coverage['sites']:
        references = (
            [f'irs:{oid}' for oid in site['reviewed_return_mentions']]
            + [f'issuer:{key}' for key in site['reviewed_issuer_disclosure_references']]
        )
        for reference in references:
            for ccn in site['verified_ccns'] or [None]:
                links[reference].append({
                    'site_id': site['site_id'],
                    'name': site['name'],
                    'county_fips': site['county_fips'],
                    'facility_id': f'facility:{ccn}' if ccn else None,
                })
    for row in records:
        row['fields']['hospital_links'] = links[row['source_record_id']]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('irs_cache', type=Path)
    parser.add_argument('supplemental_cache', type=Path)
    parser.add_argument('--output-dir', type=Path, default=HERE)
    args = parser.parse_args()

    review = read_json(HERE / 'disclosures.json')
    records, tax, paper, extra = checked_returns(args.irs_cache, args.supplemental_cache, review)
    records.extend(issuer_records(review['issuer']))
    if len({row['id'] for row in records}) != len(records):
        raise ValueError('Duplicate 340B disclosure record ID')
    coverage = cohort_coverage(review, tax, paper, extra)
    add_hospital_links(records, coverage)
    with (args.output_dir / 'records.jsonl').open('w', encoding='utf-8') as output:
        for row in sorted(records, key=lambda row: row['id']):
            output.write(json.dumps(row, ensure_ascii=False, sort_keys=True, allow_nan=False) + '\n')
    (args.output_dir / 'coverage.json').write_text(
        json.dumps(coverage, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8',
    )
    print(f'{len(records)} disclosures from a review covering {coverage["inpatient_sites"]} roster sites.')


if __name__ == '__main__':
    main()
