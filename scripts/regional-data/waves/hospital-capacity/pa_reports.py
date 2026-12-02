"""Project the five published 2025 PA capacity tables from their verified workbooks."""
import hashlib
from io import BytesIO
import re
from urllib.request import urlopen
from xml.etree import ElementTree as ET
from zipfile import ZipFile

SOURCE = 'pa-hospital-questionnaire-2025'
BASE = ('https://www.pa.gov/content/dam/copapwp-pagov/en/health/documents/topics/'
        'healthstatistics/healthfacilities/hospitalreports/documents/hospital_report_2025_')
REGION = {'BUCKS': '42017', 'CHESTER': '42029', 'DELAWARE': '42045',
          'MONTGOMERY': '42091', 'PHILADELPHIA': '42101'}
DIGESTS = {
    '1a': '75503469c4d577016d893be2595f924a17bf8cda487b3a98d0cf956901555c35',
    '1b': 'e9b405b41b766449c4d2c1beaf7a01187cebd4347b8ca7d040f0c911c4019cb0',
    '2a': '397c6997044542e6be47fafae1f917da3d38d11122ee6146eafb00194f09f5fb',
    '2b': '4cd336a737cc597ca2e4637f06cbd6c1cf2b4b40e29ab8ce0ed66f548ec9dd49',
    '4': '5af65686f818808bc8fb93eb1cf5e786cbe9fbdd11ad10624c00392269ac1267',
}
COLUMNS = {
    'LICENSED BEDS': 'licensed_beds', 'BEDS SET UP AND STAFFED': 'staffed_beds',
    'ADMISSIONS': 'admissions', 'DISCHARGES': 'discharges', 'PATIENT DAYS OF CARE': 'patient_days_of_care',
    'TOTAL LENGTH OF STAY': 'total_length_of_stay_days', 'BED DAYS AVAILABLE': 'bed_days_available',
    'AVERAGE LENGTH OF STAY': 'average_length_of_stay_days', 'OCCUPANCY RATE': 'occupancy_percent',
    'LIVE BIRTHS': 'live_births', 'VISITS TO EMERGENCY ROOM': 'emergency_room_visits',
    'INPATIENT ADMISSIONS FROM EMERGENCY ROOM': 'inpatient_admissions_from_emergency_room',
}


def slug(value):
    return re.sub(r'[^a-z0-9]+', '-', value.lower()).strip('-')


def workbook_rows(raw):
    with ZipFile(BytesIO(raw)) as book:
        shared = [''.join(i.itertext()) for i in ET.fromstring(book.read('xl/sharedStrings.xml'))]
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
        for row in sheet.findall('.//{*}row'):
            fields = {}
            for cell in row.findall('{*}c'):
                value = cell.findtext('{*}v')
                if value is not None:
                    if cell.get('t') == 's':
                        value = shared[int(value)]
                    fields[cell.get('r').rstrip('0123456789')] = value.strip()
            yield int(row.get('r')), fields


def number(value):
    if value in (None, '.', ''):
        return None
    n = float(value)
    return int(n) if n.is_integer() else round(n, 6)


def projections(key, rows):
    header_index = 8 if key.startswith('2') or key == '4' else 7
    header = rows[header_index]
    if header['A'] != 'COUNTY' or header['B'] != 'FACILITY NAME':
        raise ValueError('Unexpected PA workbook headers')
    measures = [(c, COLUMNS[v.rstrip('*')]) for c, v in header.items() if v.rstrip('*') in COLUMNS]
    if key.startswith('2'):
        # The labels in the merged heading row are sometimes centered over the second column.
        # Each unit has the exact six subcolumns in the same order, including facility totals.
        for i in range(0, len(measures), 6):
            group = measures[i:i+6]
            if [v for _, v in group] != ['licensed_beds', 'staffed_beds', 'admissions',
                                          'patient_days_of_care', 'bed_days_available', 'occupancy_percent']:
                raise ValueError('Unit column group changed')
            label, = [rows[7][c] for c, _ in group if c in rows[7]]
            if label != 'FACILITY TOTAL':
                yield 'inpatient-unit-capacity', label, group
    elif key == '4':
        yield 'hospital-emergency-utilization', 'Emergency services', measures
    else:
        yield 'hospital-capacity', 'Hospital utilization', measures


def collect(cache):
    for table, expected in DIGESTS.items():
        url = BASE + table + '.xlsx'
        path = cache / ('pa' + table + '.xlsx')
        if not path.exists():
            with urlopen(url, timeout=35) as response:
                path.write_bytes(response.read())
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(f'Workbook {table} changed. Review the new source edition.')
        rows = dict(workbook_rows(raw))
        groups = list(projections(table, rows))
        for n, row in rows.items():
            county, name = row.get('A'), row.get('B')
            if county not in REGION:
                continue
            fid = REGION[county] + ':' + slug(name)
            for kind, label, measures in groups:
                values = {field: number(row.get(col)) for col, field in measures}
                fields = {'facility_name_as_reported': name, 'county_as_reported': county,
                          'measure_label': label, **values}
                if kind == 'hospital-emergency-utilization':
                    capability = row['C']
                    fields['emergency_services_capability'] = None if capability == '.' else capability
                if kind == 'inpatient-unit-capacity':
                    fields['occupancy_adjusted_for_missing_data'] = False
                if kind == 'hospital-capacity':
                    fields['occupancy_adjusted_for_missing_data'] = True
                identifier = f'{table}:{fid}:{slug(label)}'
                yield {'id': f'hospital-capacity:pa-2025:{identifier}', 'source_id': SOURCE,
                       'subject_id': f'pa-hospital-questionnaire:{fid}', 'subject_type': 'reporting-facility',
                       'record_type': kind, 'period_start': '2025-01-01', 'period_end': '2025-12-31',
                       'county_fips': REGION[county],
                       'status': 'reported' if any(v is not None for v in values.values()) or fields.get('emergency_services_capability') else 'unavailable',
                       'source_record_id': f'Report {table.upper()}, row {n}, {label}',
                       'source_url': url, 'source_locator': f'Worksheet 1, {table.upper()} row {n}, {name}, {label}',
                       'fields': fields}
