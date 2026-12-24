"""Project reviewed hospital map positions and the Medicare hospitals just outside the nine counties.

Inputs, all committed beside this script:
  reviewed-positions.csv        positions for the 19 open hospitals that had none (D137)
  outside-region-hospitals.csv  active Medicare hospitals in the 28 counties within 25 miles of the nine-county border,
                                with position, source and miles from the border (built once by build_outside_region.py)
  maternity-evidence.csv        2025 live births from the Pennsylvania hospital questionnaire, where the hospital is listed
Usage: python3 project.py
"""
import csv
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'hospital-locations'
POS_URL = 'https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=909'
CMS_URL = 'https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/provider-of-services-file-hospital-non-hospital-facilities'
BIRTHS_URL = ('https://www.pa.gov/content/dam/copapwp-pagov/en/health/documents/topics/healthstatistics/'
              'healthfacilities/hospitalreports/documents/hospital_report_2025_1a.xlsx')
SUBTYPE = {'01': 'Short-term acute care', '02': 'Long-term', '04': 'Psychiatric', '05': 'Rehabilitation',
           '06': "Children's", '11': 'Critical access'}
CONTROL = {'01': 'Voluntary non-profit, religious', '02': 'Voluntary non-profit, private', '03': 'Voluntary non-profit, other',
           '04': 'Proprietary', '05': 'Government, federal', '06': 'Government, state', '07': 'Government, local',
           '08': 'Government, hospital district', '09': 'Physician-owned', '10': 'Tribal'}


def read(name):
    with (HERE / name).open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def positions():
    for r in read('reviewed-positions.csv'):
        found = bool(r['lat'])
        yield {
            'id': f"{TRACK}:position:{r['ccn']}", 'source_id': 'hospital-map-positions',
            'subject_id': f"facility:{r['ccn']}", 'subject_type': 'facility', 'record_type': 'hospital-map-position',
            'period_start': None, 'period_end': None, 'county_fips': r['county_fips'],
            'status': 'reported' if found else 'unavailable', 'source_record_id': r['ccn'],
            'source_url': r['source_url'] or POS_URL, 'source_locator': f"CCN {r['ccn']}: {r['detail']}"[:1500],
            'fields': {
                'facility_name_as_reported': r['name'], 'ccn': r['ccn'], 'address_used': r['address_used'],
                'latitude': float(r['lat']) if found else None, 'longitude': float(r['lon']) if found else None,
                'position_source': r['position_source'], 'position_precision': r['position_precision'],
                'position_detail': r['detail'], 'cross_check': r['cross_check'], 'checked': r['checked'],
            }}


def outside():
    births = {r['ccn']: r for r in read('maternity-evidence.csv')}
    for r in read('outside-region-hospitals.csv'):
        found = bool(r['lat'])
        ccn = r['ccn']
        maternity = {'maternity_service': 'not collected',
                     'maternity_note': 'Medicare structural measure SM_7 is on the Provider Data Catalog, which refused automated requests; '
                                       'Pennsylvania live births are given where the state report lists the hospital'}
        if ccn in births:
            b = births[ccn]
            n = int(b['live_births_2025']) if b['live_births_2025'] else None
            maternity = {'maternity_service': 'live births reported' if n else 'listed; births not available',
                         'live_births_2025': n, 'live_births_source_url': BIRTHS_URL,
                         'live_births_source': 'Pennsylvania Department of Health 2025 Hospital Questionnaire, report 1A',
                         'maternity_note': b['note'] or None}
        yield {
            'id': f'{TRACK}:outside-region:{ccn}', 'source_id': 'cms-hospitals-near-region',
            # Not a regional facility, so no regional subject or county: these must never reach a county list.
            'subject_id': f'outside-hospital:{ccn}', 'subject_type': 'outside-hospital', 'record_type': 'outside-region-hospital',
            'period_start': '2026-07-01', 'period_end': '2026-09-30', 'county_fips': None,
            'status': 'reported' if found else 'unavailable', 'source_record_id': ccn, 'source_url': CMS_URL,
            'source_locator': f"Provider of Services file, Q3 2026, CCN {ccn}",
            'fields': {
                'facility_name_as_reported': r['name'], 'ccn': ccn, 'region_status': 'outside the region',
                'use': 'distance only; not a Valley Desk hospital', 'address': r['address'] or None, 'city': r['city'],
                'state': r['state'], 'zip': r['zip'], 'county_name': r['county'],
                'hospital_type': SUBTYPE.get(r['subtype_code'], f"other (CMS code {r['subtype_code'] or 'blank'})"),
                'ownership_type': CONTROL.get(r['control_code']) or None, 'beds_certified': int(r['beds']) if r['beds'] else None,
                'latitude': float(r['lat']) if found else None, 'longitude': float(r['lon']) if found else None,
                'position_source': r['position_source'] or None, 'position_precision': r['position_precision'] or None,
                'position_detail': r['position_detail'] or None,
                'miles_from_nine_county_border': float(r['miles_from_region']) if r['miles_from_region'] else None,
                'border_distance_basis': 'straight line from the position to the nearest point of the nine counties (Census 2024 county outlines)',
                **maternity}}


def main():
    for name, rows in (('hospital-map-positions', list(positions())), ('cms-hospitals-near-region', list(outside()))):
        rows.sort(key=lambda r: r['id'])
        (HERE / f'records-{name}.jsonl').write_text(
            ''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in rows), encoding='utf-8')
        print(name, len(rows))


if __name__ == '__main__':
    main()
