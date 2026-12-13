"""Reproduce the Commons utilization records from CMS cost reports and New Jersey licensing and maternal reports."""

import argparse
import csv
from datetime import datetime
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
from urllib.request import Request, urlopen

import nj_maternal
import nj_profiles

HERE = Path(__file__).resolve().parent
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


def number(text):
    if not text.strip():
        return None
    n = Decimal(text)
    if not n.is_finite():
        raise ValueError(f'Invalid source value {text!r}')
    return int(n) if n == n.to_integral_value() else float(n)


def collect(cache):
    locations = json.loads((HERE / 'reviewed-report-locations.json').read_text())
    existing_finance = json.loads((HERE.parents[1] / 'commons/cms-hospital-cost-report-2024.json').read_text())
    financial_measures = [column['field'] for column in existing_finance['measure']['columns']]
    rows = []
    for year, source in json.loads((HERE / 'releases.json').read_text()).items():
        f = cache / f'cost-{year}.csv'
        if f.is_file():
            raw = f.read_bytes()
        else:
            req = Request(source['url'], headers={'User-Agent': 'valley-desk-research/1.0'})
            with urlopen(req, timeout=60) as res:
                raw = res.read()
        if hashlib.sha256(raw).hexdigest() != source['sha256']:
            raise ValueError(f'{year}: CMS changed the reviewed release')
        if not f.exists():
            f.write_bytes(raw)
        table = csv.DictReader(io.StringIO(raw.decode('utf-8-sig')))
        if set(STATISTICS) - set(table.fieldnames):
            raise ValueError(f'{year}: missing projected fields')
        source_id = f'cms-hospital-utilization-{year}'
        for item in table:
            filed = item['County'].strip()
            county = COUNTIES.get((item['State Code'], filed.upper()))
            evidence = {}
            location = '|'.join([item['Provider CCN'], item['State Code'], item['City'],
                                 item['Street Address'], item['Zip Code'][:5]])
            match = locations.get(location)
            # A reviewed location fills a county cell CMS left without a county, or replaces the
            # exact county it names in `filed_county` (Reading Hospital is filed under Montgomery
            # but is in Berks). A reviewed county outside the region drops the report.
            if match and (filed in ('', 'U.S.A.', 'USA') or filed.upper() == match.get('filed_county')):
                county = match['county_fips']
                evidence['county_evidence_url'] = match['evidence_url']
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
                'source_record_id': report_id, 'source_url': source['url'],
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=HERE / 'records.jsonl')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    rows = collect(args.cache) + nj_profiles.collect(args.cache / 'profiles') + nj_maternal.collect(args.cache / 'maternal')
    if len(rows) != len({r['id'] for r in rows}):
        raise ValueError('Duplicate regional report IDs')
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in sorted(rows, key=lambda r: r['id'])))


if __name__ == '__main__':
    main()
