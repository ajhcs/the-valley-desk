"""The CMS Hospital Provider Cost Report rows the Commons tracks use, kept as exact source lines.

`cost-report-rows.json` holds, for each pinned release in releases.json, the header and every source
line that the finance track, the utilization track or the 2024 coverage input could select: a row
whose filed state and county are one of the nine counties, or a row that a reviewed location record
matches (cost_report_county.place), including Reading, which is filed under Montgomery and located
in Berks. Each line keeps its line number in the public use file and the sha256 of its bytes
without the CRLF terminator. Tests rebuild every derived record from these lines without the CMS
files; with the CMS files at hand they also prove the lines are the files' own.

Regenerate: python3 -B cost_report_rows.py FOLDER, where FOLDER holds CostReport_YYYY_Final.csv
(or cost-YYYY.csv) for every release in releases.json.
"""

import csv
from datetime import datetime
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
import sys

import cost_report_county

HERE = Path(__file__).resolve().parent
ROWS = HERE / 'cost-report-rows.json'
RELEASES = HERE / 'releases.json'
REGIONAL = HERE.parents[1]
COUNTIES = {
    ('PA', 'BUCKS'): '42017', ('PA', 'CHESTER'): '42029', ('PA', 'DELAWARE'): '42045',
    ('PA', 'MONTGOMERY'): '42091', ('PA', 'PHILADELPHIA'): '42101',
    ('NJ', 'BURLINGTON'): '34005', ('NJ', 'CAMDEN'): '34007',
    ('NJ', 'GLOUCESTER'): '34015', ('NJ', 'MERCER'): '34021',
}
# Exact public-use-file labels preserve the reporting scope and Title V/XVIII/XIX distinctions.
STATISTICS = [
    'FTE - Employees on Payroll', 'Number of Interns and Residents (FTE)',
    'Number of Beds', 'Number of Beds + Total for all Subproviders', 'Total Bed Days Available',
    'Hospital Number of Beds For Adults & Peds', 'Hospital Total Bed Days Available For Adults & Peds',
]
for unit in ['Days', 'Discharges']:
    for payer in ['Title V', 'Title XVIII', 'Title XIX', '(V + XVIII + XIX + Unknown)']:
        STATISTICS.extend([f'Total {unit} {payer}', f'Hospital Total {unit} {payer} For Adults & Peds'])
TERMINATOR = b'\r\n'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def releases():
    return json.loads(RELEASES.read_text())


def selected(year, row):
    """A row some track or coverage input can select: filed in the nine counties, or matched by a reviewed location."""
    if (row['State Code'].strip().upper(), row['County'].strip().upper()) in COUNTIES:
        return True
    county, reviewed = cost_report_county.place(year, row)
    return county is not None or reviewed is not None


def extract(year, raw):
    """The kept header and lines of one pinned public use file."""
    pin = releases()[year]
    if digest(raw) != pin['sha256']:
        raise ValueError(f'{year}: the file is not the pinned CMS release')
    if not raw.endswith(TERMINATOR):
        raise ValueError(f'{year}: expected CRLF line endings')
    lines = raw[:-len(TERMINATOR)].split(TERMINATOR)
    header = lines[0].decode('utf-8-sig')
    names = next(csv.reader([header]))
    kept = []
    for number, line in enumerate(lines[1:], start=2):
        text = line.decode('utf-8')
        values = next(csv.reader([text]))
        if len(values) != len(names):
            raise ValueError(f'{year}: line {number} is not one CSV record')
        row = dict(zip(names, values))
        if selected(year, row):
            kept.append({'line': number, 'rpt_rec_num': row['rpt_rec_num'].strip(),
                         'provider_ccn': row['Provider CCN'].strip(), 'sha256': digest(line), 'text': text})
    return {'url': pin['url'], 'sha256': pin['sha256'], 'lines_in_file': len(lines),
            'header_sha256': digest(lines[0]), 'header': header, 'rows': kept}


def load():
    """The kept rows, each checked against its recorded line hash."""
    return check(json.loads(ROWS.read_text()))


def check(data):
    """Refuse kept rows that name another release or whose text differs from its recorded hash."""
    pins = releases()
    if set(data['releases']) != set(pins):
        raise ValueError('cost-report-rows.json and releases.json name different releases')
    for year, release in data['releases'].items():
        if (release['url'], release['sha256']) != (pins[year]['url'], pins[year]['sha256']):
            raise ValueError(f'{year}: kept rows come from another file than the pinned release')
        if digest(release['header'].encode('utf-8')) != release['header_sha256']:
            raise ValueError(f'{year}: the kept header differs from its hash')
        numbers = [row['line'] for row in release['rows']]
        if numbers != sorted(set(numbers)):
            raise ValueError(f'{year}: kept lines repeat or are out of order')
        for row in release['rows']:
            if digest(row['text'].encode('utf-8')) != row['sha256']:
                raise ValueError(f'{year}: line {row["line"]} differs from its hash')
    return data


def body(year, data=None):
    """The kept header and lines as a CSV file body with the source's own line endings."""
    release = (data or load())['releases'][year]
    return TERMINATOR.join([release['header'].encode('utf-8'), *(row['text'].encode('utf-8') for row in release['rows'])]) + TERMINATOR


def number(text):
    if not text.strip():
        return None
    n = Decimal(text)
    if not n.is_finite():
        raise ValueError(f'Invalid source value {text!r}')
    return int(n) if n == n.to_integral_value() else float(n)


def utilization_records(year, text, url):
    """Utilization records, and the 2024 location-supplement finance records, from one release's CSV text."""
    existing_finance = json.loads((REGIONAL / 'commons/cms-hospital-cost-report-2024.json').read_text())
    financial_measures = [column['field'] for column in existing_finance['measure']['columns']]
    table = csv.DictReader(io.StringIO(text))
    if set(STATISTICS) - set(table.fieldnames):
        raise ValueError(f'{year}: missing projected fields')
    source_id = f'cms-hospital-utilization-{year}'
    rows = []
    for item in table:
        # The Commons county rule (cost_report_county.py): a reviewed location fills a missing
        # county cell or replaces the exact filed county it contradicts. Outside the nine drops it.
        county, match = cost_report_county.place(year, item)
        evidence = {'county_evidence_url': match['evidence_url']} if match else {}
        if county not in COUNTIES.values():
            continue
        report_id, ccn = item['rpt_rec_num'], item['Provider CCN']
        stats = {k: number(item[k]) for k in STATISTICS}
        dates = [datetime.strptime(item[k], '%m/%d/%Y').date().isoformat()
                 for k in ['Fiscal Year Begin Date', 'Fiscal Year End Date']]
        rows.append({
            'id': f'hospital-utilization:cms-{year}:{report_id}', 'source_id': source_id,
            'subject_id': 'facility:' + ccn, 'subject_type': 'facility',
            'record_type': 'hospital-cost-report-utilization', 'period_start': dates[0], 'period_end': dates[1],
            'county_fips': county, 'status': 'reported' if any(v is not None for v in stats.values()) else 'unavailable',
            'source_record_id': report_id, 'source_url': url,
            'source_locator': f'{year} Hospital Provider Cost Report, rpt_rec_num {report_id}, Provider CCN {ccn}',
            'fields': {'facility_name_as_reported': item['Hospital Name'], 'cms_certification_number': ccn,
                       'reporting_scope': 'medicare_certified_provider_cost_report',
                       'ccn_facility_type': item['CCN Facility Type'], 'street_address': item['Street Address'],
                       'city': item['City'], 'state': item['State Code'], 'zip_code': item['Zip Code'],
                       'county_as_reported': item['County'] or None, **evidence, 'release_year': int(year), 'statistics': stats},
        })
        if year == '2024' and evidence:
            amounts = {field: number(item[field]) for field in financial_measures}
            utilization = rows[-1]
            common = {k: v for k, v in utilization['fields'].items() if k != 'statistics'}
            rows.append({
                **utilization, 'id': f'hospital-utilization:cms-finance-location-{year}:{report_id}',
                'source_id': 'cms-hospital-finance-location-supplement-2024',
                'record_type': 'hospital-provider-cost-report',
                'status': 'reported' if any(v is not None for v in amounts.values()) else 'unavailable',
                'fields': {**common, 'amounts_usd': amounts},
            })
    return rows


def raw_file(folder, year):
    for name in (f'CostReport_{year}_Final.csv', f'cost-{year}.csv'):
        if (folder / name).is_file():
            return folder / name
    raise FileNotFoundError(f'{folder}: no CMS {year} cost report')


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = Path(sys.argv[1])
    data = {
        'basis': ('Exact lines of the CMS Hospital Provider Cost Report public use files pinned in releases.json '
                  '(free public-use data; https://data.cms.gov/about). A line is kept when its filed state and county '
                  'are one of the nine counties or a reviewed location record matches it. "line" is the line number '
                  'in the file, header first; "sha256" is of the line bytes without the CRLF terminator.'),
        'releases': {year: extract(year, raw_file(folder, year).read_bytes()) for year in sorted(releases())},
    }
    ROWS.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    main()
