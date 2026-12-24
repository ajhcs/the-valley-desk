#!/usr/bin/env python3
"""Reference lookups for the hospital quality tracks: what a CMS footnote means, and who each
measure counts, in CMS's own words. Standard library only.

    python3 -B project.py CACHE_DIRECTORY [--output FOLDER]

CACHE_DIRECTORY holds y9us-9xdf.csv (the pinned CMS Footnote Crosswalk). The measure list comes from the
committed records of waves/hospital-quality and waves/health-measures; the wording is in
measure-population.json, transcribed from the two CMS documents it names (with their SHA-256).
"""
import argparse
import csv
import glob
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
WAVES = HERE.parent
REUSE = 'https://data.cms.gov/about'
ATTR = 'Centers for Medicare & Medicaid Services (CMS)'
TRACK = 'hospital-quality-reference'
POP = 'cms-measure-population-2026-11'


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')


def family(source_id, code):
    if source_id == 'cms-hospital-complications-deaths-2026-11':
        if code.startswith('MORT_30') or code == 'Hybrid_HWM':
            return 'mortality'
        if code == 'COMP_HIP_KNEE':
            return 'hip-knee-complications'
        return 'patient-safety'
    if source_id == 'cms-hospital-readmissions-2026-11':
        if code.startswith(('READM_30', 'Hybrid_HWR')):
            return 'readmission'
        return 'excess-days' if code.startswith('EDAC') else 'outpatient-visits'
    return {
        'cms-hospital-patient-experience-2026-11': 'patient-experience',
        'cms-hospital-timely-care-2026-11': 'timely-care',
        'cms-hospital-maternal-health-2026-11': 'maternal-health',
    }.get(source_id, 'program-score')


def measures():
    found = {}
    for path in sorted(glob.glob(str(WAVES / 'hospital-quality' / 'records*.jsonl'))):
        for line in open(path, encoding='utf-8'):
            r = json.loads(line)
            f = r['fields']
            found.setdefault((r['source_id'], f['measure_id']), (f['measure_label'], f.get('count', {}).get('source_column') if f.get('count') else None))
    for line in open(WAVES / 'health-measures' / 'records.jsonl', encoding='utf-8'):
        r = json.loads(line)
        for part in r['fields']['components'].values():
            found.setdefault(('cms-hospital-hai-2026-11', part['measure_id']), (part['measure_label'], None))
    return found


def project(cache):
    pin = json.loads((HERE / 'inputs.json').read_text())[0]
    raw = (cache / pin['cache_file']).read_bytes()
    if hashlib.sha256(raw).hexdigest() != pin['sha256']:
        raise ValueError('Unreviewed footnote crosswalk bytes')
    notes = list(csv.DictReader(raw.decode('utf-8-sig').splitlines()))
    records = []

    def add(source_id, key, subject, kind, url, locator, fields, release=None):
        records.append(dict(
            id=f'{TRACK}:{source_id}:{key}', source_id=source_id, subject_id=subject, subject_type='reference',
            record_type=kind, period_start=None, period_end=None, county_fips=None, status='reported',
            source_record_id=key, source_url=url, source_locator=locator, fields=fields))

    names = {'*': 'star', '**': 'double-star'}
    for n in notes:
        k = n['Footnote']
        add(pin['source_id'], 'fn-' + names.get(k, slug(k)), 'cms-footnote:' + k, 'cms-footnote', pin['landing'],
            f'CMS y9us-9xdf footnote {k}', {'footnote': k, 'text': n['Footnote Text'], 'applies_to': 'CMS hospital files (HCAHPS, HAI, readmissions, stars, timely care, and others)',
                                           'publisher_release': pin['release']})
    for n in json.loads((HERE / 'irf-footnotes.json').read_text()):
        add('cms-irf-footnotes-2026-09', 'fn-' + n['footnote'], 'cms-irf-footnote:' + n['footnote'], 'cms-footnote',
            'https://data.cms.gov/provider-data/dataset/v9e4-nwhh', f"CMS IRF QRP Data Dictionary Table 10, footnote {n['footnote']}",
            {'footnote': n['footnote'], 'text': n['text'], 'details': n['details'], 'applies_to': 'inpatient rehabilitation facility provider data (v9e4-nwhh)',
             'publisher_release': '2026-09-23'})
    spec = json.loads((HERE / 'measure-population.json').read_text())
    for (source_id, code), (label, count_column) in sorted(measures().items()):
        fam = 'infections' if source_id == 'cms-hospital-hai-2026-11' else family(source_id, code)
        f = spec['families'][fam]
        doc = spec['documents'][f['document']]
        add(POP, f'{slug(source_id)}--{slug(code)}', f'cms-measure:{code}', 'measure-population', doc['url'],
            f'{doc["title"]}: {f["section"]}', {
                'measure_id': code, 'measure_label': label, 'origin_source_id': source_id, 'population_group': fam,
                'who_is_counted': f['who'], 'population_stated_by_medicare': f['population_stated'],
                'medicare_wording': f['quote'] or None, 'wording_document': doc['title'], 'wording_document_sha256': doc['sha256'],
                'wording_section': f['section'], 'count_column': count_column,
                'national_comparison_published': f['comparison_published'], 'comparison_note': f['comparison_note'] or None})
    return records


def sources():
    pin = json.loads((HERE / 'inputs.json').read_text())[0]
    return [
        {'source_id': pin['source_id'], 'publisher': 'Centers for Medicare & Medicaid Services', 'title': pin['title'],
         'url': pin['landing'], 'reuse_evidence_url': REUSE, 'attribution': ATTR},
        {'source_id': 'cms-irf-footnotes-2026-09', 'publisher': 'Centers for Medicare & Medicaid Services',
         'title': 'Inpatient Rehabilitation Facility Quality Reporting Program data dictionary: footnote descriptions',
         'url': 'https://data.cms.gov/provider-data/dataset/v9e4-nwhh', 'reuse_evidence_url': 'https://data.cms.gov/provider-data/about', 'attribution': ATTR},
        {'source_id': POP, 'publisher': 'Centers for Medicare & Medicaid Services',
         'title': 'Who each hospital quality measure counts (from CMS data dictionary and public reporting guide)',
         'url': 'https://data.cms.gov/provider-data/topics/hospitals', 'reuse_evidence_url': REUSE, 'attribution': ATTR},
    ]


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cache', type=Path)
    cli.add_argument('--output', type=Path, default=HERE)
    args = cli.parse_args()
    rows = project(args.cache)
    if len({r['id'] for r in rows}) != len(rows):
        raise ValueError('Repeated reference keys')
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'records.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n' for r in sorted(rows, key=lambda r: r['id'])))
    (args.output / 'sources.json').write_text(json.dumps(sources(), indent=2) + '\n')
    refresh = [{'source_id': s['source_id'], 'mode': 'review', 'interval_days': 90, 'probes': [s['url']]} for s in sources()]
    (args.output / 'refresh.json').write_text(json.dumps(refresh, indent=2) + '\n')
    print(len(rows), 'records')


if __name__ == '__main__':
    main()
