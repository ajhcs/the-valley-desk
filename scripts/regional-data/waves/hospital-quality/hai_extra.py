#!/usr/bin/env python3
"""Infection (HAI) records for roster hospitals that CMS files outside the nine counties.

`waves/health-measures` holds the HAI wave in the shape the Commons HAI loader reads
(`cms_hai_rows` in ops/commons_wave_data.py). Its 312 records cover the 52 hospitals whose CMS
mailing county is in the region. Inspira Medical Center Mullica Hill (CCN 310069) is a Gloucester
County hospital whose CMS rows still say Salem County, so it has none. This script writes the same
record shape for every roster hospital that is missing, with the roster county, to
the `waves/health-measures` partition `records-cms-hospital-hai-2026-11.jsonl`
(a partition of the same source). `--check` rebuilds the
52 existing hospitals from the same CMS file and fails unless they equal the committed records.

    python3 -B hai_extra.py CACHE_DIRECTORY [--output FILE] [--check]
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
HEALTH = HERE.parent / 'health-measures' / 'records.jsonl'
COMPONENT = {  # suffix -> component key, unit suffix label
    'CILOWER': ('confidence_lower', 'ratio', 'Lower Confidence Limit'),
    'CIUPPER': ('confidence_upper', 'ratio', 'Upper Confidence Limit'),
    'SIR': ('sir', 'ratio', None),
    'NUMERATOR': ('observed_cases', 'cases', 'Observed Cases'),
    'ELIGCASES': ('predicted_cases', 'cases', 'Predicted Cases'),
    'DOPC': ('exposure', None, None),
}
EXPOSURE = {'HAI_1': 'central_line_device_days', 'HAI_2': 'urinary_catheter_days',
            'HAI_3': 'colon_surgery_procedures', 'HAI_4': 'abdominal_hysterectomy_procedures',
            'HAI_5': 'patient_days', 'HAI_6': 'patient_days'}
NUMBER = re.compile(r'-?\d+(?:\.\d+)?\Z')


def date_iso(text):
    m, d, y = text.split('/')
    return f'{y}-{m}-{d}'


def build(rows, counties):
    by = {}
    for row in rows:
        if row['Facility ID'] in counties:
            by.setdefault((row['Facility ID'], row['Measure ID'].rsplit('_', 1)[0], row['Start Date'], row['End Date']), []).append(row)
    out = []
    for (ccn, family, start, end), group in sorted(by.items()):
        parts = {r['Measure ID'].rsplit('_', 1)[1]: r for r in group}
        if set(parts) != set(COMPONENT):
            raise ValueError(f'Incomplete HAI family {ccn} {family}')
        first = group[0]
        label = parts['SIR']['Measure Name']
        components = {}
        for suffix, (key, unit, tail) in COMPONENT.items():
            r = parts[suffix]
            raw = r['Score']
            number = NUMBER.fullmatch(raw) is not None
            value = (float(raw) if '.' in raw else int(raw)) if number else None
            if key == 'sir':
                text = label
            elif key == 'exposure':
                text = r['Measure Name']
            else:
                text = f'{label}: {tail}'
            components[key] = {
                'value': value, 'unit': unit or EXPOSURE[family], 'source_score': raw,
                'status': 'reported' if number else 'unavailable', 'measure_id': r['Measure ID'],
                'measure_label': text, 'footnotes': [n.strip() for n in r['Footnote'].split(',') if n.strip()],
            }
        components = dict(sorted(components.items()))
        comparison = first['Compared to National']
        out.append({
            'id': f'health-measures:{ccn}:{family.lower()}:{date_iso(start)}:{date_iso(end)}',
            'source_id': 'cms-hospital-hai-2026-11', 'subject_id': 'facility:' + ccn, 'subject_type': 'facility',
            'record_type': 'hospital_infection_measure', 'period_start': date_iso(start), 'period_end': date_iso(end),
            'county_fips': counties[ccn], 'status': 'reported' if any(c['status'] == 'reported' for c in components.values()) else 'unavailable',
            'source_record_id': f'{ccn}|{family}|{start}|{end}', 'source_url': SOURCE_URL,
            'source_locator': f'Facility ID {ccn}, Measure ID {family}_*, {start} to {end}',
            'fields': {
                'facility_id': ccn, 'ccn': ccn if ccn.isdigit() else None, 'facility_name_as_reported': first['Facility Name'],
                'state_as_reported': first['State'], 'county_as_reported': first['County/Parish'],
                'measure_family_id': family, 'measure_label': label,
                'national_comparison_as_reported': comparison, 'baseline_year': None, 'components': components,
            },
        })
    return out


SOURCE_URL = ('https://data.cms.gov/provider-data/sites/default/files/resources/'
              '43825e12dc0c923df9ba5cbdf473c9d5_1792599610/Healthcare_Associated_Infections-Hospital.csv')


def main():
    import importlib.util
    spec = importlib.util.spec_from_file_location('hospital_quality', HERE / 'project.py')
    quality = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(quality)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cache', type=Path)
    cli.add_argument('--output', type=Path, default=HERE.parent / 'health-measures/records-cms-hospital-hai-2026-11.jsonl')
    cli.add_argument('--check', action='store_true')
    args = cli.parse_args()
    pin = json.loads((HERE / 'hai-input.json').read_text())
    path = args.cache / pin['cache_file']
    if hashlib.sha256(path.read_bytes()).hexdigest() != pin['sha256']:
        raise ValueError('Unreviewed CMS HAI bytes')
    with path.open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    existing = [json.loads(line) for line in HEALTH.read_text().splitlines()]
    have = {r['subject_id'][9:] for r in existing}
    if args.check:
        counties = {ccn: next(r['county_fips'] for r in existing if r['subject_id'] == 'facility:' + ccn) for ccn in have}
        rebuilt = build(rows, counties)
        old = {r['id']: r for r in existing}
        if {r['id'] for r in rebuilt} != set(old) or any(r != old[r['id']] for r in rebuilt):
            raise SystemExit('rebuild differs from waves/health-measures/records.jsonl')
        print('rebuild matches all', len(rebuilt), 'committed records')
        return
    missing = {ccn: c for ccn, c in quality.ROSTER_COUNTY.items() if ccn not in have}
    present = {r['Facility ID'] for r in rows}
    out = build(rows, {c: v for c, v in missing.items() if c in present})
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, separators=(', ', ': ')) + '\n' for r in out))
    print(len(out), 'records for', sorted({r['subject_id'] for r in out}))


if __name__ == '__main__':
    main()
