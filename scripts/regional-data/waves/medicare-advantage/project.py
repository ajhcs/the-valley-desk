"""Project Medicare Advantage plan enrollment by county and the 2027 plan crosswalk for the nine counties.

Inputs (download once into CACHE_DIR; URLs in releases.json):
  the four CPSC zips and plan-crosswalk-2027.zip
Output: records-cms-cpsc-monthly-enrollment.jsonl and records-cms-ma-plan-crosswalk-2027.jsonl
Scope: every plan that CMS lists in one of the nine counties in the December 2026 CPSC file, except
stand-alone Part D drug plans. Employer group plans (listed in many counties) get one record per plan with a county table. CMS withholds enrollment of 10 or
fewer ('*'); those rows are status 'suppressed' with no number.

Usage: python3 project.py CACHE_DIR
"""
import calendar
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'medicare-advantage'
REL = json.loads((HERE / 'releases.json').read_text())
COUNTIES = {'34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer',
            '42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia'}
DROP = {'Medicare Prescription Drug Plan', 'Employer/Union Only Direct Contract PDP'}


def rows(zf, suffix, delimiter=','):
    name = next(n for n in zf.namelist() if n.endswith(suffix))
    text = zf.read(name).decode('cp1252')
    yield from csv.DictReader(io.StringIO(text, newline=''), delimiter=delimiter)


def month_data(cache, release):
    with zipfile.ZipFile(cache / release['zip']) as zf:
        info = {(r['Contract ID'], r['Plan ID']): r for r in rows(zf, f"Contract_Info_{release['month'].replace('-', '_')}.csv")}
        out = {}
        for r in rows(zf, f"Enrollment_Info_{release['month'].replace('-', '_')}.csv"):
            fips = r['FIPS State County Code']
            if fips in COUNTIES:
                out[(r['Contract Number'], r['Plan ID'], fips)] = r['Enrollment'].strip()
    return info, out


def last_day(month):
    return calendar.monthrange(int(month[:4]), int(month[5:]))[1]


def common(c):
    return {
        'organization_name': c['Organization Name'], 'organization_marketing_name': c['Organization Marketing Name'],
        'plan_name': c['Plan Name'], 'parent_organization': c['Parent Organization'],
        'organization_type': c['Organization Type'], 'plan_type': c['Plan Type'], 'offers_part_d': c['Offers Part D'],
        'special_needs_plan': c['SNP Plan'], 'employer_group_plan': c['EGHP'],
        'contract_effective_date': c['Contract Effective Date']}


def make_enrollment(release, c, contract, plan, fips, number):
    month = release['month']
    return {
        'id': f'{TRACK}:cpsc:{month}:{contract}-{plan}:{fips}', 'source_id': 'cms-cpsc-monthly-enrollment',
        'subject_id': f'ma-plan:{contract}-{plan}', 'subject_type': 'medicare-advantage-plan',
        'record_type': 'plan-county-enrollment', 'period_start': f'{month}-01',
        'period_end': f'{month}-{last_day(month):02d}', 'county_fips': fips,
        'status': 'suppressed' if number is None else 'reported', 'source_record_id': f'{month}:{contract}-{plan}:{fips}',
        'source_url': release['url'],
        'source_locator': f"{release['zip']}, CPSC_Enrollment_Info, contract {contract} plan {plan}, county {fips}",
        'fields': {
            'facility_name_as_reported': c['Plan Name'] or c['Organization Marketing Name'],
            'contract_id': contract, 'plan_id': plan, 'county_name': COUNTIES[fips], 'enrollment': number,
            'enrollment_note': 'CMS withholds enrollment of 10 or fewer members' if number is None else None,
            **common(c)}}


def make_employer(release, c, contract, plan, counties):
    """Employer group plans are listed in many counties: one record per plan with a county table."""
    month = release['month']
    reported = [n for n in counties.values() if n is not None]
    return {
        'id': f'{TRACK}:cpsc:{month}:{contract}-{plan}:employer-group', 'source_id': 'cms-cpsc-monthly-enrollment',
        'subject_id': f'ma-plan:{contract}-{plan}', 'subject_type': 'medicare-advantage-plan',
        'record_type': 'employer-plan-enrollment', 'period_start': f'{month}-01',
        'period_end': f'{month}-{last_day(month):02d}', 'county_fips': None,
        'status': 'reported' if reported else 'suppressed', 'source_record_id': f'{month}:{contract}-{plan}:employer-group',
        'source_url': release['url'],
        'source_locator': f"{release['zip']}, CPSC_Enrollment_Info, contract {contract} plan {plan}, nine counties",
        'fields': {
            'facility_name_as_reported': c['Plan Name'] or c['Organization Marketing Name'],
            'contract_id': contract, 'plan_id': plan,
            'enrollment_by_county': {f'{fips} {COUNTIES[fips]}': n for fips, n in sorted(counties.items())},
            'enrollment_note': 'null means CMS withholds enrollment of 10 or fewer members', **common(c)}}


def main():
    cache = Path(sys.argv[1])
    enrollment, scope = [], {}
    latest = max(r['month'] for r in REL['cpsc'])
    plan_info = {}
    for release in REL['cpsc']:
        info, data = month_data(cache, release)
        month = release['month']
        employer = {}
        for (contract, plan, fips), value in sorted(data.items()):
            c = info[(contract, plan)]
            if c['Organization Type'] in DROP:
                continue
            if month == latest:
                scope.setdefault((contract, plan), []).append(fips)
                plan_info[(contract, plan)] = c
            suppressed = value == '*'
            number = None if suppressed else int(value.replace(',', ''))
            if c['EGHP'] == 'Yes':
                employer.setdefault((contract, plan), {})[fips] = number
                continue
            enrollment.append(make_enrollment(release, c, contract, plan, fips, number))
        for (contract, plan), counties in sorted(employer.items()):
            enrollment.append(make_employer(release, info[(contract, plan)], contract, plan, counties))
    x = REL['crosswalk']
    with zipfile.ZipFile(cache / x['zip']) as zf:
        cross = {(r['PREVIOUS_CONTRACT_ID'], r['PREVIOUS_PLAN_ID']): r for r in rows(zf, x['member'], '\t')}
    crosswalk = []
    for (contract, plan), fips_list in sorted(scope.items()):
        r = cross[(contract, plan)]
        same = (r['CURRENT_CONTRACT_ID'], r['CURRENT_PLAN_ID']) == (contract, plan)
        if r['CURRENT_CONTRACT_ID'] in ('', 'TERMINATED'):
            outcome = 'ended'
        elif same:
            outcome = 'continues under the same number'
        else:
            outcome = 'continues under a different number'
        c = plan_info[(contract, plan)]
        crosswalk.append({
            'id': f'{TRACK}:crosswalk-2027:{contract}-{plan}', 'source_id': 'cms-ma-plan-crosswalk-2027',
            'subject_id': f'ma-plan:{contract}-{plan}', 'subject_type': 'medicare-advantage-plan',
            'record_type': 'plan-year-crosswalk', 'period_start': '2027-01-01', 'period_end': '2027-12-31',
            'county_fips': fips_list[0] if len(fips_list) == 1 else None, 'status': 'reported',
            'source_record_id': f'2026-2027:{contract}-{plan}',
            'source_url': x['url'], 'source_locator': f"{x['zip']}, {x['member']}, previous plan {contract}-{plan}",
            'fields': {
                'facility_name_as_reported': r['PREVIOUS_PLAN_NAME'], 'contract_id': contract, 'plan_id': plan,
                'counties_listed_december_2026': [f'{f} {COUNTIES[f]}' for f in sorted(fips_list)],
                'outcome_2027': outcome, 'crosswalk_status': r['STATUS'],
                'previous_plan_name': r['PREVIOUS_PLAN_NAME'], 'previous_snp_type': r['PREVIOUS_SNP_TYPE'] or None,
                'successor_contract_id': (r['CURRENT_CONTRACT_ID'] if r['CURRENT_CONTRACT_ID'] != 'TERMINATED' else '') or None, 'successor_plan_id': (r['CURRENT_PLAN_ID'] if r['CURRENT_CONTRACT_ID'] != 'TERMINATED' else '') or None,
                'successor_plan_name': (r['CURRENT_PLAN_NAME'] if r['CURRENT_CONTRACT_ID'] != 'TERMINATED' else '') or None, 'successor_snp_type': (r['CURRENT_SNP_TYPE'] if r['CURRENT_CONTRACT_ID'] != 'TERMINATED' else '') or None,
                'organization_name': c['Organization Name'], 'employer_group_plan': c['EGHP'],
                'crosswalk_release': x['release']}})
    for name, records in (('cms-cpsc-monthly-enrollment', enrollment), ('cms-ma-plan-crosswalk-2027', crosswalk)):
        records.sort(key=lambda r: r['id'])
        (HERE / f'records-{name}.jsonl').write_text(
            ''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in records), encoding='utf-8')
        print(name, len(records))


if __name__ == '__main__':
    main()
