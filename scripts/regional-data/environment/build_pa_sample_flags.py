#!/usr/bin/env python3
"""Date and position marks for Pennsylvania DEP water samples (D174, D187).

Usage: build_pa_sample_flags.py SAMPLES.jsonl COUNTY_SHAPEFILE.shp OUT.csv.gz [RECORDS.csv.gz]
RECORDS holds a short digest of each sample's record number (records_reason in the mapping). Leave it out to keep the reviewed file
and compare the samples with it. Give it only after checking that changed numbers are the same samples.
Needs pyshp, shapely and pyproj (a one-off review script, not part of the nightly loader).
One row per SAMPLE_SID (lowest OBJECTID kept, as the mapping says). sample_sid is the ID we publish: the state's
without the collector's login (private_key_part in the mapping), so no name is written here.
  date         year-month-day from COLLECTION_DATE (the publisher writes MM/DD/YYYY for some rows and YYYYMMDD for others)
  date_status  ok | year only (January 1 stands in for an unknown day) | impossible (source year 0125)
  position_status  ok | position does not match county (the point is more than one mile outside the filed county)
  position_county  the county outline that holds the point, or 'outside the nine counties' / other state
"""
import csv, gzip, io, json, re, sys
from pathlib import Path
import shapefile
from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'ops'))
from regional_commons import pair_evidence, published_ids

MAPPING = json.loads((ROOT / 'scripts/regional-data/commons/pa-water-quality-samples.json').read_text())
NAMES = {'42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia',
         '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer'}
MILE = 1609.344

def iso(d):
    d = (d or '').strip()
    if '/' in d:
        m, dd, y = d.split('/')
        return f'{int(y):04d}-{int(m):02d}-{int(dd):02d}'
    if len(d) == 8 and d.isdigit():
        return f'{d[:4]}-{d[4:6]}-{d[6:]}'
    return ''

def write(out, header, rows):
    buf = io.StringIO(); w = csv.writer(buf, lineterminator='\n')
    w.writerow(header); w.writerows(rows)
    with open(out, 'wb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0, compresslevel=9) as z:
        z.write(buf.getvalue().encode())


def main(samples, shp, out, records=None):
    tr = Transformer.from_crs(4326, 5070, always_xy=True)
    outlines = {}
    for sr in shapefile.Reader(shp).shapeRecords():
        g = sr.record['GEOID']
        if g[:2] in ('42', '34'):
            outlines[g] = transform(tr.transform, shape(sr.shape.__geo_interface__))
    by_name = {v: k for k, v in NAMES.items()}
    best = {}
    for line in open(samples):
        f = json.loads(line); a = f['attributes']
        if a['SAMPLE_SID'] not in best or a['OBJECTID'] < best[a['SAMPLE_SID']]['attributes']['OBJECTID']:
            best[a['SAMPLE_SID']] = f
    rows, published = [], published_ids(MAPPING, [f['attributes'] for f in best.values()], check_records=not records)
    for sid, f in sorted(best.items(), key=lambda item: published[item[0]]):
        a = f['attributes']; d = iso(a['COLLECTION_DATE'])
        status = 'impossible' if d.startswith('0') else ('year only' if d[5:] == '01-01' else 'ok')
        g = f.get('geometry') or {}
        pos, county, miles = '', '', ''
        if 'x' in g:
            p = Point(*tr.transform(g['x'], g['y']))
            dist = outlines[by_name[a['COUNTY_NAME']]].distance(p)
            hits = [c for c, pg in outlines.items() if pg.contains(p)]
            county = NAMES.get(hits[0], 'another county' if hits else 'outside Pennsylvania and New Jersey') if hits else 'outside Pennsylvania and New Jersey'
            if hits and hits[0] not in NAMES:
                county = 'another ' + ('Pennsylvania' if hits[0][:2] == '42' else 'New Jersey') + ' county'
            if dist > MILE:
                pos = 'position does not match county'; miles = f'{dist / MILE:.1f}'
            else:
                pos = 'ok'
        rows.append([published[sid], a['OBJECTID'], a['COUNTY_NAME'], d, status, pos, county, miles])
    write(out, ['sample_sid', 'objectid', 'county_filed', 'date', 'date_status', 'position_status', 'position_county', 'miles_outside_filed_county'], rows)
    if records:
        write(records, ['sample_sid', 'record_check'], sorted(
            (published[sid], '' if re.search('-[0-9]{5,7}$', published[sid]) else pair_evidence(published[sid].split('~')[0], f['attributes']['COLLECTION_ID'])[:8]) for sid, f in best.items()))
    print(len(rows), 'samples')

if __name__ == '__main__':
    main(*sys.argv[1:5])
