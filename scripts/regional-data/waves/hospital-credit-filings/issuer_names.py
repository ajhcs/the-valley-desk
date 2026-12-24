#!/usr/bin/env python3
"""One name for each bond issuer (D275).

    python3 issuer_names.py [--check]

Bond issuers are typed by each organization every year, so one authority appears under many spellings, and the
issuer tax number is sometimes mistyped or is the filer's own. The name is therefore settled by the spelling
(rules below, read by hand against every spelling), and the number is kept as filed.

Adds to every record of both bond files:
  issuer_name         the one name used on pages
  issuer_number_note  present when the number on the filing is not the number most filings give for that issuer,
                      or is the filer's own number
and writes issuer-names.json: each issuer, its spellings, the numbers filed with counts, and its row count.
With --check nothing is written; the exit status says whether files are up to date.
"""
import collections
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FILES = ('records.jsonl', 'records-irs-hospital-tax-exempt-bonds-parent-filers.jsonl')
RULES = [
 (r'PA HIGHER ED|PHEFA|PENNSYLVANIA HIGHER ED|PHILADELPHIA HIGHER EDUC','Pennsylvania Higher Educational Facilities Authority'),
 (r'WASHINGTON COUNTY','Washington County Authority'),
 (r'HOSPITALS? (AND|&) HIGHER ED|HOSP & HIGHER ED|THE HOSPITALS AND HIGHER|THE HOSPITALS & HIGHER','Hospitals and Higher Education Facilities Authority of Philadelphia'),
 (r'PHILA(DELPHIA)? ?AUTHORITY (FOR|OR) IND|PHILAAUTHORITY FOR IND','Philadelphia Authority for Industrial Development'),
 (r'NJ HEALTH ?CARE|NEW JERSEY HEALTH ?CARE','New Jersey Health Care Facilities Financing Authority'),
 (r'LEHIGH COUNTY GENERAL','Lehigh County General Purpose Authority'),
 (r'ISSUED BY LEHIGH','Lehigh County General Purpose Authority'),
 (r'NORTHAMPTO[MN] COUNTY GEN|NORTHAMPTON COUNTY GENEAL|ISSUED BY NORTHAMPTON','Northampton County General Purpose Authority'),
 (r'CHESTER COUNTY HEALTH','Chester County Health and Education Facilities Authority'),
 (r'S(AIN)?T\.? MARY HOSPITAL AUTH','Saint Mary Hospital Authority'),
 (r'MONTGOMERY (COUNTY|CTY) HIGHER','Montgomery County Higher Education and Health Authority'),
 (r'MONTGOMERY (COUNTY|CTY) IND','Montgomery County Industrial Development Authority'),
 (r'DOYLESTOWN HOSP','Doylestown Hospital Authority'),
 (r'CAMDEN COUNTY IMPROVEMENT','Camden County Improvement Authority'),
 (r'DELAWARE HLTH','Delaware Health Facilities Authority'),
 (r'BERKS COUNTY (MUN|MIN)|THE BERKS COUNTY M','Berks County Municipal Authority'),
 (r'BERKS COUNTY IND','Berks County Industrial Development Authority'),
 (r'BUCKS COUNTY IND','Bucks County Industrial Development Authority'),
 (r'TELFORD IND','Telford Industrial Development Authority'),
 (r'NEW JERSEY ECONOMIC DEV','New Jersey Economic Development Authority'),
 (r'(PA|PENNSYLVANIA) ECONOMIC DEVELOPMENT FIN','Pennsylvania Economic Development Financing Authority'),
 (r'^PUBLIC FINANCE AUTHORITY','Public Finance Authority'),
 (r'^NATIONAL FINANCE AUTHORITY','National Finance Authority'),
]


def canon(name):
    upper = (name or '').upper()
    for pattern, issuer in RULES:
        if re.search(pattern, upper):
            return issuer
    raise ValueError(f'issuer spelling without a rule: {name!r}')


def main():
    loaded = {name: [json.loads(line) for line in (HERE / name).read_text(encoding='utf-8').splitlines()] for name in FILES}
    numbers = collections.defaultdict(collections.Counter)
    others = collections.defaultdict(collections.Counter)  # numbers that are not the filer's own
    spellings = collections.defaultdict(collections.Counter)
    for rows in loaded.values():
        for row in rows:
            fields = row['fields']
            issuer = canon(fields['issuer_name_as_filed'])
            numbers[issuer][fields['bond_issuer_ein']] += 1
            if fields['bond_issuer_ein'] != fields.get('filer_ein'):
                others[issuer][fields['bond_issuer_ein']] += 1
            spellings[issuer][fields['issuer_name_as_filed']] += 1
    usual = {issuer: (others[issuer] or counts).most_common(1)[0][0] for issuer, counts in numbers.items()}
    for rows in loaded.values():
        for row in rows:
            fields = row['fields']
            issuer = canon(fields['issuer_name_as_filed'])
            fields['issuer_name'] = issuer
            fields.pop('issuer_number_note', None)
            number = fields['bond_issuer_ein']
            if number == fields.get('filer_ein'):
                fields['issuer_number_note'] = 'The number filed is the filer\'s own, not the issuer\'s.'
            elif number != usual[issuer]:
                fields['issuer_number_note'] = f'The number filed differs from {usual[issuer]}, the number most filings give for this issuer.'
    table = [{'issuer_name': issuer, 'usual_number': usual[issuer], 'numbers_filed': dict(numbers[issuer].most_common()),
              'spellings': len(spellings[issuer]), 'rows': sum(numbers[issuer].values())} for issuer in sorted(numbers)]
    outputs = {name: ''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows) for name, rows in loaded.items()}
    outputs['issuer-names.json'] = json.dumps(table, indent=1, ensure_ascii=False) + '\n'
    stale = [name for name, text in outputs.items() if not (HERE / name).exists() or (HERE / name).read_text(encoding='utf-8') != text]
    if '--check' in sys.argv:
        if stale:
            raise SystemExit('out of date: ' + ', '.join(stale))
        print('issuer names are up to date')
        return
    for name in stale:
        (HERE / name).write_text(outputs[name], encoding='utf-8')
    print(f'{len(table)} issuers, {sum(len(c) for c in spellings.values())} spellings; wrote {len(stale)} files')


if __name__ == '__main__':
    main()
