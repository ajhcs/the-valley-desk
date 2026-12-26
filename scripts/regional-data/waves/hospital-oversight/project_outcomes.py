"""Derive the outcome of each regional hospital survey visit from the CMS Hospital 2567s workbook.

Reads the same pinned workbook and Provider of Services file named in inputs.json.
Writes records-cms-hospital-2567-outcomes.jsonl (derived result and safe fields only).
With --narratives it also writes the full statement text, with identifying-detail screen flags,
to a gzip file meant for owner review. That file is never part of the wave.

Usage: python3 project_outcomes.py CACHE_DIR [--narratives PATH]
CACHE_DIR must hold qcor.xlsx and pos.csv exactly as collect.py expects.
"""
import argparse
import csv
import gzip
import hashlib
import json
import re
import zipfile
from collections import defaultdict
from pathlib import Path
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
INPUTS = json.loads((HERE / 'inputs.json').read_text())
TRACK = 'hospital-oversight'
SOURCE = 'cms-hospital-2567-outcomes'
URL = 'https://qcor.cms.gov/downloadHospital2567'
REGION = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'

NEGATED = [r'(was|were|is|are) not substantiated', r'unsubstantiated', r'not been substantiated',
           r'no (substantiated|violations?|citations?|deficienc\w+)( (were|was))?( (cited|identified|found))?']
CITED = [r'\bsubstantiated\b', r'\b(was|were|is|are|found|determined|identified|cited)[^.]{0,40}\bnon-?compliance',
         r'\bnon-?compliance (was|is|were|existed|on)', r'not in compliance', r'out of compliance', r'in violation',
         r'deficienc(y|ies) (was|were) (cited|identified|found)', r'condition[- ]level (deficienc|non)', r'plan of correction']
OK = [r'(in|substantial|substantially in) compliance', r'(was|is|were|are|in) compliance', r'no deficienc',
      r'no violations?', r'unsubstantiated', r'not substantiated', r'no citations?']
SCREEN = {'age': r'\b\d{1,3}[- ]?(year|yr)s?[- ]?old\b|\bage[d]? \d{1,3}\b',
          'patient_or_resident_number': r'\b(patient|resident|pt)\s?#?\s?\d{1,3}\b',
          'record_number_or_birth_date': r'\b(mrn|medical record (number|#)|dob|date of birth)\b',
          'phone_number': r'\(?\d{3}\)?[- ]\d{3}-\d{4}',
          'titled_name': r'\b(Dr\.|Nurse|RN|MD)\s+[A-Z][a-z]+'}


def norm(text):
    return ' '.join(text.split()).lower()


LEVELS = ('Standard', 'Condition', 'Element')


def opening(row):
    # K0000 carries type Standard in this release but explicitly disclaims a citation.
    return row['tag'].endswith('0000') or norm(row.get('desc', '')) == 'initial comments - not a deficiency citation'


def citation(row):
    return bool(row['tag']) and row['tagtype'] in LEVELS and not opening(row)


def classify(rows):
    if any(citation(r) for r in rows):
        return 'deficiencies cited', 'tags cited are published for this visit'
    # Only A0000 is interpreted. Other opening tags can still contain text.
    memo = ' '.join(norm(r['text']) for r in rows if r['tag'] == 'A0000').strip()
    if not memo:
        return 'not stated', 'no qualifying citation tag or A0000 text to classify'
    stripped = memo
    for pattern in NEGATED:
        stripped = re.sub(pattern, ' ', stripped)
    if any(re.search(p, stripped) for p in CITED):
        return 'deficiencies cited', 'opening comment text states a finding'
    if any(re.search(p, memo) for p in OK):
        return 'no deficiencies', 'opening comment text states compliance or no deficiencies'
    return 'not stated', 'opening comment text does not state the outcome'


def tag_fields(tags):
    cited = [t for t in tags if citation(t)]
    return {
        **{f'{level.lower()}_tags_cited': sum(t['tagtype'] == level for t in cited) for level in LEVELS},
        'opening_comment_posted': any(opening(t) and t['text'].strip() for t in tags),
        'findings_text_published_by_cms': any(t['text'].strip() for t in cited),
    }


def providers(pos):
    with open(pos, encoding='cp1252', newline='') as stream:
        return {r['PRVDR_NUM']: r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] for r in csv.DictReader(stream)
                if r['PRVDR_CTGRY_CD'] == '01' and r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] in REGION}


def rows(xlsx, ccns):
    with zipfile.ZipFile(xlsx) as book, book.open('xl/worksheets/sheet1.xml') as stream:
        for _, row in ET.iterparse(stream, events=('end',)):
            if row.tag != NS + 'row':
                continue
            first = row[0].findtext('.//' + NS + 't') if len(row) else None
            if first in ccns and row.get('r') != '1':
                c = {re.sub(r'\d+$', '', x.attrib['r']): ''.join(x.itertext()) for x in row}
                yield {'ccn': first, 'name': c.get('B', '').strip(), 'event': c.get('I', '').strip(),
                       'date': c.get('J', '').strip(), 'type': c.get('K', '').strip(), 'tag': c.get('L', '').strip(),
                       'desc': c.get('M', '').strip(), 'tagtype': c.get('N', '').strip(),
                       'text': ''.join(c.get(k, '') for k in 'OPQR')}
            row.clear()


def check_input(path):
    with path.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != INPUTS[path.name]['sha256']:
            raise ValueError(f'{path.name} differs from the reviewed release')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=HERE / f'records-{SOURCE}.jsonl')
    parser.add_argument('--narratives', type=Path)
    args = parser.parse_args()
    for name in ('pos.csv', 'qcor.xlsx'):
        check_input(args.cache / name)
    county = providers(args.cache / 'pos.csv')
    events = defaultdict(list)
    for r in rows(args.cache / 'qcor.xlsx', county):
        events[(r['ccn'], r['event'], r['date'])].append(r)
    records, narrative = [], []
    for (ccn, event, day), tags in sorted(events.items()):
        result, basis = classify(tags)
        flagged = sorted({k for t in tags for k, p in SCREEN.items()
                          if re.search(p, t['text'], 0 if k == 'titled_name' else re.I)})
        records.append({
            'id': f'{TRACK}:survey-outcome:{ccn}:{event}:{day}', 'source_id': SOURCE,
            'subject_id': f'facility:{ccn}', 'subject_type': 'facility', 'record_type': 'hospital-survey-outcome',
            'period_start': day, 'period_end': day, 'county_fips': county[ccn], 'status': 'reported',
            'source_record_id': f'{ccn}:{event}:{day}', 'source_url': URL,
            'source_locator': f'Hospital 2567s worksheet, CCN {ccn}, survey event {event}, {day}',
            'fields': {
                'facility_name_as_reported': tags[0]['name'], 'ccn': ccn, 'survey_event_id': event,
                'survey_type': tags[0]['type'], 'outcome': result, 'outcome_basis': basis,
                'derived_by': 'Valley Desk, from the opening comment tag text and tag types published by CMS',
                **tag_fields(tags),
                'findings_text_screen': ('identifying-detail patterns found; held for owner review' if flagged
                                         else 'no identifying-detail patterns found; held for owner review'),
                'findings_text_screen_patterns': flagged,
            }})
        if args.narratives:
            for t in tags:
                narrative.append({**t, 'screen_flags': [k for k, p in SCREEN.items()
                                                        if re.search(p, t['text'], 0 if k == 'titled_name' else re.I)]})
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in records),
                           encoding='utf-8')
    if args.narratives:
        with open(args.narratives, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as z:
            for n in narrative:
                z.write((json.dumps(n, ensure_ascii=False) + '\n').encode())
    print(len(records), 'visits')


if __name__ == '__main__':
    main()
