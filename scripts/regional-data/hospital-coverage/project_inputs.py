"""Produce small coverage manifests for original numeric datasets and the public price release."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
REGIONAL = HERE.parent
sys.path.insert(0, str(REGIONAL / 'waves/hospital-utilization'))
import cost_report_county  # noqa: E402
import cost_report_rows  # noqa: E402
COUNTIES = {'NJ': {'BURLINGTON':'34005','CAMDEN':'34007','GLOUCESTER':'34015','MERCER':'34021'},
            'PA': {'BUCKS':'42017','CHESTER':'42029','DELAWARE':'42045','MONTGOMERY':'42091','PHILADELPHIA':'42101'}}


def check_sha(file, expected):
    with file.open('rb') as stream:
        if hashlib.file_digest(stream,'sha256').hexdigest()!=expected:
            raise ValueError(f'Publisher input mismatch: {file}')


def cost_report_year(mapping):
    """The release year of a CMS cost-report mapping, else None."""
    prefix = 'regional:cms-hospital-cost-report-'
    return mapping['id'].removeprefix(prefix) if mapping['id'].startswith(prefix) else None


def has_amount(text):
    """A publisher cell with a reportable value. Zero and negative amounts count; blanks and flags do not."""
    return text.strip() not in ('','Not Available','Not Applicable')


def dataset_summary(path, spec, mapping):
    check_sha(path,spec['sha256'])
    with path.open(encoding='utf-8-sig',newline='') as stream:
        return summarize(stream, spec, mapping)


def summarize(stream, spec, mapping):
    """Coverage rows (one per provider and county) from a publisher CSV stream."""
    geo = mapping['geography']
    year = cost_report_year(mapping)
    results = {}
    reports = set()
    for row in csv.DictReader(stream):
        reviewed = None
        if year:
            # The same reviewed county rule as the Commons observations and the finance tracks.
            county, reviewed = cost_report_county.place(year,row)
        else:
            county = COUNTIES.get(row[geo['county']['state_field']].upper(),{}).get(row[geo['county']['field']].upper())
        if not county or any(row[col] not in values for col,values in mapping.get('keep',{}).items()):
            continue
        fid = row[geo['code']]
        identity = (fid,county)
        hit = results.setdefault(identity,dict(source_id=mapping['id'],subject_id='facility:'+fid,
            county_fips=county,name=row[geo['name']],source_url=spec['url'],has_value=False))
        columns = [mapping['value']] if 'value' in mapping else [m['field'] for m in mapping['measure']['columns']]
        hit['has_value'] |= any(has_amount(row[c]) for c in columns)
        if year:
            report = row['rpt_rec_num'].strip()
            if (year, report) in reports:
                raise ValueError(f'{year}: CMS report {report} appears twice')
            reports.add((year, report))
            hit.setdefault('source_record_ids',[]).append(report)
            hit['source_record_ids'].sort(key=int)
            if reviewed:
                hit['county_evidence_url'] = reviewed['evidence_url']
    return sorted(results.values(),key=lambda r:(r['source_id'],r['subject_id'],r['county_fips']))


def kept_cost_report_rows(year='2024'):
    """Coverage rows for one cost-report release from its kept source lines (cost-report-rows.json)."""
    mapping = json.loads((REGIONAL/'commons'/f'cms-hospital-cost-report-{year}.json').read_text())
    spec = cost_report_rows.releases()[year]
    text = cost_report_rows.body(year).decode('utf-8-sig')
    return summarize(io.StringIO(text,newline=''),spec,mapping)


def baseline(cost=None, readmissions=None):
    """Rows for the 2024 cost report and the readmissions file. Without a cost-report file the rows
    come from the kept source lines; without a readmissions file its checked-in rows are kept unchanged."""
    desc = json.loads((REGIONAL/'waves/hospital-quality-linked/inputs.json').read_text())
    cms_cost = json.loads((REGIONAL/'waves/hospital-utilization/releases.json').read_text())['2024']
    readmission_spec = next(s for s in desc if s['key']=='readmissions')
    inputs = [(cost,cms_cost,'cms-hospital-cost-report-2024')] if cost else []
    if readmissions:
        inputs.append((readmissions,readmission_spec,'cms-hospital-readmissions-2026-11'))
    rows = [] if cost else kept_cost_report_rows('2024')
    for path,spec,name in inputs:
        mapping = json.loads((REGIONAL/'commons'/(name+'.json')).read_text())
        rows.extend(dataset_summary(path,spec,mapping))
    if not readmissions:
        kept = 'regional:' + readmission_spec['source_id']
        rows.extend(r for r in map(json.loads,(HERE/'numeric-subjects.jsonl').read_text().splitlines()) if r['source_id']==kept)
    return rows


def price_summary(catalog_path):
    raw = catalog_path.read_bytes()
    catalog = json.loads(raw)
    if catalog.get('projection') != 'hospital-price-fields-v1':
        raise ValueError('Expected the public hospital price-fields catalog')
    pins = REGIONAL / 'hospital-full-prices'
    facts = {f['id']: f for f in json.loads((pins / 'facts-files.json').read_text())}
    release = json.loads((pins / 'facts-release.json').read_text())
    files = []
    for row in catalog['files']:
        fact = facts.pop(row['id'], None)
        if fact:
            if (row.get('sha256') not in (None, fact['sha256']) or row['full_price_status'] != 'lookup_only'
                    or hashlib.sha256(row['mrf_url'].encode()).hexdigest()[:16] != fact['id']):
                raise ValueError("Unexpected facts filing")
            row = dict(row, **fact, full_price_status='indexed')
        if row.get('full_price_status') not in {'indexed', 'lookup_only'}:
            raise ValueError('Expected the cleared public price catalog with explicit access status')
        locations = row['locations']
        included = row['full_price_status'] == 'indexed' and row.get('sha256')
        files.append(dict(id=row['id'],mrf_url=row['mrf_url'],index=row['index'],mirrors=row.get('mirrors',[]),
                          name='; '.join(location['location'] for location in locations),full_price_status=row['full_price_status'],
                          counties=sorted({l['county_fips'] for l in locations if l.get('county_fips')}),
                          numeric_charge_rows=row.get('numeric_charge_rows',0) if included else 0))
    if facts:
        raise ValueError("Missing facts filings")
    tag = json.loads((REGIONAL/'hospital-full-prices/price-release.json').read_text())['tag']
    return dict(url='https://thevalleydesk.org/api/data/v1/hospital-prices',
                legacy_release=tag, facts_catalog_sha256=release['catalogSha256'],
                catalog_sha256=hashlib.sha256(raw).hexdigest(),files=sorted(files,key=lambda x:x['id']))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    sub = cli.add_subparsers(dest='action',required=True)
    legacy = sub.add_parser('baseline')
    legacy.add_argument('cost_report_2024',type=Path,nargs='?',help='Omit (or give -) to use the kept source lines')
    legacy.add_argument('cms_readmissions',type=Path,nargs='?',help='Omit to keep the checked-in readmissions rows')
    price = sub.add_parser('prices')
    price.add_argument('public_catalog',type=Path)
    args = cli.parse_args()
    if args.action=='prices':
        (HERE/'price-corpus.json').write_text(json.dumps(price_summary(args.public_catalog),indent=2)+'\n')
    else:
        cost = None if str(args.cost_report_2024 or '-')=='-' else args.cost_report_2024
        rows = baseline(cost,args.cms_readmissions)
        (HERE/'numeric-subjects.jsonl').write_text(''.join(json.dumps(row,separators=(',',':'))+'\n' for row in rows))


if __name__=='__main__':
    main()
