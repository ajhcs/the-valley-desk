#!/usr/bin/env python3
"""Stage and verify a generation of code-to-price-file links without remote writes.

See scripts/regional-data/code-meanings/README.md for the staging and readback order.
"""

import argparse
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re
import sqlite3

ROOT = Path(__file__).resolve().parent.parent
WAVE = ROOT / 'scripts/regional-data/waves/hospital-prices/records.jsonl'
COMMAND_BYTES = 89_000
READBACK_PAGE = 256
FILE_ID = re.compile(r'[0-9a-f]{16}\Z')
SHA256 = re.compile(r'[0-9a-f]{64}\Z')
SYSTEMS = {'APC', 'APR-DRG', 'CDT', 'CMG', 'CPT', 'HCPCS', 'HIPPS', 'ICD10CM', 'ICD10PCS', 'MS-DRG', 'NDC', 'RC', 'TRIS-DRG'}
CODE_TEXT = re.compile(r"[A-Za-z0-9'+][A-Za-z0-9 '.:_/#()+\-]{0,95}\Z")


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def save(path, content):
    path.write_text(content, encoding='utf-8')


def jsonl(path):
    with path.open(encoding='utf-8') as stream:
        yield from map(json.loads, stream)


def hash_bytes(path):
    with path.open('rb') as stream:
        from hashlib import file_digest
        return file_digest(stream, 'sha256').hexdigest()


def hash_rows(rows):
    return sha256(packed(rows).encode()).hexdigest()


def literal(value):
    if type(value) is int:
        return str(value)
    if '\0' in value:
        raise ValueError('NUL in SQL value')
    return "'" + value.replace("'", "''") + "'"


def indexed_files():
    for row in jsonl(WAVE):
        fields = row['fields']
        if row['record_type'] == 'hospital-price-file' and row['status'] == 'reported' and fields.get('full_price_status') == 'indexed':
            identifier = sha256(fields['mrf_url'].encode()).hexdigest()[:16]
            yield identifier, (fields['sha256'], row['source_id'], row['id'])


def inputs(projection):
    receipt = json.loads((projection / 'receipt.json').read_text())
    if receipt['input_sha256']['wave_records'] != hash_bytes(WAVE):
        raise ValueError('projection does not match the reviewed price wave')
    inventory = json.loads((projection / 'files.json').read_text())
    reviewed = dict(indexed_files())
    files = []
    for identifier, entry in sorted(inventory.items()):
        values = (entry['sha256'], entry['source_id'], entry['record_id'])
        if not FILE_ID.fullmatch(identifier) or not SHA256.fullmatch(entry['sha256']) or reviewed.get(identifier) != values:
            raise ValueError(f'invalid or stale reviewed file {identifier}')
        files.append({'id': identifier, 'sha256': values[0], 'source_id': values[1], 'record_id': values[2]})
    if not files or inventory.keys() != reviewed.keys() or len(files) != receipt['indexed_price_files']:
        raise ValueError('indexed file inventory does not cover the reviewed release')
    postings = []
    previous = ''
    for row in jsonl(projection / 'postings.jsonl'):
        key = row['key']
        system, sep, code = key.partition(':')
        pairs = row['postings']
        if key <= previous or not sep or system not in SYSTEMS or not CODE_TEXT.fullmatch(code):
            raise ValueError(f'invalid, repeated or unordered code key {key}')
        previous = key
        if not pairs or any(not isinstance(pair, list) or len(pair) != 2 or pair[0] not in inventory
                            or not isinstance(pair[1], str) or not CODE_TEXT.fullmatch(pair[1]) for pair in pairs):
            raise ValueError(f'invalid posting for {key}')
        if pairs != [list(pair) for pair in sorted(set(map(tuple, pairs)))]:
            raise ValueError(f'unordered or duplicate posting for {key}')
        postings.append({'key': key, 'postings': pairs})
    total = sum(len(row['postings']) for row in postings)
    expected = receipt['existing_glossary_keys_with_safe_links'] + receipt['new_keys_with_safe_links']
    if not postings or len(postings) != expected or total != receipt['unique_postings']:
        raise ValueError('projection posting totals do not match their receipt')
    return postings, files, total


def guard(predicate):
    """Abort an atomic command on a false condition through the build constraints."""
    return f'INSERT INTO code_price_link_builds(generation) SELECT 0 WHERE NOT ({predicate});\n'


def batches(table, fields, rows, precondition):
    head = precondition + f'INSERT INTO {table}({",".join(fields)}) VALUES\n'
    tail = '\nON CONFLICT DO NOTHING;\n'
    overhead = len((head + tail).encode())
    entries = []
    size = overhead
    for row in rows:
        encoded = '(' + ','.join(map(literal, row)) + ')'
        length = len(encoded.encode())
        if overhead + length > COMMAND_BYTES:
            raise ValueError(f'one row exceeds the bounded command size for {table}')
        if entries and size + length + 2 > COMMAND_BYTES:
            yield head + ',\n'.join(entries) + tail
            entries = []
            size = overhead
        size += length + (2 if entries else 0)
        entries.append(encoded)
    if entries:
        yield head + ',\n'.join(entries) + tail


def write_sql(path, sql):
    if len(sql.encode()) >= 90_000:
        raise ValueError(f'{path.name} is too large for an inline query')
    save(path, sql)


def readback_pages(output, generation, postings, files):
    for table, key, columns, rows in (
        ('code_price_postings', 'key', 'key,postings', postings),
        ('code_price_files', 'id', 'id,sha256,source_id,record_id', files),
    ):
        previous = ''
        for start in range(0, len(rows), READBACK_PAGE):
            block = rows[start:start + READBACK_PAGE]
            last = block[-1][key]
            name = f'{table}-{start // READBACK_PAGE + 1:04d}'
            sql = (f'SELECT {columns} FROM {table} WHERE generation={generation} AND {key}>{literal(previous)} '
                   f'AND {key}<={literal(last)} ORDER BY {key}\n')
            write_sql(output / f'{name}.sql', sql)
            yield {'name': name, 'rows': len(block), 'sha256': hash_rows(block)}
            previous = last


def stage(projection, output, generation, expected_active, loaded):
    if not (0 <= expected_active < generation <= 9_007_199_254_740_991):
        raise ValueError('use a fresh increasing generation within the JavaScript safe integer range')
    postings, files, total = inputs(projection)
    revision = hash_rows([hash_rows(postings), hash_rows(files)])
    current = 'coalesce((SELECT generation FROM code_price_link_release WHERE id=1),0)'
    candidate = f'generation={generation} AND revision={literal(revision)} AND loaded={literal(loaded)} '
    candidate += f'AND file_count={len(files)} AND code_count={len(postings)} AND posting_count={total}'
    ready = f'EXISTS (SELECT 1 FROM code_price_link_builds WHERE {candidate} AND sealed=1)'
    stage_open = guard(f'{current}={expected_active} AND EXISTS (SELECT 1 FROM code_price_link_builds WHERE {candidate} AND sealed=0)')
    counts = (
        f'(SELECT count(*) FROM code_price_files WHERE generation={generation})={len(files)} AND '
        f'(SELECT count(*) FROM code_price_postings WHERE generation={generation})={len(postings)} AND '
        f'(SELECT coalesce(sum(json_array_length(postings)),0) FROM code_price_postings WHERE generation={generation})={total}'
    )
    output.mkdir(parents=True, exist_ok=False)
    staged_dir = output / 'staging'
    reads_dir = output / 'readback'
    staged_dir.mkdir()
    reads_dir.mkdir()
    prepare = guard(f'{current}={expected_active}') + (
        'INSERT INTO code_price_link_builds(generation,revision,loaded,file_count,code_count,posting_count) '
        f'VALUES ({generation},{literal(revision)},{literal(loaded)},{len(files)},{len(postings)},{total}) '
        'ON CONFLICT DO NOTHING;\n'
    ) + stage_open
    write_sql(output / 'prepare.sql', prepare)
    staged = []
    for table, fields, rows in (
        ('code_price_files', ('generation','id','sha256','source_id','record_id'),
         ((generation,row['id'],row['sha256'],row['source_id'],row['record_id']) for row in files)),
        ('code_price_postings', ('generation','key','postings'),
         ((generation,row['key'],packed(row['postings'])) for row in postings)),
    ):
        for sql in batches(table, fields, rows, stage_open):
            path = staged_dir / f'{len(staged) + 1:04d}.sql'
            write_sql(path, sql)
            staged.append({'name':path.name, 'bytes':path.stat().st_size, 'sha256':hash_bytes(path)})
    seal = guard(f'{current}={expected_active} AND EXISTS (SELECT 1 FROM code_price_link_builds WHERE {candidate}) AND {counts}') + (
        f'UPDATE code_price_link_builds SET sealed=1 WHERE {candidate};\n'
    )
    write_sql(output / 'seal.sql', seal)
    query = (f'SELECT generation,revision,loaded,file_count,code_count,posting_count,sealed,{current} AS active '
             f'FROM code_price_link_builds WHERE {candidate}\n')
    write_sql(reads_dir / 'header.sql', query)
    activation = guard(f'{current}={expected_active} AND {ready}') + (
        'INSERT INTO code_price_link_release(id,generation,revision,loaded) '
        f'SELECT 1,generation,revision,loaded FROM code_price_link_builds WHERE {candidate} AND sealed=1 '
        'ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,loaded=excluded.loaded;\n'
    )
    if expected_active:
        rollback = guard(f'{current}={generation} AND EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation={expected_active} AND sealed=1)') + (
            'INSERT INTO code_price_link_release(id,generation,revision,loaded) '
            f'SELECT 1,generation,revision,loaded FROM code_price_link_builds WHERE generation={expected_active} AND sealed=1 '
            'ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,loaded=excluded.loaded;\n'
        )
    else:
        rollback = guard(f'{current}={generation}') + f'DELETE FROM code_price_link_release WHERE generation={generation};\n'
    write_sql(output / 'rollback.sql', rollback)
    pages = list(readback_pages(reads_dir, generation, postings, files))
    receipt = {'version': 1, 'expected_active':expected_active, 'generation':generation, 'revision':revision, 'loaded':loaded,
               'file_count':len(files), 'code_count':len(postings), 'posting_count':total,
               'staging':staged, 'readback_pages':pages, 'activation_sql':activation}
    save(output / 'receipt.json', json.dumps(receipt, indent=2) + '\n')
    return receipt


def response_rows(path):
    text = path.read_text(encoding='utf-8')
    start = re.search(r'^\[\s*(?:\{|\])', text, re.M)
    if not start:
        raise ValueError(f'{path.name} contains no JSON result')
    payload = json.JSONDecoder().raw_decode(text[start.start():])[0]
    if len(payload) != 1 or payload[0].get('success') is not True or not isinstance(payload[0].get('results'), list):
        raise ValueError(f'{path.name} is not one successful D1 readback')
    return payload[0]['results']


def verify(load, read, *, local=False):
    receipt = json.loads((load / 'receipt.json').read_text())
    keys = ('generation','revision','loaded','file_count','code_count','posting_count')
    expected = {key: receipt[key] for key in keys} | {'active':receipt['expected_active'], 'sealed':1}
    if read('header') != [expected]:
        raise ValueError('the intended candidate is not sealed alongside the expected current generation')
    for page in receipt['readback_pages']:
        rows = read(page['name'])
        for row in rows:
            if 'postings' in row:
                row['postings'] = json.loads(row['postings'])
        if len(rows) != page['rows'] or hash_rows(rows) != page['sha256']:
            raise ValueError(f"candidate mismatch on {page['name']}")
    if read('header') != [expected]:
        raise ValueError('candidate or current generation changed during verification')
    activation = load / ('activate.local.sql' if local else 'activate.sql')
    write_sql(activation, receipt['activation_sql'])
    verified = {key: receipt[key] for key in keys} | {'readback_pages':len(receipt['readback_pages']),
                                                      'activation_sha256':hash_bytes(activation)}
    save(load / ('verified.local.json' if local else 'verified.json'), json.dumps(verified, indent=2) + '\n')
    return verified


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='action', required=True)
    create = modes.add_parser('stage')
    create.add_argument('projection', type=Path)
    create.add_argument('output', type=Path)
    create.add_argument('--generation', type=int, required=True)
    create.add_argument('--expected-active', type=int, required=True, help='current generation, or 0 on first load')
    create.add_argument('--loaded', type=date.fromisoformat, default=date.today())
    check = modes.add_parser('verify')
    check.add_argument('load', type=Path)
    source = check.add_mutually_exclusive_group(required=True)
    source.add_argument('--sqlite', type=Path, help='local SQLite replay database, opened read-only')
    source.add_argument('--responses', type=Path, help='directory containing NAME.json for every readback SQL')
    args = parser.parse_args()
    try:
        if args.action == 'stage':
            receipt = stage(args.projection,args.output,args.generation,args.expected_active,args.loaded.isoformat())
            print(f"{receipt['code_count']} code rows, {receipt['file_count']} file rows, {len(receipt['staging'])} staged commands")
            return
        if args.sqlite:
            conn = sqlite3.connect(args.sqlite.resolve().as_uri() + '?mode=ro', uri=True)
            conn.row_factory = sqlite3.Row
            try:
                result = verify(args.load, lambda name: [dict(row) for row in conn.execute((args.load / 'readback' / f'{name}.sql').read_text())], local=True)
            finally:
                conn.close()
        else:
            result = verify(args.load, lambda name: response_rows(args.responses / f'{name}.json'))
        print(json.dumps(result, indent=2))
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
