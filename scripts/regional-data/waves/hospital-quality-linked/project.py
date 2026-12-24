"""Project quality observations reported outside the region for verified local hospital sites."""
from argparse import ArgumentParser
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parent/'hospital-quality'
COVERAGE = HERE.parent.parent/'hospital-coverage'
spec = importlib.util.spec_from_file_location('hospital_quality', BASE/'project.py')
quality = importlib.util.module_from_spec(spec)
spec.loader.exec_module(quality)
READMISSIONS = set(json.loads((HERE.parent.parent/'commons/cms-hospital-readmissions-2026-11.json').read_text())['keep']['Measure ID'])


def infection_unit(code):
    family, component = code.rsplit('_',1)
    if component in ('CILOWER','CIUPPER','SIR'):
        return 'ratio'
    if component in ('ELIGCASES','NUMERATOR'):
        return 'cases'
    if component == 'DOPC':
        return {'HAI_1':'central-line days','HAI_2':'urinary-catheter days','HAI_3':'procedures',
                'HAI_4':'procedures','HAI_5':'patient days','HAI_6':'patient days'}[family]
    raise ValueError(f'Unknown CMS HAI component {code}')


def additional_measures(source, path, accepted):
    for row in quality.csv_rows(path):
        fid, code = row['Facility ID'], row['Measure ID']
        if fid not in accepted or (row['State'],row['County/Parish']) in quality.COUNTIES:
            continue
        detail = ['Compared to National']
        if source['key']=='readmissions':
            if code not in READMISSIONS:
                continue
            detail.extend(['Denominator','Lower Estimate','Higher Estimate','Number of Patients','Number of Patients Returned'])
            unit = 'percent'
        else:
            unit = infection_unit(code)
        measure = (code,row['Measure Name'],'Score',unit,detail,'Footnote')
        yield quality.make_record(source,row,row,None,None,measure,
                                  (quality.date_of(row['Start Date']),quality.date_of(row['End Date'])))


def project(cache, roster):
    sites = {s['site_id']:s for s in map(json.loads,(roster/'sites.jsonl').read_text().splitlines())}
    accepted = set()
    for item in map(json.loads,(roster/'identities.jsonl').read_text().splitlines()):
        # Providers with a roster county are projected by waves/hospital-quality itself (since
        # 2026-12-23, Inspira Mullica Hill and Ancora moved there); only the rest stay linked.
        if item['namespace']=='cms-ccn' and sites[item['site_id']]['in_hospital_denominator'] \
                and item['identifier'] not in quality.ROSTER_COUNTY:
            accepted.add(item['identifier'])
    specs = json.loads((BASE/'inputs.json').read_text())
    extra = json.loads((HERE/'inputs.json').read_text())
    files = {s['source_id']:quality.verified_file(s,cache) for s in specs+extra}
    registry = quality.county_sources(specs,files)
    # Qualify by the local roster crosswalk; retain the source's geography. An
    # observation with an out-of-region reporting address has no regional FIPS.
    outside = {(row['State'],row['County/Parish']):None for row,_ in registry.values()
               if (row['State'],row['County/Parish']) not in quality.COUNTIES}
    rows, sources, refresh = [], [], []
    for s in specs+extra:
        if s in extra:
            observed = additional_measures(s,files[s['source_id']],accepted)
        else:
            func = quality.quality_records if s['dataset_id'] else quality.payment_records
            observed = func(s,files[s['source_id']],registry,counties=outside,facility_ids=accepted)
        count = 0
        source_id = s['source_id']+'-linked'
        for row in observed:
            row['id'] = row['id'].replace('hospital-quality:', 'hospital-quality-linked:',1)
            row['source_id'] = source_id
            row['fields']['reporting_scope'] = 'CMS reporting provider'
            rows.append(row)
            count += 1
        if count:
            sources.append(dict(source_id=source_id,publisher='Centers for Medicare & Medicaid Services',title=s['title']+' (linked reporting providers)',
                                url=s['landing'],reuse_evidence_url=quality.REUSE,attribution='Centers for Medicare & Medicaid Services (CMS)'))
            refresh.append(dict(source_id=source_id,mode='review',interval_days=30,probes=[quality.META+s['dataset_id'] if s['dataset_id'] else s['landing']]))
    return rows,sources,refresh


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument('cache',type=Path)
    cli.add_argument('--roster',type=Path,default=COVERAGE/'roster')
    cli.add_argument('--output',type=Path,default=HERE)
    args=cli.parse_args()
    args.cache.mkdir(parents=True,exist_ok=True)
    rows,sources,refresh=project(args.cache,args.roster)
    if len({r['id'] for r in rows})!=len(rows):
        raise ValueError('Repeated CMS quality keys')
    args.output.mkdir(parents=True,exist_ok=True)
    (args.output/'records.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False,separators=(',',':'))+'\n' for r in sorted(rows,key=lambda r:r['id'])))
    for name,items in [('sources',sources),('refresh',refresh)]:
        (args.output/(name+'.json')).write_text(json.dumps(items,indent=2)+'\n')


if __name__=='__main__':
    main()
