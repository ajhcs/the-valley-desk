"""Project Medicare DSH percentages from the pinned CMS HCRIS cost reports."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime
from decimal import Decimal
from hashlib import file_digest
import io
import json
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROSTER = HERE.parents[1] / 'hospital-coverage/roster'
TRACK = HERE.name
SOURCE = 'cms-hcris-hospital-dsh'
WORKSHEET = 'E00A18A'
COLUMN = '00100'
LINES = {
    '03000': 'medicare_ssi_day_share_pct',
    '03100': 'medicaid_day_share_pct',
    '03200': 'dsh_patient_percentage',
    '03300': 'dsh_adjustment_percentage',
}


def read_jsonl(path):
    with path.open(encoding='utf-8') as lines:
        return [json.loads(line) for line in lines]


def roster_providers():
    sites = {row['site_id']: row for row in read_jsonl(ROSTER / 'sites.jsonl')}
    providers = defaultdict(list)
    for identity in read_jsonl(ROSTER / 'identities.jsonl'):
        if identity['namespace'] == 'cms-ccn':
            providers[identity['identifier']].append((sites[identity['site_id']], identity))
    return providers


def as_date(value):
    return datetime.strptime(value, '%m/%d/%Y').date().isoformat() if value else None


def percentage(value):
    if not value.strip():
        return None
    fraction = Decimal(value)
    if not fraction.is_finite() or not 0 <= fraction <= 1:
        raise ValueError(f'Unexpected HCRIS fraction: {value}')
    return float(fraction * 100)


def read_archive(path, spec, providers):
    with path.open('rb') as stream:
        if file_digest(stream, 'sha256').hexdigest() != spec['sha256']:
            raise ValueError(f'Unexpected CMS archive digest: {path}')
    year = spec['archive_fiscal_year']
    prefix = f'HOSP10_{year}_'
    with ZipFile(path) as archive:
        with io.TextIOWrapper(archive.open(prefix + 'rpt.csv'), encoding='cp1252', newline='') as file:
            reports = {}
            for row in csv.reader(file):
                if len(row) < 18 or not row[0].isdigit():
                    raise ValueError(f'Unexpected HCRIS report row in FY{year}')
                if row[2] in providers:
                    if row[0] in reports:
                        raise ValueError(f'Duplicate HCRIS report {row[0]}')
                    reports[row[0]] = row
        values = defaultdict(dict)
        if reports:
            with io.TextIOWrapper(archive.open(prefix + 'nmrc.csv'), encoding='cp1252', newline='') as file:
                for line in file:
                    if line.partition(',')[0] not in reports:
                        continue
                    report, worksheet, line_code, column, fraction = next(csv.reader([line]))
                    if worksheet != WORKSHEET or column != COLUMN or line_code not in LINES:
                        continue
                    key = LINES[line_code]
                    if key in values[report]:
                        raise ValueError(f'Duplicate HCRIS cell in report {report} line {line_code}')
                    values[report][key] = percentage(fraction)
        return reports, values


def project(cache, inputs):
    providers = roster_providers()
    result = []
    archive_counts = {}
    for spec in inputs:
        year = spec['archive_fiscal_year']
        reports, values = read_archive(cache / spec['filename'], spec, providers)
        archive_counts[year] = len(reports)
        for record_number, report in reports.items():
            ccn = report[2]
            links = providers[ccn]
            reporting = [(site, identity) for site, identity in links if identity['relationship'] == 'reporting-facility']
            counties = {site['county_fips'] for site, _ in reporting or links}
            county = next(iter(counties)) if len(counties) == 1 else None
            site, identity = min(reporting or links, key=lambda entry: entry[0]['site_id'])
            measurements = {field: values[record_number].get(field) for field in LINES.values()}
            result.append({
                'id': f'{TRACK}:report:{record_number}',
                'source_id': SOURCE,
                'source_record_id': record_number,
                'subject_id': f'facility:{ccn}',
                'subject_type': 'facility',
                'record_type': '340b-cost-report-dsh',
                'county_fips': county,
                'period_start': as_date(report[5]),
                'period_end': as_date(report[6]),
                'status': 'reported' if any(value is not None for value in measurements.values()) else 'unavailable',
                'source_url': spec['url'],
                'source_locator': (f'{spec["filename"]}, report {record_number}, Form CMS-2552-10 Worksheet E Part A, '
                                   'lines 30–33, column 1'),
                'fields': {
                    'ccn': ccn,
                    'roster_facility_name': site['name'],
                    'archive_fiscal_year': year,
                    'report_status_code': report[4],
                    'cms_processing_date': as_date(report[7]),
                    'fiscal_intermediary_receipt_date': as_date(report[17]),
                    'roster_link_source': identity['source_url'],
                    'roster_link_evidence': identity['source_locator'],
                    **measurements,
                },
            })
    result.sort(key=lambda row: row['id'])
    if not result or len({row['id'] for row in result}) != len(result):
        raise ValueError('No distinct regional HCRIS records')
    coverage = {
        'report_counts_by_hcris_archive_year': archive_counts,
        'report_records': len(result),
        'distinct_ccns': len({row['subject_id'] for row in result}),
        'report_counts_by_roster_county': dict(sorted(Counter(row['county_fips'] or 'unassigned' for row in result).items())),
        'reports_by_available_field': {
            field: sum(row['fields'][field] is not None for row in result) for field in LINES.values()
        },
        'roster_ccns_without_a_report_in_published_archives': sorted(
            providers.keys() - {row['fields']['ccn'] for row in result}),
    }
    return result, coverage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    inputs = json.loads((HERE / 'inputs.json').read_text(encoding='utf-8'))
    rows, coverage = project(args.cache, inputs)
    outputs = {
        'records.jsonl': ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True, allow_nan=False) + '\n'
                                for row in rows),
        'coverage.json': json.dumps(coverage, indent=2, sort_keys=True) + '\n',
    }
    for name, content in outputs.items():
        path = HERE / name
        if args.check:
            if path.read_text(encoding='utf-8') != content:
                raise ValueError(f'Replay differs from {name}')
        else:
            path.write_text(content, encoding='utf-8')
    print(f'{len(rows)} CMS reports from {coverage["distinct_ccns"]} regional CCNs')


if __name__ == '__main__':
    main()
