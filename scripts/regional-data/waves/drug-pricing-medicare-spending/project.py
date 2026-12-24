"""Medicare Part B (by billing code) and Part D (by brand and generic) national drug spending, 2020 to the first half of 2026.

usage: python3 -B project.py RAW_CMSDATA   (annual_b_2024.csv, annual_d_2024.csv, qb.csv, qd.csv; URLs in sources.json)
The annual files give 2020-2024. The quarterly files give 2025 (Q1-Q4) and 2026 (Q1-Q2, half a year, marked partial).
Descriptions (HCPCS_Desc) are not copied: for CPT codes they are AMA text. Blank counts stay null (CMS suppresses small counts).
"""
import csv, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'drug-pricing-medicare-spending'
B, D = 'cms-part-b-spending-by-drug', 'cms-part-d-spending-by-drug'
URLS = {B: 'https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-b-spending-by-drug',
        D: 'https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-d-spending-by-drug'}
PERIODS = {'2025 (Q1-Q4)': ('2025', '2025-01-01', '2025-12-31', False), '2026 (Q1-Q2)': ('2026_h1', '2026-01-01', '2026-06-30', True)}


def num(v):
    v = (v or '').strip()
    if v == '':
        return None
    try:
        f = float(v)
    except ValueError:
        return None
    return int(f) if f == int(f) and '.' not in v else f


def rows(path):
    return list(csv.DictReader(open(path, encoding='utf-8-sig', newline='')))


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')


def annual(r, suffix_map):
    out = {}
    for y in range(2020, 2025):
        rec = {'spending_usd': num(r.get(f'Tot_Spndng_{y}')), 'claims': num(r.get(f'Tot_Clms_{y}')), 'beneficiaries': num(r.get(f'Tot_Benes_{y}')),
               'dosage_units': num(r.get(f'Tot_Dsg_Unts_{y}')), 'outlier': r.get(f'Outlier_Flag_{y}') == '1'}
        out[str(y)] = {k: v for k, v in rec.items() if v not in (None, False)} or {'spending_usd': None}
    return out


def quarterly(r):
    key, start, end, partial = PERIODS[r['Year']]
    rec = {'spending_usd': num(r['Tot_Spndng']), 'claims': num(r['Tot_Clms']), 'beneficiaries': num(r['Tot_Benes']),
           'period_start': start, 'period_end': end}
    if partial:
        rec['partial_year'] = True
    return key, {k: v for k, v in rec.items() if v is not None or k == 'spending_usd'}


def write(name, recs):
    with open(HERE / name, 'w', encoding='utf-8') as f:
        for r in sorted(recs, key=lambda r: r['id']):
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')


def main(folder):
    folder = Path(folder)
    b = {}
    for r in rows(folder / 'annual_b_2024.csv'):
        b[r['HCPCS_Cd'].strip()] = {'brand_as_published': r['Brnd_Name'], 'generic_as_published': r['Gnrc_Name'], 'years': annual(r, None)}
    for r in rows(folder / 'qb.csv'):
        code = r['HCPCS_Cd'].strip()
        rec = b.setdefault(code, {'brand_as_published': r['Brnd_Name'], 'generic_as_published': r['Gnrc_Name'], 'years': {}})
        k, v = quarterly(r)
        rec['years'][k] = v
    ranks = {}
    for key in ('2025',):
        order = sorted((c for c in b if b[c]['years'].get(key, {}).get('spending_usd') is not None), key=lambda c: -b[c]['years'][key]['spending_usd'])
        for i, c in enumerate(order, 1):
            ranks.setdefault(c, {})[key] = i
    recs = []
    for code, v in b.items():
        v['rank_by_2025_spending'] = ranks.get(code, {}).get('2025')
        fields = {'billing_code': code, **{k: x for k, x in v.items() if x is not None},
                  'note': 'National Medicare Part B drug spending (allowed amounts), fee-for-service. Names are as CMS prints them: a trailing * marks a name CMS shortened or grouped. 2026_h1 covers January to June only.'}
        recs.append({'county_fips': None, 'fields': fields, 'id': f'{TRACK}:{B}:{code}', 'period_end': '2026-06-30' if '2026_h1' in v['years'] else '2024-12-31',
                     'period_start': '2020-01-01', 'record_type': 'part-b-spending-by-drug', 'source_id': B,
                     'source_locator': f'CMS Medicare Part B Spending by Drug (2020-2024) and Quarterly Part B Spending by Drug (2025, 2026 Q1-Q2), HCPCS {code}',
                     'source_record_id': code, 'source_url': URLS[B], 'status': 'reported', 'subject_id': f'hcpcs:{code}', 'subject_type': 'billing-code'})
    write('records-' + B + '.jsonl', recs)
    nb = len(recs)
    d = {}
    for r in rows(folder / 'annual_d_2024.csv'):
        if r['Mftr_Name'] != 'Overall':
            continue
        key = (r['Brnd_Name'], r['Gnrc_Name'])
        d[key] = {'brand_as_published': r['Brnd_Name'], 'generic_as_published': r['Gnrc_Name'], 'manufacturers': int(num(r['Tot_Mftr']) or 0), 'years': annual(r, None)}
    for r in rows(folder / 'qd.csv'):
        if r['Mftr_Name'] != 'Overall':
            continue
        key = (r['Brnd_Name'], r['Gnrc_Name'])
        rec = d.setdefault(key, {'brand_as_published': r['Brnd_Name'], 'generic_as_published': r['Gnrc_Name'], 'manufacturers': int(num(r['Tot_Mftr']) or 0), 'years': {}})
        k, v = quarterly(r)
        rec['years'][k] = v
    order = sorted((k for k in d if d[k]['years'].get('2025', {}).get('spending_usd') is not None), key=lambda k: -d[k]['years']['2025']['spending_usd'])
    rank = {k: i for i, k in enumerate(order, 1)}
    recs, seen = [], {}
    for key, v in d.items():
        base = slug(key[0] + ' ' + key[1])[:90] or 'unnamed'
        n = seen[base] = seen.get(base, 0) + 1
        sid = base if n == 1 else f'{base}-{n}'
        v['rank_by_2025_spending'] = rank.get(key)
        fields = {k: x for k, x in v.items() if x is not None}
        fields['note'] = 'National Medicare Part D spending (gross drug cost before rebates), all manufacturers combined. 2026_h1 covers January to June only.'
        recs.append({'county_fips': None, 'fields': fields, 'id': f'{TRACK}:{D}:{sid}', 'period_end': '2026-06-30' if '2026_h1' in v['years'] else '2024-12-31',
                     'period_start': '2020-01-01', 'record_type': 'part-d-spending-by-drug', 'source_id': D,
                     'source_locator': f'CMS Medicare Part D Spending by Drug (2020-2024) and Quarterly Part D Spending by Drug (2025, 2026 Q1-Q2), {key[0]} / {key[1]}',
                     'source_record_id': sid, 'source_url': URLS[D], 'status': 'reported', 'subject_id': f'part-d-drug:{sid}', 'subject_type': 'drug-brand-generic'})
    write('records-' + D + '.jsonl', recs)
    (HERE / 'records.jsonl').write_text('')
    print(nb, 'part B codes;', len(recs), 'part D brand/generic rows')


if __name__ == '__main__':
    main(sys.argv[1])
