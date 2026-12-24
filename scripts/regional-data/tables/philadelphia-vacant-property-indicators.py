#!/usr/bin/env python3
"""Build philadelphia-vacant-property-indicators.csv.gz: buildings the City's model rates as likely vacant, with a map position.

Usage: philadelphia-vacant-property-indicators.py RAW_DIR [OUT_FILE]
RAW_DIR holds derived_vacant_building_points.json: one entry per feature of the City's Vacant_Indicators_Bldg layer
(https://services.arcgis.com/fLeGjb7u4uXqeF9q/ArcGIS/rest/services/Vacant_Indicators_Bldg/FeatureServer/0) with the centroid of its
building outline as lat/lon. Owner names are not carried. date = the layer's date_update (the City's model run date).
"""
import csv, datetime, gzip, io, json, os, sys

COLUMNS = ['id', 'name', 'category', 'address', 'city', 'zip', 'county_fips', 'lat', 'lon', 'date', 'attributes']
POINTS = {0.5: 3, 0.67: 4, 0.83: 5, 1.0: 6}


def build(raw):
    rows, seen = [], {}
    for a in sorted(json.load(open(os.path.join(raw, 'derived_vacant_building_points.json'))), key=lambda a: a['objectid']):
        rank = round(a['build_rank'], 2)
        score = POINTS[rank]
        key = str(a['opa_id'] or '')
        seen[key] = seen.get(key, 0) + 1
        ident = key if key and seen[key] == 1 else '%s-%s' % (key or 'object', a['objectid'])
        date = datetime.datetime.fromtimestamp(a['date_update'] / 1000, datetime.timezone.utc).strftime('%Y-%m-%d')
        att = {'Likelihood of vacancy': 'Likely vacant building, not confirmed: the City\'s model found %d of a possible 6 vacancy-indicator points' % score,
               'Vacancy rank (buildings)': '%s (the model score of %d divided by the highest score, 6; only 0.50 and above is published; higher means more indicators of vacancy)' % (rank, score),
               'Council district': str(a['councildistrict'] or ''), 'Zoning': a['zoningbasedistrict'] or '', 'OPA account': key or 'None given by the City',
               'Map position': 'Centre of the building outline'}
        rows.append({'id': ident, 'name': (a['address'] or '').strip(), 'category': (a['bldg_desc'] or '').strip(), 'address': (a['address'] or '').strip(),
                     'city': 'Philadelphia', 'zip': str(a['zipcode'] or '')[:5], 'county_fips': '42101', 'lat': '%.7f' % a['lat'], 'lon': '%.7f' % a['lon'],
                     'date': date, 'attributes': json.dumps(att, sort_keys=True, ensure_ascii=False)})
    rows.sort(key=lambda r: r['id'])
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
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'philadelphia-vacant-property-indicators.csv.gz')
    rows = build(sys.argv[1])
    write(rows, dest)
    print(len(rows), 'rows ->', dest)
