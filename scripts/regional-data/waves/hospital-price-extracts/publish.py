"""Publish a Hospital Ledger release pinned by the checked-in Commons records."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

FOLDER = Path(__file__).resolve().parent
sys.path.insert(0, str(FOLDER.parents[1] / 'hospital-full-prices'))
from publish_release import publish, verify_inventory


def verify_pins(directory):
    release = json.loads((directory / 'ledger-release.json').read_bytes())
    catalog_bytes = (directory / 'catalog.json').read_bytes()
    tag = 'hospital-ledger-' + sha256(catalog_bytes).hexdigest()[:24]
    if tag != release['tag']:
        raise ValueError('Catalog SHA-256 is inconsistent with the release tag')
    assets = verify_inventory(directory, release, metadata_name='ledger-release.json')
    catalog = json.loads(catalog_bytes)
    if catalog['schema_sha256'] != assets['schema.json']['sha256']:
        raise ValueError('Public schema digest differs from the catalog')
    with (FOLDER / 'records.jsonl').open(encoding='utf-8') as lines:
        pins = {r['fields']['ccn']: r['fields'] for r in map(json.loads, lines)
                if r['record_type'] == 'hospital-price-extract-inventory' and r['status'] == 'reported'}
    if set(catalog['providers']) != set(pins):
        raise ValueError('Catalog providers differ from the reviewed source inventory')
    allowed = {'catalog.json', 'schema.json', 'asset-inventory.json', 'ledger-release.json'}
    for ccn, item in catalog['providers'].items():
        filename = 'ledger-' + ccn + '.jsonl.gz'
        allowed.add(filename)
        pin = pins[ccn]
        href = f'https://github.com/ajhcs/the-valley-desk/releases/download/{tag}/{filename}'
        if (item['file'] != filename or pin['full_extract_url'] != href
                or pin['full_extract_sha256'] != item['sha256'] or pin['full_extract_bytes'] != item['bytes']
                or assets[filename] != {'sha256': item['sha256'], 'bytes': item['bytes']}
                or pin['standardized_item_count'] != item['standardized_item_count']
                or pin['ledger_api_sha256'] != item['ledger_api_sha256']):
            raise ValueError(f'{ccn}: release metadata differs from the deployed inventory pins')
    if set(assets) != allowed:
        raise ValueError('Unexpected release asset')
    return tag


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--target')
    parser.add_argument('--notes-file', type=Path)
    args = parser.parse_args()
    tag = verify_pins(args.directory)
    if args.verify_only:
        print(tag, 'matches all reviewed asset pins')
    else:
        if not args.target or not args.notes_file:
            parser.error('--target and --notes-file are required to publish')
        publish(args.directory, args.target, args.notes_file, metadata_name='ledger-release.json',
                tag_prefix='hospital-ledger', title='Hospital Ledger standardized hospital prices')
