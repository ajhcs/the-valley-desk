"""Project the PHC4 Hospital Performance Report 2025 (October 2024 - September 2025 data) for the nine-county region.

python project_hpr2025.py WORKSPACE_CACHE --output OUTPUT_JSONL
Same method as project.py for the 2024 report. Requires openpyxl 3.1.5 and pypdf. The cache holds the files
named in files-hpr2025.json (public PHC4 downloads); each is checked by SHA-256 before use.
County comes from the County column of each condition workbook.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('phc4_project', ROOT / 'project.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

SOURCE = 'phc4-hospital-performance-2025'
PERFORMANCE = 'HPR2025-Results-by-Hospital.pdf'
START, END = '2024-10-01', '2025-09-30'


def inputs(cache):
    hashes = json.loads((ROOT / 'files-hpr2025.json').read_text())
    cache.mkdir(parents=True, exist_ok=True)
    for name, digest in hashes.items():
        file = cache / name
        if file.exists():
            data = file.read_bytes()
        else:
            with urlopen(Request(base.UPLOADS + name, headers={'User-Agent': 'valley-desk-research/1.0'}), timeout=60) as response:
                data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'{name} differs from the reviewed public release')
        if not file.exists():
            file.write_bytes(data)
    return hashes


def reported_volumes(cache, names):
    volumes = {}
    from pypdf import PdfReader
    for page_number, page in enumerate(PdfReader(cache / PERFORMANCE).pages, start=1):
        if page_number <= 2:
            continue
        parts = page.extract_text().split('Transparent Health Care Reporting', 1)
        if len(parts) < 2:
            continue
        body = parts[1].strip().splitlines()
        hospital = body[0].strip().replace(chr(96), "'")
        if hospital not in names:
            continue
        for line in body:
            match = re.match(r'^(.+?)\*?\s+([\d,]+)\s+(?:NR|[\uf000-\uf8ff])', line.strip())
            if match:
                cond = match[1].replace('Chronic Obstructive Pulmonary Disease (COPD)', 'COPD')
                key = hospital, base.slug(cond)
                if key in volumes:
                    raise ValueError(f'Duplicate published total: {key}')
                volumes[key] = int(match[2].replace(',', '')), page_number
    return volumes


def quality(cache, names):
    files = sorted(f for f in names if f.endswith('-Details.xlsx'))
    regional = {}
    for file in files:
        _, rows = base.sheet(cache, file)
        for row in rows[4:]:
            if row[0] and row[0].strip() in base.COUNTIES:
                regional[row[1].strip()] = row[0].strip()
    volumes = reported_volumes(cache, regional)
    emitted = set()
    for file in files:
        cond = file.removeprefix('HPR2025-').removesuffix('-Details.xlsx')
        title, rows = base.sheet(cache, file)
        groups = {label: i for i, label in enumerate(rows[0]) if label}
        for number, row in enumerate(rows[4:], start=5):
            name = (row[1] or '').strip()
            county = (row[0] or '').strip()
            if county not in base.COUNTIES:
                continue
            key = name, base.slug(cond)
            cases, page = volumes[key]
            emitted.add(key)
            charges = row[groups['Charges Analysis']:groups['Charges Analysis'] + 4]
            if 'Total Number of Cases' in groups and cases != row[groups['Total Number of Cases']]:
                raise ValueError(f'{file} {name} total disagrees with summary report')
            transfer = groups.get('Transfer to Acute Care Actual Rate')
            fields = {
                'condition': cond.replace('-', ' '), 'total_number_of_cases': cases,
                'case_volume_source_url': base.UPLOADS + PERFORMANCE + f'#page={page}',
                'county_source_url': base.UPLOADS + file, 'county_source_locator': f'{title}, row {number}, County column',
                'mortality': base.analysis(row, groups.get('Mortality Analysis')),
                'readmission_30_day': base.analysis(row, groups['Readmission Analysis']),
                'charge_cases_after_exclusions': charges[0],
                'actual_average_charge_usd': None if charges[1] == 'NR' else charges[1],
                'expected_average_charge_usd': None if charges[2] == 'NR' else charges[2],
                'trimmed_and_case_mix_adjusted_average_charge_usd': None if charges[3] == 'NR' else charges[3],
                'charge_source_missing_code': 'NR' if 'NR' in charges else None,
                'table_notes_url': base.UPLOADS + file.replace('-Details.xlsx', '-TN.pdf'),
            }
            if transfer is not None:
                fields['transferred_to_acute_care_fraction'] = None if row[transfer] == 'NR' else row[transfer]
                fields['transfer_source_missing_code'] = 'NR' if row[transfer] == 'NR' else None
            yield base.record(SOURCE, name, county, base.slug(cond), 'hospital-condition-outcomes',
                              f'{cond}:{name}', START, END, base.UPLOADS + file, f'{title}, row {number}', fields)
    if emitted != volumes.keys() or len(emitted) != 17 * len(regional):
        raise ValueError(f'Incomplete overlap between public reports ({len(emitted)} workbook rows, {len(volumes)} PDF rows)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    files = inputs(args.cache)
    rows = sorted(quality(args.cache, files), key=lambda row: row['id'])
    if len({row['id'] for row in rows}) != len(rows):
        raise ValueError('Duplicate PHC4 hospital records')
    args.output.write_text(''.join(json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n' for row in rows))


if __name__ == '__main__':
    main()
