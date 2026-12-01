import json
import sqlite3
import unittest
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import regional_data_freshness as freshness
import regional_data_profiles as p

ROOT = Path(__file__).resolve().parents[1]
TODAY = date(2026, 12, 1)


def fake(routes):
    """A fetch that answers from (substring, response) routes and records every URL."""
    seen = []

    def fetch(url, *, raw=False, limit=None, head=False):
        assert freshness.valid_url(url), url
        seen.append(url)
        for needle, response in routes:
            if needle in url:
                return response(url) if callable(response) else response
        raise AssertionError('unexpected URL ' + url)
    fetch.seen = seen
    return fetch


def soql(url):
    return parse_qs(urlsplit(url).query)


class Adapters(unittest.TestCase):
    def test_socrata_dates_fields_counts_period_and_tested_sample(self):
        def resource(url):
            q = soql(url)
            if q.get('$select') == ['count(*) AS n']:
                return [{'n': '21084' if '$where' in q else '3047284'}]
            if '$select' in q:
                return [{'a': '2022', 'b': '2023'}]
            return [{'year': '2023'}]
        fetch = fake([
            ('/api/views/cwsq-ngmh.json', {'createdAt': 1603065600, 'rowsUpdatedAt': 1765497600, 'columns': [
                {'fieldName': 'year', 'name': 'Year', 'dataTypeName': 'text', 'description': 'Survey year'},
                {'fieldName': 'data_value', 'name': 'Data value', 'dataTypeName': 'number'},
                {'fieldName': ':@computed_region_x', 'name': 'Computed', 'dataTypeName': 'number'}]}),
            ('/resource/cwsq-ngmh.json', resource),
        ])
        config = {'platform': 'socrata', 'domain': 'data.cdc.gov', 'view': 'cwsq-ngmh',
                  'region': "countyfips in ('42101')", 'period': {'field': 'year', 'type': 'year'}}
        profile = p.harvest('regional:cdc-cwsq-ngmh', config, TODAY, fetch)
        self.assertEqual((profile['publisher_created'], profile['publisher_updated']), ('2020-10-19', '2025-12-12'))
        self.assertEqual([f['name'] for f in profile['fields']], ['year', 'data_value'])
        # A label that only repeats the name in another case is dropped.
        self.assertEqual(profile['fields'][0], {'name': 'year', 'type': 'text', 'description': 'Survey year'})
        self.assertEqual(profile['fields'][1], {'name': 'data_value', 'type': 'number', 'label': 'Data value'})
        self.assertEqual((profile['row_count'], profile['regional_row_count']), (3047284, 21084))
        self.assertEqual((profile['period_start'], profile['period_end']), ('2022', '2023'))
        self.assertIn('%24limit=5', profile['sample'])
        self.assertIn("countyfips", soql(profile['queries'][0])['$where'][0])
        self.assertIn(profile['sample'], fetch.seen)

    def test_arcgis_item_dates_uppercase_statistics_and_server_date_formats(self):
        layer = 'https://services.arcgis.com/fLeGjb7u4uXqeF9q/ArcGIS/rest/services/Vital_Mortality_PD/FeatureServer/0'
        fetch = fake([
            ('FeatureServer/0?f=json', {'serviceItemId': 'f2f78582a66e441aa6fa5b900c63a9cb',
                                        'editingInfo': {'dataLastEditDate': 1790812800000},
                                        'fields': [{'name': 'year', 'type': 'esriFieldTypeInteger', 'alias': 'YEAR'},
                                                   {'name': 'Shape__Area', 'type': 'esriFieldTypeDouble'}]}),
            ('content/items/f2f78582a66e441aa6fa5b900c63a9cb', {'created': 1652140800000}),
            ('returnCountOnly', {'count': 12240}),
            ('outStatistics', {'features': [{'attributes': {'A': '01/04/2006', 'B': '20251124'}}]}),
            ('resultRecordCount=5', {'features': [{'attributes': {'year': 2025}}]}),
        ])
        config = {'platform': 'arcgis', 'layer': layer, 'region': None, 'item': True,
                  'period': {'field': 'COLLECTION_DATE', 'type': 'date'}}
        profile = p.harvest('regional:philadelphia-vital-mortality', config, TODAY, fetch)
        self.assertEqual((profile['publisher_created'], profile['publisher_updated']), ('2022-05-10', '2026-10-01'))
        self.assertEqual(profile['fields'], [{'name': 'year', 'type': 'integer'}])
        self.assertEqual((profile['period_start'], profile['period_end']), ('2006-01-04', '2025-11-24'))
        self.assertEqual(profile['row_count'], profile['regional_row_count'])

    def test_arcgis_takes_dates_from_the_publishers_catalog_when_the_server_has_none(self):
        fetch = fake([
            ('FeatureServer/0?f=json', {'fields': [{'name': 'geoid', 'type': 'esriFieldTypeString'}]}),
            ('package_show', {'result': {'metadata_created': '2026-04-10T12:00:00', 'metadata_modified': '2026-09-03T08:00:00'}}),
            ('returnCountOnly', {'count': 1424}),
            ('resultRecordCount=5', {'features': [{'attributes': {'geoid': '42101000100'}}]}),
        ])
        config = {'platform': 'arcgis', 'layer': 'https://arcgis.dvrpc.org/portal/rest/services/demographics/x/FeatureServer/0',
                  'region': None, 'item': False, 'catalog': {'base': 'https://catalog.dvrpc.org/api/3/action/', 'package': 'x'}}
        profile = p.harvest('regional:dvrpc-x', config, TODAY, fetch)
        self.assertEqual((profile['publisher_created'], profile['publisher_updated']), ('2026-04-10', '2026-09-03'))

    def test_carto_ckan_census_csv_and_document(self):
        carto = fake([
            ('LIMIT+0', {'fields': {'cartodb_id': {'type': 'number'}, 'the_geom': {'type': 'geometry'},
                                    'zip_code': {'type': 'number'}, 'etl_timestamp': {'type': 'date'}}}),
            ('count', {'rows': [{'n': 46}]}),
            ('max%28etl_timestamp', {'rows': [{'d': '2024-02-26T10:00:00Z'}]}),
            ('LIMIT+5', {'rows': [{'zip_code': 19104}]}),
        ])
        profile = p.harvest('regional:phl', {'platform': 'carto', 'table': 't', 'region': None, 'updated_field': 'etl_timestamp'}, TODAY, carto)
        self.assertEqual([f['name'] for f in profile['fields']], ['zip_code', 'etl_timestamp'])
        self.assertEqual((profile['publisher_updated'], profile['row_count']), ('2024-02-26', 46))
        self.assertNotIn('the_geom', profile['queries'][0])

        ckan = fake([
            ('package_show', {'result': {'metadata_created': '2024-11-27T19:38:01', 'metadata_modified': '2025-12-11T18:59:23'}}),
            ('limit=0', {'result': {'total': 9, 'fields': [{'id': '_id', 'type': 'int'}, {'id': 'pop2050', 'type': 'int4'}]}}),
            ('limit=5', {'result': {'records': [{'pop2050': 1}]}}),
        ])
        profile = p.harvest('regional:dvrpc', {'platform': 'ckan', 'base': 'https://catalog.dvrpc.org/api/3/action/', 'package': 'p', 'resource': 'r'}, TODAY, ckan)
        self.assertEqual((profile['publisher_created'], profile['fields'], profile['regional_row_count']),
                         ('2024-11-27', [{'name': 'pop2050', 'type': 'integer'}], 9))

        census = fake([('groups/B17001.json', {'variables': {
            'B17001_002E': {'label': 'Estimate!!Total:!!Below poverty level:', 'predicateType': 'int'},
            'B17001_001E': {'label': 'Estimate!!Total:', 'predicateType': 'int'},
            'B17001_001M': {'label': 'Margin of Error!!Total:'}, 'NAME': {'label': 'Geographic Area Name'}}})])
        profile = p.harvest('regional:acs', {'platform': 'census', 'dataset': '2024/acs/acs5', 'group': 'B17001'}, TODAY, census)
        self.assertEqual([f['name'] for f in profile['fields']], ['B17001_001E', 'B17001_002E'])
        self.assertEqual(profile['fields'][1]['label'], 'Below poverty level')
        self.assertEqual(profile['fields'][0]['label'], 'Total')
        self.assertEqual((profile['period_start'], profile['period_end'], profile['regional_row_count']), ('2020', '2024', 9))
        self.assertEqual(len(profile['queries']), 2)
        self.assertIn('key', profile['note'])
        self.assertEqual(len(census.seen), 1)  # Data queries need a key and are not run.

        body = ('State FIPS Code,5-digit FIPS Code,Name,Premature Death raw value\n'
                'statecode,fipscode,county,v001_rawvalue\n42,42101,Philadelphia,1\n42,42003,Allegheny,2\n34,34007,Camden,3\n').encode()
        csvfetch = fake([('analytic_data', body)])
        config = {'platform': 'csv', 'url': 'https://www.countyhealthrankings.org/x/analytic_data2025.csv', 'header_rows': 2,
                  'fips_field': '5-digit FIPS Code', 'fips': ['42101', '34007']}
        profile = p.harvest('regional:chr', config, TODAY, csvfetch)
        self.assertEqual((profile['row_count'], profile['regional_row_count'], profile['csv_skip']), (3, 2, 1))
        self.assertEqual(profile['fields'][3], {'name': 'v001_rawvalue', 'type': 'text', 'label': 'Premature Death raw value'})

        doc = fake([('profile.pdf', {'Last-Modified': 'Wed, 19 Nov 2025 16:26:43 GMT'})])
        profile = p.harvest('regional:doc', {'platform': 'document', 'url': 'https://www.pa.gov/content/dam/copapwp-pagov/en/health/profile.pdf', 'last_modified': True}, TODAY, doc)
        self.assertEqual((profile['publisher_updated'], profile['fields'], profile['sample']), ('2025-11-19', [], None))

    def test_hrsa_csv_ignores_the_trailing_header_delimiter_and_reads_the_publisher_date(self):
        config = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())['regional:hrsa-health-center-sites']

        def fetch(url, *, raw=False, limit=None, head=False):
            self.assertTrue(freshness.valid_url(url))
            if head:
                return {'last-modified': 'Tue, 01 Dec 2026 12:03:52 GMT'}
            self.assertTrue(raw)
            return f"{config['fips_field']},Site Name,\n34007,Example Clinic\n10003,Outside Region\n".encode()

        profile = p.harvest('regional:hrsa-health-center-sites', config, TODAY, fetch)
        self.assertEqual([f['name'] for f in profile['fields']], [config['fips_field'], 'Site Name'])
        self.assertEqual((profile['publisher_updated'], profile['row_count'], profile['regional_row_count']), ('2026-12-01', 2, 1))

    def test_empty_sample_fails_and_bad_period_is_dropped(self):
        fetch = fake([
            ('MapServer/1?f=json', {'fields': []}),
            ('returnCountOnly', {'count': 0}),
            ('outStatistics', {'features': [{'attributes': {'a': '2030', 'b': '2030'}}]}),
            ('resultRecordCount=5', {'features': []}),
        ])
        config = {'platform': 'arcgis', 'layer': 'https://gis.dep.pa.gov/x/MapServer/1', 'region': None, 'item': False}
        with self.assertRaises(p.ProfileError):
            p.harvest('regional:x', config, TODAY, fetch)
        fetch = fake([
            ('MapServer/1?f=json', {'fields': []}),
            ('returnCountOnly', {'count': 3}),
            ('outStatistics', {'features': [{'attributes': {'a': '01/01/2001', 'b': '01/01/2099'}}]}),
            ('resultRecordCount=5', {'features': [{'attributes': {}}]}),
        ])
        profile = p.harvest('regional:x', {**config, 'period': {'field': 'D', 'type': 'date'}}, TODAY, fetch)
        self.assertEqual((profile['period_start'], profile['period_end']), (None, None))

    def test_csv_counties_use_the_state_and_county_pair(self):
        source = 'https://data.cdc.gov/reports.csv'
        body = b'State Code,County,Net Patient Revenue\nPA, Delaware,10\nNY,Delaware,20\nNJ,Camden,30\nPA\n'
        config = {'platform': 'csv', 'url': source, 'region_columns': ['State Code', 'County'],
                  'region_values': [['PA', 'DELAWARE'], ['NJ', 'CAMDEN']]}
        profile = p.harvest('regional:reports', config, TODAY, fake([('reports.csv', body)]))
        self.assertEqual((profile['row_count'], profile['regional_row_count']), (4, 2))

    def test_reviewed_configuration_covers_the_seed_and_only_approved_urls(self):
        config = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
        seed = [r['id'] for r in json.loads((ROOT / 'scripts/regional-data/seed.json').read_text())]
        p.validate_config(config, seed)
        with self.assertRaises(p.ProfileError):
            p.validate_config(config, seed + ['regional:missing'])
        for identifier, entry in config.items():
            for key in ('layer', 'url', 'base'):
                if key in entry:
                    self.assertTrue(freshness.valid_url(entry[key] + ('?f=json' if key == 'layer' else '')), identifier)


class Staging(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        self.db.executescript((ROOT / 'ops/directory-removals.sql').read_text())
        for name in ('0046_research_directory', '0047_clinical_studies', '0048_paper_repository_links', '0050_datasets',
                     '0052_regional_data', '0054_research_original_date', '0055_regional_data_publisher_dates',
                     '0056_regional_data_profiles'):
            self.db.executescript((ROOT / f'migrations/{name}.sql').read_text())
        record = {'id': 'regional:cdc-abcd-1234', 'url': 'https://data.cdc.gov/d/abcd-1234', 'update_cadence': None}
        self.db.execute('INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)',
                        (record['id'], 'regional-data', 'Fixture', '2026-01-01', '', 'public-health', record['id'], 'x', json.dumps(record), '{}'))
        database = self.db

        class D1:
            def rows(self, sql, label):
                return [dict(r) for r in database.execute(sql).fetchall()]
        self.d1 = D1()
        self.evidence = {record['id']: {'fields': {'url': ['https://data.cdc.gov/api/views/abcd-1234.json']}, 'freshness': None}}
        self.config = {record['id']: {'platform': 'socrata', 'domain': 'data.cdc.gov', 'view': 'abcd-1234', 'region': None}}

    def source(self, created=1603065600, fail=False):
        def fetch(url, *, raw=False, limit=None, head=False):
            if fail and '/resource/' in url:
                raise ValueError('HTTP failure')
            if '/api/views/' in url:
                return {'createdAt': created, 'rowsUpdatedAt': 1765497600, 'columns': [{'fieldName': 'x', 'dataTypeName': 'number'}]}
            if 'count' in url:
                return [{'n': '7'}]
            return [{'x': 1}]
        return fetch

    def landing(self, url, *, metadata=False):
        return {}

    def test_profile_dates_reach_the_listing_and_its_original_date(self):
        sql = freshness.stage(self.d1, self.evidence, TODAY, self.landing, profiles=self.config, profile_fetch=self.source())
        self.db.executescript(sql)
        profile = dict(self.db.execute('SELECT * FROM regional_data_profiles').fetchone())
        self.assertEqual((profile['publisher_created'], profile['row_count'], profile['review_reason']), ('2020-10-19', 7, None))
        listing = self.db.execute("SELECT activity,original,json_extract(record,'$.publisher_updated') u FROM research_listings").fetchone()
        # Without a reviewed locator, the check takes the profile's update date.
        self.assertEqual((listing['activity'], listing['original'], listing['u']), ('2025-12-12', '2020-10-19', '2025-12-12'))
        # A reload of the reviewed record keeps the profile's first-published date.
        self.db.execute("UPDATE research_listings SET record=json_remove(record,'$.publisher_created')")
        self.assertEqual(self.db.execute('SELECT original FROM research_listings').fetchone()[0], '2020-10-19')
        # Profiled once a day, then weekly unless the publisher's date changes.
        self.assertEqual(freshness.stage(self.d1, self.evidence, TODAY, self.landing, profiles=self.config, profile_fetch=self.source()), '')

    def test_failed_profile_keeps_the_last_good_one(self):
        self.db.executescript(freshness.stage(self.d1, self.evidence, TODAY, self.landing, profiles=self.config, profile_fetch=self.source()))
        later = date(2026, 12, 9)
        self.db.executescript(freshness.stage(self.d1, self.evidence, later, self.landing, profiles=self.config, profile_fetch=self.source(fail=True)))
        profile = dict(self.db.execute('SELECT * FROM regional_data_profiles').fetchone())
        self.assertEqual((profile['attempted'], profile['checked'], profile['row_count']), ('2026-12-09', '2026-12-01', 7))
        self.assertEqual(profile['review_reason'], 'profile check failed; review')

    def test_due(self):
        self.assertTrue(p.due(None, TODAY, None))
        prior = {'attempted': '2026-11-30', 'checked': '2026-11-30', 'publisher_updated': '2026-11-01'}
        self.assertFalse(p.due(prior, TODAY, '2026-11-01'))
        self.assertTrue(p.due(prior, TODAY, '2026-11-29'))
        self.assertTrue(p.due(prior, date(2026, 12, 7), '2026-11-01'))
        self.assertFalse(p.due({**prior, 'attempted': '2026-12-01'}, TODAY, '2026-11-29'))


if __name__ == '__main__':
    unittest.main()
