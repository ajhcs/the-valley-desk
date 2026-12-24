"""Project the pinned public PHC4 reports. Requires openpyxl 3.1.5 and pypdf 7.2.0.

python project.py WORKSPACE_CACHE --output OUTPUT_JSONL
Any changed publisher bytes require review. The cache holds only public releases.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from openpyxl import load_workbook
from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
UPLOADS = 'https://www.phc4.org/wp-content/uploads/'
FIN24 = 'FY2024-FinAnalysis-Vol-1-GAC.xlsx'
ACUTE = 'FinRprt-2025-Vol-One-Data.xlsx'
SPECIALTY = 'Fin-2025-Data-Vol-3.xlsx'
PERFORMANCE = 'HPR2024-Results-by-Hospital.pdf'
METHODIST = 'https://www.jeffersonhealth.org/locations/methodist-hospital'
COUNTIES = {'Bucks': '42017', 'Chester': '42029', 'Delaware': '42045',
            'Montgomery': '42091', 'Philadelphia': '42101'}


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def inputs(cache):
    hashes = json.loads((ROOT / 'files.json').read_text())
    cache.mkdir(parents=True, exist_ok=True)
    for name, digest in hashes.items():
        file = cache / name
        if file.exists():
            data = file.read_bytes()
        else:
            with urlopen(Request(UPLOADS + name, headers={'User-Agent': 'valley-desk-research/1.0'}), timeout=45) as response:
                data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'{name} differs from the reviewed public release')
        if not file.exists():
            file.write_bytes(data)
    return hashes


def sheet(cache, name):
    workbook = load_workbook(cache / name, read_only=True, data_only=True)
    try:
        ws = workbook.active
        return ws.title, list(ws.values)
    finally:
        workbook.close()


def finance_name(label):
    match = re.fullmatch(r'(.+?)(?:\s+([0-9]+(?:,\s*[0-9]+)*))?', label.strip())
    return match[1], [int(n) for n in match[2].split(',')] if match[2] else []


def footnote_text(cache, pdf, page):
    """The printed footnote list and the NR/NA code meanings on one PDF page of a financial volume."""
    text = PdfReader(cache / pdf).pages[page - 1].extract_text().split('Transparent Health Care Reporting', 1)[1]
    text = text.split('No Submission', 1)[0]
    notes, codes, current = {}, {}, None
    for line in (l.strip() for l in text.splitlines()):
        if not line:
            continue
        numbered = re.match(r'^(\d+)\.\s+(.*)$', line)
        coded = re.match(r'^(NA|NR)\s+(.*)$', line)
        if numbered:
            current = int(numbered[1])
            notes[current] = numbered[2]
        elif coded:
            current = coded[1]
            codes[current] = coded[2]
        elif current is not None:
            (codes if isinstance(current, str) else notes)[current] += ' ' + line
    notes = {n: ' '.join(t.split()) for n, t in notes.items()}
    codes = {c: ' '.join(t.split()) for c, t in codes.items()}
    if sorted(notes) != list(range(1, len(notes) + 1)) or len(notes) != 14 or sorted(codes) != ['NA', 'NR']:
        raise ValueError(f'{pdf} page {page}: unexpected footnote list {sorted(notes)} {sorted(codes)}')
    return notes, codes


def location_map(cache):
    locations = {}
    for name in (FIN24, ACUTE):
        _, rows = sheet(cache, name)
        for number, row in enumerate(rows[2:], start=3):
            if row[0] not in COUNTIES:
                continue
            hospital, _ = finance_name(row[1])
            if hospital in locations and row[0] != locations[hospital][0]:
                raise ValueError(f'Conflicting PHC4 county for {hospital}')
            locations.setdefault(hospital, (row[0], UPLOADS + name, f'row {number}'))
    locations['Methodist Division/TJUH'] = ('Philadelphia', METHODIST, '2301 South Broad Street, Philadelphia')
    return locations


def record(source, name, county, key, kind, ref, start, end, url, locator, fields):
    return dict(id=f'hospital-pennsylvania:{source}:{slug(name)}:{key}', source_id=source,
                subject_id='phc4-pa:' + slug(name), subject_type='hospital', record_type=kind,
                period_start=start, period_end=end, county_fips=COUNTIES[county], status='reported',
                source_record_id=ref, source_url=url, source_locator=locator,
                fields={'hospital_name_as_reported': name, 'county': county, **fields})


def finance(cache):
    for file, vol, footnotes_page in [(ACUTE, 1, 30), (SPECIALTY, 3, 22)]:
        pdf = 'FinRprt-2025-Vol-One.pdf' if vol == 1 else 'FinRprt-Vol-Three.pdf'
        printed_notes, printed_codes = footnote_text(cache, pdf, footnotes_page)
        title, rows = sheet(cache, file)
        for number, row in enumerate(rows[2:], start=3):
            county, label = row[:2] if vol == 1 else row[2:4]
            if county not in COUNTIES:
                continue
            name, notes = finance_name(label)
            offset = 3 if vol == 1 else 4
            metrics = row[offset:]
            # The four revenue and expense columns descend from FY25 to FY22.
            def numeric(index):
                value = metrics[index]
                if value is not None and not isinstance(value, (float, int)) and value not in ('NR', 'NA'):
                    raise ValueError(f'{file}, row {number}, unexpected token {value!r}')
                return value if isinstance(value, (float, int)) else None

            indexes = {
                'net_patient_revenue_usd_thousands': 0, 'total_operating_expenses_usd_thousands': 5,
                'operating_margin_fraction': 10, 'total_margin_fraction': 11,
                'uncompensated_care_fraction': 13, 'medicare_share_of_net_patient_revenue_fraction': 14,
                'medical_assistance_share_of_net_patient_revenue_fraction': 15,
                'total_operating_revenue_usd_thousands': 16, 'operating_income_usd_thousands': 17,
                'net_income_usd_thousands': 18,
            }
            fields = {key: numeric(i) for key, i in indexes.items()}
            fields.update(fiscal_year_as_reported=2025, volume=vol, report_name_with_footnotes=label,
                          facility_type='General Acute Care Hospital' if vol == 1 else row[0],
                          footnotes=notes, footnote_texts={str(n): printed_notes[n] for n in notes},
                          footnote_texts_source=f'{pdf} page {footnotes_page}, footnotes numbered by volume {vol}',
                          footnotes_url=UPLOADS + (
                              'FinRprt-2025-Vol-One.pdf' if vol == 1 else 'FinRprt-Vol-Three.pdf'
                          ) + f'#page={footnotes_page}',
                          source_missing_codes={key: metrics[i] for key, i in indexes.items()
                                                if isinstance(metrics[i], str)},
                          source_missing_code_meanings={code: printed_codes[code] for code in sorted(
                              {metrics[i] for i in indexes.values() if isinstance(metrics[i], str)})})
            yield record('phc4-hospital-finance-2025', name, county, f'vol-{vol}', 'hospital-financial-report',
                         f'{title}, row {number}', None, '2025', UPLOADS + file, f'{title}, row {number}', fields)


def reported_volumes(cache, locations):
    volumes = {}
    for page_number, page in enumerate(PdfReader(cache / PERFORMANCE).pages, start=1):
        if page_number <= 2:
            continue
        body = page.extract_text().split('Transparent Health Care Reporting', 1)[1].strip().splitlines()
        hospital = body[0].strip().replace(chr(96), "'")
        if hospital not in locations:
            continue
        for line in body:
            match = re.match(r'^(.+?)\*?\s+([\d,]+)\s+(?:NR|[\uf000-\uf8ff])', line.strip())
            if match:
                cond = match[1].replace('Chronic Obstructive Pulmonary Disease (COPD)', 'COPD')
                key = hospital, slug(cond)
                if key in volumes:
                    raise ValueError(f'Duplicate published total: {key}')
                volumes[key] = int(match[2].replace(',', '')), page_number
    return volumes


def analysis(row, start):
    if start is None:
        return None
    size, actual, expected, low, high, actual_rate, expected_rate, p, symbol, description = row[start:start + 10]
    values = {
        'cases_after_exclusions': size, 'observed_cases': actual, 'expected_cases': expected,
        'expected_range_lower_cases': low, 'expected_range_upper_cases': high,
        'actual_rate_percent': actual_rate, 'expected_rate_percent': expected_rate,
        'p_value_as_reported': p,
    }
    for key, value in values.items():
        if value == 'NR':
            values[key] = None
    return {**values, 'rating_symbol_as_reported': symbol, 'rating_description': description}


def quality(cache, names):
    locations = location_map(cache)
    volumes = reported_volumes(cache, locations)
    emitted = set()
    for file in sorted(f for f in names if f.endswith('-Details.xlsx')):
        cond = file.removeprefix('HPR2024-').removesuffix('-Details.xlsx')
        title, rows = sheet(cache, file)
        groups = {label: i for i, label in enumerate(rows[0]) if label}
        for number, row in enumerate(rows[4:], start=5):
            name = row[0]
            if name not in locations:
                continue
            county, location_url, location_ref = locations[name]
            key = name, slug(cond)
            cases, page = volumes[key]
            emitted.add(key)
            charges = row[groups['Charges Analysis']:groups['Charges Analysis'] + 4]
            if ('Total Number of Cases' in groups and cases != row[groups['Total Number of Cases']]):
                raise ValueError(f'{file} {name} total disagrees with summary report')
            transfer = groups.get('Transfer to Acute Care Actual Rate')
            fields = {
                'condition': cond.replace('-', ' '), 'total_number_of_cases': cases,
                'case_volume_source_url': UPLOADS + PERFORMANCE + f'#page={page}',
                'county_source_url': location_url, 'county_source_locator': location_ref,
                'mortality': analysis(row, groups.get('Mortality Analysis')),
                'readmission_30_day': analysis(row, groups['Readmission Analysis']),
                'charge_cases_after_exclusions': charges[0],
                'actual_average_charge_usd': None if charges[1] == 'NR' else charges[1],
                'expected_average_charge_usd': None if charges[2] == 'NR' else charges[2],
                'trimmed_and_case_mix_adjusted_average_charge_usd': None if charges[3] == 'NR' else charges[3],
                'charge_source_missing_code': 'NR' if 'NR' in charges else None,
                'table_notes_url': UPLOADS + file.replace('-Details.xlsx', '-TN.pdf'),
            }
            if transfer is not None:
                fields['transferred_to_acute_care_fraction'] = None if row[transfer] == 'NR' else row[transfer]
                fields['transfer_source_missing_code'] = 'NR' if row[transfer] == 'NR' else None
            yield record('phc4-hospital-performance-2024', name, county, slug(cond), 'hospital-condition-outcomes',
                         f'{cond}:{name}', '2023-10-01', '2024-09-30', UPLOADS + file,
                         f'{title}, row {number}', fields)
    if emitted != volumes.keys() or len(emitted) != 17 * 29:
        raise ValueError(f'Incomplete overlap between public reports ({len(emitted)} workbook rows, {len(volumes)} PDF rows)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    files = inputs(args.cache)
    rows = sorted([*quality(args.cache, files), *finance(args.cache)], key=lambda row: row['id'])
    if len({row['id'] for row in rows}) != len(rows):
        raise ValueError('Duplicate PHC4 hospital records')
    args.output.write_text(''.join(json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n' for row in rows))


if __name__ == '__main__':
    main()
