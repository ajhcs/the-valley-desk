#!/usr/bin/env python3
"""Rebuild this track's records from inputs/.

    python3 -B project.py

Standard library only. A hospital that a births table does not list has no number of births: never zero.
"""
import csv
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
IN = HERE / 'inputs'
TRACK = HERE.name
COUNTY = json.loads((IN / 'ccn-county.json').read_text())
POS = ('https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/'
       'provider-of-services-file-hospital-non-hospital-facilities')


def lines(name):
    return [json.loads(line) for line in (IN / name).read_text(encoding='utf-8').splitlines()]


def slug(value):
    return re.sub(r'[^a-z0-9]+', '-', value.lower()).strip('-')


def record(kind, source, key, ccn, start, end, url, locator, fields, status='reported', county=None):
    subject = 'facility:' + ccn if ccn else 'site:' + slug(fields['hospital_name_as_reported'])[:40]
    return {'id': f'{TRACK}:{source}:{key}', 'source_id': source, 'subject_id': subject, 'subject_type': 'facility',
            'record_type': kind, 'period_start': start, 'period_end': end, 'county_fips': county or COUNTY.get(ccn),
            'status': status, 'source_record_id': key, 'source_url': url, 'source_locator': locator, 'fields': fields}


def statements():
    """What a named page says about who runs a hospital. Dates are kept only when the page states them."""
    for r in lines('system-statements.jsonl'):
        fields = {'hospital_name_as_reported': r['hospital'], 'health_system': r['system'], 'statement': r['statement'],
                  'page_date': r['as_of'], 'quote': r['quote'], 'page_sha256': r['source_sha256']}
        yield record('hospital-system-statement', 'hospital-system-statements', f"{r['ccn']}-{slug(r['system'])[:40]}", r['ccn'],
                     r['started'], r['ended'], r['source_url'], 'Quoted sentence on the page', fields)


def closures():
    ended = {row[0]: row[5] for row in (line.split('\t') for line in (IN / 'pos-q3-2026-extract.tsv').read_text().splitlines())}
    for r in lines('closed-hospitals.jsonl'):
        end = ended.get(r['ccn'], '')
        end = f'{end[:4]}-{end[4:6]}-{end[6:]}' if re.fullmatch(r'[0-9]{8}', end) else None
        fields = {'hospital_name_as_reported': r['hospital'], 'outcome': r['outcome'], 'closing_date': r['closing_date'],
                  'last_patient_date': r['last_patient_date'], 'medicare_number_ended': end,
                  'medicare_number_now_under': r['successor_ccn'], 'medicare_source_url': POS,
                  'quote': r['quote'], 'page_sha256': r['source_sha256']}
        yield record('hospital-closure', 'hospital-closures', r['ccn'], r['ccn'], None, end, r['source_url'] or POS,
                     'Quoted sentence on the page; Medicare Provider of Services file, Q3 2026' if r['quote']
                     else 'Medicare Provider of Services file, Q3 2026', fields)


def births():
    """Only what a state births table or Medicare's own question says for that same year."""
    for r in csv.DictReader((IN / 'maternity-by-year.csv').open(encoding='utf-8')):
        basis, year, answer = r['basis'], r['year'], r['provides_labor_delivery']
        if basis.startswith('cms-sm7'):
            if year != '2026' or 'Not Available' in r['note']:
                continue
            # The November 2026 release asks about calendar 2025.
            year, status, count = '2025', 'Provides labor and delivery care' if answer == 'yes' else 'Does not provide labor and delivery care', None
            locator = 'Medicare maternal health measure SM-7, release of November 12, 2026'
        elif basis.startswith(('pa-doh-birth', 'nj-doh-')):
            listed = answer == 'yes' or (r['births'] and r['births'] != '0')
            count = int(r['births']) if r['births'] and r['births'] != '0' else None
            status = 'Births reported' if count else 'Listed as a birthing hospital' if listed else "Not in the state's table of hospitals with births"
            locator = f"State births table for {year}: {basis}"
        else:
            continue
        if not r['source_url'].startswith('https://'):
            raise ValueError(f'No source for {r}')
        listed = re.search(r'name as listed: ([^)]*)\)', r['note'])
        campuses = listed.group(1) if listed and ';' in listed.group(1) else None
        if campuses and sum(int(n) for n in re.findall(r' (\d+)(?:;|$)', campuses)) != count:
            raise ValueError(f'Campuses do not add up for {r}')
        fields = {'hospital_name_as_reported': r['hospital'], 'maternity_status': status, 'births': count,
                  'births_added_from': campuses,
                  'births_basis': None if count is None else
                  'Hospital stays for delivery' if 'report-card' in basis else
                  'Live births to New Jersey residents' if 'csection' in basis else 'Births at the hospital'}
        yield record('hospital-births-year', 'hospital-births-by-year', f"{r['ccn'] or slug(r['hospital'])[:40]}-{year}-{slug(basis)}",
                     r['ccn'], year, year, r['source_url'], locator, fields, county=r['county_fips'] or None)


def main():
    (HERE / 'records.jsonl').write_text('')
    for source, rows in (('hospital-system-statements', statements()), ('hospital-closures', closures()), ('hospital-births-by-year', births())):
        rows = sorted(rows, key=lambda r: r['id'])
        if len({r['id'] for r in rows}) != len(rows):
            raise ValueError(f'Repeated record in {source}')
        (HERE / f'records-{source}.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows), encoding='utf-8')
        print(source, len(rows))


if __name__ == '__main__':
    main()
