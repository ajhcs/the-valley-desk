"""Project Medicare-certified nursing homes in the nine counties from CMS files.

Reads from a CACHE folder (downloaded from data.cms.gov, see sources.json):
  PBJ_dailynursestaffing_CY2026Q2.csv   Payroll Based Journal daily nurse staffing, April-June 2026 (cp1252)
  Form_671_Q3_2026.csv                  Long-Term Care Facility Characteristics (Form 671)
  SNF_Enrollments_2026.11.12.csv        Skilled Nursing Facility enrollments
  SNF_All_Owners_2026.11.12.csv         Skilled Nursing Facility all owners (cp1252)
  CostReportsnf_Final_22.csv, _23, _24  Skilled Nursing Facility cost reports (beds)
  NH_ProviderInfo_Nov2026.csv           Provider Information (star ratings), dataset 4pq5-n9py of the Provider Data Catalog
and geocodes.csv beside this script (Census geocoder results, reviewed against the PBJ county).
Rating columns and footnote codes follow the CMS data dictionary updated November 2026 (Tables 2 and 15):
https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/nursing_home/NH_Data_Dictionary.pdf
Usage: python3 project.py CACHE_DIR
"""
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
COUNTY = {('PA', '017'): '42017', ('PA', '029'): '42029', ('PA', '045'): '42045', ('PA', '091'): '42091', ('PA', '101'): '42101',
          ('NJ', '005'): '34005', ('NJ', '007'): '34007', ('NJ', '015'): '34015', ('NJ', '021'): '34021'}
DATA = 'https://data.cms.gov/provider-data/topics/nursing-homes'
URL = 'https://data.cms.gov/quality-of-care/payroll-based-journal-daily-nurse-staffing'

PROVIDER_INFO = 'NH_ProviderInfo_Nov2026.csv'
PROVIDER_INFO_URL = 'https://data.cms.gov/provider-data/dataset/4pq5-n9py'
RATINGS_DATE = '2026-11-01'  # the file's processing date; a newer file needs its own periods in RATINGS_BASIS
RATINGS = {'overall': 'Overall Rating', 'health_inspection': 'Health Inspection Rating', 'staffing': 'Staffing Rating',
           'quality_measures': 'QM Rating'}
# CMS footnote text (data dictionary Table 15) for the codes that can sit beside a rating.
FOOTNOTES = {
    '1': 'Newly certified nursing home with less than 12-15 months of data available, or opened less than 6 months ago with no '
         'data to submit or claims for this measure.',
    '2': 'Not enough data available to calculate a star rating.',
    '18': 'This facility is not rated due to a history of serious quality issues and is included in the special focus facility program.',
    '20': 'The accuracy of the data for this rating could not be validated by CMS.',
    '23': 'This facility did not submit staffing data.',
    '24': 'This facility reported a high number of days without a registered nurse onsite.',
    '25': 'The accuracy of the staffing data for this measure could not be validated by CMS.'}
UNRATED = {'1', '2', '18', '20'}
# Beside one star, these codes mean CMS lowered the rating for the stated reason instead of scoring the measures
# (Five-Star Technical Users' Guide, September 2026, the scoring exceptions for staffing and quality measures).
LOWERED = {'staffing': {'23', '24', '25'}, 'quality_measures': {'20'}}
# Periods: Nursing Home Data Collection Intervals (qmdc-9999), November 2026. Method: the Technical Users' Guide.
# Why a home CMS lists has no hours in the staffing file, by its Reported Staffing Footnote.
NO_HOURS = {
    '6': 'This facility submitted data that did not meet the criteria required to calculate a staffing measure.',
    '23': FOOTNOTES['23']}
COUNTY_NAMES = {('PA', 'Bucks'): '42017', ('PA', 'Chester'): '42029', ('PA', 'Delaware'): '42045', ('PA', 'Montgomery'): '42091',
                ('PA', 'Philadelphia'): '42101', ('NJ', 'Burlington'): '34005', ('NJ', 'Camden'): '34007',
                ('NJ', 'Gloucester'): '34015', ('NJ', 'Mercer'): '34021'}
RATINGS_BASIS = ("Health inspection stars compare a home with others in its own state. Staffing uses hours for April to June 2026 and "
                 "turnover for April 2025 to March 2026. Quality measures use periods between October 2023 and June 2026. The overall "
                 "rating starts from health inspections and can rise or fall with staffing and quality measures.")


def rating(row, name):
    """One star rating. A blank stays null with the CMS reason, and one star set by CMS is marked as lowered."""
    stars, code = row[RATINGS[name]], row[RATINGS[name] + ' Footnote']
    lowered = stars == '1' and code in LOWERED.get(name, ())
    if not (code in UNRATED if not stars else stars in ('1', '2', '3', '4', '5') and (not code or lowered)):
        raise SystemExit(f"{row['CMS Certification Number (CCN)']}: unexpected {name} rating {stars!r} with footnote {code!r}")
    out = {'stars': int(stars) if stars else None}
    if code:
        out.update({'cms_footnote': code, 'cms_reason': FOOTNOTES[code]})
    if lowered:
        out['lowered_by_cms'] = True
    return out


def star_ratings(ccn, providers):
    """The CMS ratings for one CMS Certification Number, with the file they come from."""
    row = providers.get(ccn)
    if row and row['Processing Date'] != RATINGS_DATE:
        raise SystemExit(f"{ccn}: unexpected processing date {row['Processing Date']!r}")
    return {**{name: rating(row, name) if row else {'stars': None} for name in RATINGS},
            **({} if row else {'note': 'This home is not in the CMS Provider Information file.'}),
            'processing_date': RATINGS_DATE, 'basis': RATINGS_BASIS, 'source': 'CMS Provider Information, November 2026',
            'cms_dataset_url': PROVIDER_INFO_URL}


def homes_without_hours(providers, staffed):
    """Homes CMS lists in the nine counties that the staffing file leaves out, with the CMS reason."""
    found = {}
    for ccn, row in providers.items():
        fips = COUNTY_NAMES.get((row['State'], row['County/Parish']))
        if not fips or ccn in staffed:
            continue
        code = row['Reported Staffing Footnote']
        if code not in NO_HOURS:
            raise SystemExit(f'{ccn}: not in the staffing file, with unexpected staffing footnote {code!r}')
        found[ccn] = ((row['Provider Name'], row['City/Town'], row['State'], fips, row['County/Parish']),
                      f'No hours in the Payroll Based Journal file for April 1 to June 30, 2026. CMS: {NO_HOURS[code]}')
    return found


def rows(path, enc='utf-8-sig'):
    with open(path, encoding=enc, newline='') as f:
        yield from csv.DictReader(f)


def num(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def whole(text):
    v = num(text)
    return None if v is None else int(v)


def iso(us):
    return f'{us[6:10]}-{us[:2]}-{us[3:5]}' if us and len(us) >= 10 else None


def main():
    cache = Path(sys.argv[1])
    sums = defaultdict(lambda: defaultdict(float))
    meta = {}
    for r in rows(cache / 'PBJ_dailynursestaffing_CY2026Q2.csv', 'cp1252'):
        fips = COUNTY.get((r['STATE'], r['COUNTY_FIPS']))
        if not fips:
            continue
        p = r['PROVNUM']
        meta[p] = (r['PROVNAME'], r['CITY'], r['STATE'], fips, r['COUNTY_NAME'])
        s = sums[p]
        s['days'] += 1
        s['census'] += float(r['MDScensus'])
        s['rn'] += float(r['Hrs_RNDON']) + float(r['Hrs_RNadmin']) + float(r['Hrs_RN'])
        s['rn_care'] += float(r['Hrs_RN'])
        s['lpn'] += float(r['Hrs_LPNadmin']) + float(r['Hrs_LPN'])
        s['aide'] += float(r['Hrs_CNA']) + float(r['Hrs_NAtrn']) + float(r['Hrs_MedAide'])
        s['contract'] += sum(float(r[k]) for k in ('Hrs_RNDON_ctr', 'Hrs_RNadmin_ctr', 'Hrs_RN_ctr', 'Hrs_LPNadmin_ctr', 'Hrs_LPN_ctr',
                                                  'Hrs_CNA_ctr', 'Hrs_NAtrn_ctr', 'Hrs_MedAide_ctr'))
    providers = {r['CMS Certification Number (CCN)']: r for r in rows(cache / PROVIDER_INFO)}
    no_hours = homes_without_hours(providers, set(meta))
    meta.update({p: home for p, (home, _) in no_hours.items()})
    form = {r['Provider Number']: r for r in rows(cache / 'Form_671_Q3_2026.csv') if r['Provider Number'] in meta}
    enroll = {r['CCN']: r for r in rows(cache / 'SNF_Enrollments_2026.11.12.csv') if r['CCN'] in meta}
    by_enrollment = {r['ENROLLMENT ID']: p for p, r in enroll.items()}
    owners = defaultdict(lambda: {'orgs': [], 'people': defaultdict(int)})
    for r in rows(cache / 'SNF_All_Owners_2026.11.12.csv', 'cp1252'):
        p = by_enrollment.get(r['ENROLLMENT ID'])
        if not p:
            continue
        if r['TYPE - OWNER'] == 'O':
            owners[p]['orgs'].append({'name': r['ORGANIZATION NAME - OWNER'].strip() or None, 'role': r['ROLE TEXT - OWNER'],
                                      'percent': r['PERCENTAGE OWNERSHIP'] or None, 'since': iso(r['ASSOCIATION DATE - OWNER'])})
        else:
            owners[p]['people'][r['ROLE TEXT - OWNER']] += 1
    beds = {}
    for yr in ('22', '23', '24'):
        for r in rows(cache / f'CostReportsnf_Final_{yr}.csv'):
            p = r['Provider CCN']
            if p in meta:
                end = r['Fiscal Year End Date']
                key = (end[6:] + end[:2] + end[3:5], r['rpt_rec_num'])
                if p not in beds or key > beds[p][0]:
                    beds[p] = (key, r)
    geo = {r['ccn']: r for r in rows(HERE / 'geocodes.csv')}
    out = []
    for p in sorted(meta):
        name, city, state, fips, county_name = meta[p]
        s = sums[p]
        f, e, o = form.get(p), enroll.get(p), owners.get(p)
        b = beds.get(p)
        g = geo.get(p)
        located = bool(g and g['lat'] and g['check'] == 'match, county agrees')
        census = s['census']
        per = lambda k: round(s[k] / census, 2) if census else None
        fields = {
            'facility_name_as_reported': name, 'ccn': p, 'city': city, 'state': state, 'county_name': county_name,
            'staffing_days_reported': int(s['days']) or None, 'average_daily_census': round(census / s['days'], 1) if s['days'] else None,
            'rn_hours_per_resident_day': per('rn'), 'rn_care_hours_per_resident_day': per('rn_care'),
            'lpn_hours_per_resident_day': per('lpn'), 'nurse_aide_hours_per_resident_day': per('aide'),
            'total_nurse_hours_per_resident_day': round((s['rn'] + s['lpn'] + s['aide']) / census, 2) if census else None,
            'contract_share_of_nurse_hours': round(s['contract'] / (s['rn'] + s['lpn'] + s['aide']), 3) if census else None,
            'staffing_basis': 'Payroll Based Journal, April 1 to June 30, 2026; hours paid per resident per day, '
                              'RN includes director of nursing and RN administrative hours; aides include trainees and medication aides',
            'beds_cost_report': whole(b[1]['Number of Beds']) if b else None,
            'beds_fiscal_year_end': iso(b[1]['Fiscal Year End Date']) if b else None,
            'beds_note': None if b else 'no skilled nursing facility cost report found for 2022-2024',
        }
        if p in no_hours:
            fields.update({'staffing_basis': None, 'staffing_note': no_hours[p][1]})
        if f:
            fields.update({
                'ownership_type': f['Ownership Type'], 'certification_date': f['Certification Date'] or None,
                'participation': f['Program Participation Code'], 'hospital_based': f['Hospital Based'],
                'multi_facility_organization': f['Multi-Facility Organization Name'] or None,
                'residents_total_form_671': whole(f['Total Residents']), 'residents_medicare': whole(f['Medicare Census']),
                'residents_medicaid': whole(f['Medicaid Census']), 'ccrc': f['Continuing Care Retirement Community (CCRC)'],
                'form_671_survey_release': '2026 Q3'})
        if e:
            fields.update({'address': e['ADDRESS LINE 1'].strip(), 'zip': e['ZIP CODE'][:5], 'enrollment_id': e['ENROLLMENT ID'],
                           'enrolled_organization': e['ORGANIZATION NAME'], 'organization_structure': e['ORGANIZATION TYPE STRUCTURE'] or None,
                           'for_profit_flag': {'P': 'for profit', 'N': 'non profit'}.get(e['PROPRIETARY NONPROFIT'], 'not stated'),
                           'enrollment_release': '2026-11'})
        elif p in no_hours:
            fields.update({'address': providers[p]['Provider Address'], 'zip': providers[p]['ZIP Code']})
        if o:
            named = {org['name'] for org in o['orgs'] if org['name']}
            fields.update({'owner_organizations': o['orgs'][:40], 'owner_organization_count': len(named),
                           'owner_entries_without_a_name': sum(not org['name'] for org in o['orgs']),
                           'owner_individuals_by_role': dict(sorted(o['people'].items()))})
        elif p in no_hours:
            fields['owner_note'] = 'not in the Medicare skilled nursing facility enrollment files'
        else:
            fields['owner_note'] = 'not in the Medicare skilled nursing facility enrollment files (Medicaid-only or not enrolled as a SNF)'
        fields.update({
            'latitude': float(g['lat']) if located else None, 'longitude': float(g['lon']) if located else None,
            'position_source': f"U.S. Census Bureau geocoder, address of the {'Medicare enrollment' if e else 'CMS Provider Information file'}" if located else None,
            'position_precision': 'address-range interpolation; approximate' if located else None,
            'position_note': None if located else ('geocoder found no match' if g and not g['lat'] else
                                                   'geocoder match was in another county; withheld' if g else 'no enrollment address'),
            'star_ratings': star_ratings(p, providers)})
        # A home without hours is dated by the CMS file that lists it, not by the staffing quarter.
        start, end = (RATINGS_DATE, RATINGS_DATE) if p in no_hours else ('2026-04-01', '2026-06-30')
        out.append({'id': f'nursing-homes:{p}', 'source_id': 'cms-nursing-home-staffing-ownership', 'subject_id': f'facility:{p}',
                    'subject_type': 'facility', 'record_type': 'nursing-home', 'period_start': start, 'period_end': end,
                    'county_fips': fips, 'status': 'reported', 'source_record_id': p,
                    'source_url': PROVIDER_INFO_URL if p in no_hours else URL,
                    'source_locator': (f'Provider Information November 2026, provider {p}; Form 671 Q3 2026' + ('; SNF enrollments and owners 2026-11' if e else '')
                                       if p in no_hours else
                                       f'PBJ daily nurse staffing 2026 Q2, provider {p}; Form 671 Q3 2026; SNF enrollments and owners 2026-11'),
                    'fields': fields})
    (HERE / 'records-cms-nursing-home-staffing-ownership.jsonl').write_text(
        ''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in out), encoding='utf-8')
    print(len(out), 'nursing homes;', len(no_hours), 'without staffing hours;', len(meta.keys() - providers.keys()), 'not in the CMS ratings file')
    for name in RATINGS:
        given = [r['fields']['star_ratings'][name] for r in out]
        print(f"{name}: {sum(g['stars'] is not None for g in given)} rated, {sum(g['stars'] is None for g in given)} unrated, "
              f"{sum('lowered_by_cms' in g for g in given)} lowered by CMS")


if __name__ == '__main__':
    main()
