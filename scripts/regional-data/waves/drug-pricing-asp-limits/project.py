"""Project CMS quarterly Medicare Part B payment limit (ASP pricing) files into one record per billing code.

usage: python3 -B project.py RAW_ASP_FOLDER   (folder of the CMS zip files, see sources.json for the URL pattern)
Short descriptions are never read: some are CPT text. Output: records.jsonl beside this script.
"""
import csv, io, json, re, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'drug-pricing-asp-limits'
SOURCE = 'cms-asp-payment-limits'
MONTHS = {m: i for i, m in enumerate(['january','february','march','april','may','june','july','august','september','october','november','december'], 1)}
URL = 'https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files'
PRELIMINARY = {'2027-01'}  # published December 18, 2026, not yet in force on the retrieval date


def num(text):
    text = (text or '').strip().replace(',', '').replace('$', '')
    return text or None


def quarter_files(folder):
    for zpath in sorted(Path(folder).glob('*.zip')):
        if 'crosswalk' in zpath.name:
            continue
        z = zipfile.ZipFile(zpath)
        names = [i.filename for i in z.infolist() if i.filename.lower().endswith('.csv') and 'not payable' not in i.filename.lower()]
        if len(names) != 1:
            continue
        yield zpath, names[0], z.read(names[0]).decode('latin1')


def parse(zpath, member, text):
    rows = list(csv.reader(io.StringIO(text)))
    head = next(i for i, r in enumerate(rows) if r and r[0].strip().lower() == 'hcpcs code')
    eff = next(r[0] for r in rows[:head] if r and r[0].lower().startswith('effective'))
    m = re.match(r'Effective (\w+) (\d+), (\d{4}) through (\w+) (\d+), (\d{4})', eff)
    start = f'{m[3]}-{MONTHS[m[1].lower()]:02d}-{int(m[2]):02d}'
    end = f'{m[6]}-{MONTHS[m[4].lower()]:02d}-{int(m[5]):02d}'
    basis = next((r[0] for r in rows[:head] if r and r[0].startswith('Note 1')), '')
    asp_basis = re.search(r'based on (\w+) ASP data', basis)
    updated = re.search(r'updated (\d{6})', member)
    cols = [c.strip().lower() for c in rows[head]]
    out = {}
    for r in rows[head + 1:]:
        if not r or not r[0].strip():
            continue
        d = dict(zip(cols, r))
        code = d['hcpcs code'].strip().upper()
        rec = {
            'dosage': (d.get('hcpcs code dosage') or '').strip() or None,
            'payment_limit_usd': num(d.get('payment limit')),
            'coinsurance_pct': num(d.get('co-insurance percentage')),
            'vaccine_awp_pct': num(d.get('vaccine awp%')),
            'vaccine_limit_usd': num(d.get('vaccine limit')),
            'blood_awp_pct': num(d.get('blood awp%')),
            'blood_limit_usd': num(d.get('blood limit')),
            'clotting_factor': (d.get('clotting factor') or '').strip() or None,
            'publisher_note': (d.get('notes') or '').strip() or None,
        }
        out[code] = {k: v for k, v in rec.items() if v is not None}
    q = f'{start[:4]}-{start[5:7]}'
    return q, {'quarter': q, 'effective_from': start, 'effective_to': end,
               'asp_data_quarter': asp_basis[1] if asp_basis else None,
               'file_revised': (f'20{updated[1][4:]}-{updated[1][:2]}-{updated[1][2:4]}' if updated else None),
               'preliminary': q in PRELIMINARY, 'file': zpath.name}, out


def main(folder):
    quarters, per_code = {}, {}
    for zpath, member, text in quarter_files(folder):
        q, meta, rows = parse(zpath, member, text)
        quarters[q] = meta
        for code, rec in rows.items():
            per_code.setdefault(code, {})[q] = rec
    recs = []
    for code in sorted(per_code):
        qs = per_code[code]
        series = []
        for q in sorted(qs):
            meta = quarters[q]
            row = {'quarter': q, 'effective_from': meta['effective_from'], 'effective_to': meta['effective_to'], **qs[q]}
            if meta['preliminary']:
                row['preliminary'] = True
            series.append(row)
        first, last = series[0], series[-1]
        recs.append({
            'county_fips': None,
            'fields': {'billing_code': code, 'code_system': 'CPT/HCPCS (the CMS list does not say which; Level II descriptors are in code_meanings)',
                       'quarters': series, 'quarters_listed': len(series),
                       'quarters_in_release': len(quarters),
                       'latest_quarter_listed': last['quarter'],
                       'in_force_quarters': [s['quarter'] for s in series if not s.get('preliminary')],
                       'note': 'Payment limits as revised in the newest copy of each quarter file. A quarter marked preliminary has not started.'},
            'id': f'{TRACK}:{SOURCE}:{code}',
            'period_end': last['effective_to'], 'period_start': first['effective_from'],
            'record_type': 'asp-payment-limit-series', 'source_id': SOURCE,
            'source_locator': f'CMS ASP pricing files {first["quarter"]} to {last["quarter"]}, HCPCS code {code}',
            'source_record_id': code, 'source_url': URL, 'status': 'reported',
            'subject_id': f'hcpcs:{code}', 'subject_type': 'billing-code'})
    with open(HERE / 'records.jsonl', 'w', encoding='utf-8') as f:
        for r in recs:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    (HERE / 'quarters.json').write_text(json.dumps(dict(sorted(quarters.items())), indent=1, sort_keys=True) + '\n')
    print(len(recs), 'codes', len(quarters), 'quarters')


if __name__ == '__main__':
    main(sys.argv[1])
