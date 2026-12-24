"""Earlier years of the New Jersey hospital financial transparency report (calendar 2019-2021).

Run: python3 collect_nj_history.py CACHE --output records-nj-hospital-financial-transparency-2021.jsonl
Each year comes from the newest published edition that carries it: 2019 from the CY19-21 workbook,
2020 from CY20-22, 2021 from CY21-23 (the CY22-24 edition, already loaded, starts at 2022).
Same parsing and not-operating rule as collect.py. Where an older edition prints a net-profit figure
that the chosen edition leaves blank, the older figure is kept as a note, not as the value.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('collect', ROOT / 'collect.py')
collect = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collect)
SOURCE = 'nj-hospital-financial-transparency-2021'
FILES = json.loads((ROOT / 'inputs-nj-history.json').read_text())
EDITIONS = [('nj-2021.xlsx', ('2019', '2020', '2021'), 'CY19-21 workbook'),
            ('nj-2022.xlsx', ('2020', '2021', '2022'), 'CY20-22 workbook'),
            ('nj-2023.xlsx', ('2021', '2022', '2023'), 'CY21-23 workbook')]
USE = {'2019': 'nj-2021.xlsx', '2020': 'nj-2022.xlsx', '2021': 'nj-2023.xlsx'}


def fetch(cache, key):
    path = cache / key
    if path.exists():
        data = path.read_bytes()
    else:
        request = Request(FILES[key]['url'], headers={'User-Agent': 'valley-desk-research/1.0'})
        with urlopen(request, timeout=60) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != FILES[key]['sha256']:
        raise ValueError(f'{key}: changed source bytes require review')
    if not path.exists():
        path.write_bytes(data)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    editions = {}
    for key, years, label in EDITIONS:
        rows = collect.hospital_filings(fetch(args.cache, key), source=SOURCE, years=years,
                                        url=FILES[key]['url'], label=label, expected=48)
        editions[key] = {(r['fields']['hospital_code'], r['fields']['calendar_year']): r for r in rows}
    out = []
    for key, years, label in EDITIONS:
        for (code, year), record in editions[key].items():
            if USE.get(str(year)) != key:
                continue
            profit = record['fields'].get('net_profit') or {}
            if all(v is None for v in profit.values() if not isinstance(v, str)):
                earlier = {k2: editions[k2][(code, year)]['fields']['net_profit'] for k2, _, _ in EDITIONS
                           if k2 != key and (code, year) in editions[k2]
                           and editions[k2][(code, year)]['fields']['net_profit']['income_usd'] is not None}
                if earlier and record['status'] == 'reported':
                    record['fields']['review_note'] = {
                        'field': 'net_profit', 'status': 'blank in the newest edition that carries this year',
                        'earlier_edition_values': {dict((k, l) for k, _, l in EDITIONS)[k2]: v for k2, v in earlier.items()},
                        'reason': 'The chosen edition leaves net income, total revenue and margin blank for this hospital-year; an earlier edition printed the figures shown. They are kept as a note, not as the value.'}
            out.append(record)
    if len(out) != 48 or len({r['id'] for r in out}) != 48:
        raise ValueError('Expected 16 hospitals x 3 years')
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in sorted(out, key=lambda r: r['id'])))
    print(len(out), 'records', sum(r['status'] == 'unavailable' for r in out), 'not operating')


if __name__ == '__main__':
    main()
