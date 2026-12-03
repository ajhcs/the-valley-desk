"""Build reviewed credit and state filing records from pinned primary disclosures.

Run: python3 collect.py /workspace/path/to/source-cache --output records.jsonl
The input cache may be empty. Never replace existing public rows on a source hash mismatch.
"""

import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
NJ = 'nj-hospital-financial-transparency-2024'
COUNTIES = {'Burlington': '34005', 'Camden': '34007', 'Gloucester': '34015', 'Mercer': '34021'}
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
CREDIT_FILES = json.loads((ROOT / 'inputs.json').read_text())
NJ_SHEETS = {
    'Total Operating Expenses': ('expenses', ['staffing_cost_usd', 'contract_services_usd', 'staffing_cost_share', 'contract_services_share', 'operating_expenses_usd']),
    'OperatingMargin22,23,24': ('operating', ['income_usd', 'revenue_usd', 'margin_ratio']),
    'Year-EndCash22,23,24': ('cash', ['year_end_cash_on_hand_usd']),
    'NetPatRev-PayorMix$21,22,23': ('net_patient_revenue_usd', ['medicare', 'medicaid', 'champus_tricare', 'commercial', 'uninsured', 'others', 'total']),
    'GrossPatRev-PayorMix$22,23,24': ('gross_patient_revenue_usd', ['medicare', 'medicaid', 'champus_tricare', 'commercial', 'uninsured', 'others', 'total']),
    'Payor Mix % Based on Gross Rev': ('gross_patient_revenue_share', ['medicare', 'medicaid', 'champus_tricare', 'commercial', 'self_pay', 'others']),
    'NetProfitMargins21,22,23': ('net_profit', ['income_usd', 'total_revenue_usd', 'margin_ratio']),
}


def cooper_article(data):
    # The host can append a CDN analytics script and cache stamp outside the
    # story. Pin the full primary article markup and its publication timestamp.
    post = re.search(rb'<article class="cn-single [^"]+"[^>]*>.*?</article>', data, re.S)
    published = re.search(rb'<meta property="article:published_time" content="([^"]+)"', data)
    if post is None or published is None:
        raise ValueError('Missing Cooper primary article or publication time')
    return post.group(0) + b'\n' + published.group(1)


def verified(cache, key):
    source = CREDIT_FILES[key]
    path = cache / key
    if path.exists():
        data = path.read_bytes()
    else:
        request = Request(source['url'], headers={'User-Agent': 'The Valley Desk research https://thevalleydesk.org'})
        with urlopen(request, timeout=45) as response:
            data = response.read()
    if 'article_sha256' in source:
        valid = hashlib.sha256(cooper_article(data)).hexdigest() == source['article_sha256']
    else:
        valid = hashlib.sha256(data).hexdigest() == source['sha256']
    if not valid:
        raise ValueError(f'{key}: changed source bytes require review')
    if not path.exists():
        path.write_bytes(data)
    return data


def read_sheets(data):
    with ZipFile(io.BytesIO(data)) as book:
        ss = ElementTree.fromstring(book.read('xl/sharedStrings.xml'))
        strings = [''.join(t.text or '' for t in entry.iter(NS + 't')) for entry in ss]
        relationships = ElementTree.fromstring(book.read('xl/_rels/workbook.xml.rels'))
        destinations = {r.get('Id'): r.get('Target') for r in relationships}
        workbook = ElementTree.fromstring(book.read('xl/workbook.xml'))
        for sheet in workbook.iter(NS + 'sheet'):
            name = sheet.get('name')
            if name not in NJ_SHEETS:
                continue
            rel = sheet.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
            target = destinations[rel]
            xml = ElementTree.fromstring(book.read(target[1:] if target.startswith('/') else 'xl/' + target))
            rows = {}
            for row in xml.iter(NS + 'row'):
                cells = {}
                for cell in row.iter(NS + 'c'):
                    value = cell.findtext(NS + 'v')
                    if value is not None:
                        col = re.match(r'[A-Z]+', cell.get('r')).group()
                        cells[col] = strings[int(value)].strip() if cell.get('t') == 's' else value
                rows[int(row.get('r'))] = cells
            yield name, rows


def number(value):
    if value is None:
        return None
    amount = Decimal(value)
    if not amount.is_finite():
        raise ValueError('Non-finite reported amount')
    return int(amount) if amount == amount.to_integral_value() else float(amount)


def hospital_filings(data):
    sheets = dict(read_sheets(data))
    # Six sheets place Mannington (1169) in Salem. The last calls it Gloucester.
    # Qualify facilities against the licensed hospital rows on the expenses sheet.
    roster = {r['A'] for r in sheets['Total Operating Expenses'].values()
              if r.get('D') in COUNTIES and r.get('A', '').isdigit()}
    result = {}
    for sheet, rows in sheets.items():
        group, measures = NJ_SHEETS[sheet]
        header = rows[3]
        for number_in_sheet, cells in rows.items():
            county = cells.get('D')
            if cells.get('A') not in roster:
                continue
            code = cells['A']
            for year in ['2022', '2023', '2024']:
                cols = [col for col, label in header.items() if year in label]
                if len(cols) != len(measures):
                    raise ValueError(f'{sheet}: invalid columns for {year}')
                key = (year, code)
                if key not in result:
                    result[key] = {
                        'id': f'hospital-credit:njdoh:{code}:{year}', 'source_id': NJ,
                        'subject_id': f'njdoh-hospital:{code}', 'subject_type': 'licensed-hospital',
                        'record_type': 'state-hospital-financial-report',
                        'period_start': year + '-01-01', 'period_end': year + '-12-31',
                        'county_fips': COUNTIES[county], 'status': 'reported',
                        'source_record_id': f'{code}:{year}',
                        'source_url': CREDIT_FILES['nj.xlsx']['url'],
                        'source_locator': f'CY2024 workbook, NJDOH hospital code {code}, {year} columns',
                        'fields': {
                            'hospital_code': code, 'hospital_name_as_reported': cells['B'],
                            'county_as_reported': county, 'health_system_as_reported': cells['C'],
                            'reporting_scope': 'licensed_hospital_row', 'calendar_year': int(year),
                            'workbook_rows': {}, 'scope_notes': [],
                        },
                    }
                rec = result[key]
                fields = rec['fields']
                if fields['county_as_reported'] != county:
                    raise ValueError(f'Inconsistent county for NJDOH {code}')
                if group in fields:
                    raise ValueError(f'Duplicate {group} for NJDOH {code} and {year}')
                fields['workbook_rows'][sheet] = number_in_sheet
                fields[group] = {measure: number(cells.get(col)) for col, measure in zip(cols, measures)}
                if group == 'cash' and cells['C'] == 'Inspira Health Network':
                    # NJDOH's worksheet note covers all Inspira sites, including rows
                    # whose numeric cell contains a zero or the system's cash balance.
                    cash = fields['cash']
                    cash['year_end_cash_on_hand_usd'] = None
                    cash['status'] = 'unavailable'
                    cash['reason'] = 'Cash on hand was not reported separately for this site.'
                    cash['source_cell'] = {
                        'worksheet': sheet, 'cell': f'{cols[0]}{number_in_sheet}',
                        'printed_value': cells.get(cols[0]), 'unit': 'USD',
                        'footnote_cell': 'A80', 'footnote': rows[80]['A'],
                    }
                    fields['scope_notes'].append('NJDOH reports Inspira cash on hand across sites (cash worksheet, note ***).')
                if group == 'operating' and cells['C'].startswith('Jefferson'):
                    fields['scope_notes'].append('The operating and net margin worksheets include Jefferson operating investment revenue reported at system level across three sites (worksheet note).')
    if len(result) != 48 or any(len(r['fields']['workbook_rows']) != 7 for r in result.values()):
        raise ValueError('Incomplete reviewed NJ hospital-year rows')
    return list(result.values())


def credit_disclosures(cache):
    rows = json.loads((ROOT / 'disclosures.json').read_text())
    for key in {row['file'] for row in rows}:
        verified(cache, key)
    for entry in rows:
        fields = entry['fields']
        pdf = CREDIT_FILES[entry['file']]
        yield {
            'id': 'hospital-credit:' + entry['key'],
            'source_id': entry['source_id'], 'subject_id': entry['subject_id'],
            'subject_type': entry['subject_type'], 'record_type': entry['record_type'],
            'period_start': entry['start'], 'period_end': entry['end'],
            'county_fips': None, 'status': 'reported', 'source_record_id': entry['key'],
            'source_url': pdf['url'], 'source_locator': entry['locator'], 'fields': fields,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    rows = hospital_filings(verified(args.cache, 'nj.xlsx'))
    rows.extend(credit_disclosures(args.cache))
    if len({row['id'] for row in rows}) != len(rows):
        raise ValueError('Duplicate hospital-credit record IDs')
    with NamedTemporaryFile('w', encoding='utf-8', dir=args.output.parent, delete=False) as output:
        for row in sorted(rows, key=lambda r: r['id']):
            output.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + '\n')
    Path(output.name).replace(args.output)
    print(dict(Counter(row['source_id'] for row in rows)))


if __name__ == '__main__':
    main()
