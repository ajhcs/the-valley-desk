"""Project CMS IPPS Table 5 (MS-DRG relative weights), versions 32-44, into one record per MS-DRG code.

usage: python3 -B project.py RAW_DRG_FOLDER  (v35.zip ... v44.zip, URLs in sources-versions.json)
Reads openpyxl (the repo's other CMS table scripts do the same); a weight printed as '.' or left empty is null, never 0.
Where a correction notice sheet exists it replaces the final-rule sheet, because CMS pays on the corrected weights.
"""
import io, json, sys, zipfile
from pathlib import Path
import openpyxl

HERE = Path(__file__).resolve().parent
TRACK, SOURCE = 'hospital-ms-drg-weights', 'cms-ipps-table-5'
VERSIONS = {32: 2015, 33: 2016, 34: 2017, 35: 2018, 36: 2019, 37: 2020, 38: 2021, 39: 2022, 40: 2023, 41: 2024, 42: 2025, 43: 2026, 44: 2027}
URL = 'https://www.cms.gov/medicare/payment/prospective-payment-systems/acute-inpatient-pps/fy-2027-ipps-final-rule-home-page'


def weight(value):
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    try:
        return float(text)
    except ValueError:
        return None  # '.' or text


def table(folder, version):
    z = zipfile.ZipFile(Path(folder) / f'v{version}.zip')
    name = next(i.filename for i in z.infolist() if i.filename.endswith('.xlsx'))
    wb = openpyxl.load_workbook(io.BytesIO(z.read(name)), read_only=True)
    sheets = {ws.title: list(ws.iter_rows(values_only=True)) for ws in wb}
    pick = next((t for t in sheets if t.split()[1:2] == ['Table'] and t.startswith('CN') or ' CN' in t.upper() and 'CN' in t.split() or t.endswith(' CN')), None)
    pick = pick or next(t for t in sheets if t.startswith('FR') or t.endswith('FR') or len(sheets) == 1)
    rows = sheets[pick]
    head = next(i for i, r in enumerate(rows) if r and r[0] and str(r[0]).strip() == 'MS-DRG')
    cols = [str(c or '').strip().lower().replace('\n', ' ') for c in rows[head]]
    out = {}
    for r in rows[head + 1:]:
        if not r[0] or not str(r[0]).strip().isdigit():
            continue
        d = dict(zip(cols, r))
        code = str(r[0]).strip().zfill(3)
        wc = next(c for c in cols if c.startswith('weights') and 'cap applied' in c) if any('cap applied' in c for c in cols) else next(c for c in cols if c.startswith('weights'))
        rec = {'title': d.get('ms-drg title'), 'mdc': d.get('mdc'), 'type': d.get('type'),
               'weight': weight(d[wc]), 'geometric_mean_los': weight(d.get('geometric mean los')),
               'arithmetic_mean_los': weight(d.get('arithmetic mean los'))}
        bc = next((c for c in cols if 'before cap' in c), None)
        if bc:
            rec['weight_before_cap'] = weight(d[bc])
        pa = next((c for c in cols if 'post-acute' in c), None)
        sp = next((c for c in cols if 'special pay' in c), None)
        if pa:
            rec['post_acute'] = str(d[pa]).strip().lower() == 'yes'
        if sp:
            rec['special_pay'] = str(d[sp]).strip().lower() == 'yes'
        out[code] = {k: v for k, v in rec.items() if v is not None or k == 'weight'}
    return pick, out


def main(folder):
    per, sheets = {}, {}
    for v in sorted(VERSIONS):
        sheets[v], rows = table(folder, v)
        for code, rec in rows.items():
            per.setdefault(code, {})[v] = rec
    latest = max(VERSIONS)
    recs = []
    for code in sorted(per):
        vs = per[code]
        series = [{'version': v, 'fiscal_year': VERSIONS[v], 'effective_from': f'{VERSIONS[v]-1}-10-01',
                   'effective_to': f'{VERSIONS[v]}-09-30', **vs[v]} for v in sorted(vs)]
        retired = latest not in vs
        last = series[-1]
        recs.append({
            'county_fips': None,
            'fields': {'ms_drg': code, 'versions': series, 'versions_listed': len(series),
                       'retired': retired, 'last_version_listed': last['version'],
                       'retired_note': (f'Not in MS-DRG v{latest} (FY {VERSIONS[latest]}); last listed in v{last["version"]}.' if retired else None),
                       'weight_note': 'A relative weight is a ratio to the average Medicare stay, not a price. A null weight means CMS prints none (ungroupable codes 998 and 999).'},
            'id': f'{TRACK}:{SOURCE}:{code}', 'period_end': last['effective_to'], 'period_start': series[0]['effective_from'],
            'record_type': 'ms-drg-weight-series', 'source_id': SOURCE,
            'source_locator': f'CMS IPPS final rule Table 5, v{series[0]["version"]} to v{last["version"]}, MS-DRG {code}',
            'source_record_id': code, 'source_url': URL, 'status': 'reported',
            'subject_id': f'ms-drg:{code}', 'subject_type': 'billing-code'})
    with open(HERE / 'records.jsonl', 'w', encoding='utf-8') as f:
        for r in recs:
            r['fields'] = {k: v for k, v in r['fields'].items() if v is not None}
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    (HERE / 'sheets-used.json').write_text(json.dumps(sheets, indent=1, sort_keys=True) + '\n')
    print(len(recs), 'codes', sum(r['fields']['retired'] for r in recs), 'retired')


if __name__ == '__main__':
    main(sys.argv[1])
