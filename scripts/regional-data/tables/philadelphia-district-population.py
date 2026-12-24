#!/usr/bin/env python3
"""Build philadelphia-district-population.csv.gz: population of the 18 Philadelphia planning districts.

Usage: philadelphia-district-population.py RAW_DIR [OUT_FILE]
RAW_DIR holds Vital_Population_PD.json (the City's 2010 and 2020 district populations, published values),
derived_tract_district_assignment.json and derived_acs_tract_totals.json.
Rows marked `calculated` are sums of Census ACS 5-year tract totals (table B01003) over the tracts assigned to a district;
they are 5-year average populations, not a count on one date. The City publishes no district population for other years.
low/high are 90% bounds (root sum of squares of tract margins of error), kept only for calculated rows.
"""
import csv, gzip, io, json, math, os, sys

COLUMNS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period', 'sex', 'race',
           'age', 'other', 'value', 'low', 'high', 'status']


def slug(name):
    return name.lower().replace(' ', '-')


def build(raw):
    pd = [f['attributes'] for f in json.load(open(os.path.join(raw, 'Vital_Population_PD.json')))['features']]
    assign = json.load(open(os.path.join(raw, 'derived_tract_district_assignment.json')))['tracts']
    acs = json.load(open(os.path.join(raw, 'derived_acs_tract_totals.json')))
    rows = []

    def add(name, period, value, other, low='', high=''):
        rows.append({'geo_type': 'planning-district', 'geo_code': '42101-' + slug(name), 'geo_name': name, 'county_fips': '42101',
                     'measure': 'population', 'measure_label': 'Resident population', 'unit': 'people', 'topic': 'Population',
                     'period': period, 'sex': '', 'race': '', 'age': '', 'other': other, 'value': str(int(round(value))),
                     'low': str(int(low)) if low != '' else '', 'high': str(int(high)) if high != '' else '', 'status': 'reported'})
    for a in pd:
        add(a['geography_name'], str(a['year']), a['count_all_races_ethnicities'], 'Decennial Census · published by the City')
    for window, tracts in sorted(acs.items()):
        decade = '2020' if int(window[:4]) >= 2016 else '2010'
        amap = assign[decade]
        tot, moe = {}, {}
        for geoid, (est, m) in tracts.items():
            d = amap[geoid]['district']
            tot[d] = tot.get(d, 0) + est
            moe[d] = moe.get(d, 0) + (m or 0) ** 2
        missing = set(tracts) ^ set(amap)
        if missing:
            raise SystemExit('tract mismatch in %s: %s' % (window, sorted(missing)[:5]))
        for d in sorted(tot):
            r = math.sqrt(moe[d])
            add(d, window, tot[d], 'calculated · ACS 5-year estimate summed from census tracts (%s tracts)' % decade, max(0, tot[d] - r), tot[d] + r)
    rows.sort(key=lambda r: (r['geo_name'], r['period'], r['other']))
    return rows


def write(rows, path):
    buf = io.StringIO(newline='')
    w = csv.DictWriter(buf, COLUMNS, lineterminator='\n')
    w.writeheader()
    w.writerows(rows)
    with open(path, 'wb') as out:
        with gzip.GzipFile(filename='', mode='wb', fileobj=out, mtime=0, compresslevel=9) as gz:
            gz.write(buf.getvalue().encode('utf-8'))


if __name__ == '__main__':
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'philadelphia-district-population.csv.gz')
    rows = build(sys.argv[1])
    write(rows, dest)
    print(len(rows), 'rows ->', dest)
