#!/usr/bin/env python3
"""Derived tables beside the reviewed IRS 990 files (D053, D121, D133, D134, D156, D157, D166, D181, D045, D144).

    python3 derived_tables.py RAW CARDS [--out DIR]

RAW is the folder described in added_returns.py (it must already hold the added_returns.py outputs in --out).
CARDS is cards.json: the open hospital cards with the reviewed tax numbers (see hospital_cards.py, same folder).

Writes return-status.json, filer-hospital-counties.json, filer-relations.json and bond-register.json,
and the pay rows (records-irs-form-990-compensation-<years>.jsonl) and pay-derived.json for the
healthcare-finance wave.
"""
import argparse
import hashlib
import json
import sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(REPO / 'scripts/regional-data/waves/hospital-credit-filings'))
import added_returns as ar  # noqa: E402
import collect as bond_collect  # noqa: E402

NS = ar.NS
# One partition per source id, each under the 12 MB file limit of the wave validator.
PAY_SOURCES = (('irs-form-990-compensation-2019-2021', range(2019, 2022)), ('irs-form-990-compensation-2022-2023', range(2022, 2024)),
               ('irs-form-990-compensation-2024-2025', range(2024, 2026)))
PAY_SOURCE = PAY_SOURCES[0][0]
PAY_YEARS = (2019, 2020, 2021, 2022, 2023, 2024, 2025)


def months_between(start, end):
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    return (b.year - a.year) * 12 + b.month - a.month + 1


def load_reviewed(out):
    roster = json.loads((HERE / 'roster.json').read_text())
    filings = json.loads((HERE / 'filings.json').read_text())
    return {r['ein']: r for r in roster}, filings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw', type=Path)
    parser.add_argument('cards', type=Path)
    parser.add_argument('--out', type=Path, default=HERE)
    args = parser.parse_args()
    raw, out = args.raw, args.out
    specs, filings = load_reviewed(out)
    receipts = json.loads((raw / 'xml_receipts.json').read_text())
    compare = json.loads((raw / 'copy_compare.json').read_text()) if (raw / 'copy_compare.json').exists() else {}
    scans = {('pdf-' + s['file'].split('_')[3][:-4]): s for s in json.loads((HERE / 'reviewed-scans.json').read_text())}

    def xml(oid):
        return ET.fromstring((raw / 'xml' / f'{oid}.xml').read_bytes())

    # ---------------- return status -------------------------------------------------------------------
    rows = []
    roots = {}
    for f in filings:
        entry = {'return_id': f['return_id'], 'object_id': f['object_id'], 'ein': f['ein'], 'filer': f['name'],
                 'period_start': f['period_start'], 'period_end': f['period_end'],
                 'months_covered': months_between(f['period_start'], f['period_end']),
                 'year_end_month': f['period_end'][5:7], 'amended_return_marked': f['amended_return_marked'],
                 'source_format': f['source_format']}
        entry['short_period'] = entry['months_covered'] < 12
        if f['source_format'] == 'xml':
            root = xml(f['object_id'])
            roots[f['object_id']] = root
            facts = ar.header_facts(root)
            entry['filed_at'] = facts['filed_ts']
            entry['filed_at_source'] = 'ReturnTs in the return header (the IRS e-file receipt time), not the file number'
            entry['mailing_city'], entry['mailing_state'] = facts['city'], facts['state']
            entry['mailing_county_fips'] = ar.county_of(facts['city'], facts['state'])
            statuses = ar.line_statuses(root)
            entry['schedule_h_lines'] = statuses if statuses is not None else 'no_schedule_h_in_return'
            note = ar.subtotal_note(root, statuses)
            if note:
                entry['medicaid_blank_resolution'] = note
        else:
            scan = scans[f['return_id']]
            entry['filed_at'] = None
            entry['filed_at_source'] = 'paper return scanned by the IRS; no e-file time'
            entry['mailing_city'], entry['mailing_state'] = scan['mailing_city'].title(), scan['mailing_state']
            entry['mailing_county_fips'] = scan['county_fips']
            entry['schedule_h_lines'] = 'read_by_hand_from_scan'
        rows.append(entry)
    by_key = defaultdict(list)
    for e in rows:
        by_key[(e['ein'], e['period_end'])].append(e)
    pairs = 0
    for key, group in by_key.items():
        for e in group:
            e['replaced_by'] = None
            e['replaces'] = []
        if len(group) > 1:
            if any(e['filed_at'] is None for e in group):
                for e in group:
                    e['pair_ordering'] = 'cannot_order_missing_filed_time'
                continue
            group.sort(key=lambda e: e['filed_at'])
            pairs += 1
            for earlier, later in zip(group, group[1:]):
                earlier['replaced_by'] = later['object_id']
                later['replaces'].append(earlier['object_id'])
    for e in rows:
        e['current_return'] = e['replaced_by'] is None and e.get('pair_ordering') is None
    rows.sort(key=lambda e: (e['ein'], e['period_end'], e['filed_at'] or ''))
    (out / 'return-status.json').write_text(json.dumps(rows, indent=0, ensure_ascii=False, sort_keys=True) + '\n')
    organization_years = Counter()
    for e in rows:
        if e['current_return']:
            organization_years[e['ein']] += 1
    summary = {'returns': len(rows), 'organization_years_with_current_return': len(by_key), 'periods_with_two_returns': pairs,
               'short_periods': [e['object_id'] or e['return_id'] for e in rows if e['short_period']]}

    # ---------------- pay rows (D166, D181) -------------------------------------------------------------
    import pay_rows as pay  # reproduces all 1,151 reviewed 2024 rows field for field
    roster_eins = {r['ein'] for r in json.loads((HERE / 'roster.json').read_text())}
    state = {e['object_id']: e for e in rows if e['object_id']}
    pay_rows = []
    derived = {}
    # Calendar 2024 of the first 23 filers is already in records.jsonl (source irs-form-990-compensation); never twice.
    reviewed_2024 = {json.loads(line)['subject_id'].split(':')[1] for line in
                     (REPO / 'scripts/regional-data/waves/healthcare-finance/records.jsonl').open(encoding='utf-8')
                     if '"irs-form-990-compensation"' in line}
    for f in sorted(filings, key=lambda f: ({'hospital-operator': 0, 'parent-system': 1, 'university': 2}[specs[f['ein']]['role']], f['ein'], f['period_end'])):
        if f['ein'] not in roster_eins or f['source_format'] != 'xml':
            continue
        st = state[f['object_id']]
        cy = pay.comp_year(f['period_end'])
        if cy not in PAY_YEARS or (cy == 2024 and f['ein'] in reviewed_2024) or st['replaced_by']:
            continue
        data = (raw / 'xml' / f'{f["object_id"]}.xml').read_bytes()
        receipt = receipts.get(f['object_id'], {})
        verdict = compare.get(f['object_id'], {}).get('result')
        if receipt.get('irs_zip') and (receipt.get('irs_sha256') == hashlib.sha256(data).hexdigest() or verdict == 'same-values-different-bytes'):
            url, member = receipt['irs_zip'], receipt['irs_member']
        else:
            url, member = f['archive'], f['member']
        for rec in pay.rows(data, f, url, member):
            rec['id'] = rec['id']
            rec['source_id'] = next(name for name, years in PAY_SOURCES if cy in years)
            pay_rows.append(rec)
    pay_rows.sort(key=lambda r: r['id'])
    if len({r['id'] for r in pay_rows}) != len(pay_rows):
        raise ValueError('duplicate pay ids')
    for name, years in PAY_SOURCES:
        with (REPO / 'scripts/regional-data/waves/healthcare-finance' / f'records-{name}.jsonl').open('w', encoding='utf-8') as stream:
            for r in pay_rows:
                if r['source_id'] == name:
                    stream.write(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n')
    # derived pay status for these rows and the reviewed 2024 rows (D181)
    existing = [json.loads(l) for l in (REPO / 'scripts/regional-data/waves/healthcare-finance/records.jsonl').open(encoding='utf-8')
                if '"form-990-part-vii-compensation"' in l]
    for r in pay_rows + existing:
        if r['record_type'] != 'form-990-part-vii-compensation':
            continue
        fl = r['fields']
        filer, related = fl['reportable_filer_usd'], fl['reportable_related_organizations_usd']
        if filer is None and related is None:
            status = 'pay_not_reported'
        elif (filer or 0) > 0:
            status = 'paid_by_filer'
        elif (related or 0) > 0:
            status = 'paid_by_related_organization_only'
        else:
            status = 'no_reported_pay_from_filer_or_related_organizations'
        derived[r['id']] = {'pay_status': status,
                            'flag': {'paid_by_related_organization_only': 'Paid by a related organization', 'pay_not_reported': 'Pay not reported'}.get(status),
                            'reportable_filer_plus_related_usd': None if filer is None and related is None else (filer or 0) + (related or 0)}
    # Per filer: the calendar years with pay rows (both files) and, under five, why.
    have = defaultdict(set)
    for line in (REPO / 'scripts/regional-data/waves/healthcare-finance/records.jsonl').open(encoding='utf-8'):
        if '"irs-form-990-compensation"' in line:
            rec = json.loads(line)
            have[rec['subject_id'].split(':')[1]].add(int(rec['period_start'][:4]))
    for rec in pay_rows:
        have[rec['subject_id'].split(':')[1]].add(int(rec['period_start'][:4]))
    gaps = defaultdict(list)
    unavailable = HERE / 'unavailable-returns.json'
    if unavailable.exists():
        for row in json.loads(unavailable.read_text())['rows']:
            gaps[row['ein']].append(row['tax_period'])
    coverage = []
    for ein, spec in sorted(specs.items(), key=lambda kv: ({'hospital-operator': 0, 'parent-system': 1, 'university': 2}[kv[1]['role']], kv[0])):
        ends = sorted(f['period_end'] for f in filings if f['ein'] == ein)
        years = sorted(have.get(ein, ()))
        entry = {'ein': ein, 'name': spec['name'], 'role': spec['role'], 'pay_calendar_years': years, 'returns_year_ends': [ends[0], ends[-1]]}
        if len(years) < 5:
            if ends[-1] < '2019-12-31':
                entry['reason'] = 'The last return in the IRS e-file archive and its public copies ends %s, before calendar 2019; no Part VII for later years is public here.' % ends[-1]
            elif ends[0] > '2021-12-31':
                entry['reason'] = 'The organization\'s first return in the archive ends %s.' % ends[0]
            else:
                entry['reason'] = 'Returns for year ends %s are not in the IRS archive or the public copies.' % ', '.join(gaps.get(ein, [])) if gaps.get(ein) else 'Fewer than five fiscal years fall in calendar 2019 to 2025.'
        coverage.append(entry)
    (out / 'pay-coverage.json').write_text(json.dumps(coverage, indent=1, ensure_ascii=False) + '\n')
    summary['pay_filers_under_five_years'] = sum(1 for e in coverage if len(e['pay_calendar_years']) < 5)
    summary['pay_rows_added'] = len(pay_rows)
    summary['pay_years'] = sorted(Counter(r['fields']['compensation_calendar_year'] for r in pay_rows).items())
    (out / 'pay-derived.json').write_text(json.dumps(derived, indent=0, sort_keys=True) + '\n')
    summary['pay_status_2024_rows'] = Counter(v['pay_status'] for k, v in derived.items() if k in {r['id'] for r in existing})
    summary['pay_status_2024_rows'] = dict(summary['pay_status_2024_rows'])

    # ---------------- ownership links with no share printed (D181) ----------------------------------------------
    oversight = REPO / 'scripts/regional-data/waves/hospital-oversight/records.jsonl'
    shares = {}
    for line in oversight.open(encoding='utf-8'):
        if '"organizational-relationship"' not in line:
            continue
        rec = json.loads(line)
        if rec['record_type'] == 'organizational-relationship':
            pct = rec['fields'].get('ownership_percent')
            shares[rec['id']] = {'ownership_share_status': 'reported' if pct is not None else 'Share not reported',
                                 'role_as_reported': rec['fields']['role_as_reported']}
    (out / 'ownership-share-status.json').write_text(json.dumps(shares, indent=0, sort_keys=True) + '\n')
    summary['ownership_links'] = len(shares)
    summary['ownership_share_not_reported'] = sum(1 for v in shares.values() if v['ownership_share_status'] != 'reported')

    # ---------------- hospitals of each filer, by county (D053) ------------------------------------------
    cards = json.loads(args.cards.read_text())
    cards_by_ein = defaultdict(list)
    for c in cards:
        for e in {*c['card_ein'], *(r['ein'] for r in c['reviewed'])}:
            cards_by_ein[e].append(c)
    latest_with_hospitals = {}
    for f in sorted((f for f in filings if f['source_format'] == 'xml'), key=lambda f: f['period_end']):
        root = roots.get(f['object_id']) or xml(f['object_id'])
        if ar.hospital_facilities(root):
            latest_with_hospitals[f['ein']] = (f['object_id'], f['period_end'], root)
    counties = {}
    for ein in sorted({f['ein'] for f in filings}):
        spec = specs.get(ein)
        entry = {'ein': ein, 'filer': spec['name'] if spec else None, 'role': spec.get('role', 'hospital-operator') if spec else None,
                 'by_county': {}, 'basis': []}
        if ein in latest_with_hospitals:
            oid, end, root = latest_with_hospitals[ein]
            skipped = 0
            for h in ar.hospital_facilities(root):
                fips = ar.county_of(h['city'], h['state'])
                if fips is None:
                    skipped += 1
                    continue
                entry['by_county'].setdefault(fips, []).append(
                    {'hospital': h['name'], 'city': h['city'], 'state': h['state'], 'state_license': h['license'],
                     'basis': f'Schedule H Part V section A of return {oid} (year ended {end})'})
            entry['basis'].append(f'Schedule H Part V hospital facilities in return {oid}; {skipped} facilities in cities outside PA/NJ/DE not placed')
        for c in cards_by_ein.get(ein, []):
            lst = entry['by_county'].setdefault(c['county_fips'], [])
            if not any(c['name'].upper()[:12] in (x['hospital'] or '').upper() for x in lst):
                lst.append({'hospital': c['name'], 'city': c['city'], 'state': c['state'], 'state_license': None,
                            'basis': f'open hospital card {c["id"]} carries this tax number'})
        entry['hospital_counties'] = [{'county_fips': k, 'county_name': ar.COUNTY_NAME.get(k), 'in_region': k in ar.REGION, 'hospitals': v}
                                      for k, v in sorted(entry.pop('by_county').items())]
        mailing = Counter(e['mailing_county_fips'] for e in rows if e['ein'] == ein and e['current_return'])
        entry['mailing_counties_by_return'] = {str(k): v for k, v in sorted(mailing.items(), key=lambda kv: str(kv[0]))}
        counties[ein] = entry
    # ---------------- related organizations (Schedule R) and bonds ----------------------------------------
    all_eins = set(counties)
    relations = []
    for ein in sorted(all_eins):
        if ein not in latest_with_hospitals and not any(f['ein'] == ein for f in filings):
            continue
        last = max((f for f in filings if f['ein'] == ein and f['source_format'] == 'xml'), key=lambda f: f['period_end'])
        root = roots.get(last['object_id']) or xml(last['object_id'])
        sr = root.find(NS + 'ReturnData/' + NS + 'IRS990ScheduleR')
        if sr is None:
            continue
        for group_tag, kind in (('IdRelatedTaxExemptOrgGrp', 'related tax-exempt organization (Part II)'),
                                ('IdDisregardedEntitiesGrp', 'disregarded entity (Part I)'),
                                ('IdRelatedOrgTxblCorpTrGrp', 'related taxable corporation (Part IV)')):
            for g in sr.findall(NS + group_tag):
                rel_ein = ar.text(g, 'EIN')
                if rel_ein in all_eins and rel_ein != ein:
                    relations.append({'filer_ein': ein, 'return': last['object_id'], 'year_ended': last['period_end'],
                                      'related_ein': rel_ein, 'kind': kind,
                                      'direct_controlling_entity': ar.text(g, 'DirectControllingEntityName/BusinessNameLine1Txt')
                                      or ar.text(g, 'DirectControllingEntityName/BusinessNameLine1')})
    (out / 'filer-relations.json').write_text(json.dumps(relations, indent=1, ensure_ascii=False) + '\n')
    # Parents that list no hospital of their own: hospital counties of the related filers on their Schedule R (marked as such).
    for ein, entry in counties.items():
        if entry['hospital_counties']:
            continue
        via = defaultdict(list)
        for rel in relations:
            if rel['filer_ein'] == ein:
                for c in counties[rel['related_ein']]['hospital_counties']:
                    via[c['county_fips']].append({'related_filer': counties[rel['related_ein']]['filer'], 'related_ein': rel['related_ein'],
                                                  'hospitals': [h['hospital'] for h in c['hospitals']], 'schedule_r_kind': rel['kind']})
        entry['hospital_counties_via_related_filers'] = [{'county_fips': k, 'county_name': ar.COUNTY_NAME.get(k), 'in_region': k in ar.REGION,
                                                           'basis': 'Schedule R of return %s names the related filer; the county is where that filer\'s hospitals are' % rel['return'], 'via': v}
                                                          for k, v in sorted(via.items())]
    (out / 'filer-hospital-counties.json').write_text(json.dumps(list(counties.values()), indent=1, ensure_ascii=False) + '\n')
    summary['relations'] = len(relations)

    # ---------------- bonds ------------------------------------------------------------------------------
    existing_bonds = [json.loads(l) for l in (REPO / 'scripts/regional-data/waves/hospital-credit-filings/records.jsonl').open(encoding='utf-8')]
    new_bonds = []
    first_review = set(json.loads((HERE / 'reviewed-amounts-digest.json').read_text()))
    added_ids = {f['object_id'] for f in filings if f['return_id'] not in first_review}
    held_bond_ids = {b['id'] for b in existing_bonds}
    for f in filings:
        if f['source_format'] != 'xml' or f['object_id'] not in added_ids:
            continue
        root = xml(f['object_id'])
        for rec in bond_collect.bond_rows(f, root):
            new_bonds.append(rec)
    summary['bond_issue_lines_existing'] = len(existing_bonds)
    summary['bond_issue_lines_new'] = len(new_bonds)
    json.dump(summary, sys.stdout, indent=1, default=str)
    print()
    return rows, pay_rows, existing_bonds, new_bonds, counties, relations


if __name__ == '__main__':
    main()
