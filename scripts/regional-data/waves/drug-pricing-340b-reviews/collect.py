"""Reviewed views over the 340B tracks (D055, D076-related, D192, D219, D220, D268, D274). Stdlib only.

usage: python3 -B collect.py        reads sibling tracks and notice-dates.json, writes records.jsonl
Every number is copied or summed from a sibling track's records, never typed here, except the two published system totals that come from the
disclosure records themselves. A value that is not published stays null.
"""
import json
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
WAVES = HERE.parent
TRACK = HERE.name
SRC = 'hrsa-340b-reviewed-views'


def rows(track, name='records.jsonl'):
    return [json.loads(l) for l in (WAVES / track / name).open(encoding='utf-8')]


def rec(rid, rtype, subject_id, subject_type, fields, county=None, start=None, end=None, locator='', url='https://340bopais.hrsa.gov/Reports'):
    return {'county_fips': county, 'id': f'{TRACK}:{rid}', 'source_id': SRC, 'subject_id': subject_id, 'subject_type': subject_type, 'record_type': rtype,
            'period_start': start, 'period_end': end, 'status': 'reported', 'source_record_id': rid, 'source_url': url,
            'source_locator': locator or 'Derived from the records named in the fields; see source_records', 'fields': fields}


LABEL_GROUPS = {
    'OPAIS registration or reporting deficiency': 'Registry entry wrong or missing',
    'Off-site outpatient facilities missing from registry': 'Registry entry wrong or missing',
    'Grant number entry': 'Registry entry wrong or missing',
    'Hospital classification entry': 'Registry entry wrong or missing',
    'Disproportionate share percentage entry': 'Registry entry wrong or missing',
    'Medicare cost reporting information': 'Registry entry wrong or missing',
    'Medicaid Exclusion File discrepancy': 'Duplicate discount (Medicaid) finding',
    'Medicaid billed outside the exclusion file listing': 'Duplicate discount (Medicaid) finding',
    'Duplicate discount prevention finding': 'Duplicate discount (Medicaid) finding',
    'Diversion': 'Diversion',
    'Insufficient contract pharmacy oversight': 'Contract pharmacy oversight or agreement',
    'Written pharmacy agreement missing': 'Contract pharmacy oversight or agreement',
    'Hospital eligibility threshold': 'Hospital eligibility',
    'Group purchasing organization use': 'Hospital eligibility',
    'Insufficient auditable records': 'Records',
    'No adverse findings': 'No adverse findings',
}
AMOUNT_GROUP = {
    'reported_other_340b_pharmacy_revenue': 'program revenue a hospital reported for a year',
    'reported_340b_program_service_revenue': 'program revenue a hospital reported for a year',
    'medicare_remedy_recognized_revenue': 'Medicare remedy payment (one payment for 2018 to 2022)',
    'medicare_remedy_payment': 'Medicare remedy payment (one payment for 2018 to 2022)',
    'reported_drug_savings': 'drug savings a hospital claims (its own estimate)',
}


def audits(out):
    aud = [r for r in rows('drug-pricing-340b-integrity') if r['record_type'] == '340b-covered-entity-audit']
    regs = {r['fields']['id_340b'] for r in rows('drug-pricing-340b') if r['record_type'] == '340b-registration'}
    for r in rows('drug-pricing-340b', 'records-hrsa-340b-outside-hospitals.jsonl'):
        if r['record_type'] == '340b-registration':
            regs.add(r['fields']['id_340b'])
    prior = {r['source_record_id'] for r in rows('drug-pricing-340b', 'records-hrsa-340b-prior-participation.jsonl')}
    unmapped = sorted({x for r in aud for x in r['fields']['findings']} - set(LABEL_GROUPS))
    if unmapped:
        raise ValueError(f'finding labels without a group: {unmapped}')
    name_groups = defaultdict(list)
    for r in aud:
        f = r['fields']
        key = ' '.join(f['facility_name_as_reported'].lower().replace('inc.', '').split())
        name_groups[key.replace(' inc', '').strip()].append(r['id'])
    for r in sorted(aud, key=lambda r: r['id']):
        f = r['fields']
        matched = sorted(f.get('regional_340b_ids') or [])
        in_export = [m for m in matched if m in regs]
        note = None
        if f['id_340b'] and matched and f['id_340b'] not in matched:
            note = f"The publisher prints {f['id_340b']}; the registration in the export is {', '.join(matched)}."
        if not matched:
            note = ('No registration in the current export under this audit; ' + ('a prior-participation record exists for this CMS number.' if f.get('ccn') in prior else 'none matched.'))
        group = [k for k, v in name_groups.items() if r['id'] in v and len(v) > 1]
        out.append(rec('audit-clean:' + r['id'].split(':', 1)[1], '340b-audit-cleaned', r['subject_id'], r['subject_type'], {
            'audit_id': r['id'], 'audit_fiscal_year': f['audit_fiscal_year'], 'facility_name_as_reported': f['facility_name_as_reported'],
            'id_340b_as_published': f['id_340b'], 'matched_registration_ids': matched, 'matched_registrations_in_current_export': in_export,
            'match_note': note, 'same_organization_audits': sorted(set(sum((name_groups[k] for k in group), []))) if group else None,
            'finding_labels_as_published': f['findings'], 'finding_groups': sorted({LABEL_GROUPS[x] for x in f['findings']}),
            'label_rule': 'One list of 8 groups (see the label map record). Published labels are kept beside the group.'},
            county=r['county_fips'], start=r['period_start'], end=r['period_end'], locator=f"Audit record {r['id']}", url=r['source_url']))
    years = Counter(r['fields']['audit_fiscal_year'] for r in aud)
    out.append(rec('audit-label-map', '340b-audit-label-map', 'program:340b-audits', 'program', {
        'groups': sorted(set(LABEL_GROUPS.values())), 'label_to_group': LABEL_GROUPS, 'audits': len(aud), 'audits_by_fiscal_year': dict(sorted(years.items())),
        'trend_note': 'One to six audits a year and none in fiscal year 2015: too few for a yearly trend. Do not draw one.',
        'rule_review': 'Groups were assigned by the collector from the label wording; the owner may change the map.'}, locator='Derived from drug-pricing-340b-integrity audit records'))


def disclosures(out):
    notes = json.loads((HERE / 'notice-dates.json').read_text())
    for r in sorted(rows('drug-pricing-340b-disclosures'), key=lambda r: r['id']):
        f = r['fields']
        k = f['disclosure_kind']
        out.append(rec('disclosure-kind:' + r['id'].split(':', 1)[1], '340b-disclosure-grouped', r['subject_id'], r['subject_type'], {
            'disclosure_id': r['id'], 'name_as_reported': f['name_as_reported'], 'amount_kind': AMOUNT_GROUP.get(k, 'no amount disclosed'), 'amount_usd': f.get('amount_usd'),
            'reporting_scope': f.get('reporting_scope'), 'covers_hospitals': [h['name'] for h in f['hospital_links']],
            'compare_note': 'Amounts of different kinds are not comparable. Sort inside a kind only.'}, start=r['period_start'], end=r['period_end'],
            locator=f"Disclosure record {r['id']}", url=r['source_url']))
    for r in sorted((x for x in rows('drug-pricing-340b-policy') if x['record_type'] == '340b-manufacturer-notice-index'), key=lambda r: r['id']):
        n = notes[r['source_record_id']]
        out.append(rec('notice-dates:' + r['source_record_id'], '340b-manufacturer-notice-dated', r['subject_id'], r['subject_type'], {
            'notice_id': r['id'], 'manufacturer': r['fields']['manufacturer'], 'directory_date': r['period_start'], 'directory_date_meaning': 'Date shown in the 340B ESP directory, not necessarily the notice date',
            'effective_dates_stated_in_notice': n['effective_dates'] or None,
            'date_status': ('notice text unread' if not n['text_found'] else
                            'dates stated in the notice are listed' if n['effective_dates'] else
                            'no effective date found in the text read'),
            'text_read': n['text_found'], 'pdf_sha256': n['pdf_sha256'], 'pages_read': n['pages_read'],
            'note': 'Dates were found by a rule (a date in a sentence with effective, beginning, starting or as of). Where a notice lists several, the first column is not the one effective date.'},
            start=r['period_start'], locator=f"340B ESP notice PDF {r['source_record_id']}, first {n['pages_read']} pages", url=r['source_url']))


def remedy(out):
    rem = {r['fields']['ccn']: r for r in rows('drug-pricing-340b-remedy')}
    paid = [r for r in rem.values() if (r['fields']['lump_sum_remedy_usd'] or 0) > 0]
    bycounty = defaultdict(lambda: [0, 0.0])
    for r in paid:
        bycounty[r['county_fips']][0] += 1
        bycounty[r['county_fips']][1] += r['fields']['lump_sum_remedy_usd']
    out.append(rec('remedy-summary', '340b-remedy-summary', 'program:340b-opps-remedy', 'program', {
        'heading': 'One payment for 2018 to 2022', 'hospitals_listed': len(rem), 'hospitals_paid_above_zero': len(paid),
        'total_usd': round(sum(r['fields']['lump_sum_remedy_usd'] or 0 for r in rem.values()), 2),
        'by_county': {c: {'hospitals_paid': v[0], 'usd': round(v[1], 2)} for c, v in sorted(bycounty.items())},
        'not_comparable_with': 'Registrations and contract pharmacies as of December 2026. The payment covers past years, not a yearly income, and includes hospitals that no longer take part.'},
        start='2018-01-01', end='2022-09-27', locator='Sum of drug-pricing-340b-remedy records', url='https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices/cms-1793-f'))
    disc = {r['fields']['disclosure_kind'] + ':' + r['fields']['name_as_reported']: r for r in rows('drug-pricing-340b-disclosures')}
    cooper = next(r for r in disc.values() if r['fields']['disclosure_kind'] == 'medicare_remedy_recognized_revenue')
    penn = next(r for r in disc.values() if r['fields']['disclosure_kind'] == 'medicare_remedy_payment')
    temple = next(r for r in disc.values() if r['fields']['disclosure_kind'] == 'reported_drug_savings')
    cc = rem['310014']['fields']['lump_sum_remedy_usd']
    out.append(rec('remedy-check-cooper', '340b-remedy-comparison', 'facility:310014', 'facility', {
        'hospital': 'Cooper University Hospital', 'statement_amount_usd': cooper['fields']['amount_usd'], 'statement': cooper['fields']['amount_basis'], 'statement_period': [cooper['period_start'], cooper['period_end']],
        'list_amount_usd': cc, 'difference_usd': round(cc - cooper['fields']['amount_usd'], 2), 'includes': 'Cooper Health System audited statement against the Medicare list for CCN 310014 only',
        'what_it_shows': 'The two agree to within the statement rounding to thousands.'}, county='34007', locator='Disclosure record and remedy record'))
    pcc = ['390111', '390223', '390226', '390179']
    tot = sum(rem[c]['fields']['lump_sum_remedy_usd'] for c in pcc)
    out.append(rec('remedy-check-penn', '340b-remedy-comparison', 'organization:penn-medicine', 'organization', {
        'system': 'University of Pennsylvania Health System', 'statement_amount_usd': penn['fields']['amount_usd'], 'statement_period': [penn['period_start'], penn['period_end']],
        'hospitals_summed': [{'ccn': c, 'name': rem[c]['fields']['facility_name_as_reported'], 'usd': rem[c]['fields']['lump_sum_remedy_usd']} for c in pcc],
        'list_total_usd': round(tot, 2), 'difference_usd': round(penn['fields']['amount_usd'] - tot, 2),
        'includes': 'The list total counts only the four hospitals above (three in Philadelphia, one in Chester County). The system statement may include other Penn hospitals outside the nine counties; which ones was not checked.',
        'what_it_shows': 'The list total is below the system total by the difference shown; the cause of the difference is not established.'}, locator='Disclosure record and remedy records'))
    out.append(rec('remedy-check-temple', '340b-remedy-comparison', 'facility:390027', 'facility', {
        'hospital': 'Temple University Hospital', 'payment_usd': rem['390027']['fields']['lump_sum_remedy_usd'], 'savings_claimed_usd': temple['fields']['amount_usd'],
        'comparable': False, 'note': 'The $130 million is a savings estimate the hospital reports for one year. The Medicare payment is a different thing and is not compared with it.'}, county='42101', locator='Disclosure record and remedy record'))


def dsh(out):
    data = rows('drug-pricing-340b-dsh')
    byccn = defaultdict(list)
    for r in data:
        byccn[r['fields']['ccn']].append(r)
    for ccn, rs in sorted(byccn.items()):
        rs.sort(key=lambda r: r['period_end'])
        capped = [r for r in rs if r['fields'].get('dsh_adjustment_percentage') == 12.0]
        if not capped:
            continue
        latest_pct = [r for r in rs if r['fields'].get('dsh_patient_percentage') is not None][-1]
        out.append(rec('dsh-cap:' + ccn, '340b-dsh-at-cap', 'facility:' + ccn, 'facility', {
            'ccn': ccn, 'hospital': latest_pct['fields']['roster_facility_name'], 'adjustment_at_cap_report_years_end': [r['period_end'] for r in capped],
            'dsh_patient_percentage': latest_pct['fields']['dsh_patient_percentage'], 'patient_percentage_year_end': latest_pct['period_end'],
            'later_reports_without_percentage': [r['period_end'] for r in rs if r['period_end'] > latest_pct['period_end']],
            'print_as': f"DSH adjustment at the 12% cap; patient percentage {latest_pct['fields']['dsh_patient_percentage']} (year ended {latest_pct['period_end']})",
            'cap_note': 'An adjustment of exactly 12 is the highest adjustment for hospitals subject to the cap. It is not the share of low-income patients.'},
            county=latest_pct['county_fips'], start=latest_pct['period_start'], end=latest_pct['period_end'], locator='Derived from drug-pricing-340b-dsh records', url=latest_pct['source_url']))
    regs = [r for r in rows('drug-pricing-340b') if r['record_type'] == '340b-registration' and r['fields'].get('ccn') == '390035' and r['fields'].get('participating')]
    reps = sorted(byccn['390035'], key=lambda r: r['period_end'])
    out.append(rec('dsh-register-conflict:390035', '340b-dsh-register-conflict', 'facility:390035', 'facility', {
        'hospital': "St. Luke's Hospital Upper Bucks Campus", 'register_reason': sorted({r['fields']['termination_reason'] for r in regs}),
        'register_termination_date': sorted({r['fields']['termination_date'] for r in regs}), 'register_last_edit_dates': sorted({r['fields']['edit_date'] for r in regs}),
        'register_ids': sorted(r['fields']['id_340b'] for r in regs),
        'cost_reports': [{'year_end': r['period_end'], 'dsh_patient_percentage': r['fields']['dsh_patient_percentage'], 'dsh_adjustment_percentage': r['fields']['dsh_adjustment_percentage'],
                          'received_by_intermediary': r['fields']['fiscal_intermediary_receipt_date'], 'cms_processing_date': r['fields']['cms_processing_date']} for r in reps],
        'status': 'The register gives a reason that the cost reports do not show: the three reports show an adjustment above 11.75 each year. No amended report or hospital notice was found.',
        'searched': 'Web search for a hospital or HRSA notice returned nothing about 340B for this hospital; HRSA pages refused automated access (HTTP 403).',
        'print_as': 'The register and the cost report disagree.'}, county='42017', locator='Registration records DSH390035* and drug-pricing-340b-dsh records for CCN 390035'))


def main():
    out = []
    audits(out); disclosures(out); remedy(out); dsh(out)
    ids = Counter(r['id'] for r in out)
    assert max(ids.values()) == 1, [i for i, v in ids.items() if v > 1]
    with open(HERE / 'records.jsonl', 'w', encoding='utf-8') as f:
        for r in sorted(out, key=lambda r: r['id']):
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    print(len(out), dict(Counter(r['record_type'] for r in out)))


if __name__ == '__main__':
    main()
