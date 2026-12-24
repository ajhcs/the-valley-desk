#!/usr/bin/env python3
"""Build cms-dialysis-facilities.csv.gz: Medicare-certified dialysis clinics in the nine counties.

Usage: cms-dialysis-facilities.py RAW_DIR [OUT_FILE]
RAW_DIR holds DFC_FACILITY.csv, the "Dialysis Facility - Listing by Facility" file from
https://data.cms.gov/provider-data/dataset/23ew-n7w9 (October 2026 release). Code meanings follow the CMS data
dictionary for that release:
https://data.cms.gov/provider-data/sites/default/files/data_dictionaries/dialysis/DF_Data_Dictionary.pdf

cms-dialysis-facilities.points.csv, beside this script, holds the map points: Census geocoder matches whose county
agrees with the CMS county, and New Jersey address points for clinics the geocoder does not know. A clinic
in neither has no point.
"""
import csv, gzip, io, json, os, re, sys
from datetime import datetime

COLUMNS = ['id', 'name', 'category', 'address', 'city', 'zip', 'county_fips', 'lat', 'lon', 'date', 'attributes']
COUNTIES = {('PA', 'Bucks'): '42017', ('PA', 'Chester'): '42029', ('PA', 'Delaware'): '42045', ('PA', 'Montgomery'): '42091',
            ('PA', 'Philadelphia'): '42101', ('NJ', 'Burlington'): '34005', ('NJ', 'Camden'): '34007',
            ('NJ', 'Gloucester'): '34015', ('NJ', 'Mercer'): '34021'}
OWNERSHIP = {'Profit': 'For-profit', 'Non-profit': 'Nonprofit'}
# Why a clinic has no star rating, by CMS data availability code.
UNRATED = {'201': 'data not reported', '258': 'not open long enough to supply sufficient data',
           '260': 'not enough quality measure data to calculate a rating',
           '261': 'Medicare determined that at least one measure in the calculation was not accurate',
           '281': "2025 results unavailable because of factors outside the clinic's control"}
POINT_SOURCES = {
    'census': ('U.S. Census Bureau geocoder', 'Approximate position along the street',
               'https://geocoding.geo.census.gov/geocoder/'),
    'njogis-rooftop': ('New Jersey Office of GIS, Statewide Address Points', 'Structure rooftop',
                       'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/AddressPoints/FeatureServer/0'),
    'njogis-parcel': ('New Jersey Office of GIS, Statewide Address Points', 'Parcel point',
                      'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/AddressPoints/FeatureServer/0'),
}


def tidy(text):
    return re.sub(r'\s+', ' ', text or '').strip()


def rating_period(text):
    """01Jan2022-31Dec2025 as January 2022 to December 2025."""
    start, end = (datetime.strptime(part, '%d%b%Y') for part in text.split('-'))
    return f'{start:%B %Y} to {end:%B %Y}'


def rating(row):
    """The star rating and what it rests on. A blank rating stays unrated, with the CMS reason."""
    stars, code = row['Five Star'], row['Five Star Data Availability Code']
    if not stars:
        return {'Quality star rating': 'Not rated: ' + UNRATED[code]}
    if stars not in ('1', '2', '3', '4', '5') or code not in ('001', '281'):
        raise SystemExit(f"{row['CMS Certification Number (CCN)']}: unexpected star rating {stars!r} with code {code!r}")
    basis = ('CMS collection period ' + rating_period(row['Five Star Date']) if code == '001' else
             "Clinical performance in 2024. CMS says 2025 results are unavailable because of factors outside the clinic's "
             'control, and that this does not reflect its performance or quality of care.')
    return {'Quality star rating': f'{stars} of 5', 'Star rating basis': basis}


def yes_no(row, column):
    if row[column] not in ('Yes', 'No'):
        raise SystemExit(f"{row['CMS Certification Number (CCN)']}: unexpected {column} {row[column]!r}")
    return row[column]


def build(raw, points_path):
    with open(points_path, encoding='utf-8', newline='') as stream:
        points = {p['ccn']: p for p in csv.DictReader(stream)}
    with open(os.path.join(raw, 'DFC_FACILITY.csv'), encoding='utf-8-sig', newline='') as stream:
        listed = [r for r in csv.DictReader(stream) if (r['State'], r['County/Parish']) in COUNTIES]
    rows = []
    for r in listed:
        ccn, point = r['CMS Certification Number (CCN)'], points.get(r['CMS Certification Number (CCN)'])
        in_center = yes_no(r, 'Offers in-center hemodialysis')
        attributes = {
            'Phone': tidy(r['Telephone Number']),
            'Dialysis stations': str(int(r['# of Dialysis Stations'])),
            **rating(r),
            'Ownership': OWNERSHIP[r['Profit or Non-Profit']],
            'Chain': tidy(r['Chain Organization']) if yes_no(r, 'Chain Owned') == 'Yes' else 'Not chain owned',
            'In-center hemodialysis': in_center,
            'Peritoneal dialysis': yes_no(r, 'Offers peritoneal dialysis'),
            'Home hemodialysis training': yes_no(r, 'Offers home hemodialysis training'),
            'Shift starting at 5 p.m. or later': yes_no(r, 'Late Shift'),
            'Medicare certification date': f"{datetime.strptime(r['Certification Date'], '%m/%d/%Y'):%Y-%m-%d}",
            'CMS Certification Number': ccn,
        }
        if point:
            source, precision, url = POINT_SOURCES[point['source']]
            attributes.update({'Coordinate source': source, 'Coordinate precision': precision, 'Coordinate source URL': url})
        rows.append({
            'id': ccn, 'name': tidy(r['Facility Name']),
            'category': 'In-center hemodialysis' if in_center == 'Yes' else 'No in-center hemodialysis listed',
            'address': ', '.join(filter(None, (tidy(r['Address Line 1']), tidy(r['Address Line 2'])))),
            'city': tidy(r['City/Town']), 'zip': r['ZIP Code'], 'county_fips': COUNTIES[r['State'], r['County/Parish']],
            'lat': point['lat'] if point else '', 'lon': point['lon'] if point else '', 'date': '',
            'attributes': json.dumps(attributes, ensure_ascii=False)})
    ids = {r['id'] for r in rows}
    if len(ids) != len(rows):
        raise SystemExit('repeated CMS Certification Number')
    if set(points) - ids:
        raise SystemExit(f'points without a clinic: {sorted(set(points) - ids)}')
    rows.sort(key=lambda r: (r['county_fips'], r['name'], r['id']))
    return rows


def write(rows, path):
    text = io.StringIO(newline='')
    writer = csv.DictWriter(text, COLUMNS, lineterminator='\n')
    writer.writeheader()
    writer.writerows(rows)
    with open(path, 'wb') as out:
        with gzip.GzipFile(filename='', mode='wb', fileobj=out, mtime=0, compresslevel=9) as packed:
            packed.write(text.getvalue().encode('utf-8'))


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, 'cms-dialysis-facilities.csv.gz')
    built = build(sys.argv[1], os.path.join(here, 'cms-dialysis-facilities.points.csv'))
    write(built, dest)
    print(len(built), 'clinics,', sum(bool(r['lat']) for r in built), 'with a map point ->', dest)
