"""Project CMS-1793-F final Addendum AAA by reviewed regional provider number."""

import argparse
import csv
import hashlib
import io
import json
import re
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
ROSTER = HERE.parents[1] / 'hospital-coverage' / 'roster'
TRACK = HERE.name
SOURCE_ID = 'cms-340b-opps-remedy-2018-2022'
PERIOD_START = '2018-01-01'
PERIOD_END = '2022-09-27'
YEARS = range(2018, 2023)
COLUMNS = [
    'Provider Number', 'Provider Name',
    *(f'{year} 340B Drugs Impact' for year in YEARS),
    'Total 340B Drugs Impact',
    'CY 2022 (January 1 to September 27) 340B Drugs Payment Withheld',
    'CY 2022 (January 1 to December 31) 340B Remedy Payment Already Paid*',
]


def roster_providers():
    with (ROSTER / 'sites.jsonl').open(encoding='utf-8') as stream:
        sites = {site['site_id']: site for site in map(json.loads, stream)}
    by_ccn = defaultdict(list)
    with (ROSTER / 'identities.jsonl').open(encoding='utf-8') as stream:
        for identity in map(json.loads, stream):
            if identity['namespace'] != 'cms-ccn':
                continue
            site = sites[identity['site_id']]
            by_ccn[identity['identifier']].append({
                'site_id': site['site_id'],
                'name': site['name'],
                'county_fips': site['county_fips'],
                'relationship': identity['relationship'],
                'current_inpatient_site': site['in_hospital_denominator'],
                'source_url': identity['source_url'],
                'source_locator': identity['source_locator'],
            })
    for linked_sites in by_ccn.values():
        linked_sites.sort(key=lambda site: site['site_id'])
    current_site_ids = {site['site_id'] for site in sites.values() if site['in_hospital_denominator']}
    return by_ccn, current_site_ids


def reporting_county(sites):
    reporting = {site['county_fips'] for site in sites if site['relationship'] == 'reporting-facility'}
    if len(reporting) == 1:
        return next(iter(reporting)), 'Reviewed reporting facility'
    linked = {site['county_fips'] for site in sites}
    if len(linked) == 1:
        return next(iter(linked)), 'Single county in reviewed provider links'
    return None, None


def payment_rows(archive, source):
    body = archive.read_bytes()
    if hashlib.sha256(body).hexdigest() != source['sha256']:
        raise ValueError(f'Archive differs from the pinned CMS Addendum AAA: {archive}')
    with ZipFile(io.BytesIO(body)) as zipped:
        member = zipped.read(source['member'])
    if hashlib.sha256(member).hexdigest() != source['member_sha256']:
        raise ValueError('CMS payment table differs from the pinned Addendum AAA')
    reader = csv.reader(io.StringIO(member.decode('cp1252'), newline=''), delimiter='\t')
    next(reader)  # Display title and a footnote, together in one record.
    if [column.strip() for column in next(reader)] != COLUMNS:
        raise ValueError('Unexpected CMS payment columns')
    if next(reader)[:2] != ['', 'Total:']:
        raise ValueError('Missing the national CMS total row')
    seen = set()
    for row in reader:
        ccn = row[0]
        if len(row) != len(COLUMNS) or not re.fullmatch(r'[0-9A-Z]{6}', ccn) or ccn in seen:
            raise ValueError(f'Unexpected or duplicate provider at CMS text line {reader.line_num}')
        seen.add(ccn)
        yield reader.line_num, row


def usd_cents(value):
    if not re.fullmatch(r'\$\d+(?:,\d{3})*\.\d{2}', value):
        raise ValueError(f'Unexpected CMS dollar amount: {value!r}')
    return int(Decimal(value[1:].replace(',', '')) * 100)


def project(archive, source):
    providers, current_site_ids = roster_providers()
    records = []
    remedy_amounts = []
    for line_number, row in payment_rows(archive, source):
        ccn, facility_name = row[:2]
        if ccn not in providers:
            continue
        if not facility_name.strip():
            raise ValueError(f'The matched CMS provider lacks a name: {ccn}')
        annual_cents = [usd_cents(value) for value in row[2:7]]
        remedy_cents, withheld_cents, paid_cents = map(usd_cents, row[7:])
        remedy_amounts.append(remedy_cents)
        sites = providers[ccn]
        county, county_basis = reporting_county(sites)
        records.append({
            'id': f'{TRACK}:{SOURCE_ID}:{ccn}',
            'source_id': SOURCE_ID,
            'source_record_id': ccn,
            'record_type': '340b-opps-remedy-payment',
            'subject_id': f'facility:{ccn}',
            'subject_type': 'facility',
            'county_fips': county,
            'period_start': PERIOD_START,
            'period_end': PERIOD_END,
            'status': 'reported',
            'source_url': source['landing_page'],
            'source_locator': f'CMS-1793-F, Addendum AAA, 340 Remedy Payment FR (Section 508 text), '
                              f'line {line_number}, Provider Number {ccn}',
            'fields': {
                'ccn': ccn,
                'facility_name_as_reported': facility_name.strip(),
                'lump_sum_remedy_usd': remedy_cents / 100,
                'annual_remedy_usd': {str(year): cents / 100 for year, cents in zip(YEARS, annual_cents)},
                'payment_withheld_2022_jan_1_to_sep_27_usd': withheld_cents / 100,
                'remedy_already_paid_2022_jan_1_to_dec_31_usd': paid_cents / 100,
                'county_basis': county_basis,
                'linked_roster_sites': sites,
                'final_rule_publication_date': source['final_rule_publication_date'],
            },
        })
    if not records:
        raise ValueError('No CMS payment rows matched the reviewed regional roster')
    records.sort(key=lambda row: row['source_record_id'])
    covered_ccns = {row['source_record_id'] for row in records}
    current_sites_with_ccn = {
        site['site_id'] for sites in providers.values() for site in sites if site['current_inpatient_site']
    }
    current_sites_with_payment_row = {
        site['site_id'] for ccn in covered_ccns for site in providers[ccn] if site['current_inpatient_site']
    }
    coverage = {
        'reviewed_roster_ccns': len(providers),
        'matched_provider_records': len(records),
        'positive_reported_amounts': sum(amount > 0 for amount in remedy_amounts),
        'zero_reported_amounts': remedy_amounts.count(0),
        'lump_sum_remedy_usd_across_matched_ccns': sum(remedy_amounts) / 100,
        'provider_records_by_reporting_county_fips': dict(Counter(row['county_fips'] or 'unassigned' for row in records)),
        'historical_provider_only_ccns': [
            row['source_record_id'] for row in records
            if all(site['relationship'] == 'historical-provider' for site in row['fields']['linked_roster_sites'])
        ],
        'unmatched_roster_ccns': sorted(providers.keys() - covered_ccns),
        'current_inpatient_site_coverage': {
            'roster_sites': len(current_site_ids),
            'matched_provider_row': len(current_sites_with_payment_row),
            'ccn_with_no_matching_provider_row': len(current_sites_with_ccn - current_sites_with_payment_row),
            'no_reviewed_ccn': len(current_site_ids - current_sites_with_ccn),
        },
    }
    return records, coverage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path, help='Pinned CMS Addendum AAA ZIP')
    parser.add_argument('--check', action='store_true', help='Verify the committed projection without writing')
    args = parser.parse_args()
    source = json.loads((HERE / 'inputs.json').read_text(encoding='utf-8'))
    records, coverage = project(args.archive, source)
    outputs = {
        'records.jsonl': ''.join(
            json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n'
            for row in records
        ),
        'coverage.json': json.dumps(coverage, indent=2, sort_keys=True) + '\n',
    }
    for filename, body in outputs.items():
        path = HERE / filename
        if args.check:
            if body != path.read_text(encoding='utf-8'):
                raise ValueError(f'Projection differs from {path}')
        else:
            path.write_text(body, encoding='utf-8')
    print(f"{coverage['matched_provider_records']} provider records from {coverage['reviewed_roster_ccns']} reviewed CCNs")


if __name__ == '__main__':
    main()
