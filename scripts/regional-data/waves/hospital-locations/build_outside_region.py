"""One-off builder (needs shapely, pyshp, pyproj): choose a position for each active Medicare hospital in the counties
near the nine-county border, compute its distance from the border, and write outside-region-hospitals.csv.

Position sources, in order: PA Department of Health hospital list (PASDA, DOH Hospitals 202612) for Pennsylvania
hospitals whose street number and ZIP match; NJOGIS statewide address points for New Jersey hospitals;
otherwise the Census batch geocoder (Public_AR_Current). A hospital none of these places has no position.
Usage: build_outside_region.py RAW_DIR OUT.csv
RAW_DIR: pos.csv (Provider of Services Q3 2026), pasda/DOH_Hospitals202612.csv, pa-q/hospital_report_2025_1a.xlsx,
tiger/cb_2024_us_county_500k.zip (extracted shapefile folder tiger/x), d297/out.csv (Census batch output),
d297/njogis.json (NJOGIS address points chosen per CCN, see WORK scripts)."""
import csv, json, re, sys
import numpy as np
import shapefile
from shapely.geometry import shape, Point
from shapely.ops import unary_union
from shapely import transform as shp_transform
from pyproj import Transformer

raw, out = sys.argv[1:3]
REGION = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
NEAR_STATES = {'42', '34', '10', '24', '36'}
t_area = Transformer.from_crs(4269, 5070, always_xy=True)
t_pt = Transformer.from_crs(4326, 5070, always_xy=True)
sf = shapefile.Reader(f'{raw}/tiger/x/cb_2024_us_county_500k')
geoms, names = {}, {}
for sr in sf.shapeRecords():
    f = sr.record.as_dict()
    if f['STATEFP'] in NEAR_STATES:
        g = shape(sr.shape.__geo_interface__)
        geoms[f['GEOID']] = shp_transform(g, lambda a: np.column_stack(t_area.transform(a[:, 0], a[:, 1])))
        names[f['GEOID']] = f['NAME']
region = unary_union([geoms[g] for g in REGION])
near = {g for g, s in geoms.items() if g not in REGION and s.distance(region) <= 25 * 1609.344}
print(len(near), 'counties within 25 miles')

pos = {r['PRVDR_NUM']: r for r in csv.DictReader(open(f'{raw}/pos.csv', encoding='cp1252', newline=''))}
census = {r[0]: r for r in csv.reader(open(f'{raw}/d297/out.csv'))}
alt = json.load(open(f'{raw}/d297/alt.json'))
pasda = list(csv.DictReader(open(f'{raw}/pasda/DOH_Hospitals202612.csv', encoding='utf-8-sig')))
rows = []
for ccn, p in sorted(pos.items()):
    fips = p['FIPS_STATE_CD'] + p['FIPS_CNTY_CD']
    if p['PRVDR_CTGRY_CD'] != '01' or p['PGM_TRMNTN_CD'] != '00' or fips not in near:
        continue
    lat = lon = None
    source = precision = detail = ''
    a = alt.get(ccn)
    if a and a[0] == 'PASDA':
        lat, lon, source, precision, detail = a[1], a[2], 'Pennsylvania Department of Health hospital list (PASDA, DOH Hospitals 202612)', \
            'publisher-supplied point; PASDA geocoding certainty ' + a[4], 'PASDA facility ID ' + a[3]
    elif a and a[0] == 'NJOGIS':
        lat, lon, source, precision, detail = a[1], a[2], 'NJ Office of GIS statewide address points', \
            f'NJOGIS address point, {a[4]}', a[3]
    else:
        c = census.get(ccn)
        if c and c[2] == 'Match':
            lon, lat = map(float, c[5].split(','))
            source, precision, detail = 'U.S. Census Bureau geocoder (Public_AR_Current)', \
                'address-range interpolation; approximate (' + c[3] + ' match)', c[4]
    miles = ''
    if lat is not None:
        x, y = t_pt.transform(lon, lat)
        miles = round(region.distance(Point(x, y)) / 1609.344, 1)
    rows.append({'ccn': ccn, 'name': p['FAC_NAME'].strip(), 'address': p['ST_ADR'].strip(), 'city': p['CITY_NAME'].strip(),
                 'state': p['STATE_CD'], 'zip': p['ZIP_CD'][:5], 'county_fips': fips, 'county': names[fips],
                 'subtype_code': p['PRVDR_CTGRY_SBTYP_CD'], 'control_code': p['GNRL_CNTL_TYPE_CD'],
                 'beds': p['BED_CNT'], 'lat': lat if lat is None else f'{lat:.6f}', 'lon': lon if lon is None else f'{lon:.6f}',
                 'position_source': source, 'position_precision': precision, 'position_detail': detail, 'miles_from_region': miles})
with open(out, 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator='\n')
    w.writeheader(); w.writerows(rows)
inside = [r for r in rows if r['miles_from_region'] != '' and float(r['miles_from_region']) <= 25]
print(len(rows), 'candidates;', len(inside), 'within 25 miles;', sum(1 for r in rows if r['lat'] is None), 'without a position')
