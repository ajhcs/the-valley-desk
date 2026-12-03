"""Stage the reviewed hospital site coverage matrix for the Data Commons."""
import argparse
import json
from pathlib import Path

from commons_wave_data import valid_url
from daily_d1 import quote
from regional_commons import COUNTIES

ROOT = Path(__file__).resolve().parents[1]
MATRIX = ROOT / 'scripts/regional-data/hospital-coverage/matrix.json'
DOMAINS = {'prices', 'quality', 'ownership', 'inspections', 'capacity', 'staffing',
           'energy', 'finance', 'ratings', 'workforce', 'chna', 'leapfrog'}
STATUSES = {'matched', 'lookup_only', 'no_match', 'not_applicable'}


def value(v):
    return 'NULL' if v is None else quote(str(v))


def insert(table, columns, rows):
    sql = f'INSERT INTO {table} ({",".join(columns)}) VALUES '
    for row in rows:
        values = ','.join(value(row.get(c)) for c in columns)
        statement = f'{sql}({values});'
        if len(statement.encode()) > 100000:
            raise ValueError(f'{table}: record exceeds the D1 statement limit')
        yield statement


def packed(v):
    return json.dumps(v, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def stage(matrix):
    domains, sources = matrix['domains'], matrix['sources']
    sites, unmatched = matrix['sites'], matrix['unmatched']
    if {d['id'] for d in domains} != DOMAINS or len(domains) != len(DOMAINS):
        raise ValueError('Expected the reviewed reporting domains')
    source_ids = {s['source_id'] for s in sources}
    if len(source_ids) != len(sources) or not all(valid_url(s['url']) for s in sources):
        raise ValueError('Duplicate source identity or invalid source URL')
    site_ids = {s['id'] for s in sites}
    if len(site_ids) != len(sites) or {s['county_fips'] for s in sites} != set(COUNTIES):
        raise ValueError('Duplicate site identity or incomplete nine-county denominator')
    for site in sites:
        if (not valid_url(site['roster_url']) or site['state'] != COUNTIES[site['county_fips']][1]
                or not isinstance(site['in_hospital_denominator'], bool) or set(site['domains']) != DOMAINS):
            raise ValueError(f'Invalid roster scope: {site["id"]}')
        for cell in site['domains'].values():
            status, matches = cell['status'], cell['matches']
            if status not in STATUSES or (status == 'matched' and not matches):
                raise ValueError(f'Invalid coverage status: {site["id"]}')
            for m in matches:
                if (m.get('source_id') is not None and m['source_id'] not in source_ids) or not valid_url(m['evidence_url']):
                    raise ValueError(f'Invalid attachment: {site["id"]}')
    for item in unmatched:
        if (item['domain'] not in DOMAINS or item['source_id'] not in source_ids or not item['subject_id']
                or not valid_url(item['evidence_url']) or item.get('county_fips') not in {None, *COUNTIES}):
            raise ValueError(f'Invalid source subject: {item["subject_id"]}')
    # A single D1 --file import atomically replaces just this reviewed snapshot.
    tables = ['hospital_coverage_domains', 'hospital_coverage_sources', 'hospital_coverage_sites', 'hospital_coverage_unmatched']
    lines = [f'DELETE FROM {t};' for t in tables]
    lines.extend(insert(tables[0], ('id', 'label', 'position'), ({**d, 'position': i} for i, d in enumerate(domains))))
    lines.extend(insert(tables[1], ('id', 'track', 'title', 'url'), ({**s, 'id': s['source_id']} for s in sources)))
    lines.extend(insert(tables[2], ('id', 'name', 'state', 'county_fips', 'roster_url', 'address', 'city', 'facility_type',
                                  'zip', 'site_kind', 'status', 'in_hospital_denominator', 'roster_locator', 'domains'),
                        ({**s, 'domains': packed(s['domains']), 'in_hospital_denominator': int(s['in_hospital_denominator'])} for s in sites)))
    lines.extend(insert(tables[3], ('domain', 'source_id', 'subject_id', 'county_fips', 'details'),
                        ({**u, 'details': packed(u)} for u in unmatched)))
    return '\n'.join(lines) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--matrix', type=Path, default=MATRIX)
    args = parser.parse_args()
    args.output.write_text(stage(json.loads(args.matrix.read_text())), encoding='utf-8')
