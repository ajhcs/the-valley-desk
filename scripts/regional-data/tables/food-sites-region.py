#!/usr/bin/env python3
"""Build food-sites-region.csv.gz: free food and meal sites in the eight counties outside Philadelphia.

Usage: food-sites-region.py RAW_DIR [OUT_FILE]
RAW_DIR holds derived_food_outside_philadelphia.json: USDA FNS Summer Meals Sites 2025 and the Pennsylvania CSFP sites
2022, already limited to the eight counties' outlines by point in county; contacts removed. Philadelphia's own current list
is regional:philadelphia-free-food-meal-sites, read live from the City, so its sites are not repeated here.
"""
import csv, gzip, io, json, os, re, sys

COLUMNS = ['id', 'name', 'category', 'address', 'city', 'zip', 'county_fips', 'lat', 'lon', 'date', 'attributes']
USDA_DATE, CSFP_DATE = '2025-06-13', '2022-09-27'
NJ = {'34005', '34007', '34015', '34021'}


def tidy(s):
    return re.sub(r'\s+', ' ', (s or '')).strip()


def zip5(z):
    z = str(z or '').strip()
    return z[:5] if re.match(r'\d{5}', z) else ''


def build(raw):
    rows = []
    d = json.load(open(os.path.join(raw, 'derived_food_outside_philadelphia.json')))
    for a in d['summer']:
        if a['county'] == '42101':
            continue
        meals = [('Breakfast', a['Breakfast_Time']), ('Lunch', a['Lunch_Time']), ('Morning snack', a['Snack_Time_AM']),
                 ('Afternoon snack', a['Snack_Time_PM']), ('Dinner or supper', a['Dinner_Supper_Time'])]
        att = {'Program': 'USDA Summer Meals (%s), 2025 season' % (a['Site_Program'] or 'summer meals'),
               'Open to': {'Open': 'Anyone 18 or younger', 'Restricted Open': 'Anyone 18 or younger, with limits', 'Closed Enrolled': 'Enrolled children only', 'Camp': 'Camp participants'}.get(a['Site_Type'], tidy(a['Site_Type'])),
               'Season': '%s to %s' % (a['Start_date'], a['End_date']), 'Days': tidy(a['Days_of_operation']),
               'Meals served': '; '.join('%s %s' % (n, t) for n, t in meals if t) or 'Not listed',
               'Sponsor': tidy(a['Sponsoring_Organization']), 'Status': 'Summer 2025 listing; not confirmed for later seasons',
               'Source': 'USDA Food and Nutrition Service Summer Meal Site Finder'}
        if a['Service_Model']:
            att['Service'] = tidy(a['Service_Model'])
        if a['Comments']:
            att['Notes'] = tidy(a['Comments'])[:400]
        rows.append({'id': 'usda-sfsp-2025-%s' % a['MasterID'].replace(' ', '-'), 'name': tidy(a['Site_Name']), 'category': 'Summer meal site',
                     'address': tidy(a['Site_Address1'] + ' ' + (a['Site_Address2'] or '')), 'city': tidy(a['Site_City']), 'zip': zip5(a['Site_Zip']),
                     'county_fips': a['county'], 'lat': '%.7f' % a['lat'], 'lon': '%.7f' % a['lon'], 'date': USDA_DATE,
                     'attributes': json.dumps(att, sort_keys=True, ensure_ascii=False)})
    for a in d['csfp']:
        if a['county'] == '42101':
            continue
        att = {'Program': 'Commodity Supplemental Food Program (%s)' % tidy(a['Programs']), 'Site type': tidy(a['Organization_Type']),
               'Hours': tidy(a['Hours_of_Operation']) or 'Not published', 'Status': 'Listed in the 2022 state site list; not confirmed since',
               'Source': 'Pennsylvania CSFP site list republished by USDA Food and Nutrition Service'}
        if a.get('Notes'):
            att['Notes'] = tidy(a['Notes'])[:400]
        rows.append({'id': 'pa-csfp-2022-%s' % a['OBJECTID'], 'name': tidy(a['Organization_Name']), 'category': 'Commodity food site',
                     'address': tidy(a['Address_Line_1'] + ' ' + (a['Address_Line_2'] or '')), 'city': tidy(a['City']), 'zip': zip5(a['Zip_Code']),
                     'county_fips': a['county'], 'lat': '%.7f' % a['lat'], 'lon': '%.7f' % a['lon'], 'date': CSFP_DATE,
                     'attributes': json.dumps(att, sort_keys=True, ensure_ascii=False)})
    ids = [r['id'] for r in rows]
    if len(ids) != len(set(ids)):
        raise SystemExit('repeated id')
    rows.sort(key=lambda r: (r['county_fips'], r['category'], r['name'], r['id']))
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
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'food-sites-region.csv.gz')
    rows = build(sys.argv[1])
    write(rows, dest)
    print(len(rows), 'rows ->', dest)
