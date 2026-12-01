#!/usr/bin/env python3
"""Fit latitude/longitude to the county map's units.

The outlines in src/ingest/public-directory-counties.ts are EPSG:5070 coordinates scaled to a view
box, but the scale and origin were not recorded. This fits them: it projects reviewed sites with
EPSG:5070 and searches for the scale and origin that put the most sites inside their own county's
outline. Usage: fit-county-map.py COMMONS.sqlite  (a local copy of the data commons database)
"""
import math, re, sqlite3, sys

A, E2 = 6378137.0, 0.00669438002290
E = math.sqrt(E2)
def q(p):
    s = math.sin(p)
    return (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * math.log((1 - E * s) / (1 + E * s)))
def m(p):
    return math.cos(p) / math.sqrt(1 - E2 * math.sin(p) ** 2)
P1, P2, P0, L0 = (math.radians(v) for v in (29.5, 45.5, 23.0, -96.0))
N = (m(P1) ** 2 - m(P2) ** 2) / (q(P2) - q(P1))
C = m(P1) ** 2 + N * q(P1)
R0 = A * math.sqrt(C - N * q(P0)) / N
def albers(lat, lon):
    rho = A * math.sqrt(C - N * q(math.radians(lat))) / N
    theta = N * (math.radians(lon) - L0)
    return rho * math.sin(theta), R0 - rho * math.cos(theta)

source = open("src/ingest/public-directory-counties.ts", encoding="utf-8").read()
counties = {}
for fips, path in re.findall(r'"(\d{5})": \{ path: "([^"]+)"', source):
    rings = [[tuple(map(float, pair.split(","))) for pair in re.findall(r"[-\d.]+,[-\d.]+", ring)] for ring in path.split("M") if ring]
    counties[fips] = rings
def inside(rings, x, y):
    hit = False
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                hit = not hit
    return hit

db = sqlite3.connect(sys.argv[1])
sites = [(fips, *albers(lat, lon)) for fips, lat, lon in db.execute(
    "SELECT county_fips,lat,lon FROM places WHERE lat IS NOT NULL AND lon IS NOT NULL ORDER BY dataset_id,id LIMIT 6000") if fips in counties]
by_county = {}
for f, x, y in sites:
    by_county.setdefault(f, []).append((x, y))
def score(scale, x0, y0):
    # The mean share inside, county by county, so a county with many sites does not decide the fit.
    return sum(sum(inside(counties[f], (x - x0) * scale, (y0 - y) * scale) for x, y in points) / len(points) for f, points in by_county.items()) / len(by_county)
def centre(points):
    return sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)
# For each candidate scale, place the origin so the sites' centre in each county meets the middle
# of that county's outline, then keep the scale and origin that put the most sites in their county.
shape = {f: centre([p for ring in rings for p in ring]) for f, rings in counties.items()}
found = {f: centre([(x, y) for g, x, y in sites if g == f]) for f in counties if any(g == f for g, _, _ in sites)}
best = (-1, 0.0, 0.0, 0.0)
for step in range(1500, 5001, 10):
    scale = step / 1e6
    x0 = sum(found[f][0] - shape[f][0] / scale for f in found) / len(found)
    y0 = sum(found[f][1] + shape[f][1] / scale for f in found) / len(found)
    best = max(best, (score(scale, x0, y0), scale, x0, y0))
got, scale, x0, y0 = best
for span, rel in ((3000, .004), (800, .001), (200, .00025), (50, .00006)):
    improved = True
    while improved:
        improved = False
        for ds, dx, dy in ((rel, 0, 0), (-rel, 0, 0), (0, span, 0), (0, -span, 0), (0, 0, span), (0, 0, -span)):
            trial = (scale * (1 + ds), x0 + dx, y0 + dy)
            now = score(*trial)
            if now > got:
                got, (scale, x0, y0), improved = now, trial, True
print(f"sites {len(sites)} in {len(by_county)} counties; mean share inside their county {got:.1%}")
print(f"scale: {scale:.7f}, x: {x0:.0f}, y: {y0:.0f}")
