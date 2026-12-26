import hashlib
import json
import sqlite3
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import regional_commons as c

ROOT = Path(__file__).resolve().parents[1]


def database():
    db = sqlite3.connect(':memory:')
    db.executescript((ROOT / 'migrations-data/0001_valley_data_commons.sql').read_text())
    return db


DATASET = {'id': 'regional:x', 'title': 'X', 'publisher': 'P', 'source_url': 'https://example.org', 'license': None,
           'citation': 'Cite X', 'notice': 'Source: P.', 'kind': 'observations', 'source_updated': '2026-11-01', 'revision': 'r1'}


class PennsylvaniaHospitalRelease(unittest.TestCase):
    identifier = 'regional:pa-hospitals-2025'

    def setUp(self):
        self.config = json.loads((c.ROOT / 'scripts/regional-data/profiles.json').read_text())[self.identifier]
        self.mapping = c.mappings()[self.identifier]
        self.record = next(row for row in json.loads((c.ROOT / 'scripts/regional-data/seed.json').read_text())
                           if row['id'] == self.identifier)
        self.layer_name = self.config['layer_name']
        self.fields = [{'name': key, 'type': 'esriFieldTypeOID' if key == 'OBJECTID' else 'esriFieldTypeString'}
                       for key in self.mapping['fields']]
        common = {'STREET': '123 Main St', 'CITY': 'Philadelphia', 'ZIP_CODE': 19104, 'LATITUDE': 39.9,
                  'LONGITUDE': -75.2, 'TELEPHONE': '', 'WEBSITE': '', 'CERTAINTY': '00'}
        self.rows = [{**common, 'OBJECTID': 11, 'ID': ' 001234 ', 'NAME': 'Licensed Site', 'COUNTY': 'PHILADELPHIA'},
                     {**common, 'OBJECTID': 12, 'ID': ' ', 'NAME': 'VA Site A', 'COUNTY': 'Philadelphia'},
                     {**common, 'OBJECTID': 13, 'ID': None, 'NAME': 'VA Site B', 'COUNTY': 'PHILADELPHIA'}]
        self.publisher_count = len(self.rows)

    def fetch(self, url, **_):
        query = parse_qs(urlsplit(url).query)
        if 'where' not in query:
            return {'name': self.layer_name, 'fields': self.fields}
        if query['where'] == ['1=1']:
            return {'count': self.publisher_count + 10}
        self.assertEqual(query['where'], ["UPPER(COUNTY) IN ('BUCKS','CHESTER','DELAWARE','MONTGOMERY','PHILADELPHIA')"])
        if query.get('returnCountOnly') == ['true']:
            return {'count': self.publisher_count}
        if 'resultOffset' in query:
            self.assertEqual(query.get('outFields'), [','.join(self.mapping['fields'])])
            self.assertEqual(query.get('orderByFields'), ['OBJECTID'])
        return {'features': [{'attributes': row} for row in self.rows]}

    def build(self):
        today = date(2026, 12, 20)
        profile = c.profiles.harvest(self.identifier, self.config, today, self.fetch)
        return c.build(self.identifier, self.mapping, self.config, self.record, profile, self.fetch, today.isoformat())

    def test_stable_facility_id_and_release_local_blank_id_rows(self):
        _, _, _, sites = self.build()
        self.assertEqual([row['id'] for row in sites], ['001234', 'pasda:202612:objectid:12', 'pasda:202612:objectid:13'])
        self.assertEqual([row['county'] for row in sites], ['42101'] * 3)
        self.assertEqual(sites[0]['attributes']['Facility ID'], '001234')
        for object_id, row in zip(('12', '13'), sites[1:]):
            self.assertNotIn('Facility ID', row['attributes'])
            self.assertEqual(row['attributes']['PASDA layer row ID (December 2026)'], object_id)

    def test_address_conflict_is_bound_to_the_publisher_fields(self):
        self.rows[0].update(ID='24810101', **self.mapping['address_reviews']['24810101']['when'])
        place = self.build()[3][0]
        self.assertEqual((place['city'], place['zip']), ('MALVERN', '19355'))
        self.assertIn('Philadelphia, PA 19145', place['attributes']['Address review'])
        self.rows[0]['ZIP_CODE'] = '19145'
        self.assertNotIn('Address review', self.build()[3][0]['attributes'])

    def test_release_replacement_and_partial_results_fail_before_loading(self):
        today = date(2026, 12, 20)
        profile = c.profiles.harvest(self.identifier, self.config, today, self.fetch)
        self.layer_name = 'DOH Hospitals 202701'
        with self.assertRaisesRegex(c.profiles.ProfileError, 'review the new release'):
            self.build()
        with self.assertRaisesRegex(c.profiles.ProfileError, 'review the new release'):
            c.build(self.identifier, self.mapping, self.config, self.record, profile, self.fetch, today.isoformat())
        self.layer_name = self.config['layer_name']
        self.rows.pop()
        with self.assertRaisesRegex(c.CommonsError, 'place query count changed'):
            self.build()

    def test_missing_field_and_duplicate_keys_fail_before_loading(self):
        zip_code = self.rows[1].pop('ZIP_CODE')
        with self.assertRaisesRegex(c.CommonsError, 'publisher fields changed: ZIP_CODE'):
            self.build()
        self.rows[1]['ZIP_CODE'] = zip_code
        self.rows[2]['OBJECTID'] = self.rows[1]['OBJECTID']
        with self.assertRaisesRegex(c.CommonsError, 'place projection lost rows'):
            self.build()
        self.rows[2]['OBJECTID'] = 'invalid'
        with self.assertRaisesRegex(c.CommonsError, 'valid ArcGIS object ID'):
            self.build()


class ReleaseIds(unittest.TestCase):
    def test_long_literal_prefix_with_withdrawal_and_reissue(self):
        db = sqlite3.connect(':memory:')
        db.setlimit(sqlite3.SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 50)
        db.execute('CREATE TABLE commons_releases(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,status TEXT)')
        rid = 'regional:philadelphia-vacant-property-indicators@2026-12-17-0123456789abcdef'
        for key in [rid, rid + '.2', rid + '0', rid + '/2', rid[:-1], rid + '.3']:
            db.execute("INSERT INTO commons_releases(id,status) VALUES(?,?)",
                       (key, 'current' if key == rid + '.3' else 'withdrawn'))
        self.assertEqual(db.execute(c.release_ids_sql(rid)).fetchall(),
                         [(rid, 'withdrawn'), (rid + '.2', 'withdrawn'), (rid + '.3', 'current')])


class Geography(unittest.TestCase):
    def test_counties_tracts_places_and_census_geoids(self):
        self.assertEqual(c.geography({'type': 'county', 'code': 'f'}, {'f': '42101'})[0], 'county:42101')
        self.assertEqual(c.geography({'type': 'county', 'county': {'field': 'n', 'state': 'PA'}}, {'n': 'Bucks County'})[0:4],
                         ('county:42017', 'county', '42017', 'Bucks'))
        self.assertEqual(c.geography({'type': 'county', 'county': {'field': 'n', 'state': 'NJ'}}, {'n': 'CAMDEN'})[0], 'county:34007')
        # A county outside the nine is not in the region.
        self.assertIsNone(c.geography({'type': 'county', 'code': 'f'}, {'f': '42003'}))
        tract = c.geography({'type': 'tract', 'code': 'g', 'county': 'from_code'}, {'g': '42101000100'})
        self.assertEqual(tract, ('tract:42101000100', 'tract', '42101000100', 'Census tract 1', '42101'))
        self.assertEqual(c.geography({'type': 'tract', 'code': 'g', 'county': 'from_code'}, {'g': '34007601102'})[3], 'Census tract 6011.02')
        place = {'type': 'place', 'code': 'id', 'name': 'n', 'state_field': 's', 'places': {'chester|PA': '42045'}}
        self.assertEqual(c.geography(place, {'id': '4213208', 'n': 'Chester', 's': 'PA'})[4], '42045')
        self.assertIsNone(c.geography(place, {'id': '1', 'n': 'Chester', 's': 'NJ'}))
        self.assertEqual(c.geography({'geoid_field': 'G'}, {'G': '1400000US34007601102'})[0:2], ('tract:34007601102', 'tract'))
        self.assertEqual(c.geography({'geoid_field': 'G'}, {'G': '0500000US42029'})[3], 'Chester')
        self.assertIsNone(c.geography({'geoid_field': 'G'}, {'G': '0400000US42'}))
        district = c.geography({'type': 'planning-district', 'name': 'n', 'county': '42101'}, {'n': 'Lower North'})
        self.assertEqual(district[:4], ('planning-district:42101-lower-north', 'planning-district', '42101-lower-north', 'Lower North'))
        mixed = {'type_field': 't', 'type_map': {'ZCTA': 'zcta', 'County': 'county'}, 'code_by_type': {'zcta': 'n'}, 'name': 'n', 'county': '42101'}
        self.assertEqual(c.geography(mixed, {'t': 'ZCTA', 'n': '19104'})[0], 'zcta:19104')
        self.assertEqual(c.geography(mixed, {'t': 'County', 'n': 'Philadelphia'})[0], 'county:42101')
        self.assertIsNone(c.geography(mixed, {'t': 'State', 'n': 'PA'}))


class Mapping(unittest.TestCase):
    def test_cdc_injury_keeps_tract_groups_periods_and_publisher_suppression(self):
        from commons_cdc_injury import series

        identifier = 'regional:cdc-4day-mt2f'
        row = {'geoid': 'PA-0055-0193', 'name': '42101038500, 42101038700', 'intent': 'Drug_OD',
               'period': 'TTM', 'ttm_date_range': 'August, 2025 to July, 2026',
               'data_as_of': '2026-12-07T00:00:00.000', 'count_sup': '1-9', 'rate': '-999.0',
               'rate_m': '1.0', 'rate_m_ci': '-999'}
        raw = series([row, {**row, 'name': '42101038500, 42017000100'}],
                     tract_groups=True, counties=c.COUNTIES.keys())
        _, records = c.observations(c.mappings()[identifier], raw, identifier)
        self.assertEqual(len(records), 2)
        self.assertEqual(records[0]['geo'], ('tract-group:PA-0055-0193', 'tract-group', 'PA-0055-0193',
                                            '42101038500, 42101038700', '42101'))
        self.assertEqual(records[0]['period'], '2025-08-01/2026-07-31')
        self.assertEqual([(r['value'], r['low'], r['high'], r['suppressed']) for r in records],
                         [(None, 1.0, 9.0, 1), (None, None, None, 1)])
        modeled = series([{**row, 'rate': '8.3', 'rate_m_ci': '4.7-12.9'}],
                         tract_groups=True, counties=c.COUNTIES.keys())
        _, records = c.observations(c.mappings()[identifier], modeled, identifier)
        rate = records[1]
        self.assertEqual((rate['value'], rate['low'], rate['high'], rate['suppressed']),
                         (8.3, 4.7, 12.9, 0))

    def test_cms_readmissions_keep_footnotes_counts_and_shared_facility(self):
        dataset_id = 'regional:cms-hospital-readmissions-2026-11'
        mapping = c.mappings()[dataset_id]
        rows, _ = c.fetch_rows({}, mapping, None)
        measures, records = c.observations(mapping, rows, dataset_id)
        self.assertEqual({m['source_field'] for m in measures},
                         {'READM_30_' + kind for kind in ('AMI', 'CABG', 'COPD', 'HF', 'HIP_KNEE', 'PN')})
        found = {(r['geo'][0], r['measure_id'].rsplit('/', 1)[1]): r for r in records}
        self.assertEqual(len(found), len(records))
        # CMS files Inspira Mullica Hill under its mailing county; the roster places it in Gloucester.
        self.assertEqual({r['geo'][4] for r in records if r['geo'][0] == 'facility:310069'}, {'34015'})
        cooper = found['facility:310014', 'readm-30-hf']
        self.assertEqual((cooper['suppressed'], cooper['other']), (0, ''))
        self.assertRegex(cooper['marks'], r'^[\d,]+ eligible Medicare discharges$')
        # A withheld rate keeps the footnote, and says nothing about a count CMS did not give.
        withheld = [r for r in records if r['value'] is None]
        self.assertTrue(withheld)
        self.assertTrue(all(r['other'] and not r.get('marks') for r in withheld))
        self.assertTrue(all(r['suppressed'] == 1 for r in withheld if r['other'] == '1'))
        with database() as db:
            db.execute("INSERT INTO geographies VALUES ('facility:390111', 'facility', '390111', 'Existing CMS Name', '42101')")
            sql = c.dataset_sql({**DATASET, 'id': dataset_id}, measures, records, [], '2026-12-02',
                                preserve_geography_names=mapping['preserve_geography_names'])
            db.executescript(sql)
            db.executescript(sql)
            self.assertEqual(db.execute("SELECT name FROM geographies WHERE id='facility:390111'").fetchone(),
                             ('Existing CMS Name',))
            self.assertEqual(db.execute('SELECT count(*) FROM observations').fetchone(), (len(records),))

    def test_cms_facility_keeps_fiscal_dates_negative_dollars_and_unreported_cells(self):
        path = ROOT / 'scripts/regional-data/commons/cms-hospital-cost-report-2024.json'
        mapping = json.loads(path.read_text())
        row = {'Provider CCN': '393303', 'Hospital Name': 'Example Hospital', 'County': 'PHILADELPHIA',
               'State Code': 'PA', 'Fiscal Year Begin Date': '07/01/2024', 'Fiscal Year End Date': '06/30/2025',
               'rpt_rec_num': '827301', 'Net Income from Service to Patients': '-145000000', 'Cost of Charity Care': ''}
        _, records = c.observations(mapping, [row, {**row, 'State Code': 'NY'}], mapping['id'])
        self.assertEqual(len(records), 6)
        results = {r['measure_id'].split('/')[-1]: r for r in records}
        net = results['net-income-from-service-to-patients']
        self.assertEqual(net['geo'], ('facility:393303', 'facility', '393303', 'Example Hospital', '42101'))
        self.assertEqual((net['period'], net['other'], net['value']), ('2024-07-01/2025-06-30', '827301', -145000000))
        self.assertIsNone(results['cost-of-charity-care']['value'])
        self.assertEqual(results['cost-of-charity-care']['suppressed'], 0)
        self.assertIsNone(c.number('-666666666'))
        with self.assertRaises(c.CommonsError):
            c.observations(mapping, [{**row, 'Fiscal Year End Date': '06/30/2024'}], mapping['id'])

    def test_cms_reports_without_a_county_use_the_reviewed_location(self):
        # CMS lists Cooper's county as "U.S.A."; the reviewed location places CCN 310014 in Camden.
        for year in ('2022', '2023', '2024'):
            mapping = json.loads((ROOT / f'scripts/regional-data/commons/cms-hospital-cost-report-{year}.json').read_text())
            row = {'Provider CCN': '310014', 'Hospital Name': 'COOPER UNIVERSITY HOSPITAL', 'County': 'U.S.A.',
                   'State Code': 'NJ', 'City': 'CAMDEN', 'Street Address': 'ONE COOPER PLAZA', 'Zip Code': '08103-1489',
                   'Fiscal Year Begin Date': '01/01/2024', 'Fiscal Year End Date': '12/31/2024', 'rpt_rec_num': '825412',
                   'Net Patient Revenue': '1763985000'}
            _, records = c.observations(mapping, [row], mapping['id'])
            self.assertEqual({r['geo'][4] for r in records}, {'34007'}, year)
            # A named county outside the region, a changed address or an unlisted cell does not fall back.
            for other in ({'County': 'SALEM'}, {'Street Address': '1 OTHER ST'}, {'County': 'UNKNOWN'}):
                self.assertEqual(c.observations(mapping, [{**row, **other}], mapping['id'])[1], [], (year, other))

    def test_cms_reports_filed_under_a_contradicted_county_use_the_reviewed_location(self):
        # CMS files Reading Hospital under Montgomery; its provider record places it in Berks, outside the region.
        for year in ('2022', '2023', '2024'):
            mapping = json.loads((ROOT / f'scripts/regional-data/commons/cms-hospital-cost-report-{year}.json').read_text())
            row = {'Provider CCN': '390044', 'Hospital Name': 'READING HOSPITAL AND MEDICAL CENTER', 'County': 'MONTGOMERY',
                   'State Code': 'PA', 'City': 'READING', 'Street Address': '420 SOUTH FIFTH AVENUE', 'Zip Code': '19612',
                   'Fiscal Year Begin Date': '07/01/2024', 'Fiscal Year End Date': '06/30/2025', 'rpt_rec_num': '827726',
                   'Net Patient Revenue': '1500000000'}
            self.assertEqual(c.observations(mapping, [row], mapping['id'])[1], [], year)
            # Only the reviewed filed county at the exact reviewed address is replaced.
            for other in ({'Street Address': '1 OTHER ST'}, {'County': 'BUCKS'}, {'Provider CCN': '390001'}):
                _, records = c.observations(mapping, [{**row, **other}], mapping['id'])
                self.assertEqual({r['geo'][4] for r in records}, {'42017' if other.get('County') else '42091'}, (year, other))

    def test_cms_csv_keeps_reviewed_location_rows_outside_the_county_filter(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/cms-hospital-cost-report-2024.json').read_text())
        sources = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
        config = {k: v for k, v in sources[mapping['id']].items() if k != 'sha256'}
        header = 'Provider CCN,Hospital Name,City,Street Address,Zip Code,County,State Code\n'
        body = (header + '310014,COOPER,CAMDEN,ONE COOPER PLAZA,08103,U.S.A.,NJ\n'
                '310014,COOPER,CAMDEN,2 OTHER PLAZA,08103,U.S.A.,NJ\n'
                '310022,VIRTUA,CAMDEN,1000 ATLANTIC AVE,08104,CAMDEN,NJ\n'
                '310025,BAYONNE,BAYONNE,29TH ST,07002,,NJ\n')
        rows, _ = c.csv_rows(config, lambda url, **_: body.encode(), mapping)
        self.assertEqual([(r['Provider CCN'], r['Street Address']) for r in rows],
                         [('310014', 'ONE COOPER PLAZA'), ('310022', '1000 ATLANTIC AVE')])
        self.assertEqual(len(c.csv_rows(config, lambda url, **_: body.encode())[0]), 1)

    def test_accounting_negatives_parse_as_negative_numbers(self):
        self.assertEqual(c.number('(1,234)'), -1234)
        self.assertEqual(c.number('(12.5)'), -12.5)
        self.assertEqual(c.number('-1,234'), -1234)
        self.assertEqual(c.number('(145,000,000)', allow_large_negative=True), -145000000)
        self.assertIsNone(c.number('(145,000,000)'))
        for other in ('(X)', '(blank)', '()', '(-5)', '(1) (2)', '1 (2)', '(1e3)'):
            self.assertIsNone(c.number(other), other)

    def test_long_rows_with_strata_intervals_and_duplicates(self):
        mapping = {'geography': {'type': 'county', 'code': 'f'}, 'period': {'field': 'y'}, 'value': 'v', 'low': 'lo', 'high': 'hi',
                   'measure': {'field': 'm', 'key_extra': ['t'], 'label_field': 'label', 'label_extra': ['t'], 'unit': '%', 'topic': 'Health'},
                   'strata': {'sex': 'sex'}}
        rows = [{'f': '42101', 'y': '2023', 'm': 'OBESITY', 't': 'AgeAdj', 'label': 'Obesity', 'v': '31.5', 'lo': '30', 'hi': '33', 'sex': 'Female'},
                {'f': '42101', 'y': '2023', 'm': 'OBESITY', 't': 'AgeAdj', 'label': 'Obesity', 'v': '99', 'lo': '', 'hi': '', 'sex': 'Female'},
                {'f': '42003', 'y': '2023', 'm': 'OBESITY', 't': 'AgeAdj', 'label': 'Obesity', 'v': '20'},
                {'f': '34007', 'y': '2023', 'm': 'OBESITY', 't': 'AgeAdj', 'label': 'Obesity', 'v': 'NaN'}]
        measures, records = c.observations(mapping, rows, 'regional:x')
        self.assertEqual([(m['id'], m['label'], m['n']) for m in measures], [('x/obesity-ageadj', 'Obesity (AgeAdj)', 1)])
        self.assertEqual(len(records), 1)
        self.assertEqual((records[0]['value'], records[0]['low'], records[0]['high'], records[0]['sex']), (31.5, 30.0, 33.0, 'Female'))

    def test_wide_patterns_periods_ranges_moe_and_suppression(self):
        forecast = {'geography': {'type': 'county', 'code': 'c', 'code_width': 5},
                    'measure': {'patterns': [{'pattern': 'pop(\\d{4})', 'key': 'population', 'label_text': 'Population', 'period': '{1}'}]}}
        measures, records = c.observations(forecast, [{'c': '34005', 'pop2020': '461860', 'pop2050': '500000', 'other': '1'}], 'regional:f')
        self.assertEqual(len(measures), 1)
        self.assertEqual(sorted((r['period'], r['value']) for r in records), [('2020', 461860.0), ('2050', 500000.0)])
        acs = {'geography': {'geoid_field': 'GEO_ID'}, 'period': {'value': '2020-2024'},
               'measure': {'patterns': [{'pattern': 'B17001_E(\\d{3})', 'key': 'B17001_{1}', 'label': 'B17001_{1}E', 'moe': 'B17001_M{1}'}]}}
        _, records = c.observations(acs, [{'GEO_ID': '0500000US42101', 'B17001_E002': '350000', 'B17001_M002': '5000',
                                           'B17001_E003': '-666666666', 'B17001_M003': '-555555555'}], 'regional:acs',
                                    [{'name': 'B17001_002E', 'label': 'Below poverty level'}])
        self.assertEqual([(r['measure_id'], r['value'], r['low'], r['high']) for r in records], [('acs/b17001-002', 350000.0, 345000.0, 355000.0)])
        ranges = {'geography': {'type': 'county', 'code': 'f'}, 'period': {'field': 'y'},
                  'measure': {'columns': [{'field': 'rate', 'range': True}, {'field': 'deaths', 'suppress_values': [0]}]}}
        _, records = c.observations(ranges, [{'f': '42017', 'y': '2016', 'rate': '6-7.9', 'deaths': '0'},
                                             {'f': '42029', 'y': '2016', 'rate': '30+', 'deaths': '12'}], 'regional:r')
        found = {(r['geo'][2], r['measure_id']): r for r in records}
        self.assertEqual((found['42017', 'r/rate']['value'], found['42017', 'r/rate']['low'], found['42017', 'r/rate']['high']), (None, 6.0, 7.9))
        self.assertEqual((found['42029', 'r/rate']['low'], found['42029', 'r/rate']['high']), (30.0, None))
        self.assertEqual((found['42017', 'r/deaths']['suppressed'], found['42017', 'r/deaths']['value']), (1, None))
        self.assertEqual(found['42029', 'r/deaths']['value'], 12.0)

    def test_places_keep_only_reviewed_attributes_and_regional_points(self):
        mapping = {'key': 'id', 'name': 'n', 'zip': 'z', 'county': {'field': 'c', 'state': 'NJ'}, 'lat': 'lat', 'lon': 'lon',
                   'category_value': 'Pharmacy', 'attributes': [{'field': 'phone', 'label': 'Telephone'}]}
        sites = c.places(mapping, [
            {'id': '1', 'n': 'A', 'z': '8022', 'c': 'Burlington', 'lat': '40.0', 'lon': '-74.7', 'phone': '555', 'owner': 'A Person'},
            {'id': '2', 'n': 'B', 'z': '07001', 'c': 'Middlesex', 'lat': '40.5', 'lon': '-74.3'},
            {'id': '3', 'n': 'C', 'z': '08101', 'c': 'Camden', 'lat': '0', 'lon': '0'},
        ], 'regional:p')
        self.assertEqual([(s['id'], s['zip'], s['county'], s['category']) for s in sites], [('1', '08022', '34005', 'Pharmacy'), ('3', '08101', '34007', 'Pharmacy')])
        self.assertEqual(sites[0]['attributes'], {'Telephone': '555'})
        self.assertEqual((sites[1]['lat'], sites[1]['lon']), (None, None))

    def test_hrsa_sites_require_public_fixed_service_locations(self):
        identifier = 'regional:hrsa-health-center-sites'
        mapping = c.mappings()[identifier]
        public = {
            'BPHC Assigned Number': 'BPS-H80-000001',
            'Site Name': 'Example Clinic',
            'Health Center Type': 'Federally Qualified Health Center (FQHC)',
            'Site Status Description': 'Active',
            'Health Center Type Description': 'Service Site',
            'Health Center Location Type Description': 'Permanent',
            'Health Center Service Delivery Site Location Setting Description': 'Freestanding',
            'State and County Federal Information Processing Standard Code': '34007',
            'Site Address': '1 Example Street',
            'Site Postal Code': '08104-2211',
            'Geocoding Artifact Address Primary Y Coordinate': '39.9',
            'Geocoding Artifact Address Primary X Coordinate': '-75.1',
            'Operating Hours per Week': '20.00',
            'Site Telephone Number': '555-0100',
            'Site Web Address': 'https://example.org',
            'Health Center Organization Street Address': '2 Example Street',
        }
        variants = (
            {'Health Center Service Delivery Site Location Setting Description': 'Co-located with a Domestic Violence Shelter'},
            {'Health Center Service Delivery Site Location Setting Description': 'Unknown'},
            {'Site Address': ' '},
            {'Site Postal Code': ''},
            {'Site Status Description': 'Inactive'},
            {'Health Center Type Description': 'Administrative Site'},
            {'Health Center Location Type Description': 'Mobile'},
            {'State and County Federal Information Processing Standard Code': '10003'},
        )
        rows = [public] + [{**public, 'BPHC Assigned Number': f'blocked-{i}', **variant}
                           for i, variant in enumerate(variants)]
        [site] = c.places(mapping, rows, identifier)
        self.assertEqual((site['id'], site['county'], site['zip'], site['lat'], site['lon']),
                         ('BPS-H80-000001', '34007', '08104', 39.9, -75.1))
        self.assertEqual(site['attributes'], {'Operating hours per week': '20.00', 'Location type': 'Permanent',
                                               'Site setting': 'Freestanding'})
        self.assertNotRegex(json.dumps(site), r'555-0100|example\.org|2 Example Street')
        for phrase in ('permanent or seasonal', 'co-located with a school', 'Mobile units', 'classifies some sites inside homeless shelters',
                       'no health center service delivery sites in Bucks County', 'not every clinic'):
            self.assertIn(phrase, mapping['notice'])

    def test_site_zip_is_the_five_digit_code(self):
        mapping = {'key': 'id', 'zip': 'z', 'county': '42101'}
        values = ['19139-1401', '191391401', '08618-1234', 86181234, '086181234', 8618, 8618.0, '08618', '19139', '', 'N/A']
        sites = c.places(mapping, [{'id': str(i), 'z': value} for i, value in enumerate(values)], 'regional:x')
        self.assertEqual([s['zip'] for s in sites],
                         ['19139', '19139', '08618', '08618', '08618', '08618', '08618', '08618', '19139', '', 'N/A'])


class HospitalQuality(unittest.TestCase):
    def test_release_snapshot_and_patient_survey_periods(self):
        mappings = c.mappings()
        seeds = {r['id']: r for r in json.loads((c.COMMONS.parent / 'seed.json').read_text())}
        db = database()
        for name in ('overall-stars', 'patient-experience'):
            identifier = f'regional:cms-hospital-{name}-2026-11'
            mapping = mappings[identifier]
            dataset, measures, observations, sites = c.build(
                identifier, mapping, {}, seeds[identifier], None, None, '2026-12-02')
            self.assertEqual(dataset['source_updated'], '2026-11-12')
            db.executescript(c.dataset_sql(dataset, measures, observations, sites, '2026-12-02',
                                           preserve_geography_names=True))
        stars = 'cms-hospital-overall-stars-2026-11/hospital-overall-rating'
        self.assertEqual(db.execute('SELECT count(*),count(value),min(period),max(period) '
                                    'FROM observations WHERE measure_id=?', (stars,)).fetchone(),
                         (69, 41, '', ''))
        self.assertEqual(db.execute('SELECT period_start,period_end,unit FROM measures WHERE id=?',
                                    (stars,)).fetchone(), (None, None, 'stars'))
        patient = 'regional:cms-hospital-patient-experience-2026-11'
        self.assertEqual(db.execute('SELECT count(*),sum(n) FROM measures WHERE dataset_id=?',
                                    (patient,)).fetchone(), (107, 5671))
        # Each answer, star and linear score keeps the publisher's own code and unit.
        for code, unit in [('H_BATH_HELP_A_P', 'percent'), ('H_CLEAN_STAR_RATING', 'stars'),
                           ('H_CLEAN_LINEAR_SCORE', 'linear mean score')]:
            self.assertEqual(db.execute('SELECT unit,period_start,period_end FROM measures '
                                        'WHERE dataset_id=? AND source_field=?', (patient, code)).fetchone(),
                             (unit, '2025-01-01', '2025-12-31'))
        answer = 'cms-hospital-patient-experience-2026-11/h-bath-help-a-p'
        for ccn, expected in [('310014', (58, 0, '')), ('313302', (None, 0, '19')),
                              ('390272', (None, 1, '1'))]:
            self.assertEqual(db.execute('SELECT value,suppressed,other FROM observations '
                                        'WHERE geo_id=? AND measure_id=?',
                                        (f'facility:{ccn}', answer)).fetchone(), expected)
        db.close()


class RowChangeReason(unittest.TestCase):
    register = {'datasets': {'regional:x': {'row_change_notes': [{'from': 1000, 'to': 900, 'note': ' Our rule changed. '}]}}}

    def check(self, previous, count, mapping_changed=False, register=None):
        return c.row_change_note('regional:x', previous, count, mapping_changed, register or self.register)

    def test_unchanged_count_needs_no_note(self):
        self.assertIsNone(self.check(1000, 1000))
        self.assertIsNone(self.check(1000, 1000, mapping_changed=True))
        self.assertIsNone(self.check(None, 5))

    def test_live_feed_growing_loads_with_an_automatic_note(self):
        self.assertEqual(self.check(1000, 1050, register={'datasets': {}}), "Publisher's file went from 1,000 to 1,050 rows.")
        self.assertEqual(self.check(1000, 900), "Publisher's file went from 1,000 to 900 rows.")

    def test_changed_settings_with_a_moved_count_need_a_written_reason(self):
        self.assertEqual(self.check(1000, 900, mapping_changed=True), 'Our rule changed.')
        with self.assertRaisesRegex(c.CommonsError, 'changed loader settings'):
            self.check(1000, 1005, mapping_changed=True)
        with self.assertRaises(c.CommonsError):
            self.check(1000, 900, mapping_changed=True, register={'datasets': {'regional:x': {'row_change_notes': [{'from': 1000, 'to': 900, 'note': ' '}]}}})

    def test_a_reason_tied_to_the_settings_holds_when_the_live_count_moves_again(self):
        register = {'datasets': {'regional:x': {'row_change_notes': [{'mapping_sha256': 'new', 'note': 'Closed sites are left out.'}]}}}
        self.assertEqual(c.row_change_note('regional:x', 1000, 871, True, register, 'new'), 'Closed sites are left out.')
        with self.assertRaises(c.CommonsError):
            c.row_change_note('regional:x', 1000, 871, True, register, 'other')

    def test_every_dataset_reason_in_the_register_has_counts_or_current_settings_and_text(self):
        import commons_provenance
        folder = Path(c.__file__).resolve().parents[1] / 'scripts/regional-data/commons'
        for key, entry in commons_provenance.releases_register()['datasets'].items():
            for note in entry.get('row_change_notes', []):
                self.assertTrue(note['note'].strip(), key)
                if 'mapping_sha256' in note:
                    current = hashlib.sha256((folder / (key.split(':', 1)[1] + '.json')).read_bytes()).hexdigest()
                    self.assertEqual(note['mapping_sha256'], current, key + ': its settings changed after the reason was written')
                    continue
                self.assertIsInstance(note['from'], int, key)
                self.assertIsInstance(note['to'], int, key)


class NightlyHold(unittest.TestCase):
    def asked(self, settings):
        with tempfile.TemporaryDirectory() as folder, patch('daily_d1.D1'), \
                patch.object(c, 'mappings', return_value={'regional:a': {}, 'regional:b': {}}), \
                patch('stored_answers.after_load', return_value={'status': 'current'}), \
                patch.object(c, 'refresh', return_value={'regional:a': {'status': 'current'}}) as refresh:
            state, receipt = Path(folder), {}
            (state / 'commons-config.json').write_text(json.dumps({'enabled': True, **settings}))
            c.nightly(state, state, '2026-12-25', receipt)
            return refresh.call_args.args[3], receipt['regional_commons'].get('held')

    def test_a_held_dataset_is_left_out_and_named_in_the_receipt(self):
        self.assertEqual(self.asked({'hold': ['regional:b']}), (['regional:a'], ['regional:b']))
        for settings in ({}, {'hold': []}):
            self.assertEqual(self.asked(settings), (['regional:a', 'regional:b'], None))

    def test_all_held_and_invalid_selections_stop_before_every_writer(self):
        ids = sorted(c.mappings())
        self.assertTrue(ids)
        configs = [json.dumps({'enabled': True, 'waves_enabled': True, 'hold': hold})
                   for hold in [ids, ['regional:misspelled'], [ids[0], 'regional:misspelled'], ids[0],
                                None, 0, False, {}, {ids[0]: True}, [''], [None], [[]], [ids[0], ids[0]]]]
        configs += ['{"enabled":true,"holds":[]}', '{"enabled":true,"hold":["bogus"],"hold":[]}',
                    '{"enabled":true,"hold":', '[]']
        for i, config in enumerate(configs):
            with self.subTest(i=i), tempfile.TemporaryDirectory() as folder, patch('daily_d1.D1') as d1, \
                    patch.object(c, 'refresh') as refresh, patch('stored_answers.after_load') as stored, \
                    patch('commons_wave_run.nightly') as waves:
                state, receipt = Path(folder), {}
                (state / 'commons-config.json').write_text(config)
                c.nightly(state, state / 'run', '2026-12-25', receipt)
                for operation in (d1, refresh, stored, waves):
                    operation.assert_not_called()
                self.assertFalse((state / 'run').exists())
                result = receipt['regional_commons']
                if i == 0:
                    self.assertEqual(result['held'], ids)
                    self.assertEqual((result['status'], result['loaded']), ('held', 0))
                    self.assertNotIn('attempt_errors', receipt)
                else:
                    self.assertEqual(result['status'], 'failed')
                    self.assertTrue(receipt['attempt_errors'])

    def test_explicit_empty_and_unknown_ids_cannot_select_a_single_dataset(self):
        with tempfile.TemporaryDirectory() as folder, patch('daily_d1.D1') as d1, \
                patch.object(c, 'mappings', return_value={'regional:a': {}}), \
                patch.object(c.profiles, 'harvest') as harvest:
            out = Path(folder) / 'fresh'
            for empty in ([], (), set()):
                self.assertEqual(c.refresh(d1, out, '2026-12-25', empty, force=True), {})
            for invalid in (['regional:a', 'regional:typo'], ['regional:a'] * 2, 'regional:a', {'regional:a': True}):
                with self.assertRaises(c.SelectionError):
                    c.refresh(d1, out, '2026-12-25', invalid, force=True)
            self.assertFalse(out.exists())
            self.assertEqual(d1.mock_calls, [])
            harvest.assert_not_called()

    def test_omitted_ids_with_force_still_protect_a_withdrawn_single_mapping(self):
        key = 'regional:cdc-swc5-untb'
        with tempfile.TemporaryDirectory() as folder, patch('daily_d1.D1') as d1, \
                patch.object(c, 'mappings', return_value={key: {'kind': 'observations'}}):
            d1.rows.side_effect = [[], [{'name': 'commons_releases'}], [{'status': 'withdrawn'}]]
            self.assertEqual(c.refresh(d1, Path(folder), '2026-12-25', force=True), {key: {'status': 'withdrawn'}})
            d1.execute.assert_not_called()

    def test_cli_omission_selects_all_and_local_review_cannot_widen_a_later_load(self):
        with tempfile.TemporaryDirectory() as folder, patch('daily_d1.D1') as d1, \
                patch('stored_answers.after_load', return_value={'status': 'current'}) as stored, \
                patch('sys.stdout'), patch('sys.stderr'):
            out = Path(folder) / 'out'
            def invoke(*args):
                with patch('sys.argv', ['regional_commons.py', str(out), *args]):
                    c.main()
            original = c.mappings
            with patch.object(c, 'refresh', return_value={'regional:a': {'status': 'current'}}) as refresh:
                invoke('--allow-pending')
                self.assertTrue(refresh.call_args.kwargs['allow_pending'])
                self.assertIs(c.mappings, original)
                invoke()
                self.assertTrue(refresh.call_args.kwargs['plan'])
                self.assertFalse(refresh.call_args.kwargs['allow_pending'])
                self.assertIsNone(refresh.call_args.args[3])
                invoke('--load')
                self.assertIsNone(refresh.call_args.args[3])
                stored.assert_called_once_with(d1.return_value)
                invoke('--load', 'regional:a')
                self.assertEqual(refresh.call_args.args[3], ['regional:a'])
                refresh.return_value = {}
                stored.reset_mock()
                invoke('--load')
                stored.assert_not_called()
            stored.reset_mock()
            d1.reset_mock()
            with patch.object(c, 'mappings', return_value={'regional:a': {}}):
                for args in [('--load', '--allow-pending'), ('regional:a', 'regional:typo'),
                             ('regional:a', 'regional:typo', '--load'), ('--load', '--reviewed-change', '')]:
                    with self.assertRaises(SystemExit) as error:
                        invoke(*args)
                    self.assertEqual(error.exception.code, 2)
            self.assertFalse(out.exists())
            self.assertEqual(d1.return_value.mock_calls, [])
            stored.assert_not_called()


class Loading(unittest.TestCase):
    def test_program_point_requires_matching_listing_and_yields_to_publisher(self):
        key = 'regional:philadelphia-free-food-meal-sites'
        mapping = c.mappings()[key]
        point = mapping['reviewed_points']['195']
        row = {'objectid': 195, 'site_name': point['name'], 'address': point['address'],
               'zip_code': point['zip'], 'category_type': point['category'],
               'status': 'Active', 'category': point['when']['Program']}

        def mapped(**changes):
            return c.places(mapping, [{**row, **changes}], key)[0]

        self.assertEqual(mapped()['lat'], point['lat'])
        self.assertEqual(mapped()['attributes']['Coordinate source URL'], point['url'])
        for change in ({'address': 'Elsewhere'}, {'category': 'Other'}, {'site_name': 'Replacement'},
                       {'objectid': 69}):
            self.assertIsNone(mapped(**change)['lat'])
        # The City keeps closed sites in its layer; only active ones are listed.
        self.assertEqual(c.places(mapping, [{**row, 'status': 'Permanently Closed'}], key), [])
        self.assertEqual(mapped()['city'], 'Philadelphia')
        self.assertNotIn('Hours', mapped()['attributes'])
        self.assertEqual(mapped(hours_mon_start1='09:00', hours_mon_end1='12:30', hours_sat_exceptions='First Saturday only')['attributes']['Hours'],
                         'Mon 9:00 a.m. to 12:30 p.m.; Sat (First Saturday only)')
        self.assertEqual(mapped(__lat=39.99, __lon=-75.1)['lat'], 39.99)
        self.assertNotIn('Coordinate source', mapped(__lat=39.99, __lon=-75.1)['attributes'])

    def test_cut_provider_names_are_completed_only_when_they_still_match(self):
        key = 'regional:cms-opioid-treatment-program-providers-2026-12-01'
        mapping = c.mappings()[key]
        npi, full = '1003583733', mapping['reviewed_names']['1003583733']
        row = {'NPI': npi, 'PROVIDER NAME': full['when'], 'address': '1305 KINGS HWY N', 'county_fips': '34007',
               'CITY': 'CHERRY HILL', 'ZIP': '08034', 'MEDICARE ID EFFECTIVE DATE': '01/01/2024'}
        site = c.places(mapping, [row], key)[0]
        self.assertEqual(site['name'], 'AFFINITY HEALTHCARE GROUP CHERRY HILL LLC')
        self.assertEqual(site['attributes']['Name as cut in the CMS file'], full['when'])
        self.assertTrue(site['attributes']['Full name source'].startswith('https://npiregistry.cms.hhs.gov/'))
        changed = c.places(mapping, [{**row, 'PROVIDER NAME': 'AFFINITY HEALTHCARE GROUP'}], key)[0]
        self.assertEqual(changed['name'], 'AFFINITY HEALTHCARE GROUP')
        self.assertNotIn('Full name source', changed['attributes'])

    def test_inserts_respect_encoded_sql_size_and_row_count(self):
        rows = [{'name': f"Site {i}'s " + 'é' * 24000} for i in range(5)]
        statements = c.insert('sites', ['name'], rows)
        self.assertEqual(len(statements), 3)
        self.assertTrue(all(len(s.encode('utf-8')) <= 100_000 for s in statements))
        self.assertEqual(len(c.insert('sites', ['name'], rows, batch=1)), 5)
        db = sqlite3.connect(':memory:')
        try:
            db.execute('CREATE TABLE sites (name TEXT)')
            db.executescript('\n'.join(statements))
            self.assertEqual(db.execute('SELECT name FROM sites ORDER BY rowid').fetchall(),
                             [(r['name'],) for r in rows])
        finally:
            db.close()
        with self.assertRaisesRegex(c.CommonsError, 'one row'):
            c.insert('sites', ['name'], [{'name': 'é' * 50000}])

    def test_dataset_sql_replaces_one_dataset_atomically(self):
        db = database()
        mapping = {'geography': {'type': 'county', 'code': 'f'}, 'period': {'value': '2023'}, 'measure': {'columns': [{'field': 'v', 'label': "Ratio's value"}]}}
        measures, records = c.observations(mapping, [{'f': '42101', 'v': '1.5'}, {'f': '34007', 'v': '2'}], 'regional:x')
        db.executescript(c.dataset_sql(DATASET, measures, records, [], '2026-12-01'))
        db.executescript(c.dataset_sql({**DATASET, 'revision': 'r2'}, measures, records[:1], [], '2026-12-02'))
        self.assertEqual(db.execute('SELECT count(*) FROM observations').fetchone()[0], 1)
        self.assertEqual(db.execute('SELECT label,geo_types,period_start FROM measures').fetchone(), ("Ratio's value", '["county"]', '2023'))
        self.assertEqual(db.execute('SELECT row_count,revision,notice,loaded FROM datasets').fetchone(), (1, 'r2', 'Source: P.', '2026-12-02'))
        self.assertEqual(db.execute('SELECT version FROM commons_meta').fetchone()[0], 'r2')
        site = {'dataset_id': 'regional:p', 'id': 's1', 'name': 'Site', 'category': '', 'address': '', 'city': '', 'zip': '', 'county': '42101',
                'lat': None, 'lon': None, 'date': '', 'attributes': {'Website': 'https://example.org'}}
        db.executescript(c.dataset_sql({**DATASET, 'id': 'regional:p', 'kind': 'places'}, [], [], [site], '2026-12-02'))
        self.assertEqual(db.execute('SELECT attributes FROM places').fetchone()[0], '{"Website":"https://example.org"}')

    def test_measure_period_spans_earliest_start_to_latest_end(self):
        self.assertEqual(c.period_span({'2023-07-01/2024-06-30', '2024-01-01/2024-12-31'}), ('2023-07-01', '2024-12-31'))
        self.assertEqual(c.period_span({'2024-10-01/2025-09-30', '2024-01-01/2024-12-31', '2024-07-01'}), ('2024-01-01', '2025-09-30'))
        self.assertEqual(c.period_span({'2021', '2023', '2019'}), ('2019', '2023'))
        self.assertEqual(c.period_span({'2020-2024'}), ('2020-2024', '2020-2024'))
        self.assertEqual(c.period_span({'2019/20', '2020/21'}), ('2019/20', '2020/21'))
        self.assertEqual(c.period_span(set()), (None, None))
        db = database()
        mapping = {'geography': {'type': 'county', 'code': 'f'}, 'period': {'start': 's', 'end': 'e'}, 'measure': {'columns': [{'field': 'v'}]}}
        rows = [{'f': '42101', 'v': '1', 's': '2023-07-01', 'e': '2024-06-30'}, {'f': '34007', 'v': '2', 's': '2024-01-01', 'e': '2024-12-31'}]
        measures, records = c.observations(mapping, rows, 'regional:x')
        db.executescript(c.dataset_sql(DATASET, measures, records, [], '2026-12-01'))
        self.assertEqual(db.execute('SELECT period_start,period_end FROM measures').fetchone(), ('2023-07-01', '2024-12-31'))
        self.assertEqual([r[0] for r in db.execute('SELECT period FROM observations ORDER BY 1')], ['2023-07-01/2024-06-30', '2024-01-01/2024-12-31'])

    def test_gate_stops_large_drops_and_empty_loads(self):
        c.gate(100, 80, 'regional:x')
        c.gate(None, 5, 'regional:x')
        with self.assertRaises(c.CommonsError):
            c.gate(100, 70, 'regional:x')
        with self.assertRaises(c.CommonsError):
            c.gate(None, 0, 'regional:x')

    def test_reviewed_mappings_need_license_basis_and_notice(self):
        base = {'id': 'regional:x', 'kind': 'places', 'county': '42101', 'include': True, 'license_basis': 'x' * 30, 'notice': 'Source: P.'}
        c.validate_mapping(base, 'regional:x')
        for broken in ({**base, 'license_basis': 'PENDING: review'}, {**base, 'notice': None}, {**base, 'include': 'yes'}, {**base, 'kind': 'rows'}):
            with self.assertRaises(c.CommonsError):
                c.validate_mapping({k: v for k, v in broken.items() if v is not None}, 'regional:x')
        included = c.mappings()
        seed = {r['id'] for r in json.loads((ROOT / 'scripts/regional-data/seed.json').read_text())}
        self.assertTrue(included and set(included) <= seed)
        self.assertTrue(all(m['include'] and m['notice'] for m in included.values()))
        # NJDEP's agreement needs the full metadata and original coordinates with any copy: link-only.
        self.assertIn('regional:philadelphia-vital-mortality', included)
        self.assertNotIn('regional:nj-contaminated-sites', included)

    def test_refresh_stages_due_datasets_and_skips_current_ones(self):
        rows = [{'county_fips_code': '42101', 'covid_death': '10', 'total_death': '100', 'start_week': '2020-01-01T00:00:00.000', 'end_week': '2023-06-24T00:00:00.000'}]

        def fetch(url, *, raw=False, limit=None, head=False):
            if '/api/views/' in url:
                return {'createdAt': 1587427200, 'rowsUpdatedAt': 1687910400, 'columns': [{'fieldName': 'covid_death', 'dataTypeName': 'number'}]}
            if 'count%28' in url:
                return [{'n': '1'}]
            return rows

        class D1:
            def __init__(self, live):
                self.live, self.files = live, []
            def rows(self, sql, label):
                return self.live
            def execute(self, flag, value, label):
                self.files.append(Path(value).name)
        with tempfile.TemporaryDirectory() as out:
            d1 = D1([])
            receipt = c.refresh(d1, Path(out), '2026-12-01', ['regional:cdc-kn79-hsxy'], fetch=fetch)
            self.assertEqual(receipt['regional:cdc-kn79-hsxy'], {'status': 'loaded', 'measures': 2, 'observations': 2, 'places': 0})
            self.assertEqual(d1.files, ['cdc-kn79-hsxy.sql'])
            path = Path(out) / d1.files[0]
            key = 'regional:cdc-kn79-hsxy'
            failed = c.refresh(d1, Path(out), '2026-12-01', [key], fetch=fetch, verify_loads=True)
            self.assertEqual(failed[key]['status'], 'failed')
            self.assertTrue(path.exists())
            db = database()
            db.executescript(path.read_text())
            saved = db.execute('SELECT revision,row_count FROM datasets WHERE id=?', [key]).fetchone()
            db.close()
            d1.rows = lambda sql, label: ([dict(id=key, revision=saved[0], row_count=saved[1])]
                                          if label == 'verify Commons loads' else [])
            success = c.refresh(d1, Path(out), '2026-12-01', [key], fetch=fetch, verify_loads=True)
            self.assertEqual(success[key]['status'], 'loaded')
            self.assertFalse(path.exists())
            self.assertTrue(path.with_suffix('.sql.receipt.json').exists())
            current = D1([{'id': 'regional:cdc-kn79-hsxy', 'row_count': 2, 'loaded': '2026-11-30', 'source_updated': '2023-06-28'}])
            self.assertEqual(c.refresh(current, Path(out), '2026-12-01', ['regional:cdc-kn79-hsxy'], fetch=fetch)['regional:cdc-kn79-hsxy'], {'status': 'current'})
            self.assertEqual(current.files, [])
            shrunk = D1([{'id': 'regional:cdc-kn79-hsxy', 'row_count': 50, 'loaded': '2026-11-01', 'source_updated': '2023-06-28'}])
            self.assertEqual(c.refresh(shrunk, Path(out), '2026-12-01', ['regional:cdc-kn79-hsxy'], fetch=fetch)['regional:cdc-kn79-hsxy']['status'], 'failed')
            self.assertEqual(shrunk.files, [])


if __name__ == '__main__':
    unittest.main()
