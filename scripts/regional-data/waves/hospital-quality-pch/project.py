#!/usr/bin/env python3
"""Project CMS's PPS-exempt cancer hospital (PCHQR) files for the roster's cancer hospital.

Fox Chase Cancer Center (CCN 390196) is one of eleven cancer hospitals CMS reports in separate
files, outside the general hospital quality files. Standard library only.

    python3 -B project.py CACHE_DIRECTORY [--output FOLDER]
"""
import argparse
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('hospital_quality', HERE.parent / 'hospital-quality' / 'project.py')
quality = importlib.util.module_from_spec(spec)
spec.loader.exec_module(quality)
TRACK = 'hospital-quality-pch'
CCNS = {'390196'}
for ccn in CCNS:
    if ccn not in quality.ROSTER_COUNTY:
        raise SystemExit('CCN missing from the reviewed roster: ' + ccn)
def measure_for(key, row):
    if key == 'pch-complications':
        return (row['Measure ID'], row['Measure Description'], 'Rate', None,
                ['Performance Category', 'Total Cases', 'Interval Lower Limit', 'Interval Upper Limit', 'Hospital Type'], 'Footnote')
    if key == 'pch-engagement':
        return (row['Measure ID'], row['Measure Description'], 'Rate', 'percent', ['Total Cases', 'Hospital Type'], 'Footnote')
    return quality.project_measure(key, row)


def project(cache):
    pins = json.loads((HERE / 'inputs.json').read_text())
    rows_out, catalog, refresh = [], [], []
    for pin in pins:
        path = quality.verified_file(pin, cache)
        key = pin['key']
        s = dict(pin)
        count = 0
        for row in quality.csv_rows(path):
            if row['Facility ID'] not in CCNS:
                continue
            measure = measure_for(key, row)
            start, end = quality.date_of(row['Start Date']), quality.date_of(row['End Date'])
            rec = quality.make_record(s, row, row, quality.ROSTER_COUNTY[row['Facility ID']], None, measure, (start, end))
            rec['id'] = rec['id'].replace('hospital-quality:', TRACK + ':', 1)
            if key in ('pch-complications', 'pch-engagement'):
                total = (row.get('Total Cases') or '').strip()
                value = quality.measured(total)
                rec['fields']['count'] = {'source_column': 'Total Cases', 'meaning': 'cases (CMS: Total Cases)',
                                          'value': value if isinstance(value, int) else None}
                if not isinstance(value, int):
                    rec['fields']['count']['as_reported'] = total or 'blank'
            rec['fields']['reporting_scope'] = 'PPS-exempt cancer hospital file'
            rows_out.append(rec)
            count += 1
        if not count:
            raise ValueError('No rows for ' + pin['source_id'])
        catalog.append({'source_id': pin['source_id'], 'title': pin['title'], 'url': pin['landing'],
                        'publisher': 'Centers for Medicare & Medicaid Services', 'reuse_evidence_url': quality.REUSE,
                        'attribution': 'Centers for Medicare & Medicaid Services (CMS)'})
        refresh.append({'source_id': pin['source_id'], 'mode': 'review', 'interval_days': 30,
                        'probes': [quality.META + pin['dataset_id']]})
    return rows_out, catalog, refresh


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cache', type=Path)
    cli.add_argument('--output', type=Path, default=HERE)
    args = cli.parse_args()
    rows, catalog, refresh = project(args.cache)
    if len({r['id'] for r in rows}) != len(rows):
        raise ValueError('Repeated PCH keys')
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'records.jsonl').write_text(''.join(
        json.dumps(r, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n' for r in sorted(rows, key=lambda r: r['id'])))
    for name, items in (('sources', catalog), ('refresh', refresh)):
        (args.output / (name + '.json')).write_text(json.dumps(items, indent=2) + '\n')
    print(len(rows), 'records')


if __name__ == '__main__':
    main()
