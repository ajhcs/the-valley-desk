"""Project hospital staffing from Medicare cost report worksheet S-3 (HCRIS) for hospitals in the nine counties.

Reads the CMS HCRIS hospital release zips (HOSP10FY2022.zip, HOSP10FY2023.zip, HOSP10FY2024.zip) and the CMS Provider of
Services file (pos.csv) from a cache folder and writes records-cms-hcris-s3-staffing.jsonl.

Fields kept, all from worksheet S-3 as filed:
  Part I   line 27 column 10   employees on payroll, full-time equivalents, all lines (hospital plus subproviders)  -> S300001 / 02700 / 01000
  Part I   line 14 column 10   same, hospital line only (the figure in CMS's cost report public use file)
  Part I   line 27 column 9    interns and residents, full-time equivalents              -> S300001 / 02700 / 00900
  Part III line 1  column 4    paid hours for the whole hospital (hours behind the wage index)  -> S300003 / 00100 / 00500
Nurse-only FTEs are not on worksheet S-3; they are not computed here.
Usage: python3 project_s3_staffing.py CACHE_DIR
"""
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGION = {'42017', '42029', '42045', '42091', '42101', '34005', '34007', '34015', '34021'}
YEARS = (2022, 2023, 2024)
URL = 'https://www.cms.gov/data-research/statistics-trends-and-reports/cost-reports/hospital-2552-10'
STATUS = {'1': 'as submitted', '2': 'settled without audit', '3': 'settled with audit', '4': 'reopened', '5': 'amended'}
WANTED = {('S300001', '02700', '01000'): 'fte_employees_on_payroll', ('S300001', '01400', '01000'): 'fte_hospital_line_14', ('S300001', '02700', '00900'): 'fte_interns_and_residents',
          ('S300003', '00100', '00500'): 'paid_hours_total'}


def number(text):
    try:
        v = float(text)
    except ValueError:
        return None
    return int(v) if v == int(v) else v


def iso(us):
    return f'{us[6:]}-{us[:2]}-{us[3:5]}' if len(us) == 10 else None


def main():
    cache = Path(sys.argv[1])
    with (cache / 'pos.csv').open(encoding='cp1252', newline='') as f:
        county = {r['PRVDR_NUM']: r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] for r in csv.DictReader(f)
                  if r['PRVDR_CTGRY_CD'] == '01' and r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] in REGION}
    county.setdefault('314005', '34007')  # Ancora lies in Camden County; Medicare files it under Atlantic
    out = []
    for year in YEARS:
        zf = zipfile.ZipFile(cache / f'HOSP10FY{year}.zip')
        reports = {}
        with io.TextIOWrapper(zf.open(f'HOSP10_{year}_rpt.csv'), encoding='utf-8', newline='') as f:
            for r in csv.reader(f):
                if r[2] in county:
                    reports[r[0]] = r
        values = {}
        with io.TextIOWrapper(zf.open(f'HOSP10_{year}_nmrc.csv'), encoding='utf-8', newline='') as f:
            for r in csv.reader(f):
                key = (r[1], r[2], r[3])
                if r[0] in reports and key in WANTED:
                    values.setdefault(r[0], {})[WANTED[key]] = number(r[4])
        for rec, r in reports.items():
            v = values.get(rec, {})
            fte = v.get('fte_employees_on_payroll')
            out.append({
                'id': f'hospital-workforce:s3:{r[2]}:{rec}', 'source_id': 'cms-hcris-s3-staffing', 'subject_id': f'facility:{r[2]}',
                'subject_type': 'facility', 'record_type': 'hospital-staffing-cost-report', 'period_start': iso(r[5]), 'period_end': iso(r[6]),
                'county_fips': county[r[2]], 'status': 'reported' if fte is not None else 'unavailable', 'source_record_id': rec,
                'source_url': URL, 'source_locator': f'HCRIS hospital release FY{year}, report {rec}, worksheet S-3'[:1500],
                'fields': {'ccn': r[2], 'cost_report_record': rec, 'release_year': year, 'report_status': STATUS.get(r[4], f'code {r[4]}'),
                           'cost_report_processed': iso(r[7]), 'fte_employees_on_payroll': fte, 'fte_hospital_line_14': v.get('fte_hospital_line_14'),
                           'fte_interns_and_residents': v.get('fte_interns_and_residents'), 'paid_hours_total': v.get('paid_hours_total'),
                           'nurse_fte': None, 'nurse_fte_note': 'worksheet S-3 does not report nurse FTEs',
                           'source_files': f'HOSP10_{year}_rpt.csv, HOSP10_{year}_nmrc.csv'}})
    out.sort(key=lambda r: r['id'])
    (HERE / 'records-cms-hcris-s3-staffing.jsonl').write_text(''.join(json.dumps(r, allow_nan=False) + '\n' for r in out), encoding='utf-8')
    print(len(out), 'reports,', len({r['subject_id'] for r in out}), 'hospitals')


if __name__ == '__main__':
    main()
