#!/usr/bin/env python3
"""Builds census-tract-lookup.csv.gz (reviewed table) and ../census/census-tract-lookup-wide.csv.gz.

Every 2020 Census tract of the nine counties is tied to the town (county subdivision) or towns it lies in, with the
share of its 2020 Census population and of its land area in each, from the Census Bureau's 2020 block assignment files and
2020 redistricting (PL 94-171) block counts. For Philadelphia tracts the City Planning District and neighborhood come from
the City's public boundary layers (census/census-philadelphia-tract-areas.csv, made by census_philadelphia_tract_areas.py).
Flags: special-use tracts (numbered 98xx), tracts without residents and tracts with fewer than 50 residents, where residents are
the civilian noninstitutionalized population of the ACS health-insurance table (B27010 line 1), as the issue asks.

Usage: census-tract-lookup.py RAW_DIR [OUT.csv.gz [WIDE_OUT.csv.gz]]   Standard library only.
"""
import collections, csv, gzip, io, json, os, sys, zipfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import census_acs_lib as L

raw = os.path.abspath(sys.argv[1])
out = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(HERE, 'census-tract-lookup.csv.gz')
wide_out = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else os.path.join(HERE, '..', 'census', 'census-tract-lookup-wide.csv.gz')
areas_path = os.path.join(HERE, '..', 'census', 'census-philadelphia-tract-areas.csv')
ST = {'42': ('PA', 'pa', 'PA'), '34': ('NJ', 'nj', 'NJ')}
STATE_ABBR = {'42': 'PA', '34': 'NJ'}

# ---- town names for the 351 county subdivisions (from the Census frame)
geos = L.tb_geos(raw)
towns = {v[1]: v[2] for v in geos.values() if v[0] == 'municipality'}          # 10-digit GEOID -> "Name, County"
tracts = {v[1]: v[3] for v in geos.values() if v[0] == 'tract'}                  # tract geoid -> county fips

# ---- block -> town assignment and 2020 block counts
outside = []


def gaz_name(geoid):
    """Name from the Census 2020 Gazetteer, for the one subdivision (Pine Valley borough) the ACS frame omits."""
    with open(os.path.join(raw, 'geo', f'2020_gaz_cousubs_{geoid[:2]}.txt'), encoding='latin-1') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if p[1] == geoid:
                return f'{p[3].strip()}, {L.COUNTIES[geoid[:5]]} County'
    raise SystemExit(f'no name for {geoid}')


agg = collections.defaultdict(lambda: [0, 0])            # (tract, town) -> [population, land area]
tot = collections.defaultdict(lambda: [0, 0])            # tract -> [population, land area]
for fips, (_, lower, upper) in ST.items():
    z = zipfile.ZipFile(os.path.join(raw, 'geo', f'BlockAssign_ST{fips}_{upper}.zip'))
    cousub = {}
    for line in io.TextIOWrapper(z.open(f'BlockAssign_ST{fips}_{upper}_MCD.txt'), encoding='latin-1'):
        b, c, s = line.rstrip('\n').split('|')
        if b != 'BLOCKID':
            cousub[b] = fips + c + s
    pl = zipfile.ZipFile(os.path.join(raw, 'geo', f'{lower}2020.pl.zip'))
    for line in io.TextIOWrapper(pl.open(f'{lower}geo2020.pl'), encoding='latin-1'):
        p = line.split('|')
        if p[2] != '750' or p[4] != '00':
            continue
        block = p[8].split('US')[1]
        tract = block[:11]
        if tract not in tracts:
            continue
        pop, land = int(p[-7]), int(p[-13])
        tot[tract][0] += pop; tot[tract][1] += land
        town = cousub.get(block)
        if town and town not in towns:
            outside.append((block, town, pop, land))               # a subdivision the ACS frame does not list
            towns[town] = gaz_name(town)
        if town:
            agg[(tract, town)][0] += pop; agg[(tract, town)][1] += land

print('blocks in a subdivision the ACS frame does not list:', outside)
# ---- ACS values for each tract
def acs(table):
    return {k[9:]: v for k, v in L.read_tb(raw, 'tb5', '2020-2024', table).items() if k.startswith('1400000US')}
residents, totalpop, households = acs('B27010'), acs('B01001'), acs('B08201')

# ---- Philadelphia districts and neighborhoods
phl = collections.defaultdict(lambda: {'planning-district': [], 'neighborhood': []})
with open(areas_path, newline='', encoding='utf-8') as f:
    for r in csv.DictReader(f):
        phl[r['tract_geoid']][r['kind']].append((float(r['area_share_of_tract']), r['name']))

wide, rows = [], []
cn = L.COUNTIES
for tract in sorted(tracts):
    county = tracts[tract]
    num = tract[5:9].lstrip('0') or '0'
    tname = f"Census tract {num}{('.' + tract[9:]) if tract[9:] != '00' else ''}"
    mine = []
    for (t, town), (pop, land) in agg.items():
        if t == tract:
            mine.append((pop, land, town))
    tp, tl = tot[tract]
    mine.sort(key=lambda x: (-x[0], -x[1], x[2]))
    shares = [(town, towns[town].split(',')[0], (pop / tp if tp else None), (land / tl if tl else None)) for pop, land, town in mine]
    est = lambda d: d[tract][1][0]
    res_n, tpop, hh = est(residents), est(totalpop), est(households)
    special = tract[5:7] == '98'
    primary = shares[0] if shares else None
    district = sorted(phl[tract]['planning-district'], reverse=True)
    hood = sorted(phl[tract]['neighborhood'], reverse=True)
    if county == '42101':
        place = (hood[0][1] if hood else '') + (f" ({district[0][1]} planning district)" if district else '')
    else:
        place = primary[1] + (f' and {len(shares) - 1} other town{"s" if len(shares) > 2 else ""}' if len(shares) > 1 else '') if primary else ''
    display = f"{tname}, {place + ', ' if place else ''}{cn[county]} County, {STATE_ABBR[tract[:2]]}"
    wide.append({
        'tract_geoid': tract, 'county_fips': county, 'county': cn[county], 'state': STATE_ABBR[tract[:2]], 'tract_name': tname,
        'display_name': display,
        'town_geoid': primary[0] if primary else '', 'town_name': primary[1] if primary else '',
        'town_share_of_population': round(primary[2], 4) if primary and primary[2] is not None else '',
        'town_share_of_land_area': round(primary[3], 4) if primary and primary[3] is not None else '',
        'towns_in_tract': len(shares),
        'all_towns': json.dumps([[s[0], s[1], None if s[2] is None else round(s[2], 4), None if s[3] is None else round(s[3], 4)] for s in shares]),
        'planning_district': district[0][1] if district else '', 'planning_district_share_of_tract': district[0][0] if district else '',
        'neighborhood': hood[0][1] if hood else '', 'neighborhood_share_of_tract': hood[0][0] if hood else '',
        'all_neighborhoods': json.dumps([[n, s] for s, n in hood if s >= 0.1]) if hood else '',
        'population_2020_census': tp, 'residents_acs_civilian_noninstitutionalized': res_n, 'total_population_acs': tpop, 'households_acs': hh,
        'special_use_98xx': int(special), 'no_residents': int(res_n == 0), 'fewer_than_50_residents': int(res_n < 50)})

    base = ['tract', tract, '', county]
    def add(measure, label, unit, value, other='', period='2020'):
        rows.append(base[:2] + [tname, county, measure, label, unit, L.TOPIC, period, '', '', '', other, L.fmt(value), '', '', 'reported'])
    add('tract-population-2020-census', 'Population counted in the 2020 Census (all residents, including group quarters)', 'people', tp)
    add('tract-special-use-98xx', 'Special-use tract (parks, airports, prisons, industry): tract number begins 98', 'flag: 1 = yes, 0 = no', int(special), period='2020-2024')
    add('tract-no-residents', 'Tract with no residents in the ACS civilian noninstitutionalized count (insurance table, B27010 line 1)', 'flag: 1 = yes, 0 = no', int(res_n == 0), period='2020-2024')
    add('tract-fewer-than-50-residents', 'Tract with fewer than 50 residents in the ACS civilian noninstitutionalized count; leave out of rankings', 'flag: 1 = yes, 0 = no', int(res_n < 50), period='2020-2024')
    for town, tname_, ps, ls in shares:
        nm = tname_
        if ps is not None:
            add('tract-population-share-in-town', "Share of the tract's 2020 Census population living in this town (calculated from 2020 Census blocks)", "percent of the tract's 2020 population", round(100 * ps, 2), other=nm)
        if ls is not None:
            add('tract-land-area-share-in-town', "Share of the tract's land area lying in this town (calculated from 2020 Census blocks)", "percent of the tract's land area", round(100 * ls, 2), other=nm)
    for sh, nm in district:
        add('tract-area-share-in-planning-district', "Share of the tract's area inside this City Planning District (calculated from City and Census boundary files)", "percent of the tract's area", round(100 * sh, 2), other=nm)
    for sh, nm in hood:
        add('tract-area-share-in-neighborhood', "Share of the tract's area inside this named neighborhood (calculated from City and Census boundary files)", "percent of the tract's area", round(100 * sh, 2), other=nm)

# one display name per tract: check
names = [w['display_name'] for w in wide]
assert len(set(names)) == len(names) == len(tracts), 'display names not unique'
for r in rows:   # tract rows carry the county, geo_name stays empty so the loader keeps its own tract name
    r[2] = ''
L.write_table(out, rows)
os.makedirs(os.path.dirname(wide_out), exist_ok=True)
buf = io.StringIO(newline='')
w = csv.DictWriter(buf, fieldnames=list(wide[0]), lineterminator='\n')
w.writeheader(); w.writerows(wide)
with open(wide_out, 'wb') as fo, gzip.GzipFile(filename='', mode='wb', fileobj=fo, mtime=0, compresslevel=9) as gz:
    gz.write(buf.getvalue().encode('utf-8'))
print(len(wide), 'tracts;', len(rows), 'rows;', sum(1 for x in wide if x['special_use_98xx']), 'special-use;', sum(x['no_residents'] for x in wide), 'no residents')
