#!/usr/bin/env python3
"""Build pa-respiratory-cases-2025-2026.csv.gz: Pennsylvania's 2025-2026 cumulative influenza and RSV case counts by county.

Usage: pa-respiratory-cases-2025-2026.py RAW_DIR [OUT_FILE]
data.pa.gov resource mrpb-ugjv now serves the 2026-2027 season, so the 2025-2026 rows come from Internet Archive copies of the
same public JSON: pa_flu_wb_20251205202520.json (cases reported 2025-09-28 to 2025-11-29, influenza only) and
pa_flu_wb_20260622171939.json (2025-09-28 to 2026-06-13, influenza and RSV). Counts are cumulative from the season start.
Missing numbers are kept missing: the publisher redacts counties with 1 to 4 cases.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write, COUNTIES

PA = {'BUCKS': '42017', 'CHESTER': '42029', 'DELAWARE': '42045', 'MONTGOMERY': '42091', 'PHILADELPHIA': '42101'}
FIELDS = [('influenza_cases', 'influenza-cases-cumulative', 'Influenza cases reported this season, running total'),
          ('rsv_cases', 'rsv-cases-cumulative', 'RSV cases reported this season, running total')]
FILES = ['pa_flu_wb_20251205202520.json', 'pa_flu_wb_20260622171939.json']


def main(raw, out):
    rows = []
    for name in FILES:
        for r in json.load(open(os.path.join(raw, name))):
            if r['county'] not in PA:
                continue
            f = PA[r['county']]
            period = '%s/%s' % (r['start_date'][:10], r['end_date'][:10])
            for field, key, label in FIELDS:
                if name.startswith('pa_flu_wb_2025') and field == 'rsv_cases':
                    continue  # the December 2025 copy has no RSV column
                row = dict(geo_type='county', geo_code=f, geo_name=COUNTIES[f].split(',')[0], county_fips=f, measure='pa-' + key,
                           measure_label=label, unit='cases', topic='Respiratory illness', period=period,
                           other='cumulative · county of the reporting provider · provisional · archive copy')
                if field in r:
                    row.update(value=int(r[field]), status='reported')
                else:
                    row.update(status='suppressed')
                rows.append(row)
    return write(rows, out)


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pa-respiratory-cases-2025-2026.csv.gz')
    print(main(raw, out))
