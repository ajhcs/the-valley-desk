#!/usr/bin/env python3
"""Build philadelphia-district-coverage.csv.gz: for each district metric, how many of the 18 planning districts the City reports.

Usage: philadelphia-district-coverage.py RAW_DIR [OUT_FILE]
RAW_DIR holds Vital_Mortality_PD.json and Vital_Natality_PD.json (City layers). For each metric, cause, stratum and year,
rows give the number of districts with a published value (districts_reported), of those the number the City flags
unreliable (districts_unreliable), the number withheld by the City (districts_withheld), and for count metrics the sum
of the published district values (sum_of_reported_districts, calculated). Rows without a year in the City layer
(infant and perinatal deaths by district) cannot be placed in a year and are left out.
"""
import csv, gzip, io, json, os, sys

COLUMNS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period', 'sex', 'race',
           'age', 'other', 'value', 'low', 'high', 'status']
KINDS = {'districts_reported': ('Districts with a published value', 'districts (of 18)'),
         'districts_unreliable': ('Districts whose published value the City marks unreliable', 'districts (of 18)'),
         'districts_withheld': ('Districts with no published value (withheld or missing)', 'districts (of 18)'),
         'sum_of_reported_districts': ('Sum of the published district counts (leaves out withheld districts)', 'events')}


def labels():
    """The plain metric names the live district datasets use."""
    names = {}
    for topic in ('mortality', 'natality'):
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'commons', f'philadelphia-vital-{topic}.json')
        names.update(json.load(open(path))['labels'])
    return names


def build(raw):
    names = labels()
    groups = {}
    for name, topic in (('Vital_Mortality_PD', 'Mortality'), ('Vital_Natality_PD', 'Births')):
        for f in json.load(open(os.path.join(raw, name + '.json')))['features']:
            a = f['attributes']
            if a['year'] is None:
                continue
            cause = a.get('leading_cause_death') or ''
            key = (topic, a['metric_name'], cause, a['sex'], a['race_ethnicity'], a['age_category'], a['year'], a['estimate_type'])
            groups.setdefault(key, {})
            d = groups[key].setdefault(a['geography_name'], set())
            d.add((a['metric_value'], a['quality_flag']))
    rows = []
    for key, dist in groups.items():
        topic, metric, cause, sex, race, age, year, est = key
        rep = unrel = wh = 0
        total, ok = 0.0, True
        for d, vals in dist.items():
            if len(vals) > 1:
                ok = False  # the City repeats the key with different numbers; the district is not counted as published
                continue
            (v, flag), = vals
            if flag == 'suppressed' or v is None or v == -99999:
                wh += 1
            else:
                rep += 1
                total += v
                unrel += flag == 'unreliable'
        if not ok:
            continue
        other = ' · '.join(p for p in (cause, '' if est == 'Final' else est, names[metric]) if p)
        base = {'geo_type': 'county', 'geo_code': '42101', 'geo_name': 'Philadelphia', 'county_fips': '42101', 'topic': topic,
                'period': str(year), 'sex': '' if sex in ('All sexes', 'NA') else sex, 'race': '' if race.startswith('All') else race,
                'age': '' if age == 'All ages' else age, 'other': other, 'low': '', 'high': '', 'status': 'reported'}
        for kind, val in (('districts_reported', rep), ('districts_unreliable', unrel), ('districts_withheld', wh)):
            rows.append(dict(base, measure=kind, measure_label=KINDS[kind][0], unit=KINDS[kind][1], value=str(val)))
        if metric.startswith('count_') and len(dist) == 18 and rep:
            rows.append(dict(base, measure='sum_of_reported_districts', measure_label=KINDS['sum_of_reported_districts'][0],
                             unit=KINDS['sum_of_reported_districts'][1], value=str(int(total)), other=other + ' · calculated'))
    rows.sort(key=lambda r: (r['measure'], r['period'], r['other'], r['sex'], r['race'], r['age']))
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
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'philadelphia-district-coverage.csv.gz')
    rows = build(sys.argv[1])
    write(rows, dest)
    print(len(rows), 'rows ->', dest)
