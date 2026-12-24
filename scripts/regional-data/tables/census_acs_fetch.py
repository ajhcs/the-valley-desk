#!/usr/bin/env python3
"""Fetch the American Community Survey rows the Valley Desk tables need, from Census Bureau bulk files.

Usage: census_acs_fetch.py RAW_DIR [step ...]   (steps: geo, tb5, tb1, seq5, seq1, geo2020, all)

No API key is used. Every file is a public bulk file on www2.census.gov.
 - 2020-2024 five-year and 2021-2024 one-year: the table-based summary files (one national file per table);
   the nine counties, their tracts and towns, the two states and the nation are kept, the rest dropped.
 - 2015-2019 five-year and 2019 one-year: the sequence-based summary files for Pennsylvania and New Jersey.
RAW_DIR/manifest.jsonl records URL, retrieval time, size and SHA-256 of everything downloaded.
Standard library only.
"""
import csv, gzip, hashlib, io, json, os, re, sys, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor

UA = 'valley-desk-research/1.0'
BASE = 'https://www2.census.gov/programs-surveys/acs/summary_file'
COUNTIES = ['42017', '42029', '42045', '42091', '42101', '34005', '34007', '34015', '34021']
STATES = {'42': 'pa', '34': 'nj'}
STATE_DIR = {'42': 'Pennsylvania', '34': 'NewJersey', 'us': 'UnitedStates'}

# table id -> topic file slug (the six that were already loaded keep their dataset)
SIX = ['B17001', 'B27010', 'B18101', 'B08301', 'B25070', 'B08201']
NEW_5YR = ['B01001', 'B01002', 'B19001', 'B19013', 'B19301', 'B02001', 'B03002', 'C16001', 'B14001', 'B14006']
RACE = [f'B17001{x}' for x in 'ABCDEFGHI'] + [f'B18101{x}' for x in 'ABCDEFGHI']
TB5_TABLES = SIX + NEW_5YR + RACE
TB1_TABLES = SIX
TB1_YEARS = [2021, 2022, 2023, 2024]
LOG = None


def manifest(raw, entry):
    entry['retrieved'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    with open(os.path.join(raw, 'manifest.jsonl'), 'a') as f:
        f.write(json.dumps(entry, sort_keys=True) + '\n')


def opener(url, retries=5):
    for attempt in range(retries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=120)
        except Exception as e:  # back off on 429/503 and network errors
            if attempt == retries - 1:
                raise
            time.sleep(5 * 2 ** attempt)


def download(raw, url, dest):
    """Save a whole file (small ones) with its hash."""
    if os.path.exists(dest):
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    h, size = hashlib.sha256(), 0
    with opener(url) as r, open(dest + '.part', 'wb') as out:
        for chunk in iter(lambda: r.read(1 << 20), b''):
            h.update(chunk); size += len(chunk); out.write(chunk)
    os.replace(dest + '.part', dest)
    manifest(raw, {'url': url, 'file': os.path.relpath(dest, raw), 'bytes': size, 'sha256': h.hexdigest(), 'kept': 'whole file'})


def wanted_geo_ids(raw):
    """GEO_IDs of the region in the 2020-2024 table-based frame."""
    path = os.path.join(raw, 'Geos20245YR.txt')
    ids = {'0100000US', '0400000US42', '0400000US34'}
    with open(path, encoding='latin-1', newline='') as f:
        for r in csv.DictReader(f, delimiter='|'):
            if r['COMPONENT'] == '00' and r['SUMLEVEL'] in ('050', '060', '140') and r['STATE'] + r['COUNTY'] in COUNTIES:
                ids.add(r['GEO_ID'])
    return ids


def stream_filter(raw, url, dest, keep):
    """Stream a national table file, keeping only rows whose GEO_ID is in `keep`."""
    if os.path.exists(dest):
        return 0
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    h, size, kept = hashlib.sha256(), 0, 0
    with opener(url) as r, gzip.GzipFile(dest + '.part', 'wb', mtime=0) as out:
        buf = b''
        header = True
        for chunk in iter(lambda: r.read(1 << 22), b''):
            h.update(chunk); size += len(chunk)
            buf += chunk
            lines = buf.split(b'\n')
            buf = lines.pop()
            for line in lines:
                if header or line.split(b'|', 1)[0].decode('latin-1') in keep:
                    out.write(line + b'\n'); kept += (not header); header = False
        if buf and buf.split(b'|', 1)[0].decode('latin-1') in keep:
            out.write(buf + b'\n'); kept += 1
    os.replace(dest + '.part', dest)
    manifest(raw, {'url': url, 'file': os.path.relpath(dest, raw), 'bytes': size, 'sha256': h.hexdigest(),
                   'kept': f'{kept} regional rows of the national file (file itself not kept)'})
    return kept


def tb_jobs(raw, keep):
    jobs = []
    for t in TB5_TABLES:
        jobs.append((f'{BASE}/2024/table-based-SF/data/5YRData/acsdt5y2024-{t.lower()}.dat', f'{raw}/tb5/2020-2024/{t}.tsv.gz'))
    for y in TB1_YEARS:
        for t in TB1_TABLES:
            jobs.append((f'{BASE}/{y}/table-based-SF/data/1YRData/acsdt1y{y}-{t.lower()}.dat', f'{raw}/tb1/{y}/{t}.tsv.gz'))
    return jobs


def seq_lookup(raw, span):
    """table -> (sequence, start position, number of cells) from the 2019 sequence/table lookup."""
    path = os.path.join(raw, 's2019', f'ACS_{span}yr_Seq_Table_Number_Lookup.txt')
    out = {}
    with open(path, encoding='latin-1', newline='') as f:
        for r in csv.DictReader(f):
            if r['Start Position']:
                out[r['Table ID']] = (r['Sequence Number'], int(r['Start Position']), int(r['Total Cells in Table'].split()[0]))
    return out


def seq_jobs(raw):
    jobs = []
    for span, ys, tables in (('5', '2019', SIX), ('1', '2019', SIX)):
        look = seq_lookup(raw, span)
        seqs = sorted({look[t][0] for t in tables})
        for fips, st in {**STATES, 'us': 'us'}.items():
            sd = STATE_DIR[fips]
            if span == '5':
                dirs = ['All_Geographies_Not_Tracts_Block_Groups'] if st == 'us' else ['Tracts_Block_Groups_Only', 'All_Geographies_Not_Tracts_Block_Groups']
                parent = f'{BASE}/2019/data/5_year_seq_by_state/{sd}'
            else:
                dirs = ['']
                parent = f'{BASE}/2019/data/1_year_seq_by_state/{sd}'
            for d in dirs:
                u = f'{parent}/{d}'.rstrip('/')
                jobs.append((f'{u}/g2019{span}{st}.csv', f'{raw}/s2019/{span}yr/{st}/{d or "all"}/g2019{span}{st}.csv'))
                for s in seqs:
                    jobs.append((f'{u}/2019{span}{st}{s}000.zip', f'{raw}/s2019/{span}yr/{st}/{d or "all"}/2019{span}{st}{s}000.zip'))
    return jobs


GEO2020 = [
    ('https://www2.census.gov/geo/docs/maps-data/data/baf2020/BlockAssign_ST42_PA.zip', 'geo/BlockAssign_ST42_PA.zip'),
    ('https://www2.census.gov/geo/docs/maps-data/data/baf2020/BlockAssign_ST34_NJ.zip', 'geo/BlockAssign_ST34_NJ.zip'),
    ('https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171/Pennsylvania/pa2020.pl.zip', 'geo/pa2020.pl.zip'),
    ('https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171/New_Jersey/nj2020.pl.zip', 'geo/nj2020.pl.zip'),
    ('https://www2.census.gov/geo/tiger/TIGER2020/TRACT/tl_2020_42_tract.zip', 'geo/tl_2020_42_tract.zip'),
    ('https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_gaz_cousubs_42.txt', 'geo/2020_gaz_cousubs_42.txt'),
    ('https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_gaz_cousubs_34.txt', 'geo/2020_gaz_cousubs_34.txt'),
]
# The City of Philadelphia's public boundary layers (ArcGIS Online, no key), as GeoJSON in WGS84.
PHILA = 'https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/{}/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=2000'
GEO2020 += [(PHILA.format('Planning_Districts'), 'geo/philadelphia-planning-districts.geojson'),
            (PHILA.format('neighborhoods'), 'geo/philadelphia-neighborhoods.geojson')]


def main():
    raw = os.path.abspath(sys.argv[1])
    steps = set(sys.argv[2:]) or {'all'}
    os.makedirs(raw, exist_ok=True)
    if steps & {'geo', 'all'}:
        for f in ('Geos20245YR.txt', 'ACS20245YR_Table_Shells.txt', 'Geos20241YR.txt', 'ACS20241YR_Table_Shells.txt'):
            download(raw, f'{BASE}/2024/table-based-SF/documentation/{f}', f'{raw}/{f}')
        for span in '15':
            download(raw, f'{BASE}/2019/documentation/user_tools/ACS_{span}yr_Seq_Table_Number_Lookup.txt', f'{raw}/s2019/ACS_{span}yr_Seq_Table_Number_Lookup.txt')
    if steps & {'geo2020', 'all'}:
        for u, d in GEO2020:
            download(raw, u, f'{raw}/{d}')
    if steps & {'tb5', 'tb1', 'all'}:
        keep = wanted_geo_ids(raw)
        jobs = [j for j in tb_jobs(raw, keep) if ('tb5' in j[1] and steps & {'tb5', 'all'}) or ('tb1' in j[1] and steps & {'tb1', 'all'})]
        with ThreadPoolExecutor(4) as ex:
            for (u, d), k in zip(jobs, ex.map(lambda j: stream_filter(raw, j[0], j[1], keep), jobs)):
                print(os.path.basename(d), k, flush=True)
    if steps & {'seq5', 'seq1', 'all'}:
        jobs = [j for j in seq_jobs(raw) if (f'/5yr/' in j[1] and steps & {'seq5', 'all'}) or (f'/1yr/' in j[1] and steps & {'seq1', 'all'})]
        with ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda j: download(raw, j[0], j[1]), jobs))
        print('seq files', len(jobs))


if __name__ == '__main__':
    main()
