"""Reproduce regional VA Community Care Comparison rows from the reviewed agency workbooks."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.request import urlopen
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'hospital-capacity'))
from pa_reports import workbook_rows

SITES = {
    'PHILADELPHIA': ('642', '42101', 'https://department.va.gov/privacy/wp-content/uploads/sites/5/2025/12/FY26AreaPhiladelphiaPIA.pdf#page=2'),
    'COATESVILLE': ('542', '42029', 'https://department.va.gov/privacy/wp-content/uploads/sites/5/2025/04/FY25AreaCoatesvillePIA.pdf'),
}
TRACK = 'hospital-quality-va'
SPELLING = {'hopsital': 'hospital', 'recd': 'received'}


def norm(text):
    words = re.sub(r'[^a-z0-9]+', ' ', re.sub(r'^[a-z]\.\s*', '', (text or '').strip().lower())).split()
    return ' '.join(SPELLING.get(w, w) for w in words)


def measure_dates():
    """VA's own Measure_Dates tables (FY2021-FY2023 workbooks carry no period column)."""
    found = {}
    for e in json.loads((HERE / 'measure-dates.json').read_text()):
        found[(e['year'], e['quarter'], norm(e['description']))] = e
    return found


MEASURE_DATES = measure_dates()


def period(text):
    match = re.fullmatch(r'(\d{2})/(\d{2})-(\d{2})/(\d{2})', text or '')
    if match:
        m1,y1,m2,y2 = match.groups()
        return f'20{y1}-{m1}', f'20{y2}-{m2}'
    return None, None


def project_book(source, name, book, town, year, quarter):
    rows = dict(workbook_rows(book))
    station, county, evidence = SITES[town]
    hospital = rows[4]['B']
    if hospital != town + ' VA MEDICAL CENTER':
        raise ValueError(f'Unexpected reporting center in {name}')
    header_index, header = next((i, r) for i, r in rows.items() if r.get('B') == 'Measure')
    cols = {v: k for k,v in header.items()}
    facility_col = cols[hospital]
    unit_col = cols['Measure Unit']
    category = subgroup = None
    for i, cells in rows.items():
        if i <= header_index:
            continue
        if 'B' in cells:
            category, subgroup = cells['B'], None
        if 'D' in cells:
            subgroup = cells['D']
        if not cells.get('E') or not cells.get(unit_col):
            if facility_col in cells:
                raise ValueError(f'Unclassified facility result in {name} row {i}')
            continue
        label = cells['E']
        raw = cells.get(facility_col)
        date_label = cells.get(cols.get('VA Data Time Frame'))
        start, end = period(date_label)
        period_source = 'VA Data Time Frame column in the workbook' if start else None
        if not start:
            listed = MEASURE_DATES.get((year, quarter, norm(label)))
            if listed:
                start, end = period(listed['va_data_time'])
                period_source = f"VA {listed['file']} (VA Data Time {listed['va_data_time']})"
        references = {v:cells[k] for k,v in header.items() if k in cells and k not in (
            'B', unit_col, facility_col, cols['Preferred Direction'], cols.get('VA Data Time Frame'))}
        if raw is not None and not re.fullmatch(r'-?\d+(\.\d+)?',raw):
            raise ValueError(f'Unreviewed score code {raw} at {name} row {i}')
        fields = {'facility_name_as_reported': hospital, 'station_number': station,
                  'category': category, 'subcategory': subgroup, 'measure_label': label,
                  'value': float(raw) if raw is not None else None,
                  'score': float(raw) if raw is not None else None, 'source_value': raw,
                  'unit_as_reported': cells[unit_col], 'preferred_direction': cells.get(cols['Preferred Direction']),
                  'va_data_time_frame': date_label, 'source_comparisons': references,
                  'release_fiscal_year': year, 'release_fiscal_quarter': quarter,
                  'station_evidence': evidence,
                  'period_source': period_source or 'period not given',
                  'reason_not_reported': None if raw is not None else 'blank in the VA workbook; VA gives no reason'}
        yield {'id': f'{TRACK}:{year}:q{quarter}:{station}:r{i}', 'source_id': f'va-vac3-fy{year}',
               'subject_id': f'va-station:{station}', 'subject_type': 'va-medical-center',
               'record_type': 'va-community-care-comparison', 'period_start': start, 'period_end': end,
               'county_fips': county, 'status': 'reported' if raw is not None else 'unavailable',
               'source_record_id': f'{Path(name).name}:{facility_col}{i}', 'source_url': source['url'],
               'source_locator': f'{name}, {facility_col}{i} (facility) and row {i} (comparisons)',
               'fields': fields}


def build(cache):
    records, sources, checks = [], [], []
    cache.mkdir(exist_ok=True, parents=True)
    for source in json.loads((HERE/'inputs.json').read_text()):
        year = 2000 + int(re.search(r'FY(\d{2})', source['filename'])[1])
        sid = f'va-vac3-fy{year}'
        path = cache / (source['dataset']+'.zip')
        if not path.is_file():
            with urlopen(source['url'], timeout=75) as response:
                data = response.read()
            if hashlib.sha256(data).hexdigest() != source['sha256']:
                raise ValueError('Changed VA release: '+source['dataset'])
            path.write_bytes(data)
        with path.open('rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest() != source['sha256']:
                raise ValueError('Unexpected cached VA release: '+source['dataset'])
        with ZipFile(path) as archive:
            seen = set()
            for member in archive.namelist():
                m = re.fullmatch(r'VAC3-4_(PHILADELPHIA|COATESVILLE)_FY(\d{2})Q([1-4])\.xlsx',Path(member).name)
                if m:
                    town, yy, quarter = m.groups()
                    if int(yy)+2000 != year or (town,quarter) in seen:
                        raise ValueError('Duplicate or unexpected reporting period: '+member)
                    seen.add((town,quarter))
                    records.extend(project_book(source, member, archive.read(member), town, year, int(quarter)))
            expected_quarters = [q for q in '1234' if 'Q'+q in source['filename']]
            if seen != {(s,q) for s in SITES for q in expected_quarters}:
                raise ValueError(f'Incomplete facility quarters in {path}')
        sources.append({'source_id':sid,'publisher':'U.S. Department of Veterans Affairs',
                        'title':source['title'], 'url':'https://www.data.va.gov/d/'+source['dataset'],
                        'reuse_evidence_url':source['metadata'],
                        'attribution':'Veterans Health Administration, VA Community Care Comparison. The agency catalog designates this release CC0.'})
        checks.append({'source_id':sid,'mode':'review','interval_days':90,'probes':[source['metadata']]})
    for key, data in [('sources',sources),('refresh',checks)]:
        (HERE/(key+'.json')).write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
    records.sort(key=lambda r:r['id'])
    (HERE/'records.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False,separators=(',',':'))+'\n' for r in records))
    return len(records)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('cache',type=Path)
    print(build(p.parse_args().cache), 'regional VA facility measures')
