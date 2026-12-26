#!/usr/bin/env python3
"""Prepare an opt-in NDC glossary overlay and bounded candidate-only SQL."""

import argparse
import json
from pathlib import Path
import re
import shutil

from code_meanings_d1 import code_rows, source_file
from code_price_links import batches, hash_bytes, hash_rows, jsonl, packed, save, write_sql


NDC_KEY = re.compile(r'NDC:[0-9]{11}\Z')
FIELDS = {'key', 'files', 'occurrence_rows', 'reported_as', 'outcomes', 'fda_product',
          'fda_listed_without_product', 'rxcui', 'ingredients', 'asp_hcpcs'}


def append_references(existing, added):
    for key, value in added.items():
        if key in existing:
            current = existing[key]
            if any(current[field] != value[field] for field in current.keys() & value.keys()):
                raise ValueError(f'supplement disagrees with an existing reference {key}')
            continue
        existing[key] = value
    return existing


def export_lines(path, rows):
    with path.open('w', encoding='utf-8') as stream:
        for row in rows:
            stream.write(packed(row) + '\n')


def stage(projection, output, generation, expected_active, base_overlay=None):
    if not 0 <= expected_active < generation <= 9_007_199_254_740_991:
        raise ValueError('use a fresh increasing glossary generation')
    supplement = projection / 'new-meanings.jsonl'
    references = projection / 'new-meaning-refs.json'
    receipt = json.loads((projection / 'receipt.json').read_text())
    delta = [row for row in jsonl(supplement) if row['key'].startswith('NDC:')]
    if not delta or len(delta) > receipt['new_keys_with_safe_links']:
        raise ValueError('empty or overlarge NDC supplement')
    codes = {row['key']: row for row in jsonl(source_file('out/codes.jsonl', base_overlay))}
    original_count = len(codes)
    postings = {row['key']: row['postings'] for row in jsonl(projection / 'postings.jsonl')}
    for row in delta:
        key = row['key']
        outcomes = row['outcomes']
        if not NDC_KEY.fullmatch(key) or key in codes or set(row) - FIELDS or not outcomes:
            raise ValueError(f'invalid or already listed NDC entry {key}')
        if set(outcomes) - {'valid','unlisted'} or any(type(n) is not int or n <= 0 for n in outcomes.values()):
            raise ValueError(f'invalid classification outcomes for {key}')
        if row['files'] != len({file for file, _ in postings.get(key, ())}) or not 0 < row['files'] <= row['occurrence_rows']:
            raise ValueError(f'invalid indexed file or occurrence count for {key}')
        if row.get('reported_as', {'NDC':sum(outcomes.values())}) != {'NDC':sum(outcomes.values())}:
            raise ValueError(f'unexpected reported code system for {key}')
        codes[key] = {**row, 'reported_as':{'NDC':sum(outcomes.values())}}
    refs = json.loads(references.read_text())
    product_keys = {row['fda_product'] for row in delta if 'fda_product' in row}
    rxnorm_keys = {key for row in delta for member in ('rxcui','ingredients') for key in row.get(member, ())}
    base_products = {row['id']: {k:v for k,v in row.items() if k != 'id'}
                     for row in jsonl(source_file('out/fda-products.jsonl', base_overlay))}
    base_rxnorm = json.loads(source_file('out/rxnorm.json', base_overlay).read_text())
    if product_keys - (refs['fda_products'].keys() | base_products.keys()):
        raise ValueError('FDA product references in the supplement were not resolved')
    base_products_before, base_rxnorm_before = set(base_products), set(base_rxnorm)
    products = append_references(base_products, {k:v for k,v in refs['fda_products'].items() if k in product_keys})
    rxnorm = append_references(base_rxnorm, {k:v for k,v in refs['rxnorm'].items() if k in rxnorm_keys})
    if rxnorm_keys - rxnorm.keys():
        raise ValueError('RxNorm code references in the supplement were not resolved')
    output.mkdir(parents=True, exist_ok=False)
    overlay = output / 'overlay'
    if base_overlay:
        shutil.copytree(base_overlay, overlay)
    (overlay / 'out').mkdir(parents=True, exist_ok=True)
    codes_path = overlay / 'out/codes.jsonl'
    products_path = overlay / 'out/fda-products.jsonl'
    rxnorm_path = overlay / 'out/rxnorm.json'
    export_lines(codes_path, (row for _, row in sorted(codes.items())))
    export_lines(products_path, ({'id': key, **value} for key, value in sorted(products.items())))
    save(rxnorm_path, packed(rxnorm) + '\n')
    added = {row['key'].split(':',1)[1] for row in delta}
    resolved = [{'system':system,'code':code,'body':body} for (system,code),body in code_rows(overlay, supplement=False)
                if system == 'NDC' and code in added]
    if len(resolved) != len(delta):
        raise ValueError('glossary builder did not resolve every supplemental NDC')
    export_lines(output / 'resolved-delta.jsonl', resolved)
    staging = output / 'staging'
    staging.mkdir()
    # Require the expected live generation and refuse any staging into it. The
    # deliberate NULL in code violates the candidate table's constraints.
    guard = ('INSERT INTO code_meanings(generation,system,code,body) '
             f"SELECT {generation},'NDC',NULL,'' WHERE coalesce((SELECT generation FROM code_meaning_release WHERE id=1),0)<>{expected_active};\n")
    inserts = []
    rows = [(generation,row['system'],row['code'],packed(row['body'])) for row in resolved]
    for index, sql in enumerate(batches('code_meanings', ('generation','system','code','body'), rows, guard),start=1):
        path = staging / f'{index:04d}.sql'
        write_sql(path, sql)
        inserts.append({'name':path.name, 'bytes':path.stat().st_size, 'sha256':hash_bytes(path)})
    result = {'version':1,'generation':generation,'expected_active':expected_active,
              'added_ndc_codes':len(resolved),'base_code_count':original_count,'expected_total_code_count':len(codes),
              'fda_references_added':len(products)-len(base_products_before),'rxnorm_references_added':len(rxnorm)-len(base_rxnorm_before),
              'ndc_keys_listed':sum('valid' in row['outcomes'] for row in delta),
              'ndc_keys_unlisted':sum(set(row['outcomes']) == {'unlisted'} for row in delta),
              'candidate_rows_sha256':hash_rows(resolved),'input_sha256':{'ndc':hash_bytes(supplement),'refs':hash_bytes(references)},
              'overlay_sha256':{path.name:hash_bytes(path) for path in (codes_path,products_path,rxnorm_path)},'staging':inserts}
    # Keep the additive source alongside the independently reproducible overlay.
    # The publisher and the search builder use this same reviewed file.
    increment = {
        'codes': [codes[row['key']] for row in sorted(delta, key=lambda row: row['key'])],
        'products': {k:products[k] for k in products.keys() - base_products_before},
        'rxnorm': {k:rxnorm[k] for k in rxnorm.keys() - base_rxnorm_before},
        'input_sha256': result['input_sha256'],
    }
    save(output / 'filing-ndc.json', json.dumps(increment, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
    result['supplement_sha256'] = hash_bytes(output / 'filing-ndc.json')
    save(output / 'receipt.json', json.dumps(result,indent=2) + '\n')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('projection', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--generation', type=int, required=True)
    parser.add_argument('--expected-active', type=int, required=True)
    parser.add_argument('--base-overlay', type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(stage(args.projection,args.output,args.generation,args.expected_active,args.base_overlay),indent=2))
    except (ValueError,OSError) as error:
        parser.exit(1,f'{error}\n')


if __name__ == '__main__':
    main()
