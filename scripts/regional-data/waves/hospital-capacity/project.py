"""Project PA 2025 workbooks and NJ 2025–2026 Q3 staffing from local cached source files."""
import argparse
import json
from pathlib import Path

import nj_reports
import pa_reports

HERE = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Directory for publisher workbooks, HTML and license index')
    parser.add_argument('--output', type=Path, default=HERE/'records.jsonl')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    rows = sorted([*pa_reports.collect(args.cache), *nj_reports.collect(args.cache)], key=lambda row: row['id'])
    if len({r['id'] for r in rows}) != len(rows):
        raise ValueError('Duplicate facility, period or unit in publisher tables')
    for source, region in [(pa_reports.SOURCE, pa_reports.REGION), (nj_reports.SOURCE, nj_reports.REGION)]:
        counties = {r['county_fips'] for r in rows if r['source_id'] == source}
        if counties != set(region.values()):
            raise ValueError(f'Incomplete county coverage for {source}')
    tmp = args.output.with_suffix('.jsonl.next')
    tmp.write_text(''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in rows))
    tmp.replace(args.output)


if __name__ == '__main__':
    main()
