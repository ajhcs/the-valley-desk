"""Project OSHA 300A hospital establishment summaries from the pinned public releases.

Run with a workspace cache directory. --geography-output writes a new review copy
of the address crosswalk from Census batch matches, CMS, and Census ZCTAs.
The default uses the reviewed county assignments in this directory.
"""

import argparse
from collections import defaultdict
from contextlib import ExitStack
import csv
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

HERE = Path(__file__).resolve().parent
RELEASES = json.loads((HERE / 'releases.json').read_text())
COUNTIES = {
    ('PA', 'BUCKS'): '42017', ('PA', 'CHESTER'): '42029', ('PA', 'DELAWARE'): '42045',
    ('PA', 'MONTGOMERY'): '42091', ('PA', 'PHILADELPHIA'): '42101',
    ('NJ', 'BURLINGTON'): '34005', ('NJ', 'CAMDEN'): '34007',
    ('NJ', 'GLOUCESTER'): '34015', ('NJ', 'MERCER'): '34021',
}
NAICS = {'622110', '622210', '622310'}
MEASURES = {
    'annual_average_employees': 'annual_average_employees', 'total_hours_worked': 'total_hours_worked',
    'total_deaths': 'work_related_deaths', 'total_dafw_cases': 'days_away_from_work_cases',
    'total_djtr_cases': 'job_transfer_or_restriction_cases', 'total_other_cases': 'other_recordable_cases',
    'total_dafw_days': 'days_away_from_work', 'total_djtr_days': 'days_of_job_transfer_or_restriction',
    'total_injuries': 'injuries', 'total_skin_disorders': 'skin_disorders',
    'total_respiratory_conditions': 'respiratory_conditions', 'total_poisonings': 'poisonings',
    'total_hearing_loss': 'hearing_loss', 'total_other_illnesses': 'other_illnesses',
}
LOCATION = ('street_address', 'city', 'state', 'zip_code')
GEOCODER = 'https://geocoding.geo.census.gov/geocoder/geographies/addressbatch'
CENSUS_VINTAGES = [('current', 'Public_AR_Current', 'Current_Current'),
                   ('2020', 'Public_AR_Census2020', 'Census2020_Census2020')]


def cached_file(cache, name):
    source = RELEASES[name]
    path = cache / (name + Path(source['url']).suffix)
    if not path.exists():
        request = Request(source['url'], headers={'User-Agent': 'valley-desk-research/1.0'})
        try:
            stream = urlopen(request, timeout=120)
        except HTTPError as exc:
            if exc.code == 403:
                raise ValueError(f'Publisher declined the request. Save the linked release to {path}: {source["url"]}') from exc
            raise
        with stream, NamedTemporaryFile(dir=cache, delete=False) as out:
            candidate = Path(out.name)
            try:
                digest = hashlib.sha256()
                while chunk := stream.read(1024 * 1024):
                    digest.update(chunk)
                    out.write(chunk)
                if digest.hexdigest() != source['sha256']:
                    raise ValueError(f'Publisher release differs from the reviewed bytes: {name}')
                out.flush()
                candidate.replace(path)
            finally:
                candidate.unlink(missing_ok=True)
    with path.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != source['sha256']:
            raise ValueError(f'Publisher release differs from the reviewed bytes: {name}')
    return path


def number(value):
    if value.strip() == '':
        return None
    d = Decimal(value)
    if d != d.to_integral_value() or d < 0:
        raise ValueError(f'Invalid OSHA integer field: {value!r}')
    return int(d)


def hospital_filings(cache):
    result = []
    for year in sorted(k for k in RELEASES if k.isdigit()):
        path = cached_file(cache, year)
        with ExitStack() as context:
            if path.suffix == '.zip':
                z = context.enter_context(zipfile.ZipFile(path))
                members = [n for n in z.namelist() if n.lower().endswith('.csv') and not n.startswith('__MACOSX/')]
                member, = members
                raw = context.enter_context(z.open(member))
            else:
                raw = context.enter_context(path.open('rb'))
            # Older CSVs include legacy encoded bytes in unrelated national rows.
            reader = csv.reader(context.enter_context(io.TextIOWrapper(raw, encoding='utf-8-sig', errors='surrogateescape', newline='')))
            header = [k.strip().lower() for k in next(reader)]
            state, naics = header.index('state'), header.index('naics_code')
            for row in reader:
                if not row or row[state].strip().upper() not in {'PA', 'NJ'}:
                    continue
                if row[naics].strip().removesuffix('.00') not in NAICS:
                    continue
                filing = dict(zip(header, row, strict=True))
                if number(filing['year_filing_for']) != int(year):
                    raise ValueError(f'Unexpected reporting year in {path}')
                result.append((year, filing))
    return result


def address(row):
    street, city, state, postal = (' '.join(row[k].upper().split()) for k in LOCATION)
    if postal.isdigit():
        postal = postal.zfill(5)[:5]
    return street, city, state, postal


def batch_id(addr):
    return hashlib.sha256(json.dumps(addr, ensure_ascii=True, separators=(',', ':')).encode()).hexdigest()[:20]


def street_key(s):
    expand = {'ONE': '1', 'STREET': 'ST', 'AVENUE': 'AVE', 'BOULEVARD': 'BLVD', 'ROAD': 'RD',
              'DRIVE': 'DR', 'PLACE': 'PL', 'EAST': 'E', 'WEST': 'W', 'NORTH': 'N', 'SOUTH': 'S'}
    words = re.findall(r'[A-Z0-9]+', re.split(r',|\bSUITE\b|\bSTE\b|\(', s.upper())[0])
    return tuple(expand.get(w, w) for w in words)


def prepare_geography(cache, filings, output):
    # An update to the Current benchmark may legitimately differ. Review the
    # resulting county decisions and source locators before updating the snapshot.
    import requests
    addresses = sorted({address(r) for _, r in filings})
    body = io.StringIO()
    csv.writer(body).writerows([[batch_id(a), *a] for a in addresses])
    matches = defaultdict(list)
    localities = defaultdict(set)
    for label, benchmark, vintage in CENSUS_VINTAGES:
        path = cache / f'geocoder-{label}.csv'
        if not path.exists():
            r = requests.post(GEOCODER, files={'addressFile': ('addresses.csv', body.getvalue(), 'text/csv')},
                              data={'benchmark': benchmark, 'vintage': vintage}, timeout=180)
            r.raise_for_status()
            path.write_bytes(r.content)
        with path.open(newline='') as f:
            rows = list(csv.reader(f))
        if {r[0] for r in rows} != {batch_id(a) for a in addresses} or len(rows) != len(addresses):
            raise ValueError(f'Census response differs from the requested address list: {path}')
        for r in rows:
            if r[2] == 'Match' and len(r) >= 10:
                matches[r[0]].append((r, vintage))
                parts = [p.strip() for p in r[4].rsplit(',', 3)]
                if len(parts) == 4 and r[3] == 'Exact':
                    localities[tuple(parts[1:])].add(r[8] + r[9])

    cms = defaultdict(set)
    with cached_file(cache, 'cms-hospitals').open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            st = row['State']
            city = row['City/Town'].strip().upper()
            county = COUNTIES.get((st, row['County/Parish'].strip().upper()))
            if st in {'PA', 'NJ'}:
                cms[street_key(row['Address']), city, st].add((county, row['Facility ID']))
                if county:
                    localities[city, st, row['ZIP Code']].add(county)
    zctas = defaultdict(set)
    with cached_file(cache, 'zcta-county').open() as f:
        for row in csv.DictReader(f, delimiter='|'):
            if int(row['AREALAND_PART'] or 0):
                zctas[row['GEOID_ZCTA5_20']].add(row['GEOID_COUNTY_20'])

    county_ids = set(COUNTIES.values())
    with (HERE / 'reviewed-addresses.csv').open(newline='') as f:
        reviewed = {tuple(r[k] for k in LOCATION): (r['county_fips'], r['method'], r['source_locator'], r['source_url'])
                    for r in csv.DictReader(f)}
    if set(reviewed) - set(addresses):
        raise ValueError('Reviewed site no longer occurs in the source files')
    retained = []
    for addr in addresses:
        street, city, st, postal = addr
        matches_cms = cms.get((street_key(street), city, st), set())
        cms_counties = {c for c, _ in matches_cms}
        evidence = None
        if len(cms_counties) == 1:
            county = next(iter(cms_counties))
            if county:
                evidence = (county, 'CMS reported county for same street, city and state',
                            ', '.join(sorted(k for _, k in matches_cms)), RELEASES['cms-hospitals']['url'])
        else:
            for r, vintage in matches[batch_id(addr)]:
                matched = [v.strip() for v in r[4].rsplit(',', 3)]
                county = r[8] + r[9]
                if len(matched) != 4 or matched[2] != st:
                    continue
                if not (r[3] == 'Exact' or street_key(street) == street_key(matched[0]) and (city == matched[1] or postal == matched[3])):
                    continue
                evidence = (county, f'Census street address ({vintage})', f'{r[4]}, TIGER line {r[6]} side {r[7]}', GEOCODER)
                break
            if not evidence and len(zctas[postal]) == 1 and zctas[postal] == localities[city, st, postal]:
                # Postal fallback requires both a single-county land intersection
                # and independent corroboration of the reported city/state/ZIP.
                county, = zctas[postal]
                evidence = (county, 'Single-county 2020 ZCTA and corroborated postal locality',
                            f'{postal} / {city}, {st}', RELEASES['zcta-county']['url'])
        if addr in reviewed:
            if evidence and reviewed[addr][0] != evidence[0]:
                raise ValueError(f'Conflicting county evidence for {addr}')
            evidence = reviewed[addr]
        if evidence and evidence[0] in county_ids:
            retained.append((*addr, *evidence))
    with output.open('w', newline='', encoding='utf-8') as f:
        writer = csv.writer(f, lineterminator='\n')
        writer.writerow((*LOCATION, 'county_fips', 'method', 'source_locator', 'source_url'))
        writer.writerows(retained)


def project(filings, geography):
    result = {}
    with geography.open(encoding='utf-8', newline='') as f:
        by_address = {tuple(row[k] for k in LOCATION): row for row in csv.DictReader(f)}
    for year, filing in filings:
        geo = by_address.get(address(filing))
        if geo is None:
            continue
        report_id = str(number(filing['id']))
        establishment = str(number(filing['establishment_id']))
        key = f'hospital-workforce:{year}:{report_id}'
        fields = {k: filing[k].strip() or None for k in ('establishment_name', *LOCATION)}
        fields.update(naics_code=str(number(filing['naics_code'])), establishment_id=establishment,
                      county_assignment=geo['method'], county_source_url=geo['source_url'],
                      county_source_locator=geo['source_locator'])
        fields.update({label: number(filing[k]) for k, label in MEASURES.items()})
        row = {'id': key, 'source_id': 'osha-ita-300a', 'subject_type': 'establishment',
               'subject_id': f'osha-establishment:{establishment}', 'record_type': 'occupational-injury-summary',
               'period_start': year + '-01-01', 'period_end': year + '-12-31', 'county_fips': geo['county_fips'],
               'status': 'reported', 'source_record_id': report_id, 'source_url': RELEASES[year]['url'],
               'source_locator': f'{year} Form 300A summary ID {report_id}, establishment {establishment}', 'fields': fields}
        if key in result and result[key] != row:
            raise ValueError(f'Conflicting versions for {key}')
        result[key] = row
    return [result[k] for k in sorted(result)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Workspace directory for the pinned national releases')
    parser.add_argument('--geography-output', type=Path, help='Generate a candidate county evidence CSV and exit')
    parser.add_argument('--output', type=Path, default=HERE / 'records.jsonl')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    filings = hospital_filings(args.cache)
    if args.geography_output:
        prepare_geography(args.cache, filings, args.geography_output)
        return
    rows = project(filings, HERE / 'county-evidence.csv')
    output = ''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in rows)
    args.output.write_text(output, encoding='utf-8')


if __name__ == '__main__':
    main()
