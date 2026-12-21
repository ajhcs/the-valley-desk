#!/usr/bin/env python3
"""Build private, current-release evidence linking glossary codes to price-file rows."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import gzip
import json
from pathlib import Path
import re
import sqlite3

from build import DRG_OVERRIDES, LISTED_SYSTEMS, Vocabulary, classify, meaning as explain
from observe import scan

HERE = Path(__file__).resolve().parent


def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def gzjson(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def read_jsonl(path):
    with path.open(encoding='utf-8') as stream:
        return [json.loads(line) for line in stream]


def percentile(values, percentile):
    return sorted(values)[round((len(values)-1) * percentile)]


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('raw', type=Path, help='the reviewed vocabulary archives')
    cli.add_argument('observations', type=Path, help='a prior observe.py scan with its receipt')
    cli.add_argument('full_projection', type=Path)
    cli.add_argument('facts_projection', type=Path)
    cli.add_argument('out', type=Path)
    cli.add_argument('--scan-inventory', type=Path, default=HERE / 'price-files.json')
    cli.add_argument('--full-catalog-sha256', help='exact reviewed full-field catalogue digest; defaults to the group index input pin')
    args = cli.parse_args()
    if not __debug__:
        cli.error('use standard Python assertions for data validation')
    region = HERE.parent
    wave = region / 'waves/hospital-prices'
    releases = region / 'hospital-full-prices'
    args.out.mkdir(parents=True, exist_ok=False)
    glossary_path = HERE / 'out/codes.jsonl'
    glossary = {row['key']: row for row in read_jsonl(glossary_path)}
    prior_path = args.scan_inventory
    prior = {row['id']: row for row in json.loads(prior_path.read_bytes())['files']}
    sources = {row['source_id']: row for row in json.loads((wave / 'sources.json').read_bytes())}
    records_path = wave / 'records.jsonl'
    price_items = [row for row in read_jsonl(records_path) if row['record_type'] == 'hospital-price-file']
    indexed_records = [row for row in price_items if row['fields'].get('full_price_status') == 'indexed']
    current = {}
    indexes = {}
    projection_catalogs = {}
    for name, folder in (('fields', args.full_projection), ('facts', args.facts_projection)):
        catalog = folder / 'catalog.json'
        projection_catalogs[name] = digest(catalog)
        indexes[name] = {row['id']: row for row in json.loads(catalog.read_bytes())['files']
                         if row.get('full_price_status') in ('indexed','candidate')}
    facts_pin = json.loads((releases / 'facts-release.json').read_bytes())
    assert facts_pin['catalogSha256'] == projection_catalogs['facts']
    grouped_pin = json.loads((releases / 'group-inputs.json').read_bytes())
    if args.full_catalog_sha256:
        assert projection_catalogs['fields'] == args.full_catalog_sha256
    else:
        assert projection_catalogs['fields'] in dumps(grouped_pin)

    for row in indexed_records:
        f = row['fields']
        file = sha256(f['mrf_url'].encode()).hexdigest()[:16]
        digest_hex = f['sha256']
        assert row['source_id'] in sources and file not in current
        kind = 'facts' if f.get('price_projection') == 'hospital-price-facts-v1' else 'fields'
        index = indexes[kind][file]
        assert index['sha256'] == digest_hex
        folder = (args.facts_projection if kind == 'facts' else args.full_projection) / 'files' / digest_hex
        meta = gzjson(folder/'meta.json.gz')
        assert meta['sha256'] == digest_hex and meta['projection'] == f'hospital-price-{kind}-v1'
        assert meta['row_count'] == (index['row_count'] if kind == 'facts' else index.get('rows', index['row_count']))
        current[file] = {'file_id': file, 'sha256': digest_hex, 'source_id': row['source_id'], 'record_id': row['id'],
                         'projection': meta['projection'], 'updated': f.get('last_updated_on'), 'rows': meta['row_count']}
    assert current, 'no indexed price files have been reviewed'
    new_files = {file for file, row in current.items() if prior.get(file, {}).get('sha256') != row['sha256']}

    occurrences = args.observations
    audit = json.loads(occurrences.with_suffix('.receipt.json').read_bytes())
    assert audit['files_listing_sha256'] == digest(prior_path) and not audit['files_missing']
    assert {r['id'] for r in audit['files_read']} == set(prior)
    for item in audit['files_read']:
        file = item['id']
        assert item['sha256'] == prior[file]['sha256']
        if file in current and file not in new_files:
            assert item['rows'] == current[file]['rows']

    vocab = Vocabulary(args.raw)
    postings = defaultdict(set)
    previous_file_counts = defaultdict(set)
    new_outcomes = defaultdict(Counter)
    new_rows = Counter()
    new_reported = defaultdict(Counter)
    supplementary_inputs = {}
    count = 0
    row_count = 0
    unsafe = Counter()
    exact_postings = defaultdict(Counter)
    raw_systems = defaultdict(set)
    glossary_counts = Counter()
    reported_shape = re.compile(r"[A-Za-z0-9][A-Za-z0-9 '.:_/#()+\-]{0,95}\Z|['+][A-Za-z0-9][A-Za-z0-9 '.:_/#()+\-]{0,94}\Z")

    def process(file, system, raw, rows, historical):
        nonlocal count, row_count
        count += 1
        row_count += rows
        price_file = prior[file] if historical else current[file]
        verdict, key = DRG_OVERRIDES.get((file, raw), (None, None))[:2] if system == 'DRG' else (None, None)
        if verdict is None:
            verdict, key = classify(vocab, system, raw, price_file['updated'])
        if not key or key.split(':', 1)[0] not in LISTED_SYSTEMS:
            return
        trimmed = raw.strip()
        if historical:
            previous_file_counts[key].add(file)
            glossary_counts[key] += rows
            if file not in current or file in new_files:
                return
        else:
            new_outcomes[key][verdict] += 1
            new_rows[key] += rows
            new_reported[key][system] += 1
        if not reported_shape.fullmatch(trimmed):
            unsafe[key.split(':', 1)[0]] += 1
            return
        postings[key].add((file, trimmed))
        raw_systems[(file, trimmed)].add(key)
        exact_postings[file][trimmed] += 1

    observed = sha256()
    with gzip.open(occurrences, 'rb') as stream:
        for line in stream:
            observed.update(line)
            occ = json.loads(line)
            process(occ['file'], occ['system'], occ['code'], occ['rows'], historical=True)
    assert observed.hexdigest() == audit['output_sha256'] and count == audit['occurrences']
    bad_counts = [key for key, entry in glossary.items()
                  if len(previous_file_counts[key]) != entry['files'] or glossary_counts[key] != entry['occurrence_rows']]
    assert not bad_counts, bad_counts[:10]
    assert set(previous_file_counts) == set(glossary)

    for file in sorted(new_files):
        entry = current[file]
        root = args.facts_projection if entry['projection'] == 'hospital-price-facts-v1' else args.full_projection
        folder = root / 'files' / entry['sha256']
        expected, rows, counts = scan(folder)
        assert rows == expected == entry['rows']
        supplementary_inputs[file] = {'rows': rows, 'occurrences': len(counts), 'sha256': entry['sha256']}
        for (system, raw), n in sorted(counts.items()):
            process(file, system, raw, n, historical=False)

    verified = 0
    for file, codes in sorted(exact_postings.items()):
        entry = current[file]
        folder = (args.facts_projection if entry['projection'] == 'hospital-price-facts-v1' else args.full_projection) / 'files' / entry['sha256']
        buckets = defaultdict(list)
        for raw in codes:
            buckets[sha256(raw.encode()).hexdigest()[:2]].append(raw)
        for bucket, raws in buckets.items():
            body = gzjson(folder/'codes'/f'{bucket}.json.gz')['codes']
            for raw in raws:
                assert raw in body, (file, raw, bucket)
                assert int(body[raw]['count']) > 0, (file, raw, bucket)
                verified += 1

    references = {'rbcs': {}, 'fda_products': {}, 'rxnorm': {}}
    by_system, payload_bytes, pair_count = defaultdict(Counter), [], 0
    with (args.out/'postings.jsonl').open('w', encoding='utf-8') as out:
        for key, pairs in sorted(postings.items()):
            string = dumps({'key': key, 'postings': sorted(pairs)})
            payload_bytes.append(len(dumps(sorted(pairs)).encode()))
            out.write(string+'\n')
            system = key.split(':', 1)[0]
            by_system[system].update(keys=1, pairs=len(pairs), files_for_keys=len({file for file, _ in pairs}))
            pair_count += len(pairs)
    with (args.out/'new-meanings.jsonl').open('w', encoding='utf-8') as out:
        for key in sorted(postings.keys() - glossary.keys()):
            out.write(dumps({'key': key, 'files': len({file for file, _ in postings[key]}),
                             'outcomes': new_outcomes[key], 'reported_as': new_reported[key], 'occurrence_rows': new_rows[key],
                             **explain(vocab, key, references)})+'\n')
    (args.out/'new-meaning-refs.json').write_text(dumps(references)+'\n', encoding='utf-8')
    (args.out/'files.json').write_text(dumps(current)+'\n', encoding='utf-8')
    with (args.out/'postings.jsonl.gz').open('wb') as raw, gzip.GzipFile(fileobj=raw, filename='', mode='wb', mtime=0) as out:
        out.write((args.out/'postings.jsonl').read_bytes())

    database_path = args.out/'code-price-links.sqlite'
    db = sqlite3.connect(database_path)
    db.executescript('CREATE TABLE code_price_postings (key TEXT PRIMARY KEY, postings TEXT NOT NULL CHECK(json_valid(postings))) WITHOUT ROWID; '
                     'CREATE TABLE code_price_files (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, source_id TEXT NOT NULL, record_id TEXT NOT NULL) WITHOUT ROWID;')
    db.executemany('INSERT INTO code_price_postings VALUES (?,?)', [(key, dumps(sorted(pairs))) for key, pairs in sorted(postings.items())])
    db.executemany('INSERT INTO code_price_files VALUES (?,?,?,?)', [(file, f['sha256'], f['source_id'], f['record_id']) for file, f in sorted(current.items())])
    db.commit()
    assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)

    examples = {}
    for key in ['CPT:99213','CPT:27447','APR-DRG:139-2','HIPPS:A0101','HCPCS:J1100','MS-DRG:470']:
        examples[key] = {'files': len({file for file, _ in postings.get(key,())}), 'raw_postings': len(postings.get(key,()))}
    receipt = {'version': 1, 'reviewed_price_files': len(price_items), 'indexed_price_files': len(current),
               'lookup_or_other_excluded': len(price_items)-len(current), 'indexed_source_count': len({f['source_id'] for f in current.values()}),
               'input_sha256': {'glossary': digest(glossary_path), 'wave_records': digest(records_path),'prior_inventory': digest(prior_path),
                                'older_observations_decompressed': observed.hexdigest(), 'full_catalog': projection_catalogs['fields'], 'facts_catalog': projection_catalogs['facts']},
               'physical_rows_in_indexed_files': sum(f['rows'] for f in current.values()),
               'input_occurrences_all_systems': count, 'input_occurrence_rows_all_systems': row_count,
               'additional_or_changed_files': supplementary_inputs, 'existing_glossary_keys': len(glossary),
               'existing_glossary_keys_with_safe_links': len(postings.keys() & glossary.keys()),
               'new_keys_with_safe_links': len(postings.keys() - glossary.keys()),
               'unique_postings': pair_count, 'verified_file_and_raw_search_pairs': verified,
               'file_tokens_with_multiple_canonical_keys': sum(len(keys)>1 for keys in raw_systems.values()),
               'excluded_working_tokens_outside_strict_shape_by_system': unsafe, 'by_system': by_system, 'examples': examples,
               'bytes': {'postings_jsonl': (args.out/'postings.jsonl').stat().st_size,
                         'postings_jsonl_gzip': (args.out/'postings.jsonl.gz').stat().st_size,
                         'sqlite': database_path.stat().st_size,
                         'per_key_postings_payload_p50': percentile(payload_bytes, .5),
                         'per_key_postings_payload_p95': percentile(payload_bytes, .95),
                         'per_key_postings_payload_max': max(payload_bytes)}}
    (args.out/'receipt.json').write_text(json.dumps(receipt, indent=2, sort_keys=True)+'\n', encoding='utf-8')
    print(json.dumps(receipt, indent=2, sort_keys=True))


if __name__ == '__main__':
    main()
