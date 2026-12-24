"""Build an immutable factual release and its reviewed Commons records from Hospital Ledger."""
import argparse
from collections import Counter
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.request import urlopen

FOLDER = Path(__file__).resolve().parent
TRACK = FOLDER.name
SOURCE = 'hospital-ledger-standardized-prices-2026-12'
API = 'https://hospitalledger.com/api/prices/'
INDEX = 'https://hospitalledger.com/api/prices-index'
BASE = 'https://github.com/ajhcs/the-valley-desk/releases/download/'
BASKET = {'CPT': {'70450', '71046'}, 'HCPCS': {'70450', '71046'},
          'DRG': {'193', '194', '195', '291', '292', '293', '469', '470'},
          'MS-DRG': {'193', '194', '195', '291', '292', '293', '469', '470'}}
SMALL_FILE = 500
AMOUNTS = {'gross': 'gross_charge_usd', 'cash': 'discounted_cash_usd',
           'min': 'minimum_negotiated_usd', 'max': 'maximum_negotiated_usd'}
# Some upstream CDM "codes" contain full descriptions in lieu of an identifier.
IDENTIFIER = re.compile(
    r"(?=[A-Za-z0-9./_+-]*[0-9])[A-Za-z0-9][A-Za-z0-9./_+-]{0,49}|[A-Z]{1,3}|'[0-9]+(?:-[0-9]+)+"
)
ITEM_FIELDS = {'code', 'type', 'desc', 'gross', 'cash', 'min', 'max', 'pc', 'payers', 'bc', 's'}


def compact(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2) + '\n', encoding='utf-8')


def receipt(path):
    return {'bytes': path.stat().st_size, 'sha256': sha256(path.read_bytes()).hexdigest()}


def load_input(directory, ccn, review, fetch):
    path = directory / (ccn + '.json')
    if fetch and not path.exists():
        with urlopen(API + ccn, timeout=90) as response:
            data = response.read()
        if sha256(data).hexdigest() != review['sha256']:
            raise ValueError(f'{ccn}: changed source requires identity and price review')
        path.write_bytes(data)
    if receipt(path)['sha256'] != review['sha256']:
        raise ValueError(f'{ccn}: input SHA-256 differs from the reviewed extract')
    data = json.loads(path.read_bytes())
    if (data['ccn'] != ccn or data['source_url'] != review['hospital_source_url']
            or len(data['items']) != data['n_slim'] or data['n_slim'] != review['upstream_items']):
        raise ValueError(f'{ccn}: provider, source file or row count differs from review')
    return data


def item_record(index, src):
    if set(src) - ITEM_FIELDS or set(AMOUNTS) - set(src):
        raise ValueError('Source item schema changed; review newly supplied economic fields')
    for payer in src.get('payers', []):
        if set(payer) != {'p', 'r'}:
            raise ValueError('Source payer schema changed')
    code = src['code']
    rates = [{'payer_as_published': p['p'], 'rate_usd': p['r']} for p in src.get('payers', [])]
    return {'source_item_index': index, 'code_as_published': code if IDENTIFIER.fullmatch(code) else None,
            'code_type_as_published': src['type'], 'billing_class_as_published': src.get('bc'),
            'setting_as_published': src.get('s'), **{key: src[field] for field, key in AMOUNTS.items()},
            'payer_entry_count': src['pc'], 'top_payer_dollar_rates': rates}


def read_day(fields):
    """The day Hospital Ledger read the hospital's file: the date these standardized prices are as of."""
    fetched = fields.get('ledger_fetched_at_as_published') or ''
    return fetched[:10] if len(fetched) >= 10 and fetched[4] == '-' else None


def commons(ccn, review, kind, key, status, url, locator, fields):
    day = read_day(fields)
    return {'id': f'{TRACK}:{ccn}:{key}', 'source_id': SOURCE, 'subject_id': 'facility:' + ccn,
            'subject_type': 'hospital', 'record_type': 'hospital-price-extract-' + kind,
            'period_start': day, 'period_end': day, 'county_fips': review['county_fips'],
            'status': status, 'source_record_id': f'{ccn}/{key}', 'source_url': url,
            'source_locator': locator, 'fields': fields}


def project_file(dest, ccn, review, data):
    path = dest / ('ledger-' + ccn + '.jsonl.gz')
    examples, counts, by_type = [], Counter(), Counter()
    with path.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', compresslevel=6, mtime=0) as stream:
        for index, src in enumerate(data['items']):
            row = item_record(index, src)
            stream.write((compact(row) + '\n').encode())
            by_type[src['type']] += 1
            for field in AMOUNTS.values():
                counts[field] += row[field] is not None
            counts['with_payer_entries'] += row['payer_entry_count'] > 0
            counts['with_payer_dollars'] += bool(row['top_payer_dollar_rates'])
            counts['without_identifier'] += row['code_as_published'] is None
            if not row['code_as_published'] or not (
                    data['n_slim'] <= SMALL_FILE or src['code'] in BASKET.get(src['type'], set())):
                continue
            if not row['top_payer_dollar_rates'] and all(row[f] is None for f in AMOUNTS.values()):
                continue
            fields = {'facility_name_as_reported': review['name'], 'file_scope_name': review['scope_name'],
                      'source_updated_as_published': data.get('source_updated') or None,
                      'ledger_fetched_at_as_published': data['fetched_at'], **row}
            examples.append(commons(ccn, review, 'item', f'item-{index}', 'reported', API + ccn,
                                    f'CCN {ccn}, items[{index}]', fields))
    catalog = {'ccn': ccn, 'file_scope_name': review['scope_name'], 'file': path.name, **receipt(path),
               'standardized_item_count': len(data['items']), 'reported_source_row_count': data['n_total_raw'],
               'ledger_api_url': API + ccn, 'ledger_api_sha256': review['sha256'],
               'hospital_source_url': data['source_url'], 'source_updated_as_published': data.get('source_updated') or None,
               'ledger_fetched_at_as_published': data['fetched_at'], 'items_by_code_type': dict(by_type),
               'items_with_field': dict(counts), 'selected_item_count': len(examples)}
    return catalog, examples


def build(inputs, dest, fetch, record_path):
    if dest.exists() and any(dest.iterdir()):
        raise ValueError('Select an empty output directory for immutable release assets')
    dest.mkdir(parents=True, exist_ok=True)
    inputs.mkdir(parents=True, exist_ok=True)
    reviewed = json.loads((FOLDER / 'inputs.json').read_text())
    schema = json.loads((FOLDER / 'schema.json').read_text())
    write_json(dest / 'schema.json', schema)
    inventory, examples = {}, []
    for ccn, review in reviewed['providers'].items():
        if review['decision'] == 'included':
            data = load_input(inputs, ccn, review, fetch)
            catalog, rows = project_file(dest, ccn, review, data)
            inventory[ccn] = catalog
            examples.extend(rows)
    data_catalog = {'publisher': 'Hospital Ledger', 'publisher_reuse_evidence': 'https://hospitalledger.com/',
                    'source': INDEX, 'retrieved_on': reviewed['retrieved_on'], 'method_commit': reviewed['method_commit'],
                    'schema_sha256': receipt(dest / 'schema.json')['sha256'], 'providers': inventory}
    write_json(dest / 'catalog.json', data_catalog)
    tag = 'hospital-ledger-' + receipt(dest / 'catalog.json')['sha256'][:24]
    assets = {p.name: receipt(p) for p in sorted(dest.iterdir())}
    write_json(dest / 'asset-inventory.json', {'tag': tag, 'assets': assets})
    write_json(dest / 'ledger-release.json', {'tag': tag, 'assets': len(assets),
                                             'providers': len(inventory), 'schema': BASE + tag + '/schema.json'})
    records = []
    for ccn, review in reviewed['providers'].items():
        accepted = ccn in inventory
        link = API + ccn if 'sha256' in review else INDEX
        fields = {'facility_name_as_reported': review['name'], 'ccn': ccn, 'review_status': review['decision'],
                  'roster_url': review['roster_source_url'], 'scope_evidence_url': review.get('scope_evidence_url'),
                  'file_scope_name': review.get('scope_name'), 'hospital_source_url': review.get('hospital_source_url'),
                  'retrieved_on': reviewed['retrieved_on']}
        if accepted:
            source = inventory[ccn]
            fields.update({k: v for k, v in source.items() if k not in ('file', 'bytes', 'sha256')})
            fields.update(full_extract_url=BASE + tag + '/' + source['file'], full_extract_sha256=source['sha256'],
                          full_extract_bytes=source['bytes'], schema_url=BASE + tag + '/schema.json')
        records.append(commons(ccn, review, 'inventory', 'inventory', 'reported' if accepted else 'unavailable',
                               link, 'CCN ' + ccn + ' in Hospital Ledger prices index and reviewed release', fields))
    with record_path.open('w', encoding='utf-8') as output:
        for row in sorted([*records, *examples], key=lambda r: r['id']):
            output.write(compact(row) + '\n')
    print(tag, len(inventory), 'providers,', sum(r['standardized_item_count'] for r in inventory.values()),
          'complete items,', len(examples), 'selected item records,', sum(a['bytes'] for a in assets.values()), 'asset bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--fetch', action='store_true', help='Fetch missing CC0 inputs and require reviewed checksums')
    parser.add_argument('--records', type=Path, default=FOLDER / 'records.jsonl')
    args = parser.parse_args()
    build(args.inputs, args.output, args.fetch, args.records)
