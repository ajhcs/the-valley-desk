#!/usr/bin/env python3
"""Build nj-respiratory-lab-county.csv.gz from New Jersey's weekly influenza reports, 2017-2022.

Usage: nj-respiratory-lab-county.py RAW_DIR [OUT_FILE]
RAW_DIR holds njflu_parsed.json, written by nj-respiratory-lab-county.parse_pdfs.py from the NJDOH report PDFs.
Each report prints a table 'NJ Active Influenza-Like Illness Surveillance Statistics' by county: rapid influenza tests and
RSV tests, with the number positive and the total performed, for the surveillance date printed on the report.
Only the four New Jersey counties of the region and the state total are kept. A printed 0 for total tests means no
test was reported for that county that week and is kept as printed, marked 'no tests reported'.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write, COUNTIES

NJ = {'BURLINGTON': '34005', 'CAMDEN': '34007', 'GLOUCESTER': '34015', 'MERCER': '34021'}
M = [('rsv_pos', 'rsv-tests-positive', 'RSV tests that were positive', 'tests'),
     ('rsv_tests', 'rsv-tests-performed', 'RSV tests performed', 'tests'),
     ('flu_pos', 'rapid-flu-tests-positive', 'Rapid influenza tests that were positive', 'tests'),
     ('flu_tests', 'rapid-flu-tests-performed', 'Rapid influenza tests performed', 'tests')]


def main(raw, out):
    rows = []
    for r in json.load(open(os.path.join(raw, 'njflu_parsed.json')))['rows']:
        if r['county'] == 'STATE TOTAL':
            geo = dict(geo_type='state', geo_code='34', geo_name='New Jersey', county_fips='')
        elif r['county'] in NJ:
            f = NJ[r['county']]
            geo = dict(geo_type='county', geo_code=f, geo_name=COUNTIES[f].split(',')[0], county_fips=f)
        else:
            continue
        period = r['date'] if r['date'] == r['date_end'] else '%s/%s' % (r['date'], r['date_end'])
        for field, key, label, unit in M:
            tests = r['rsv_tests'] if field.startswith('rsv') else r['flu_tests']
            other = 'laboratory-reported · surveillance date; publisher says rapid-test data are for the week before the report week'
            if tests == 0:
                other = 'no tests reported'
            rows.append({**geo, 'measure': 'nj-' + key, 'measure_label': label, 'unit': unit, 'topic': 'Respiratory illness',
                         'period': period, 'other': other, 'value': r[field], 'status': 'reported'})
    return write(rows, out)


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nj-respiratory-lab-county.csv.gz')
    print(main(raw, out))
