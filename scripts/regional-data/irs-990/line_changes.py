#!/usr/bin/env python3
"""Marks for amounts that jump or are restated between consecutive fiscal years (D007).

    python3 line_changes.py [--check]

Reads amounts.json, filings.json, return-status.json, measures.json and change-explanations.json and writes
line-changes.json (with --check: compares instead of writing). Nothing filed is changed; the marks sit beside the amounts.

- restated_opening: the opening total assets of a return differ from the previous year's closing total assets by more
  than one dollar, for two returns whose periods run on from one another.
- jumps: two Schedule H lines that both returned positive amounts in consecutive years and moved by more than twofold:
  charity care and Medicaid added together (comparing the total, not the parts), and total community benefits.
  A line the filer left blank in either year is not compared.
Each mark carries the filer's own explanation from Schedule O where the return gives one, else "Filer gives no reason".
"""
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
NO_REASON = 'Filer gives no reason'
OPENING = ('IRS990/TotalAssetsBOYAmt', 'IRS990/TotalAssets/BOY', 'IRS990/TotalAssetsGrp/BOYAmt', 'IRS990/TotalAssetsBOY')
CLOSING = ('IRS990/TotalAssetsEOYAmt', 'IRS990/TotalAssets/EOY', 'IRS990/TotalAssetsGrp/EOYAmt', 'IRS990/TotalAssetsEOY')
LINES = {'charity-care-and-medicaid': ('financial-assistance', 'unreimbursed-medicaid'),
         'total-community-benefits': ('total-community-benefits',)}
EXPLANATION_KEY = {'charity-care-and-medicaid': 'charity_care_and_medicaid', 'total-community-benefits': 'total_community_benefits'}


def load(name):
    return json.loads((HERE / name).read_text())


def build():
    amounts, filings = dict(load('amounts.json')), load('filings.json')
    status = {row['return_id']: row for row in load('return-status.json')}
    measures, explained = load('measures.json'), load('change-explanations.json')
    by_path = defaultdict(list)
    for key, measure in measures.items():
        for path in measure['paths']:
            by_path[path].append(key)
    opening = [k for p in OPENING for k in by_path.get(p, [])]
    closing = [k for p in CLOSING for k in by_path.get(p, [])]

    def first(return_id, keys):
        for key in keys:
            value = amounts[return_id].get(key)
            if value is not None:
                return value

    chosen = {}
    for filing in sorted(filings, key=lambda f: f['return_id']):
        if filing['replaced_by']:
            continue
        key = (filing['ein'], filing['period_end'])
        if key not in chosen or filing['amended_return_marked']:
            chosen[key] = filing
    by_filer = defaultdict(list)
    for (ein, _), filing in chosen.items():
        by_filer[ein].append(filing)

    def line_total(filing, slugs):
        lines = status[filing['return_id']]['schedule_h_lines']
        if not isinstance(lines, dict):
            return None
        total = 0
        for slug in slugs:
            value = amounts[filing['return_id']].get(slug)
            if lines.get(slug) != 'reported' or value is None:
                return None
            total += value
        return total

    restated, jumps, pairs = [], [], 0
    for ein in sorted(by_filer):
        series = sorted(by_filer[ein], key=lambda f: f['period_end'])
        for before, now in zip(series, series[1:]):
            if (date.fromisoformat(now['period_start']) - date.fromisoformat(before['period_end'])).days != 1:
                continue
            closed, opened = first(before['return_id'], closing), first(now['return_id'], opening)
            if closed is not None and opened is not None:
                pairs += 1
                if abs(closed - opened) > 1:
                    restated.append({'ein': ein, 'return_id': now['return_id'], 'period_end': now['period_end'],
                                     'previous_period_end': before['period_end'], 'previous_closing_assets': closed,
                                     'opening_assets': opened, 'difference': opened - closed,
                                     'explanation': explained['restated_opening'].get(now['return_id'], {}).get('text', NO_REASON)})
            for line, slugs in LINES.items():
                old, new = line_total(before, slugs), line_total(now, slugs)
                if old and new and old > 0 and new > 0 and (new / old > 2 or new / old < 0.5):
                    jumps.append({'ein': ein, 'return_id': now['return_id'], 'period_end': now['period_end'], 'line': line,
                                  'previous_period_end': before['period_end'], 'previous': old, 'current': new,
                                  'times': round(new / old, 2),
                                  'explanation': explained[EXPLANATION_KEY[line]].get(now['return_id'], {}).get('text', NO_REASON)})
    return {'pairs_compared': pairs, 'restated_opening': restated, 'jumps': jumps,
            'named_organizations': explained['named_organizations']}


def main():
    result = json.dumps(build(), indent=1, sort_keys=True) + '\n'
    target = HERE / 'line-changes.json'
    if '--check' in sys.argv:
        if target.read_text() != result:
            raise SystemExit('line-changes.json is out of date')
        print('line-changes.json matches')
    else:
        target.write_text(result)
        print(f'wrote {target.name}')


if __name__ == '__main__':
    main()
