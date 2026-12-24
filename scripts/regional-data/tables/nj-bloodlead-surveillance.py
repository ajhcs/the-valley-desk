#!/usr/bin/env python3
"""Build nj-bloodlead-surveillance.csv.gz: New Jersey childhood blood lead testing and elevated results, SFY2018-SFY2025.

Usage: nj-bloodlead-surveillance.py RAW_DIR [OUT_FILE]
RAW_DIR holds extracted.json (written by bloodlead-extract.py from the Department of Health 'Childhood Lead Exposure in
New Jersey Annual Report' PDFs, one per state fiscal year, https://www.nj.gov/health/childhood-lead/documents/childhood-lead-<year>-annual-report.pdf,
year 2018..2025; SFY2018 = July 1 2017 to June 30 2018) and cousub_34.txt (Census 2020 county-subdivision codes,
https://www2.census.gov/geo/docs/reference/codes2020/cousub/st34_nj_cousub2020.txt).

Kept: the four New Jersey counties of the region and the state total, for children 6-26 months, younger than 6 years
and younger than 17 years; and the 'large municipalities' (population over 35,000) of the region the reports tabulate.
Tests counted: every child with a blood lead test reported in the state fiscal year, once, by highest result.
Threshold: SFY2018-SFY2024 'elevated' = 5 ug/dL or more; SFY2025 'elevated' = 3.5 ug/dL or more (state lowered it during SFY2025).
Population denominators are the Census count of children aged 0-2 (6-26 month table) or 0-5 (under-6 table): 2010 Census through SFY2022, 2020 Census from SFY2023,
which is why population and percent screened jump between SFY2022 and SFY2023.  The under-17 county table has no denominator.
Percentages are the publisher's.  Nothing is summed or estimated.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _bloodlead_common import load, cousub, write, COUNTIES

COUNTY = {'BURLINGTON': '34005', 'CAMDEN': '34007', 'GLOUCESTER': '34015', 'MERCER': '34021'}
MUNI = {  # report label -> (county, Census county-subdivision name)
    'CAMDEN': ('34007', 'Camden city'), 'CHERRY HILL': ('34007', 'Cherry Hill township'), 'EVESHAM': ('34005', 'Evesham township'),
    'EWING': ('34021', 'Ewing township'), 'GLOUCESTER': ('34007', 'Gloucester township'),
    'HAMILTON (Mercer County)': ('34021', 'Hamilton township'), 'MONROE (Gloucester County)': ('34015', 'Monroe township'),
    'MOUNT LAUREL': ('34005', 'Mount Laurel township'), 'PENNSAUKEN': ('34007', 'Pennsauken township'),
    'TRENTON': ('34021', 'Trenton city'), 'WASHINGTON (Gloucester County)': ('34015', 'Washington township'),
    'WINSLOW': ('34007', 'Winslow township')}
TOPIC = 'Childhood lead'
POP = {'6-26 months': 'Children aged 0–2 in the Census count (denominator for the 6–26 month table)',
       'under 6 years': 'Children younger than 6 in the Census count (denominator for the under-6 table)'}


def period(y):
    return '%d-07-01/%d-06-30' % (y - 1, y)


def build(raw):
    cs = cousub(raw, '34')
    rows = []
    for r in load(raw):
        if r['state'] != 'NJ':
            continue
        y, age, n = r['year'], r['age'], r['nums']
        if r['geo'] == 'county' and r['name'] in COUNTY:
            f = COUNTY[r['name']]
            geo = dict(geo_type='county', geo_code=f, geo_name=COUNTIES[f].split(',')[0], county_fips=f)
        elif r['geo'] == 'state':
            geo = dict(geo_type='state', geo_code='34', geo_name='New Jersey', county_fips='')
        elif r['geo'] == 'municipality' and r['name'] in MUNI:
            f, nm = MUNI[r['name']]
            geo = dict(geo_type='municipality', geo_code=cs[(f, nm)], geo_name='%s, %s' % (nm, COUNTIES[f].split(',')[0]), county_fips=f)
        else:
            continue
        new = y >= 2025
        has_pop = age != 'under 17 years'
        k = 0
        if has_pop:
            pop, pct = n[0], n[1]
            k = 2
        bins = ['lt3-5', '3-5-4-9', '5-9', '10-14', '15-19', '20-44', 'ge45'] if new else ['lt5', '5-9', '10-14', '15-19', '20-44', 'ge45']
        labs = {'lt3-5': 'below 3.5', '3-5-4-9': '3.5 to 4.9', 'lt5': 'below 5', '5-9': '5 to 9', '10-14': '10 to 14', '15-19': '15 to 19',
                '20-44': '20 to 44', 'ge45': '45 or more'}
        # remaining: bin counts, total elevated, percent elevated, total screened
        vals = n[k:]
        assert len(vals) == len(bins) + 3, (r, len(vals))
        counts, total_el, pct_el, screened = vals[:len(bins)], vals[len(bins)], vals[len(bins) + 1], vals[len(bins) + 2]
        thr = '3-5' if new else '5'
        thr_t = '3.5' if new else '5'

        def add(measure, label, unit, value, other=''):
            rows.append({**geo, 'measure': measure, 'measure_label': label, 'unit': unit, 'topic': TOPIC, 'period': period(y), 'age': age,
                         'other': other, 'value': value, 'status': 'reported'})
        if has_pop:
            add('nj-lead-children-population', 'Children in the age group (Census count used as the denominator)', 'children', pop,
                '2020 Census' if y >= 2023 else '2010 Census')
            add('nj-lead-children-screened-percent', 'Percent of children in the age group with a blood lead test in the year', 'percent of Census count', pct,
                '2020 Census' if y >= 2023 else '2010 Census')
        add('nj-lead-children-screened', 'Children with a blood lead test reported in the state fiscal year', 'children', screened)
        for b, c in zip(bins, counts):
            add('nj-lead-bll-' + b, 'Children whose highest blood lead result was %s µg/dL' % labs[b], 'children', c)
        add('nj-lead-elevated-ge' + thr, 'Children with a blood lead level of %s µg/dL or more' % thr_t, 'children', total_el)
        add('nj-lead-elevated-ge%s-percent-of-screened' % thr, 'Percent of screened children with a level of %s µg/dL or more' % thr_t, 'percent of children screened', pct_el)
    return rows


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nj-bloodlead-surveillance.csv.gz')
    print(write(build(raw), out))
