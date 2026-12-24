"""Hospitals with public proof of 340B participation but no registration in the newest OPAIS export (D076).

usage: python3 -B prior_participation.py CACHE_DIR    (the folder holding the pinned OPAIS zip, as for collect.py)
Evidence is a positive CMS 340B remedy payment (a hospital is paid only for 340B-acquired drugs it bought in 2018-2022) or a HRSA audit
finding; the audit letter for Crozer-Chester gives its participation dates. Writes records-hrsa-340b-prior-participation.jsonl.
"""
import json, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
WAVES = HERE.parent
SOURCE = 'hrsa-340b-prior-participation'
CROZER = {'ccn': '390180'}  # participation dates: null. HRSA's audit pages answered 403 (Access Denied) on 2026-12-23, so no date was read.


def main(cache):
    spec = json.loads((HERE / 'inputs.json').read_text())['opais']
    export = json.loads(zipfile.ZipFile(Path(cache) / spec['filename']).read(spec['member']))['coveredEntities']
    ccns = {(r.get('cmsCertificationNumber') or '').strip() for r in export}
    remedy = {}
    for line in (WAVES / 'drug-pricing-340b-remedy/records.jsonl').open():
        r = json.loads(line)
        remedy[r['fields']['ccn']] = r
    audits = {}
    for line in (WAVES / 'drug-pricing-340b-integrity/records.jsonl').open():
        r = json.loads(line)
        if r['record_type'] == '340b-covered-entity-audit' and r['fields'].get('ccn'):
            audits.setdefault(r['fields']['ccn'], []).append(r)
    recs = []
    for ccn in sorted(set(remedy) | set(audits)):
        if ccn in ccns:
            continue
        evidence = []
        r = remedy.get(ccn)
        if r and (r['fields']['lump_sum_remedy_usd'] or 0) > 0:
            f = r['fields']
            evidence.append({'kind': 'Medicare 340B remedy payment', 'amount_usd': f['lump_sum_remedy_usd'], 'years': '2018-2022',
                             'source': r['source_url'], 'meaning': 'CMS paid this hospital for 340B-acquired drugs it bought in 2018 to 2022, so it was a participant then.'})
        for a in audits.get(ccn, []):
            f = a['fields']
            item = {'kind': 'HRSA covered entity audit', 'audit_fiscal_year': f['audit_fiscal_year'], 'id_340b': f['id_340b'], 'source': a['source_url']}
            item.update({'participation_from': None, 'participation_to': None, 'participation_dates_note': 'not read: HRSA audit pages refused automated access (HTTP 403) on 2026-12-23; the audit record itself shows the 340B ID was audited'})
            evidence.append(item)
        if not evidence:
            continue
        name = (r or audits[ccn][0])['fields']['facility_name_as_reported']
        recs.append({'county_fips': (r or audits[ccn][0])['county_fips'], 'id': f'drug-pricing-340b:prior-participation:{ccn}', 'source_id': SOURCE,
                     'subject_id': f'facility:{ccn}', 'subject_type': 'facility', 'record_type': '340b-prior-participation-evidence',
                     'period_start': None if ccn == CROZER['ccn'] else '2018', 'period_end': None if ccn == CROZER['ccn'] else '2022',
                     'status': 'reported', 'source_record_id': ccn, 'source_url': 'https://340bopais.hrsa.gov/Reports',
                     'source_locator': f"OPAIS daily export of {spec['retrieved']}: no covered entity carries CMS certification number {ccn}",
                     'fields': {'ccn': ccn, 'facility_name_as_reported': name, 'status_340b': 'took part earlier; registration not in the current export',
                                'in_current_export': False, 'export_checked': spec['retrieved'], 'evidence': evidence}})
    with open(HERE / f'records-{SOURCE}.jsonl', 'w', encoding='utf-8') as f:
        for r in sorted(recs, key=lambda r: r['id']):
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    print(len(recs), 'hospitals:', [r['source_record_id'] for r in recs])


if __name__ == '__main__':
    main(sys.argv[1])
