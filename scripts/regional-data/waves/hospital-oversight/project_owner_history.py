"""Project five yearly Medicare hospital enrollment and owner releases (November 2022 to November 2026).

One record per regional hospital CCN and release: the organization that enrolled the hospital, its profit
status and structure, and the organizations (not individuals) that own it. Individuals are counted by role only.
A hospital enrolled under its CCN plus a letter (for example 390115A) is matched to the base CCN.
The last record per hospital also carries owner_status, which says why a hospital has no organizational owner.

Usage: python3 project_owner_history.py CACHE_DIR [--output PATH]
CACHE_DIR holds pos.csv (see inputs.json) and the files named in RELEASES, which are listed with URLs
in releases.json beside this script.
"""
import argparse
import calendar
import csv
import json
import re
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK, SOURCE = 'hospital-oversight', 'cms-hospital-owner-history'
REGION = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
LANDING = 'https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/hospital-all-owners'
RELEASES = json.loads((HERE / 'owner-releases.json').read_text())
BASE = re.compile(r'(\d{6})[A-Z]?\Z')
STRUCTURE_STATUS = {'GOVERNMENT': 'government'}


def table(path, encoding='utf-8-sig', normalize=True):
    try:
        text = Path(path).read_bytes().decode(encoding)
    except UnicodeDecodeError:
        text = Path(path).read_bytes().decode('cp1252')
    reader = csv.DictReader(text.splitlines(keepends=True))
    if normalize:
        reader.fieldnames = [name.replace('_', ' ').strip() for name in reader.fieldnames]
    yield from reader


def snapshot(cache, release, region):
    enrolled = defaultdict(list)
    for row in table(cache / release['enrollments']):
        match = BASE.fullmatch(row['CCN'])
        if match and match.group(1) in region and (row['CCN'] == match.group(1) or row['CCN'][6:].isalpha()):
            enrolled[match.group(1)].append(row)
    ids = {r['ENROLLMENT ID'] for rows in enrolled.values() for r in rows}
    orgs, people = defaultdict(list), defaultdict(lambda: defaultdict(int))
    for row in table(cache / release['owners']):
        eid = row['ENROLLMENT ID']
        if eid not in ids:
            continue
        if row['TYPE - OWNER'] == 'O':
            percent = row['PERCENTAGE OWNERSHIP']
            orgs[eid].append({'name': row['ORGANIZATION NAME - OWNER'], 'role': row['ROLE TEXT - OWNER'],
                              'percent': float(percent) if percent else None,
                              'non_profit': row['NON PROFIT - OWNER'] or None,
                              'for_profit': row['FOR PROFIT - OWNER'] or None})
        else:
            people[eid][row['ROLE TEXT - OWNER']] += 1
    return enrolled, orgs, people


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=HERE / f'records-{SOURCE}.jsonl')
    args = parser.parse_args()
    county = {r['PRVDR_NUM']: r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] for r in table(args.cache / 'pos.csv', 'cp1252', normalize=False)
              if r['PRVDR_CTGRY_CD'] == '01' and r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD'] in REGION}
    # POS gives Ancora Psychiatric Hospital the Hammonton (Atlantic County) mailing address; the hospital is in
    # Winslow Township, Camden County, which is where the Valley Desk hospital card places it.
    county.setdefault('314005', '34007')
    records, last = [], max(r['month'] for r in RELEASES)
    for release in RELEASES:
        enrolled, orgs, people = snapshot(args.cache, release, set(county))
        for ccn, rows in sorted(enrolled.items()):
            owner_orgs = [o for r in rows for o in orgs[r['ENROLLMENT ID']]]
            owner_orgs = sorted({json.dumps(o, sort_keys=True) for o in owner_orgs})
            owner_orgs = [json.loads(o) for o in owner_orgs]
            roles = defaultdict(int)
            for r in rows:
                for role, n in people[r['ENROLLMENT ID']].items():
                    roles[role] += n
            main_row = next((r for r in rows if r['CCN'] == ccn), rows[0])
            structure = main_row['ORGANIZATION TYPE STRUCTURE']
            nonprofit = main_row['PROPRIETARY NONPROFIT']
            fields = {
                'facility_name_as_reported': main_row['ORGANIZATION NAME'], 'ccn': ccn,
                'enrollment_ccns': sorted({r['CCN'] for r in rows}),
                'enrollment_ids': sorted({r['ENROLLMENT ID'] for r in rows}),
                'enrolled_organization': main_row['ORGANIZATION NAME'],
                'doing_business_as': sorted({r['DOING BUSINESS AS NAME'] for r in rows if r['DOING BUSINESS AS NAME']}),
                'organization_structure': structure,
                'organization_other_type': main_row['ORGANIZATION OTHER TYPE TEXT'] or None,
                'proprietary_or_nonprofit_flag': nonprofit,
                'organizational_owner_count': len(owner_orgs),
                'organizational_owners': owner_orgs[:40],
                'individuals_by_role': dict(sorted(roles.items())),
                'release_file': release['owners'], 'enrollment_file': release['enrollments'],
                'owner_status': ('organization owner' if owner_orgs else
                                 'government' if structure == 'GOVERNMENT' or 'STATE' in (main_row['ORGANIZATION OTHER TYPE TEXT'] or '')
                                 else 'independent'),
                'owner_status_note': ('Medicare lists no organization as owner. Only individuals (directors, officers, managing '
                                      'employees) are reported, so the hospital is independent or government-run.'
                                      if not owner_orgs else 'Medicare lists one or more owning organizations.'),
            }
            records.append({
                'id': f"{TRACK}:owner-release:{ccn}:{release['month']}", 'source_id': SOURCE,
                'subject_id': f'facility:{ccn}', 'subject_type': 'facility', 'record_type': 'hospital-owner-release',
                'period_start': release['month'] + '-01', 'period_end': release['month'] + '-%02d' % calendar.monthrange(int(release['month'][:4]), int(release['month'][5:]))[1],
                'county_fips': county[ccn], 'status': 'reported', 'source_record_id': f"{ccn}:{release['month']}",
                'source_url': release['url'], 'source_locator': f"{release['owners']}, enrollments {sorted({r['ENROLLMENT ID'] for r in rows})}",
                'fields': fields})
    records.sort(key=lambda r: r['id'])
    args.output.write_text(''.join(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n' for r in records), encoding='utf-8')
    print(len(records), 'records')


if __name__ == '__main__':
    main()
