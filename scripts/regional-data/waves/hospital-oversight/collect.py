"""Project pinned CMS enrollment, ownership, transaction and Form 2567 records."""

import argparse
from collections import Counter
import csv
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import re
import shutil
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
TRACK = 'hospital-oversight'
INPUTS = json.loads((HERE / 'inputs.json').read_text())
REGION = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
OWNERS = 'Hospital All Owners'
CHANGES = 'Hospital Change of Ownership'
ENROLLMENTS = 'Hospital Enrollments'
QCOR = 'qcor.xlsx'
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inputs(cache):
    cache.mkdir(parents=True, exist_ok=True)
    for filename, spec in INPUTS.items():
        path = cache / filename
        if not path.exists():
            with NamedTemporaryFile(dir=cache, delete=False) as temp:
                candidate = Path(temp.name)
                try:
                    with urlopen(spec['url'], timeout=180) as response:
                        shutil.copyfileobj(response, temp)
                    temp.flush()
                    if digest(candidate) != spec['sha256']:
                        raise ValueError(f'Publisher revision changed: {filename}')
                    candidate.replace(path)
                finally:
                    candidate.unlink(missing_ok=True)
        if digest(path) != spec['sha256']:
            raise ValueError(f'File differs from reviewed release: {path}')


def table(cache, name, encoding='utf-8-sig'):
    with (cache / name).open(encoding=encoding, newline='') as stream:
        yield from csv.DictReader(stream)


def regional_providers(cache):
    providers = {}
    for row in table(cache, 'pos.csv', 'cp1252'):
        fips = row['FIPS_STATE_CD'] + row['FIPS_CNTY_CD']
        if row['PRVDR_CTGRY_CD'] != '01' or fips not in REGION:
            continue
        ccn = row['PRVDR_NUM']
        if ccn in providers:
            raise ValueError(f'Duplicate POS provider: {ccn}')
        providers[ccn] = row
    return providers


def make_record(source, kind, key, ccn, provider, start, end, filename, locator, fields):
    return {
        'id': f'{TRACK}:{kind}:{key}',
        'source_id': source,
        'subject_id': f'facility:{ccn}',
        'subject_type': 'facility',
        'record_type': kind,
        'period_start': start,
        'period_end': end,
        'county_fips': provider['FIPS_STATE_CD'] + provider['FIPS_CNTY_CD'],
        'status': 'reported',
        'source_record_id': key,
        'source_url': INPUTS[filename]['url'],
        'source_locator': locator,
        'fields': {
            'facility_name_as_reported': fields.pop('facility_name_as_reported'),
            'ccn': ccn,
            'provider_county_basis': 'Q3 2026 CMS Provider of Services, CCN and FIPS state/county',
            **fields,
        },
    }


def iso_date(value):
    return datetime.strptime(value, '%m/%d/%Y').date().isoformat() if value else None


def organizational_owners(cache, providers):
    enrollments = {}
    for row in table(cache, ENROLLMENTS):
        ccn = row['CCN']
        if ccn in providers and enrollments.setdefault(row['ENROLLMENT ID'], ccn) != ccn:
            raise ValueError(f'Ambiguous enrollment {row["ENROLLMENT ID"]}')
    for row in table(cache, OWNERS):
        enrollment = row['ENROLLMENT ID']
        if enrollment not in enrollments or row['TYPE - OWNER'] != 'O':
            continue
        ccn = enrollments[enrollment]
        owner, role = row['ASSOCIATE ID - OWNER'], row['ROLE CODE - OWNER']
        percent = row['PERCENTAGE OWNERSHIP']
        yield make_record(
            'cms-hospital-organizational-owners', 'organizational-relationship',
            f'{enrollment}:{owner}:{role}', ccn, providers[ccn], '2026-11-01', '2026-11-30', OWNERS,
            f'Enrollment {enrollment}, organization associate {owner}, role {role}',
            {'facility_name_as_reported': row['ORGANIZATION NAME'], 'enrollment_id': enrollment,
             'organization_associate_id': owner, 'organization_name': row['ORGANIZATION NAME - OWNER'],
             'role_code': role, 'role_as_reported': row['ROLE TEXT - OWNER'],
             'association_date': iso_date(row['ASSOCIATION DATE - OWNER']),
             'ownership_percent': float(percent) if percent else None},
        )


def transactions(cache, providers):
    for row in table(cache, CHANGES, 'cp1252'):
        buyer, seller = row['CCN - BUYER'], row['CCN - SELLER']
        if buyer not in providers and seller not in providers:
            continue
        # Retain each transaction once, on the buyer when both participants qualify.
        ccn = buyer if buyer in providers else seller
        party = 'BUYER' if ccn == buyer else 'SELLER'
        effective = iso_date(row['EFFECTIVE DATE'])
        enrollment_buyer, enrollment_seller = row['ENROLLMENT ID - BUYER'], row['ENROLLMENT ID - SELLER']
        kind = row['CHOW TYPE CODE']
        yield make_record(
            'cms-hospital-ownership-changes', 'ownership-transaction',
            f'{enrollment_buyer}:{enrollment_seller}:{effective}:{kind}', ccn, providers[ccn],
            effective, effective, CHANGES, f'Buyer {enrollment_buyer}, seller {enrollment_seller}, {effective}',
            {'facility_name_as_reported': row[f'ORGANIZATION NAME - {party}'],
             'event_type_as_reported': row['CHOW TYPE TEXT'], 'event_type_code': kind,
             'buyer_ccn': buyer, 'buyer_name': row['ORGANIZATION NAME - BUYER'],
             'seller_ccn': seller, 'seller_name': row['ORGANIZATION NAME - SELLER'],
             'regional_subject_role': party.lower(), 'effective_date': effective},
        )


def survey_rows(cache, providers):
    # CMS uses inline strings. Read the first 14 columns, omitting narrative text.
    header = ['CCN', 'Facility Name', 'Hospital Subtype', 'Street Address', 'City',
              'State/Territory', 'ZIP', 'CMS Region', 'Survey Event ID', 'Survey Date',
              'Survey Type', 'Deficiency Tag', 'Deficiency Description', 'Deficiency Tag Type']
    with ZipFile(cache / QCOR) as book, book.open('xl/worksheets/sheet1.xml') as stream:
        for _, row in ET.iterparse(stream, events=('end',)):
            if row.tag != NS + 'row':
                continue
            first = row[0].findtext('.//' + NS + 't')
            if first in providers or row.get('r') == '1':
                cells = {re.sub(r'\d+$', '', c.attrib['r']): ''.join(c.itertext()).strip() for c in row[:14]}
                values = [cells.get(chr(65 + i), '') for i in range(len(header))]
                if row.get('r') == '1':
                    if values != header:
                        raise ValueError('Unexpected CMS 2567 column layout')
                else:
                    yield dict(zip(header, values))
            row.clear()


def survey_events(cache, providers):
    events = {}
    for row in survey_rows(cache, providers):
        ccn, event, day = row['CCN'], row['Survey Event ID'], date.fromisoformat(row['Survey Date']).isoformat()
        provider = providers[ccn]
        same_zip = row['ZIP'][:5] == provider['ZIP_CD'][:5]
        philadelphia = provider['FIPS_CNTY_CD'] == '101' and row['City'].upper() == 'PHILADELPHIA'
        if row['State/Territory'] != provider['STATE_CD'] or not (same_zip or philadelphia):
            raise ValueError(f'Unreviewed survey geography for {ccn}: {event}')
        metadata = {field: row[field] for field in ('Facility Name', 'Survey Type', 'Hospital Subtype', 'City')}
        key = (ccn, event, day)
        prior, tags = events.setdefault(key, (metadata, Counter()))
        if prior != metadata:
            raise ValueError(f'Survey identity spans distinct metadata: {key}')
        tags[(row['Deficiency Tag'], row['Deficiency Description'], row['Deficiency Tag Type'])] += 1
    for (ccn, event, day), (metadata, tags) in events.items():
        yield make_record(
            'cms-hospital-2567-surveys', 'hospital-survey', f'{ccn}:{event}:{day}',
            ccn, providers[ccn], day, day, QCOR, f'Hospital 2567s worksheet, CCN {ccn}, survey event {event}, {day}',
            {'facility_name_as_reported': metadata['Facility Name'], 'city_as_reported': metadata['City'],
             'hospital_subtype': metadata['Hospital Subtype'], 'survey_type': metadata['Survey Type'],
             'survey_event_id': event,
             'published_tags': [{'code': code, 'description': desc, 'type': kind, 'source_rows': count}
                                for (code, desc, kind), count in sorted(tags.items())]},
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Workspace input directory for pinned publisher files')
    parser.add_argument('--output', type=Path, default=HERE / 'records.jsonl')
    args = parser.parse_args()
    inputs(args.cache)
    providers = regional_providers(args.cache)
    records = [*organizational_owners(args.cache, providers), *transactions(args.cache, providers),
               *survey_events(args.cache, providers)]
    records.sort(key=lambda record: record['id'])
    if len({record['id'] for record in records}) != len(records):
        raise ValueError('Duplicate record ID in reviewed snapshot')
    payload = ''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in records)
    args.output.write_text(payload, encoding='utf-8')


if __name__ == '__main__':
    main()
