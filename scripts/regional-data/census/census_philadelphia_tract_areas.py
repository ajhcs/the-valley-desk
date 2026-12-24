#!/usr/bin/env python3
"""One-off spatial join (needs shapely, pyshp, pyproj; the result is committed so the lookup builder needs only the standard library).

For every 2020 Census tract in Philadelphia County, the share of its land area inside each City Planning District and
each named neighborhood, from the City of Philadelphia's public boundary layers and the Census Bureau's TIGER/Line 2020 tracts.
Usage: census_philadelphia_tract_areas.py RAW_DIR OUT.csv
Columns: tract_geoid, kind (planning-district|neighborhood), name, area_share_of_tract (0-1, of the tract's land inside any such polygon)
"""
import csv, io, json, os, sys, zipfile
import shapefile, pyproj
from shapely.geometry import shape
from shapely.ops import transform

raw, out = sys.argv[1:3]
proj = pyproj.Transformer.from_crs(4326, 2272, always_xy=True).transform   # PA South, US survey feet
tr_proj = None


def layer(path, field):
    d = json.load(open(path))
    return [(f['properties'][field], transform(proj, shape(f['geometry']).buffer(0))) for f in d['features']]


districts = layer(os.path.join(raw, 'geo/philadelphia-planning-districts.geojson'), 'dist_name')
hoods = layer(os.path.join(raw, 'geo/philadelphia-neighborhoods.geojson'), 'LISTNAME')

z = zipfile.ZipFile(os.path.join(raw, 'geo/tl_2020_42_tract.zip'))
mem = {n.rsplit('.', 1)[1]: io.BytesIO(z.read(n)) for n in z.namelist() if n.startswith('tl_2020_42_tract.')}
sf = shapefile.Reader(shp=mem['shp'], dbf=mem['dbf'], shx=mem['shx'])
t_proj = pyproj.Transformer.from_crs(4269, 2272, always_xy=True).transform
rows = []
for rec, shp in zip(sf.records(), sf.shapes()):
    d = rec.as_dict()
    if d['STATEFP'] + d['COUNTYFP'] != '42101':
        continue
    geom = transform(t_proj, shape(shp.__geo_interface__).buffer(0))
    land = geom.area
    for kind, polys in (('planning-district', districts), ('neighborhood', hoods)):
        for name, poly in polys:
            if geom.intersects(poly):
                a = geom.intersection(poly).area
                if a / land >= 0.005:
                    rows.append([d['GEOID'], kind, name.strip(), round(a / land, 4)])
rows.sort()
with open(out, 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f, lineterminator='\n')
    w.writerow(['tract_geoid', 'kind', 'name', 'area_share_of_tract'])
    w.writerows(rows)
print(len({r[0] for r in rows}), 'tracts,', len(rows), 'rows')
