"""Project HRSA 340B OPAIS registrations and contract pharmacies for the nine regional counties.

Run in three steps against a cache directory that keeps the reviewed inputs:

    python3 collect.py CACHE --fetch        # archive today's OPAIS export (needs browser-env)
    python3 collect.py CACHE --geography    # Census street matches -> county-evidence.csv
    python3 collect.py CACHE                # county-evidence.csv + export -> records.jsonl

A new export changes `inputs.json` only with --accept, after which the county
evidence and the projected records must be reviewed before they are committed.
"""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import UTC, date, datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
TRACK = 'drug-pricing-340b'
INPUTS_PATH = HERE / 'inputs.json'
EVIDENCE_PATH = HERE / 'county-evidence.csv'
REGION = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
STATE_FIPS = {'PA': '42', 'NJ': '34'}
HOSPITAL_SOURCE = 'hrsa-340b-hospitals'
OTHER_SOURCE = 'hrsa-340b-other-entities'
OUTSIDE_SOURCE = 'hrsa-340b-outside-entities'
OUTSIDE_HOSPITAL_SOURCE = 'hrsa-340b-outside-hospitals'
# Hospitals registered outside the nine counties whose contracts the hospital views read (D063).
OUTSIDE_HOSPITAL_CCNS = {'083300', '310032', '390044', '080001', '390100', '313300'}
HOSPITAL_TYPES = {'CAH', 'CAN', 'DSH', 'PED', 'RRC', 'SCH'}
# HRSA's names: https://340bopais.hrsa.gov/help/Links/CoveredEntityAcronyms.htm
TYPE_LABELS = {
    'BL': 'Black Lung Clinics Program',
    'CAH': 'Critical Access Hospital',
    'CAN': 'Free Standing Cancer Hospital',
    'CH': 'HRSA-Funded Health Center',
    'DSH': 'Disproportionate Share Hospital',
    'FP': 'Family Planning – Title X',
    'FQHCLA': 'Health Center Program Look-Alike',
    'HM': 'Comprehensive Hemophilia Treatment Center',
    'HV': 'Ryan White Part C',
    'NH': 'Native Hawaiian Health Care Program',
    'PED': "Children's Hospital",
    'RRC': 'Rural Referral Center',
    'RW4': 'Ryan White Part D',
    'RWI': 'Ryan White Part A',
    'RWII': 'Ryan White Part B',
    'SCH': 'Sole Community Hospital',
    'STD': 'Sexually Transmitted Diseases',
    'TB': 'Tuberculosis',
}
REPORTS = 'https://340bopais.hrsa.gov/Reports'
GEOCODER = 'https://geocoding.geo.census.gov/geocoder/geographies/addressbatch'
GEOCODER_METHOD = 'Census street address (Current_Current)'
ZCTA_METHOD = 'ZIP code inside one county (2020 ZCTA land area)'
CITY_METHOD = 'City, borough or township inside one county (Census 2020 place and county subdivision codes)'
CITY_FILES = ('national_place_by_county2020.txt', 'national_cousub2020.txt')
CITY_URL = 'https://www2.census.gov/geo/docs/reference/codes2020/'
EVIDENCE_FIELDS = ['street', 'city', 'state', 'zip', 'county_fips', 'method', 'source_locator', 'source_url']
EVIDENCE_OUT = [*EVIDENCE_FIELDS, 'match_quality']
CHUNK = 1000
EXPORT_NAME = re.compile(r'340B_CoveredEntityJson_Daily_(\d{8}_\d{6})\.zip')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inputs():
    return json.loads(INPUTS_PATH.read_text(encoding='utf-8'))


def zcta_file(cache):
    spec = inputs()['zcta-county']
    path = cache / 'zcta-county.txt'
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=cache, delete=False) as temp:
            candidate = Path(temp.name)
            try:
                with urlopen(spec['url'], timeout=180) as response:
                    shutil.copyfileobj(response, temp)
                temp.flush()
                candidate.replace(path)
            finally:
                candidate.unlink(missing_ok=True)
    if digest(path) != spec['sha256']:
        raise ValueError(f'Census ZCTA file differs from the reviewed release: {path}')
    return path


def zcta_counties(cache):
    counties = defaultdict(set)
    with zcta_file(cache).open(encoding='utf-8-sig', newline='') as stream:
        for row in csv.DictReader(stream, delimiter='|'):
            if row['GEOID_ZCTA5_20'] and int(row['AREALAND_PART'] or 0):
                counties[row['GEOID_ZCTA5_20']].add(row['GEOID_COUNTY_20'])
    return counties


def inspect_export(path, template):
    published = EXPORT_NAME.fullmatch(path.name)
    if not published:
        raise ValueError(f'Unexpected OPAIS export name: {path.name}')
    snapshot = datetime.strptime(published[1], '%Y%m%d_%H%M%S').date().isoformat()
    with ZipFile(path) as archive:
        if archive.namelist() != [template['member']]:
            raise ValueError(f'Unexpected export members in {path.name}')
        body = archive.read(template['member'])
    rows = json.loads(body)['coveredEntities']
    if not isinstance(rows, list) or len(rows) < 50_000:
        raise ValueError(f'Unexpected covered entity count in {path.name}')
    spec = {
        **template,
        'filename': path.name,
        'retrieved': snapshot,
        'latest_edit_date': max((row.get('editDate') or '')[:10] for row in rows),
        'sha256': digest(path),
        'member_sha256': hashlib.sha256(body).hexdigest(),
    }
    return spec, rows


def archive_path(archive_dir, spec):
    export = Path(spec['filename'])
    return archive_dir / spec['retrieved'] / export.stem / spec['sha256'] / export


def pinned_export(cache, archive_dir=None):
    spec = inputs()['opais']
    path = archive_path(archive_dir or cache / 'snapshots', spec)
    if not path.is_file():
        path = cache / spec['filename']
    observed, rows = inspect_export(path, spec)
    if observed != spec:
        raise ValueError(f'OPAIS export differs from the reviewed release: {path}')
    return path, spec, rows


def entities(cache, archive_dir=None):
    return pinned_export(cache, archive_dir)[2]


def archive_export(source, archive_dir, spec, row_count, acquisition):
    """Keep the ZIP and receipt together, including on repeated or concurrent fetches."""
    path = archive_path(archive_dir, spec)
    export_dir = path.parent.parent
    export_dir.mkdir(parents=True, exist_ok=True)
    if not path.parent.exists():
        with TemporaryDirectory(dir=export_dir, prefix='.incoming-') as temporary:
            staging = Path(temporary) / 'snapshot'
            staging.mkdir()
            copied = staging / path.name
            shutil.copyfile(source, copied)
            if digest(copied) != spec['sha256']:
                raise ValueError(f'OPAIS archive copy changed: {source}')
            receipt = {
                'export': spec,
                'archived_at_utc': datetime.now(UTC).isoformat(timespec='seconds'),
                'covered_entity_rows': row_count,
                'acquisition': acquisition,
            }
            (staging / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
            try:
                staging.rename(path.parent)
            except OSError:
                if not path.parent.is_dir():
                    raise
    receipt = json.loads(path.with_name('receipt.json').read_text(encoding='utf-8'))
    if receipt['export'] != spec or receipt['covered_entity_rows'] != row_count:
        raise ValueError(f'Existing OPAIS receipt differs: {path}')
    # A previously ingested ZIP can be reacquired while preserving its first receipt.
    if not path.exists():
        with TemporaryDirectory(dir=export_dir, prefix='.incoming-') as temporary:
            copied = Path(temporary) / path.name
            shutil.copyfile(source, copied)
            if digest(copied) != spec['sha256']:
                raise ValueError(f'OPAIS archive copy changed: {source}')
            copied.replace(path)
    if digest(path) != spec['sha256']:
        raise ValueError(f'Existing OPAIS archive disagrees with its receipt: {path}')
    return path


def fetch(cache, archive_dir, accept):
    """Download, validate and archive before optionally pinning a release for review."""
    cache.mkdir(parents=True, exist_ok=True)
    env = {**os.environ}
    env.setdefault('PLAYWRIGHT_FROM', '/workspace/cache/builderbob/global-tools/npm/lib/node_modules')
    with TemporaryDirectory(dir=cache, prefix='.opais-download-') as temporary:
        process = subprocess.run(['browser-env', 'node', str(HERE / 'fetch-opais.mjs'), temporary], env=env,
                                 capture_output=True, text=True)
        if process.returncode:
            raise RuntimeError(process.stderr.strip() or 'OPAIS browser download failed')
        name = process.stdout.strip().splitlines()[-1]
        if not EXPORT_NAME.fullmatch(name):
            raise ValueError(f'Unexpected OPAIS export name: {name}')
        source = Path(temporary) / name
        spec, rows = inspect_export(source, inputs()['opais'])
        path = archive_export(source, archive_dir, spec, len(rows), 'daily-export')
    print(f'Archived {len(rows)} OPAIS registrations at {path}')
    if accept:
        manifest = inputs()
        manifest['opais'] = spec
        with NamedTemporaryFile(mode='w', encoding='utf-8', dir=HERE, delete=False) as temporary:
            path = Path(temporary.name)
            try:
                json.dump(manifest, temporary, indent=2, ensure_ascii=False)
                temporary.write('\n')
                temporary.close()
                path.replace(INPUTS_PATH)
            finally:
                path.unlink(missing_ok=True)


def clean(value):
    return ' '.join(str(value or '').split())


def address_lines(raw):
    """The street line and the other line. Chain pharmacies usually put a store name in line 1."""
    raw = raw or {}
    first, second = clean(raw.get('addressLine1')).upper(), clean(raw.get('addressLine2')).upper()
    if not first or (not first[0].isdigit() and second[:1].isdigit()):
        return second, first
    return first, second


def address(raw):
    raw = raw or {}
    postal = re.sub(r'\D', '', clean(raw.get('zip')))[:5]
    return (address_lines(raw)[0], clean(raw.get('city')).upper(),
            clean(raw.get('state')).upper(), postal.zfill(5) if postal else '')


def possibly_regional(addr, zctas):
    _, _, state, postal = addr
    if state not in STATE_FIPS or not addr[0]:
        return False
    found = zctas.get(postal)
    return not found or bool(found & REGION)


def in_pa_nj(addr):
    return addr[2] in STATE_FIPS and bool(addr[0])


def candidate_addresses(rows, zctas):
    """Every Pennsylvania and New Jersey entity street address and contract pharmacy address, from any entity.

    The first release geocoded only addresses whose ZIP code touches the region, so pharmacies elsewhere in the two
    states had no county (D217). Out-of-state addresses are not geocoded and are marked as such."""
    found = set()
    for row in rows:
        own = address(row.get('streetAddress'))
        if in_pa_nj(own):
            found.add(own)
        for pharmacy in row.get('contractPharmacies') or []:
            addr = address(pharmacy.get('address'))
            if in_pa_nj(addr):
                found.add(addr)
    return sorted(found)


def batch_id(addr):
    return hashlib.sha256(json.dumps(addr, separators=(',', ':')).encode()).hexdigest()[:20]


def census_matches(cache, addresses):
    """Census batch responses by address id; each cached response file is reused for the addresses it covers."""
    import requests
    answered = {}
    for path in sorted(cache.glob('geocoder-*.csv')):
        with path.open(newline='', encoding='utf-8') as stream:
            for r in csv.reader(stream):
                answered.setdefault(r[0], r)
    missing = [a for a in addresses if batch_id(a) not in answered]
    for start in range(0, len(missing), CHUNK):
        part = missing[start:start + CHUNK]
        body = io.StringIO()
        csv.writer(body, lineterminator='\n').writerows([[batch_id(a), *a] for a in part])
        path = cache / f'geocoder-{hashlib.sha256(body.getvalue().encode()).hexdigest()[:16]}.csv'
        for attempt in range(4):
            if path.exists():
                break
            response = requests.post(GEOCODER, files={'addressFile': ('addresses.csv', body.getvalue(), 'text/csv')},
                                     data={'benchmark': 'Public_AR_Current', 'vintage': 'Current_Current'}, timeout=600,
                                     headers={'User-Agent': 'valley-desk-research/1.0'})
            if response.status_code in (502, 503, 504) and attempt < 3:
                time.sleep(30 * (attempt + 1))
                continue
            response.raise_for_status()
            path.write_bytes(response.content)
        with path.open(newline='', encoding='utf-8') as stream:
            rows = list(csv.reader(stream))
        if {r[0] for r in rows} != {batch_id(a) for a in part}:
            raise ValueError(f'Census response differs from the requested addresses: {path}')
        for r in rows:
            answered[r[0]] = r
    return {key: r for key in map(batch_id, addresses)
            if len(r := answered[key]) >= 10 and r[2] == 'Match'}


def city_counties(cache):
    """(state, name) -> counties, from Census 2020 place and county subdivision codes, for a last-resort county by city."""
    kinds = re.compile(r'\s+(city|borough|town|township|village|cdp|municipality|plantation|ccd|census designated place)$', re.I)
    found = defaultdict(set)
    for name, label in zip(CITY_FILES, ('PLACENAME', 'COUSUBNAME')):
        spec = inputs()['city-county'][name]
        path = cache / name
        if not path.exists():
            with urlopen(CITY_URL + name, timeout=180) as response:
                path.write_bytes(response.read())
        if digest(path) != spec['sha256']:
            raise ValueError(f'Census city file differs from the reviewed release: {path}')
        with path.open(encoding='utf-8', newline='') as stream:
            for row in csv.DictReader(stream, delimiter='|'):
                if row['STATE'] in STATE_FIPS:
                    base = kinds.sub('', row[label]).upper().replace('.', '').replace("'", '')
                    found[(row['STATE'], base)].add(row['STATEFP'] + row['COUNTYFP'])
    return found


UNIT = re.compile(r'(?:,|\s)\s*(?:SUITES?|STE|UNITS?|FLOOR|FL|ROOM|RM|BLDG|BUILDING|APT|#)\b\.?\s*[#\w-]*.*$', re.I)


def tidy_street(street):
    """The street line without suite, unit or floor text and a few typing slips; None when nothing changes."""
    text = street.replace('PHIADELPHIA', 'PHILADELPHIA')
    text = UNIT.sub('', text)
    text = re.sub(r'\s+#\s*\w+$', '', text)
    text = re.sub(r',.*$', '', text)
    text = ' '.join(text.split())
    # A street line needs a house number; '4TH FLOOR' alone is not an address.
    return text if re.match(r'\d+[A-Z]?\s+\S', text) and text != street else None


def city_key(city):
    text = re.sub(r'\b(TWP|TOWNSHIP|TWNSHP|BORO|BOROUGH)\b\.?', '', city.upper().replace('.', '').replace("'", ''))
    text = re.sub(r'\bMT\b', 'MOUNT', text)
    text = re.sub(r'\bST\b', 'SAINT', text)
    return ' '.join(text.split())


def decide(addr, match, zctas, cities=None):
    _, _, state, postal = addr
    if match:
        matched = [part.strip() for part in match[4].rsplit(',', 3)]
        county = match[8] + match[9]
        if (len(matched) == 4 and matched[2] == state and county.startswith(STATE_FIPS[state])
                and (match[3] == 'Exact' or matched[3] == postal)):
            quality = 'Exact' if match[3] == 'Exact' else 'Non_Exact, same ZIP code'
            return county, GEOCODER_METHOD, f'{match[4]}, TIGER line {match[6]} side {match[7]}', GEOCODER, quality
    counties = zctas.get(postal, set())
    if len(counties) == 1:
        county, = counties
        if county.startswith(STATE_FIPS[state]):
            return county, ZCTA_METHOD, f'ZCTA {postal}', inputs()['zcta-county']['url'], 'ZIP code only'
    if cities is not None:
        counties = cities.get((state, city_key(addr[1])), set()) or cities.get((state, city_key(addr[1]).replace(' ', '')), set())
        if len(counties) == 1:
            county, = counties
            return county, CITY_METHOD, f'{addr[1]}, {state}', CITY_URL, 'City only'
    return '', 'Unresolved', '', '', 'Unresolved'


def prepare_geography(cache, archive_dir=None):
    rows = entities(cache, archive_dir)
    zctas = zcta_counties(cache)
    cities = {}
    for (st, n), c in city_counties(cache).items():
        cities.setdefault((st, city_key(n)), set()).update(c)
        cities.setdefault((st, city_key(n).replace(' ', '')), set()).update(c)
    addresses = candidate_addresses(rows, zctas)
    matches = census_matches(cache, addresses)
    with (HERE / 'reviewed-addresses.csv').open(newline='', encoding='utf-8') as stream:
        reviewed = {tuple(r[k] for k in EVIDENCE_FIELDS[:4]): r for r in csv.DictReader(stream)}
    if set(reviewed) - set(addresses):
        print('reviewed addresses no longer in the export:', len(set(reviewed) - set(addresses)))
        reviewed = {k: v for k, v in reviewed.items() if k in set(addresses)}
    weak = {}
    for addr in addresses:
        quality = decide(addr, matches.get(batch_id(addr)), zctas, cities)[4]
        tidy = tidy_street(addr[0])
        if quality in ('ZIP code only', 'City only', 'Unresolved') and tidy:
            weak[addr] = (tidy, *addr[1:])
    tidy_matches = census_matches(cache, sorted(set(weak.values()))) if weak else {}
    kept = []
    for addr in addresses:
        county, method, locator, url, quality = decide(addr, matches.get(batch_id(addr)), zctas, cities)
        if addr in weak and batch_id(weak[addr]) in tidy_matches:
            retry = decide(weak[addr], tidy_matches[batch_id(weak[addr])], zctas, None)
            if retry[1] == GEOCODER_METHOD and (not county or retry[0] == county or quality in ('ZIP code only', 'City only', 'Unresolved')):
                county, method, locator, url = retry[:4]
                locator = f'{locator}; matched on {weak[addr][0]} (suite or unit text removed from {addr[0]})'
                quality = retry[4] + ', suite or unit text removed'
        if addr in reviewed:
            row = reviewed[addr]
            if county and county != row['county_fips'] and quality in ('Exact', 'Non_Exact, same ZIP code'):
                raise ValueError(f'Reviewed county conflicts with automatic evidence for {addr}')
            county, method, locator, url = (row[k] for k in EVIDENCE_FIELDS[4:])
            quality = 'Reviewed'
        kept.append([*addr, county, method, locator, url, quality])
    with EVIDENCE_PATH.open('w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(EVIDENCE_OUT)
        writer.writerows(kept)
    print(Counter(row[5] for row in kept))


def load_evidence():
    with EVIDENCE_PATH.open(newline='', encoding='utf-8') as stream:
        return {tuple(row[k] for k in EVIDENCE_FIELDS[:4]): row for row in csv.DictReader(stream)}


def day(value):
    value = clean(value)[:10]
    if not value:
        return None
    date.fromisoformat(value)
    return value


def billing_numbers(row, list_key, number_key):
    return [
        {'number': entry[number_key], 'state': entry.get('state') or None}
        for entry in row.get(list_key) or []
    ]


def contract_status(begin, end, snapshot):
    if begin and begin > snapshot:
        return 'future'
    if end and end <= snapshot:
        return 'ended'
    return 'active'


SUFFIXES = {
    'STREET': 'ST', 'STR': 'ST', 'AVENUE': 'AVE', 'AV': 'AVE', 'ROAD': 'RD', 'DRIVE': 'DR', 'BOULEVARD': 'BLVD', 'BLV': 'BLVD',
    'HIGHWAY': 'HWY', 'LANE': 'LN', 'COURT': 'CT', 'PLACE': 'PL', 'SQUARE': 'SQ', 'PARKWAY': 'PKWY', 'CIRCLE': 'CIR',
    'TERRACE': 'TER', 'TRAIL': 'TRL', 'CENTER': 'CTR', 'PLAZA': 'PLZ', 'TURNPIKE': 'TPKE', 'EXPRESSWAY': 'EXPY',
    'ROUTE': 'RT', 'RTE': 'RT', 'NORTH': 'N', 'SOUTH': 'S', 'EAST': 'E', 'WEST': 'W',
    'NORTHEAST': 'NE', 'NORTHWEST': 'NW', 'SOUTHEAST': 'SE', 'SOUTHWEST': 'SW', 'MOUNT': 'MT', 'SAINT': 'ST', 'FIRST': '1ST',
    'SECOND': '2ND', 'THIRD': '3RD', 'FOURTH': '4TH', 'FIFTH': '5TH',
}
UNIT_WORDS = re.compile(r'\b(SUITE|STE|UNIT|FLOOR|FL|ROOM|RM|BLDG|BUILDING|APT)\b.*$')


def address_key(street, postal):
    """One spelling of a street and five-digit ZIP, so 'Street' and 'St' count as one address (D285)."""
    text = re.sub(r"['.,#]", ' ', (street or '').upper())
    text = UNIT_WORDS.sub('', text)
    text = re.sub(r'\b(\d+)(ST|ND|RD|TH)\b', r'\1\2', text)
    words = [SUFFIXES.get(word, word) for word in text.split()]
    return (' '.join(words) + '|' + (postal or '')[:5]) if words else None


def street_fields(prefix, raw, evidence):
    addr = address(raw)
    street, city, state, postal = addr
    row = evidence.get(addr) or {}
    county = row.get('county_fips') or None
    if state not in STATE_FIPS:
        basis, quality = 'Outside Pennsylvania and New Jersey: not placed in a county', 'Out of state'
    elif county:
        basis, quality = row.get('method'), row.get('match_quality') or None
    else:
        basis, quality = None, 'Unresolved' if row else 'Not geocoded'
    return {
        f'{prefix}street_as_reported': street or None,
        f'{prefix}address_other_line_as_reported': address_lines(raw)[1] or None,
        f'{prefix}city_as_reported': city or None,
        f'{prefix}state': state or None,
        f'{prefix}zip': postal or None,
        f'{prefix}county_fips': county,
        f'{prefix}county_basis': basis,
        f'{prefix}county_match': quality,
        **({f'{prefix}address_key': address_key(street, postal)} if prefix else {}),
    }


def project(cache, archive_dir=None):
    spec = inputs()['opais']
    snapshot = spec['retrieved']
    evidence = load_evidence()
    rows = entities(cache, archive_dir)
    zctas = zcta_counties(cache)
    # The pinned file name and digest are in inputs.json; each record names the export date.
    locator = f"OPAIS daily export of {spec['retrieved']}"
    records = []
    unplaced = Counter()
    for row in rows:
        own = evidence.get(address(row.get('streetAddress')))
        county = (own or {}).get('county_fips')
        if own and not county and possibly_regional(address(row.get('streetAddress')), zctas):
            # Possibly regional but unplaced: neither a regional entity nor clearly an outside one.
            unplaced['entities'] += 1
            continue
        regional = county in REGION
        contracts = row.get('contractPharmacies') or []
        kind = clean(row.get('entityType')).upper()
        hospital = kind in HOSPITAL_TYPES
        outside_hospital = (not regional and hospital and
                            (clean(row.get('cmsCertificationNumber')) or None) in OUTSIDE_HOSPITAL_CCNS)
        if not regional and not outside_hospital:
            contracts = [c for c in contracts
                         if (evidence.get(address(c.get('address'))) or {}).get('county_fips') in REGION]
            if not contracts:
                continue
        if outside_hospital:
            source = OUTSIDE_HOSPITAL_SOURCE
        else:
            source = (HOSPITAL_SOURCE if hospital else OTHER_SOURCE) if regional else OUTSIDE_SOURCE
        id340b = clean(row['id340B'])
        parent = clean(row.get('parentId340B')) or None
        ccn = clean(row.get('cmsCertificationNumber')) or None
        if hospital and ccn:
            subject_id, subject_type = f'facility:{ccn}', 'facility'
        else:
            subject_id, subject_type = f'hrsa-340b:{parent or id340b}', 'covered-entity'
        name = clean(row.get('name'))
        participating = clean(row.get('participating')).upper() == 'TRUE'
        start, terminated = day(row.get('participatingStartDate')), day(row.get('terminationDate'))
        statuses = Counter(contract_status(day(c.get('beginDate')), day(c.get('terminationDate')), snapshot)
                           for c in contracts)
        base = {
            'id_340b': id340b,
            'parent_id_340b': parent,
            'entity_type': kind,
            'facility_name_as_reported': name,
            'subdivision_as_reported': clean(row.get('subName')) or None,
            'ccn': ccn,
        }
        fields = {
            **base,
            'entity_type_label': TYPE_LABELS.get(kind),
            'participating': participating,
            'participating_start_date': start,
            'termination_date': terminated,
            'termination_reason': clean(row.get('terminationReason')) or None,
            'grant_number': clean(row.get('grantNumber')) or None,
            'site_id': clean(row.get('siteId')) or None,
            'npi_numbers': billing_numbers(row, 'npiNumbers', 'npiNumber'),
            'medicaid_numbers': billing_numbers(row, 'medicaidNumbers', 'medicaidNumber'),
            **street_fields('', row.get('streetAddress'), evidence),
            'shipping_addresses': len(row.get('shippingAddresses') or []),
            'contract_pharmacies_active': statuses['active'],
            'contract_pharmacies_ended': statuses['ended'],
            'contract_pharmacies_future': statuses['future'],
            'certified_or_decertified_date': day(row.get('certifiedDecertifiedDate')),
            'edit_date': day(row.get('editDate')),
            'snapshot_date': snapshot,
        }
        # A record's last start can follow its last termination after a re-registration.
        end = terminated if (not participating and terminated and (not start or terminated >= start)) else None
        if outside_hospital:
            fields['registered_outside'] = True
            fields['registration_region_note'] = 'Registered outside the nine counties; kept because its CCN has hospital pages here'
        if regional or outside_hospital:
            records.append({
                'id': f'{TRACK}:registration:{id340b}', 'source_id': source, 'subject_id': subject_id,
                'subject_type': subject_type, 'record_type': '340b-registration', 'period_start': start,
                'period_end': end, 'county_fips': county if regional else None, 'status': 'reported', 'source_record_id': id340b,
                'source_url': REPORTS, 'source_locator': f'{locator}, 340B ID {id340b}', 'fields': fields,
            })
        if not regional:
            # Outside entities have no registration record here; their contracts carry the entity's
            # own reported location and are placed in the pharmacy's county.
            street, city, state, postal = address(row.get('streetAddress'))
            base.update({
                'entity_participating': participating,
                'entity_street_as_reported': street or None,
                'entity_city_as_reported': city or None,
                'entity_state': state or None,
                'entity_zip': postal or None,
            })
        for contract in contracts:
            contract_id = str(contract['contractId'])
            begin, ended = day(contract.get('beginDate')), day(contract.get('terminationDate'))
            pharmacy = street_fields('pharmacy_', contract.get('address'), evidence)
            records.append({
                'id': f'{TRACK}:contract-pharmacy:{contract_id}', 'source_id': source, 'subject_id': subject_id,
                'subject_type': subject_type, 'record_type': '340b-contract-pharmacy', 'period_start': begin,
                'period_end': ended if ended and (not begin or ended >= begin) else None,
                'county_fips': county if regional else (
                    pharmacy['pharmacy_county_fips'] if pharmacy['pharmacy_county_fips'] in REGION else None),
                'status': 'reported', 'source_record_id': contract_id,
                'source_url': REPORTS,
                'source_locator': f'{locator}, 340B ID {id340b}, contract {contract_id}',
                'fields': {
                    **base,
                    'contract_id': contract_id,
                    'contract_status': contract_status(begin, ended, snapshot),
                    'begin_date': begin,
                    'termination_date': ended,
                    'cancelled_before_start': bool(ended and begin and ended < begin),
                    **({'registered_outside': True} if outside_hospital else {}),
                    'pharmacy_id': str(contract.get('pharmacyId') or '') or None,
                    'pharmacy_name_as_reported': clean(contract.get('name')) or None,
                    **pharmacy,
                },
            })
    paths = {
        source: HERE / f'records-{source}.jsonl'
        for source in (HOSPITAL_SOURCE, OTHER_SOURCE, OUTSIDE_SOURCE, OUTSIDE_HOSPITAL_SOURCE)
    }
    carried = carry_forward(records, rows, [HERE / 'records.jsonl', *paths.values()], snapshot)
    records += carried
    records.sort(key=lambda r: r['id'])
    if len({r['id'] for r in records}) != len(records):
        raise ValueError('Duplicate 340B record identifiers')
    partitions = {HERE / 'records.jsonl': [], **{path: [] for path in paths.values()}}
    for record in records:
        path = HERE / 'records.jsonl' if record['record_type'] == '340b-registration' and record['source_id'] != OUTSIDE_HOSPITAL_SOURCE else paths[record['source_id']]
        partitions[path].append(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    for path, lines in partitions.items():
        path.write_text(''.join(lines), encoding='utf-8')
    print(Counter((r['source_id'], r['record_type']) for r in records), dict(unplaced),
          f'{len(carried)} carried from earlier exports')


LAST_SEEN = re.compile(r'OPAIS daily export of (\d{4}-\d{2}-\d{2})')


def carry_forward(records, rows, previous_files, snapshot):
    """Keep records whose 340B ID or contract HRSA dropped from the export.

    OPAIS removes some entities from its daily export entirely, with their contracts. A record
    from an earlier projection stays, unchanged except for two dates, while its 340B ID (or, for
    a contract, its ID under that entity) is absent from the current export. Records that leave
    only because county evidence changed are not carried.
    """
    present = {r['id'] for r in records}
    entities_in_export = {clean(row['id340B']) for row in rows}
    contracts_in_export = {(clean(row['id340B']), str(c['contractId']))
                           for row in rows for c in row.get('contractPharmacies') or []}
    carried = []
    for path in previous_files:
        if not path.exists():
            continue
        with path.open(encoding='utf-8') as lines:
            for record in map(json.loads, lines):
                fields = record['fields']
                if record['id'] in present:
                    continue
                if record['record_type'] == '340b-registration':
                    dropped = fields['id_340b'] not in entities_in_export
                else:
                    dropped = (fields['id_340b'], fields['contract_id']) not in contracts_in_export
                if not dropped:
                    continue
                if 'opais_absent_since_export' not in fields:
                    seen = LAST_SEEN.search(record['source_locator'])
                    if not seen or seen[1] >= snapshot:
                        raise ValueError(f"No earlier export date for carried record {record['id']}")
                    fields['opais_last_seen_export'] = seen[1]
                    fields['opais_absent_since_export'] = snapshot
                carried.append(record)
    return carried


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('cache', type=Path)
    parser.add_argument('--archive-dir', type=Path, help='dated OPAIS archive directory (default: CACHE/snapshots)')
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument('--fetch', action='store_true', help='download and archive a new OPAIS export')
    actions.add_argument('--seed-archive', action='store_true', help='archive the pinned export from an existing cache')
    parser.add_argument('--accept', action='store_true', help='with --fetch, pin the new export in inputs.json')
    actions.add_argument('--geography', action='store_true', help='rebuild county-evidence.csv')
    args = parser.parse_args()
    archive_dir = args.archive_dir or args.cache / 'snapshots'
    if args.accept and not args.fetch:
        parser.error('--accept requires --fetch')
    if args.fetch:
        fetch(args.cache, archive_dir, args.accept)
    elif args.seed_archive:
        path, spec, rows = pinned_export(args.cache, archive_dir)
        print(archive_export(path, archive_dir, spec, len(rows), 'reviewed-cache'))
    elif args.geography:
        prepare_geography(args.cache, archive_dir)
    else:
        project(args.cache, archive_dir)


if __name__ == '__main__':
    main()
