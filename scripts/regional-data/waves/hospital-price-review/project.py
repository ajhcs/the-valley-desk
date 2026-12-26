#!/usr/bin/env python3
"""Rebuild records-*.jsonl from the reviewed working tables.

usage: project.py WORK_OUT_DIR   (the lane's out/ folder: price-files-91.json, d143-dates.json, d125-reasons.json,
       d080-ledger-downloads.json, counties.json)
Standard library only. Writes records-<source_id>.jsonl beside this file."""
import csv, json, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1])
TRACK = 'hospital-price-review'
CMS = 'https://www.cms.gov/priorities/key-initiatives/hospital-price-transparency/hospitals'

def jl(name): return json.loads((OUT / name).read_text())
def rows(name): return list(csv.DictReader((OUT / name).open(newline='')))
def https(u, fallback=CMS): return u if isinstance(u, str) and u.startswith('https://') and ' ' not in u and len(u) < 2000 else fallback
def rec(source, key, subject, stype, rtype, fields, url, locator, county=None, status='reported', start=None, end=None):
    return {'id': f'{TRACK}:{key}', 'source_id': source, 'subject_id': subject, 'subject_type': stype, 'record_type': rtype,
            'period_start': start, 'period_end': end, 'county_fips': county, 'status': status, 'source_record_id': key,
            'source_url': https(url), 'source_locator': locator, 'fields': {k: v for k, v in fields.items()}}
def write(source, records):
    records.sort(key=lambda r: r['id'])
    (HERE / f'records-{source}.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n' for r in records))
    print(source, len(records))

files = {f['id']: f for f in jl('price-files-91.json')}
dates = {d['file']: d for d in jl('d143-dates.json')}
corrections = json.loads((HERE.parent / 'hospital-prices/date-corrections.json').read_text())['dates']
counties = jl('counties.json')
def county_file(fid):
    return counties['files'].get(fid) or '34021'  # CCN 310010's file lists Mercer and Middlesex; Mercer is the nine-county one
def county_ccn(ccn):
    c = counties['ccn'].get(ccn)
    if c is None: raise SystemExit('no county for CCN ' + ccn)
    return c

S = 'price-file-review-2026-12'; R = []
for fid, f in files.items():
    d = dates[fid]
    fix = corrections.get(f['mrf_url'])
    if fix:
        if (fix['file'] != fid or fix['sha256'] != f['sha256']
                or d['date'] not in (None, fix['last_updated_on'])):
            raise ValueError('Review the date of price file ' + fid)
        if not d['date']:
            d = dict(d, date=fix['last_updated_on'], date_source=fix['source'])
    if not d['date'] and f['status'] == 'lookup_only':
        d = dict(d, date_source='File unavailable, update date unverified')
    iso = d['date'] or ''
    fields = {'file_id': fid, 'hospital_file_name': f['name'], 'medicare_number': f['ccn'], 'publisher': f['publisher'],
              'file_date': d['date'], 'file_date_source': d['date_source'], 'http_last_modified_2026_12_23': d['http_last_modified_today']}
    p = iso[:10] if len(iso) >= 7 else None
    R.append(rec(S, f'file:{fid}', f'price-file:{f["slug"]}', 'hospital_price_file', 'hospital-price-file-review', fields,
                 f['mrf_url'], f'price file {fid}; date from: {d["date_source"][:120]}', county=county_file(fid), start=p, end=p, status='reported' if d['date'] else 'unavailable'))
write(S, R)

S = 'price-gap-reasons-2026-12'; R = []
for r in jl('d125-reasons.json'):
    R.append(rec(S, f'hospital:{r["ccn"]}', f'facility:{r["ccn"]}', 'hospital', 'hospital-price-gap-reason',
                 {'medicare_number': r['ccn'], 'hospital': r['hospital'], 'reason': r['reason'], 'detail': r['detail'], 'price_file_ids': r['file_ids'].split('|') if r['file_ids'] else [], 'also_restricted_by_terms': r['also_terms_restricted'] == 'yes', 'checked_on': '2026-12-23'},
                 r['source_url'] or CMS, 'retrieved 2026-12-23', county=county_ccn(r['ccn']), status='reported'))
write(S, R)

S = 'ledger-download-dates-2026-12'; R = []
for r in jl('d080-ledger-downloads.json'):
    R.append(rec(S, f'download:{r["ccn"]}', f'facility:{r["ccn"]}', 'hospital', 'hospital-price-download-dates',
                 {k: r[k] for k in ('ccn', 'hospital', 'ledger_fetched_hospital_file_on', 'ledger_published_file_date', 'label_retrieved_on', 'our_file_date', 'download_older_than_our_file', 'hospital_file_header_date_now', 'server_last_modified_now', 'newer_hospital_file_exists_now', 'probe_http', 'probe_error')},
                 r['hospital_source_url'], 'header of the hospital file read 2026-12-23 (first 8 KB)', county=county_ccn(r['ccn']), start=r['ledger_fetched_hospital_file_on'] or None, end=r['ledger_fetched_hospital_file_on'] or None))
write(S, R)

