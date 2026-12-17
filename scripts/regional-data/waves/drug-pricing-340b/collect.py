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
EVIDENCE_FIELDS = ['street', 'city', 'state', 'zip', 'county_fips', 'method', 'source_locator', 'source_url']
CHUNK = 250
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


def candidate_addresses(rows, zctas):
    """Entity street addresses and contract pharmacy addresses that may be regional, from any entity."""
    found = set()
    for row in rows:
        own = address(row.get('streetAddress'))
        if possibly_regional(own, zctas):
            found.add(own)
        for pharmacy in row.get('contractPharmacies') or []:
            addr = address(pharmacy.get('address'))
            if possibly_regional(addr, zctas):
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
                                     data={'benchmark': 'Public_AR_Current', 'vintage': 'Current_Current'}, timeout=600)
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


def decide(addr, match, zctas):
    _, _, state, postal = addr
    if match:
        matched = [part.strip() for part in match[4].rsplit(',', 3)]
        county = match[8] + match[9]
        if (len(matched) == 4 and matched[2] == state and county.startswith(STATE_FIPS[state])
                and (match[3] == 'Exact' or matched[3] == postal)):
            return county, GEOCODER_METHOD, f'{match[4]}, TIGER line {match[6]} side {match[7]}', GEOCODER
    counties = zctas.get(postal, set())
    if len(counties) == 1:
        county, = counties
        if county.startswith(STATE_FIPS[state]):
            return county, ZCTA_METHOD, f'ZCTA {postal}', inputs()['zcta-county']['url']
    return '', 'Unresolved', '', ''


def prepare_geography(cache, archive_dir=None):
    rows = entities(cache, archive_dir)
    zctas = zcta_counties(cache)
    addresses = candidate_addresses(rows, zctas)
    matches = census_matches(cache, addresses)
    with (HERE / 'reviewed-addresses.csv').open(newline='', encoding='utf-8') as stream:
        reviewed = {tuple(r[k] for k in EVIDENCE_FIELDS[:4]): r for r in csv.DictReader(stream)}
    if set(reviewed) - set(addresses):
        raise ValueError('A reviewed address no longer occurs in the export')
    kept = []
    for addr in addresses:
        county, method, locator, url = decide(addr, matches.get(batch_id(addr)), zctas)
        if addr in reviewed:
            row = reviewed[addr]
            if county and county != row['county_fips']:
                raise ValueError(f'Reviewed county conflicts with automatic evidence for {addr}')
            county, method, locator, url = (row[k] for k in EVIDENCE_FIELDS[4:])
        if not county or county in REGION:
            kept.append([*addr, county, method, locator, url])
    with EVIDENCE_PATH.open('w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(EVIDENCE_FIELDS)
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


def street_fields(prefix, raw, evidence):
    addr = address(raw)
    street, city, state, postal = addr
    row = evidence.get(addr) or {}
    county = row.get('county_fips') or None
    return {
        f'{prefix}street_as_reported': street or None,
        f'{prefix}address_other_line_as_reported': address_lines(raw)[1] or None,
        f'{prefix}city_as_reported': city or None,
        f'{prefix}state': state or None,
        f'{prefix}zip': postal or None,
        f'{prefix}county_fips': county,
        f'{prefix}county_basis': row.get('method') if county else None,
    }


def project(cache, archive_dir=None):
    spec = inputs()['opais']
    snapshot = spec['retrieved']
    evidence = load_evidence()
    rows = entities(cache, archive_dir)
    # The pinned file name and digest are in inputs.json; each record names the export date.
    locator = f"OPAIS daily export of {spec['retrieved']}"
    records = []
    unplaced = Counter()
    for row in rows:
        own = evidence.get(address(row.get('streetAddress')))
        county = (own or {}).get('county_fips')
        if own and not county:
            # Possibly regional but unplaced: neither a regional entity nor clearly an outside one.
            unplaced['entities'] += 1
            continue
        regional = county in REGION
        contracts = row.get('contractPharmacies') or []
        if not regional:
            contracts = [c for c in contracts
                         if (evidence.get(address(c.get('address'))) or {}).get('county_fips') in REGION]
            if not contracts:
                continue
        kind = clean(row.get('entityType')).upper()
        hospital = kind in HOSPITAL_TYPES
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
        if regional:
            records.append({
                'id': f'{TRACK}:registration:{id340b}', 'source_id': source, 'subject_id': subject_id,
                'subject_type': subject_type, 'record_type': '340b-registration', 'period_start': start,
                'period_end': end, 'county_fips': county, 'status': 'reported', 'source_record_id': id340b,
                'source_url': REPORTS, 'source_locator': f'{locator}, 340B ID {id340b}', 'fields': fields,
            })
        else:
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
                'county_fips': county if regional else pharmacy['pharmacy_county_fips'],
                'status': 'reported', 'source_record_id': contract_id,
                'source_url': REPORTS,
                'source_locator': f'{locator}, 340B ID {id340b}, contract {contract_id}',
                'fields': {
                    **base,
                    'contract_id': contract_id,
                    'contract_status': contract_status(begin, ended, snapshot),
                    'begin_date': begin,
                    'termination_date': ended,
                    'pharmacy_id': str(contract.get('pharmacyId') or '') or None,
                    'pharmacy_name_as_reported': clean(contract.get('name')) or None,
                    **pharmacy,
                },
            })
    paths = {
        source: HERE / f'records-{source}.jsonl'
        for source in (HOSPITAL_SOURCE, OTHER_SOURCE, OUTSIDE_SOURCE)
    }
    carried = carry_forward(records, rows, [HERE / 'records.jsonl', *paths.values()], snapshot)
    records += carried
    records.sort(key=lambda r: r['id'])
    if len({r['id'] for r in records}) != len(records):
        raise ValueError('Duplicate 340B record identifiers')
    partitions = {HERE / 'records.jsonl': [], **{path: [] for path in paths.values()}}
    for record in records:
        path = HERE / 'records.jsonl' if record['record_type'] == '340b-registration' else paths[record['source_id']]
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
