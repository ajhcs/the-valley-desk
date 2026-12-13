"""Reproduce the Commons utilization records from CMS cost reports and New Jersey licensing and maternal reports."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.request import Request, urlopen

import cost_report_rows
import nj_maternal
import nj_profiles

HERE = Path(__file__).resolve().parent


def collect(cache):
    """CMS utilization rows from the pinned public use files (cached, else fetched), by the shared projection."""
    rows = []
    for year, source in cost_report_rows.releases().items():
        f = cache / f'cost-{year}.csv'
        if f.is_file():
            raw = f.read_bytes()
        else:
            req = Request(source['url'], headers={'User-Agent': 'valley-desk-research/1.0'})
            with urlopen(req, timeout=60) as res:
                raw = res.read()
        if hashlib.sha256(raw).hexdigest() != source['sha256']:
            raise ValueError(f'{year}: CMS changed the reviewed release')
        if not f.exists():
            f.write_bytes(raw)
        rows.extend(cost_report_rows.utilization_records(year, raw.decode('utf-8-sig'), source['url']))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=HERE / 'records.jsonl')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    rows = collect(args.cache) + nj_profiles.collect(args.cache / 'profiles') + nj_maternal.collect(args.cache / 'maternal')
    if len(rows) != len({r['id'] for r in rows}):
        raise ValueError('Duplicate regional report IDs')
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in sorted(rows, key=lambda r: r['id'])))


if __name__ == '__main__':
    main()
