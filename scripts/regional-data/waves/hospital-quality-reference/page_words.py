#!/usr/bin/env python3
"""Build page-words.json: Medicare's footnotes, and who each hospital measure counts, for pages that print them.

usage: page_words.py [--check]

Both come from this folder's reviewed records.jsonl. Standard library only.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'page-words.json'
# The words beside a figure for each patient group, matched to the start of the reviewed text. None: no patient group.
SHORT = {
    'A Medicare payment-program': None,
    'Patients electively admitted for primary total hip': 'Medicare patients',
    'Medicare patients.': 'Medicare patients',
    'Adult Medicare beneficiaries': 'Adult Medicare patients',
    "All patients treated in the hospital's acute care units": 'All patients in the units CMS counts',
    "CMS's dictionary and public reporting guide do not state": None,
    'Adult patients who stayed in the hospital': 'Adult inpatients surveyed after discharge',
    'Outpatients:': 'Outpatients',
    'Adults and children treated at hospitals': 'Medicare and other patients the measure applies to',
}


def build():
    footnotes, groups, measures = {}, [], {}
    for line in (HERE / 'records.jsonl').read_text(encoding='utf-8').splitlines():
        row = json.loads(line)
        fields = json.loads(row['fields']) if isinstance(row['fields'], str) else row['fields']
        if row['record_type'] == 'cms-footnote' and 'CMS hospital files' in fields['applies_to']:
            footnotes[fields['footnote']] = fields['text']
        elif row['record_type'] == 'measure-population':
            if fields['who_is_counted'] not in groups:
                groups.append(fields['who_is_counted'])
            measures[f"{fields['origin_source_id']}/{fields['measure_id'].upper()}"] = groups.index(fields['who_is_counted'])
    shown = []
    for text in groups:
        short, = [short for start, short in SHORT.items() if text.startswith(start)]
        shown.append({'short': short, 'text': text})
    irf = {row['footnote']: row['text'] for row in json.loads((HERE / 'irf-footnotes.json').read_text(encoding='utf-8'))}
    return {'footnotes': dict(sorted(footnotes.items())), 'irf_footnotes': irf, 'groups': shown, 'measures': dict(sorted(measures.items()))}


if __name__ == '__main__':
    text = json.dumps(build(), ensure_ascii=False, indent=1) + '\n'
    if '--check' in sys.argv:
        sys.exit(0 if OUT.read_text(encoding='utf-8') == text else 'page-words.json is stale; run page_words.py')
    OUT.write_text(text, encoding='utf-8')
