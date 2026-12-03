"""Produce small coverage manifests for original numeric datasets and the public price release."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGIONAL = HERE.parent
COUNTIES = {'NJ': {'BURLINGTON':'34005','CAMDEN':'34007','GLOUCESTER':'34015','MERCER':'34021'},
            'PA': {'BUCKS':'42017','CHESTER':'42029','DELAWARE':'42045','MONTGOMERY':'42091','PHILADELPHIA':'42101'}}


def check_sha(file, expected):
    with file.open('rb') as stream:
        if hashlib.file_digest(stream,'sha256').hexdigest()!=expected:
            raise ValueError(f'Publisher input mismatch: {file}')


def dataset_summary(path, spec, mapping, source_id):
    check_sha(path,spec['sha256'])
    geo = mapping['geography']
    results = {}
    with path.open(encoding='utf-8-sig',newline='') as stream:
        for row in csv.DictReader(stream):
            county = COUNTIES.get(row[geo['county']['state_field']].upper(),{}).get(row[geo['county']['field']].upper())
            if not county or any(row[col] not in values for col,values in mapping.get('keep',{}).items()):
                continue
            fid = row[geo['code']]
            identity = (fid,county)
            hit = results.setdefault(identity,dict(source_id=source_id,subject_id='facility:'+fid,
                county_fips=county,name=row[geo['name']],source_url=spec['url'],has_value=False))
            columns = [mapping['value']] if 'value' in mapping else [m['field'] for m in mapping['measure']['columns']]
            hit['has_value'] |= any(row[c] not in ('','Not Available','Not Applicable') for c in columns)
    return sorted(results.values(),key=lambda r:(r['source_id'],r['subject_id'],r['county_fips']))


def baseline(cost, readmissions):
    desc = json.loads((REGIONAL/'waves/hospital-quality-linked/inputs.json').read_text())
    cms_cost = json.loads((REGIONAL/'waves/hospital-utilization/releases.json').read_text())['2024']
    inputs = [(cost,cms_cost,'cms-hospital-cost-report-2024'),
              (readmissions,next(s for s in desc if s['key']=='readmissions'),'cms-hospital-readmissions-2026-11')]
    rows = []
    for path,spec,name in inputs:
        mapping = json.loads((REGIONAL/'commons'/(name+'.json')).read_text())
        rows.extend(dataset_summary(path,spec,mapping,mapping['id']))
    return rows


def price_summary(catalog_path):
    raw = catalog_path.read_bytes()
    catalog = json.loads(raw)
    if catalog.get('projection') != 'hospital-price-fields-v1':
        raise ValueError('Expected the public hospital price-fields catalog')
    files = []
    for row in catalog['files']:
        if row.get('full_price_status') not in {'indexed', 'lookup_only'}:
            raise ValueError('Expected the cleared public price catalog with explicit access status')
        locations = row['locations']
        included = row['full_price_status'] == 'indexed' and row.get('sha256')
        files.append(dict(id=row['id'],mrf_url=row['mrf_url'],index=row['index'],mirrors=row.get('mirrors',[]),
                          name='; '.join(location['location'] for location in locations),full_price_status=row['full_price_status'],
                          counties=sorted({l['county_fips'] for l in locations if l.get('county_fips')}),
                          numeric_charge_rows=row.get('numeric_charge_rows',0) if included else 0))
    tag = json.loads((REGIONAL/'hospital-full-prices/price-release.json').read_text())['tag']
    return dict(url='https://github.com/ajhcs/the-valley-desk/releases/tag/'+tag,
                catalog_sha256=hashlib.sha256(raw).hexdigest(),files=sorted(files,key=lambda x:x['id']))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    sub = cli.add_subparsers(dest='action',required=True)
    legacy = sub.add_parser('baseline')
    legacy.add_argument('cost_report_2024',type=Path)
    legacy.add_argument('cms_readmissions',type=Path)
    price = sub.add_parser('prices')
    price.add_argument('public_catalog',type=Path)
    args = cli.parse_args()
    if args.action=='prices':
        (HERE/'price-corpus.json').write_text(json.dumps(price_summary(args.public_catalog),indent=2)+'\n')
    else:
        rows = baseline(args.cost_report_2024,args.cms_readmissions)
        (HERE/'numeric-subjects.jsonl').write_text(''.join(json.dumps(row,separators=(',',':'))+'\n' for row in rows))


if __name__=='__main__':
    main()
