"""Medicare Part D drug use and Part B drug services for Pennsylvania, New Jersey and the nation (D215), 2019 to 2024.

usage: python3 -B project_geography.py RAW_CMSGEO_DIR
RAW_CMSGEO_DIR holds D-<year>-<Area>.json (Medicare Part D Prescribers - by Geography and Drug) and B-<year>-<Area>.json (Medicare
Physician & Other Practitioners - by Geography and Service, rows with HCPCS_Drug_Ind = Y), Area = Pennsylvania, NewJersey, National,
as returned by the data.cms.gov data API. CMS publishes these by state only, not by county. Values CMS suppresses stay null.
Service descriptions (HCPCS_Desc) are never copied: for CPT codes they are AMA text.
Writes records-cms-part-d-geography-by-drug.jsonl and records-cms-part-b-drug-services-by-geography.jsonl.
"""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'drug-pricing-medicare-spending'
AREAS = {'Pennsylvania': 'PA', 'NewJersey': 'NJ', 'National': 'US'}
YEARS = range(2019, 2025)


def num(v):
    if v in (None, '', '#', '*'):
        return None
    try:
        x = float(v)
    except ValueError:
        return None
    return int(x) if x == int(x) and '.' not in str(v) else x


def slug(t):
    return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')[:70] or 'x'


def write(name, recs):
    recs.sort(key=lambda r: r['id'])
    with open(HERE / name, 'w', encoding='utf-8') as f:
        for r in recs:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    print(name, len(recs), max(len(json.dumps(r['fields'])) for r in recs))


def main(raw):
    raw = Path(raw)
    d = {}
    for y in YEARS:
        for area, ab in AREAS.items():
            for row in json.loads((raw / f'D-{y}-{area}.json').read_text()):
                if area == 'National' and row['Prscrbr_Geo_Lvl'] != 'National':
                    raise ValueError('not national')
                key = (row['Brnd_Name'], row['Gnrc_Name'])
                d.setdefault(key, {}).setdefault(str(y), {})[ab] = {
                    'prescribers': num(row['Tot_Prscrbrs']), 'claims': num(row['Tot_Clms']), 'thirty_day_fills': num(row['Tot_30day_Fills']),
                    'drug_cost_usd': num(row['Tot_Drug_Cst']), 'beneficiaries': num(row['Tot_Benes'])}
    recs, seen = [], set()
    for (brand, generic), years in d.items():
        s = slug(f'{brand}-{generic}')
        i = f'{TRACK}:part-d-geography:{s}'
        n = 2
        while i in seen:
            i = f'{TRACK}:part-d-geography:{s}-{n}'; n += 1
        seen.add(i)
        recs.append({'county_fips': None, 'id': i, 'source_id': 'cms-part-d-geography-by-drug', 'subject_id': f'drug-name:{i.split(":")[-1]}', 'subject_type': 'drug-name',
                     'record_type': 'part-d-drug-use-by-state', 'period_start': min(years), 'period_end': max(years), 'status': 'reported',
                     'source_record_id': f'{brand}|{generic}', 'source_url': 'https://data.cms.gov/provider-summary-by-type-of-service/medicare-part-d-prescribers/medicare-part-d-prescribers-by-geography-and-drug',
                     'source_locator': f'Medicare Part D Prescribers - by Geography and Drug, {min(years)} to {max(years)}, brand {brand}, generic {generic}',
                     'fields': {'brand_as_published': brand, 'generic_as_published': generic, 'years': dict(sorted(years.items())),
                                'note': 'Medicare Part D prescription drug events, calendar years. Areas: PA, NJ and US (national). A null value was suppressed or not published by CMS. Drug cost is gross cost before rebates.'}})
    write('records-cms-part-d-geography-by-drug.jsonl', recs)
    b = {}
    for y in YEARS:
        for area, ab in AREAS.items():
            for row in json.loads((raw / f'B-{y}-{area}.json').read_text()):
                if row['HCPCS_Drug_Ind'] != 'Y':
                    continue
                b.setdefault(row['HCPCS_Cd'], {}).setdefault(str(y), {}).setdefault(ab, {})[row['Place_Of_Srvc']] = {
                    'rendering_providers': num(row['Tot_Rndrng_Prvdrs']), 'beneficiaries': num(row['Tot_Benes']), 'services': num(row['Tot_Srvcs']),
                    'avg_submitted_charge_usd': num(row['Avg_Sbmtd_Chrg']), 'avg_medicare_allowed_usd': num(row['Avg_Mdcr_Alowd_Amt']), 'avg_medicare_payment_usd': num(row['Avg_Mdcr_Pymt_Amt'])}
    recs = []
    for code, years in b.items():
        recs.append({'county_fips': None, 'id': f'{TRACK}:part-b-drug-services-geography:{code}', 'source_id': 'cms-part-b-drug-services-by-geography', 'subject_id': f'hcpcs:{code}', 'subject_type': 'billing-code',
                     'record_type': 'part-b-drug-services-by-state', 'period_start': min(years), 'period_end': max(years), 'status': 'reported', 'source_record_id': code,
                     'source_url': 'https://data.cms.gov/provider-summary-by-type-of-service/medicare-physician-other-practitioners/medicare-physician-other-practitioners-by-geography-and-service',
                     'source_locator': f'Medicare Physician & Other Practitioners - by Geography and Service, {min(years)} to {max(years)}, HCPCS {code}, drug indicator Y',
                     'fields': {'billing_code': code, 'years': dict(sorted(years.items())),
                                'note': 'Medicare Part B fee-for-service services by the place of service (O office or other, F facility). Areas: PA, NJ and US. Averages are per service. Descriptions are not copied. A null value was suppressed.'}})
    write('records-cms-part-b-drug-services-by-geography.jsonl', recs)


if __name__ == '__main__':
    main(sys.argv[1])
