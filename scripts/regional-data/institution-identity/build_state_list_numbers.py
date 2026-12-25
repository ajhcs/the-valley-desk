#!/usr/bin/env python3
"""Build state-list-numbers.json: the Medicare number, or the reason there is none, for each hospital on the two state lists.

usage: build_state_list_numbers.py [--check]

Read from the reviewed state-facility-ccn.csv, then from the hospital roster's reviewed CMS identities for
Pennsylvania facility numbers added to the list since. The state list gives the two veterans hospitals no
facility number, so they are paired by the row's own id. Standard library only.
"""
import csv
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'state-list-numbers.json'
ROSTER = HERE.parent / 'hospital-coverage/roster'
VETERANS = {'pasda:202612:objectid:227': '7401VA', 'pasda:202612:objectid:230': '7404 VA'}
NONE_FOUND = 'No Medicare hospital enrollment found for this hospital'
# The November 2026 CMS enrollment file has no row for this hospital's reviewed NPI (roster/reviewed-additional.jsonl).
NO_ENROLLMENT = {'51290101'}


def build():
    out = {}
    with open(HERE / 'state-facility-ccn.csv', encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            out[row['facility_id']] = {'ccn': row['ccn']} if row['ccn'] else {'reason': NONE_FOUND}
    found = {}
    for line in (ROSTER / 'identities.jsonl').read_text(encoding='utf-8').splitlines():
        row = json.loads(line)
        if row['namespace'] == 'cms-ccn' and row['site_id'].startswith('pa:'):
            found.setdefault(row['site_id'][3:], set()).add(row['identifier'])
    for facility, numbers in found.items():
        if facility.isdigit() and facility not in out and len(numbers) == 1:
            out[facility] = {'ccn': min(numbers)}
    out.update({facility: {'reason': NONE_FOUND} for facility in NO_ENROLLMENT if facility not in out})
    out.update({row: out[facility] for row, facility in VETERANS.items()})
    return dict(sorted(out.items()))


if __name__ == '__main__':
    text = json.dumps(build(), indent=1) + '\n'
    if '--check' in sys.argv:
        sys.exit(0 if OUT.read_text(encoding='utf-8') == text else 'state-list-numbers.json is stale; run build_state_list_numbers.py')
    OUT.write_text(text, encoding='utf-8')
