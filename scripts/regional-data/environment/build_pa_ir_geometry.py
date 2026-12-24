#!/usr/bin/env python3
"""Centre points, lengths and compact map shapes for the Pennsylvania 2026 integrated report layers.

Input: JSON Lines pages saved from the ArcGIS layers (one feature per line, outSR 4326), as written by
WORK/scripts/arcgis_fetch.py (the loader's own query with returnGeometry=true).
Usage: build_pa_ir_geometry.py STREAMS.jsonl LAKES.jsonl OUT_DIR
Writes (byte-for-byte repeatable):
  pa-integrated-report-centres.csv.gz  dataset,objectid,attains_id,lat,lon,length_miles,area_acres
  pa-stream-lines.json.gz              one entry per ATTAINS ID: delta-encoded line vertices (1e-5 degree units)
  pa-lake-shapes.json.gz               one entry per ATTAINS ID: delta-encoded rings
Standard library only.
"""
import csv, gzip, io, json, math, os, sys

def gz(path, data):
    with open(path, 'wb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0, compresslevel=9) as f:
        f.write(data)

def enc(coords):
    out, px, py = [], 0, 0
    for x, y in coords:
        ix, iy = round(x * 1e5), round(y * 1e5)
        out += [ix - px, iy - py]; px, py = ix, iy
    return out

def hav(a, b):
    r = 3958.7613
    p1, p2 = math.radians(a[1]), math.radians(b[1])
    dl = math.radians(b[0] - a[0]); dp = p2 - p1
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))

def line_mid(paths):
    """Point half way along the longest path measured along the line."""
    path = max(paths, key=lambda p: sum(hav(p[i], p[i + 1]) for i in range(len(p) - 1)) if len(p) > 1 else 0)
    segs = [hav(path[i], path[i + 1]) for i in range(len(path) - 1)]
    half, acc = sum(segs) / 2, 0
    for i, s in enumerate(segs):
        if acc + s >= half and s > 0:
            t = (half - acc) / s
            return path[i][0] + t * (path[i + 1][0] - path[i][0]), path[i][1] + t * (path[i + 1][1] - path[i][1])
        acc += s
    return path[0]

def ring_area(r):
    return sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2

def poly_centroid(rings):
    """Area centroid of the largest outer ring (ArcGIS outer rings run clockwise: negative signed area)."""
    outers = [r for r in rings if ring_area(r) < 0] or rings
    r = max(outers, key=lambda r: abs(ring_area(r)))
    a = ring_area(r)
    if a == 0:
        return r[0]
    cx = sum((r[i][0] + r[i + 1][0]) * (r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]) for i in range(len(r) - 1)) / (6 * a)
    cy = sum((r[i][1] + r[i + 1][1]) * (r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]) for i in range(len(r) - 1)) / (6 * a)
    return cx, cy

def inside(pt, r):
    x, y, c = pt[0], pt[1], False
    for i in range(len(r) - 1):
        (x1, y1), (x2, y2) = r[i], r[i + 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c

def main(streams, lakes, out):
    os.makedirs(out, exist_ok=True)
    rows, lines, shapes = [], {}, {}
    for line in open(streams):
        f = json.loads(line); a = f['attributes']
        paths = f['geometry']['paths']
        lon, lat = line_mid(paths)
        rows.append(['streams', a['OBJECTID'], a['ATTAINS_ID'], f'{lat:.5f}', f'{lon:.5f}', f"{a['LENGTH_MILES']:.4f}" if a['LENGTH_MILES'] is not None else '', ''])
        key = a['ATTAINS_ID']
        enc_paths = [enc(p) for p in paths]
        if key in lines and lines[key] != enc_paths:
            raise SystemExit(f'two different shapes under {key}')
        lines[key] = enc_paths
    for line in open(lakes):
        f = json.loads(line); a = f['attributes']
        rings = f['geometry']['rings']
        c = poly_centroid(rings)
        if not any(inside(c, r) for r in rings if ring_area(r) < 0):
            outer = max((r for r in rings if ring_area(r) < 0) or rings, key=lambda r: abs(ring_area(r)))
            c = outer[0]  # concave lake whose centroid falls on land: use a shore vertex
            xs = [p[0] for p in outer]; ys = [p[1] for p in outer]
            mid = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
            c = min(outer, key=lambda p: (p[0] - mid[0]) ** 2 + (p[1] - mid[1]) ** 2)
        rows.append(['lakes', a['OBJECTID'], a['ATTAINS_ID'], f'{c[1]:.5f}', f'{c[0]:.5f}', '', f"{a['AREA_ACRES']:.3f}" if a['AREA_ACRES'] is not None else ''])
        shapes[a['ATTAINS_ID']] = [enc(r) for r in rings]
    rows.sort(key=lambda r: (r[0], r[1]))
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n'); w.writerow(['dataset', 'objectid', 'attains_id', 'lat', 'lon', 'length_miles', 'area_acres']); w.writerows(rows)
    gz(os.path.join(out, 'pa-integrated-report-centres.csv.gz'), buf.getvalue().encode())
    meta = {'encoding': 'Each shape is a list of integer arrays [x0, y0, dx1, dy1, ...] in units of 1e-5 degrees, WGS84 longitude then latitude; add the running sums.'}
    gz(os.path.join(out, 'pa-stream-lines.json.gz'), json.dumps({**meta, 'segments': dict(sorted(lines.items()))}, separators=(',', ':')).encode())
    gz(os.path.join(out, 'pa-lake-shapes.json.gz'), json.dumps({**meta, 'lakes': dict(sorted(shapes.items()))}, separators=(',', ':')).encode())
    print(len(rows), 'rows;', len(lines), 'stream segments;', len(shapes), 'lakes')

if __name__ == '__main__':
    main(*sys.argv[1:4])
