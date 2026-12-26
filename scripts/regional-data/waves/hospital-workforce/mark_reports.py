#!/usr/bin/env python3
"""Add review marks to the injury reports in records.jsonl (run after project.py).

Marks, all stored beside the filed values (nothing filed is changed or removed):
  usable_for_rates / rate_note      reviewed eligibility after the staff and hours check
  passes_hours_screen / rate_review_date   original check and review date for the two exceptions
  counts_in_totals / repeat_*       same year, hours and injuries filed under two establishment numbers
  hospital_ccn / hospital_link_*    establishment number to hospital card (establishment-hospitals.csv)
  site_years_reported, site_filed_every_year_*   which years the street address has a counted report

Usage: python3 -B mark_reports.py [records.jsonl]   (rewrites the file in place, same order)
"""
import collections, csv, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOW, HIGH = 200, 4000
ABBREV = {'STREET': 'ST', 'AVENUE': 'AVE', 'ROAD': 'RD', 'BOULEVARD': 'BLVD', 'DRIVE': 'DR', 'HIGHWAY': 'HWY',
          'LANE': 'LN', 'NORTH': 'N', 'SOUTH': 'S', 'EAST': 'E', 'WEST': 'W', 'PLACE': 'PL', 'PARKWAY': 'PKWY',
          'CENTER': 'CTR', 'ROUTE': 'RT'}


def norm(text):
    words = re.sub(r'[^A-Z0-9 ]', ' ', (text or '').upper().replace('&', ' AND ')).split()
    return ' '.join(re.sub(r'^(\d+)(ST|ND|RD|TH)$', r'\1', ABBREV.get(w, w)) for w in words)


def site_key(fields):
    """Street address with suite text and compass words dropped, so 11th and South 11th agree."""
    street = re.sub(r'\b(STE|SUITE|FL|FLOOR|BLDG|BUILDING|UNIT|RM|ROOM)\b.*$', '', norm(fields['street_address']))
    return ' '.join(w for w in street.split() if w not in ('N', 'S', 'E', 'W')) + ' | ' + norm(fields['city'])


def money(n):
    return f'{n:,}'


def rate_reviews(rows, unusable, repeat):
    """Stop a refresh if any reviewed report or its comparison filing changed."""
    review = json.loads((HERE / 'rate-reviews.json').read_text())
    releases = json.loads((HERE / 'releases.json').read_text())
    by_id = collections.defaultdict(list)
    for row in rows:
        by_id[row['id']].append(row)
    for key, pinned in review['reports'].items():
        if len(by_id[key]) != 1:
            raise ValueError(f'Review the missing or repeated filing {key}')
        row = by_id[key][0]
        year = row['period_start'][:4]
        if (releases.get(year, {}).get('sha256') != pinned['release_sha256']
                or releases[year]['url'] != row['source_url']
                or {k: v for k, v in row.items() if k != 'fields'} != pinned['record']
                or any(row['fields'].get(k) != v for k, v in pinned['filed'].items())
                or key in repeat or (key not in unusable) != pinned['passes_hours_screen']):
            raise ValueError(f'Review the changed filing or release for {key}')
    for key, decision in review['decisions'].items():
        pinned = review['reports'][key]
        previous = review['reports'][decision['compared_with']]
        if (pinned['filed']['establishment_id'] != previous['filed']['establishment_id']
                or decision['usable_for_rates'] == pinned['passes_hours_screen']):
            raise ValueError(f'Review the rate decision for {key}')
        if decision['usable_for_rates']:
            del unusable[key]
        else:
            unusable[key] = decision['note']
    return review


def mark(rows):
    years_filed = collections.defaultdict(set)
    for r in rows:
        years_filed[r['fields']['establishment_id']].add(r['period_start'][:4])
    unusable = {}
    for r in rows:
        f = r['fields']
        staff, hours = f.get('annual_average_employees'), f.get('total_hours_worked')
        if not staff or not hours:
            unusable[r['id']] = 'Not usable for rates: staff or hours worked not filed.'
        elif not LOW <= hours / staff <= HIGH:
            unusable[r['id']] = (f'Not usable for rates: {money(hours)} hours for {money(staff)} employees is '
                                 f'{money(round(hours / staff))} hours each, outside the Desk’s range of {LOW} to {money(HIGH)}.')
    groups = collections.defaultdict(list)
    for r in rows:
        f = r['fields']
        if f.get('total_hours_worked') and f['total_hours_worked'] > 0:
            groups[(r['period_start'][:4], f['total_hours_worked'], f.get('injuries'))].append(r)
    repeat = {}
    for members in groups.values():
        if len(members) > 1:
            members = sorted(members, key=lambda r: (-len(years_filed[r['fields']['establishment_id']]), int(r['fields']['establishment_id'])))
            for r in members[1:]:
                repeat[r['id']] = members[0]
    review = rate_reviews(rows, unusable, repeat)
    with open(HERE / 'establishment-hospitals.csv', newline='') as fh:
        link = {row['establishment_id']: row for row in csv.DictReader(fh)}
    counted = collections.defaultdict(set)
    for r in rows:
        if r['id'] not in unusable and r['id'] not in repeat:
            counted[site_key(r['fields'])].add(r['period_start'][:4])
    all_years = {str(y) for y in range(2016, 2026)}
    recent = {str(y) for y in range(2020, 2026)}
    for r in rows:
        f = r['fields']
        for key in ('usable_for_rates', 'rate_note', 'passes_hours_screen', 'rate_review_date', 'counts_in_totals', 'repeat_of_establishment_id', 'repeat_note',
                    'hospital_ccn', 'hospital_link_kind', 'hospital_link_note', 'site_years_reported',
                    'site_filed_every_year_2016_2025', 'site_filed_every_year_2020_2025'):
            f.pop(key, None)
        f['usable_for_rates'] = r['id'] not in unusable
        if r['id'] in unusable:
            f['rate_note'] = unusable[r['id']]
        if r['id'] in review['decisions']:
            f['passes_hours_screen'] = review['reports'][r['id']]['passes_hours_screen']
            f['rate_review_date'] = review['date']
            f['rate_note'] = review['decisions'][r['id']]['note']
        f['counts_in_totals'] = r['id'] not in repeat
        if r['id'] in repeat:
            keep = repeat[r['id']]['fields']
            f['repeat_of_establishment_id'] = keep['establishment_id']
            f['repeat_note'] = (f"Repeat: establishment {keep['establishment_id']} filed the same hours and injuries for the same site and year; "
                                'count that report, not this one.')
        row = link[f['establishment_id']]
        f['hospital_ccn'] = row['hospital_ccn'] or None
        f['hospital_link_kind'] = row['link_kind']
        f['hospital_link_note'] = row['note']
        years = counted[site_key(f)]
        f['site_years_reported'] = sorted(years)
        f['site_filed_every_year_2016_2025'] = years >= all_years
        f['site_filed_every_year_2020_2025'] = years >= recent
    return len(unusable), len(repeat)


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / 'records.jsonl'
    rows = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    unusable, repeat = mark(rows)
    path.write_text(''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in rows), encoding='utf-8')
    print(f'{len(rows)} records; {unusable} not usable for rates; {repeat} repeats')


if __name__ == '__main__':
    main()
