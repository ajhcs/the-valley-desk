import csv
import gzip
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import commons_provenance as provenance
import regional_commons as c

VALUE = dict(zip(c.TABLE_VALUES, ('county', '42101', 'Philadelphia', '42101', 'deaths', 'Deaths', 'deaths', 'Health', '2024',
                                  '', '', '', '', '12', '', '', 'reported')))
SITE = dict(zip(c.TABLE_SITES, ('1', 'Clinic', 'Clinic', '1 Main St', 'Camden', '08102', '34007', '39.94', '-75.12', '2026-11-01',
                                '{"Hours":"9 to 5"}')))
RECORD = {'title': 'X', 'publisher': 'P', 'url': 'https://example.org', 'how_to_use': {'citation': 'Cite X'}}


class ReviewedTables(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        patch = mock.patch.object(c, 'TABLES', self.folder)
        patch.start()
        self.addCleanup(patch.stop)

    def build(self, rows, kind='observations', columns=None, **extra):
        columns = columns or (c.TABLE_SITES if kind == 'places' else c.TABLE_VALUES)
        text = io.StringIO()
        writer = csv.DictWriter(text, columns)
        writer.writeheader()
        writer.writerows(rows)
        (self.folder / 'x.csv.gz').write_bytes(gzip.compress(text.getvalue().encode(), mtime=0))
        mapping = c.reviewed_table_mapping({'id': 'regional:x', 'include': True, 'kind': kind, 'notice': 'N',
                                            'license_basis': 'Public domain federal data', 'reviewed_table': 'x.csv.gz', **extra})
        c.validate_mapping(mapping, 'regional:x')
        return mapping, c.build('regional:x', mapping, {'platform': 'document', 'url': 'https://example.org'}, RECORD, None,
                                None, '2026-12-23')

    def test_values_keep_status_period_and_benchmarks(self):
        rows = [VALUE,
                {**VALUE, 'period': '2023-07-01/2024-06-30', 'value': '', 'status': 'suppressed'},
                {**VALUE, 'period': '2022', 'value': '', 'status': 'missing'},
                {**VALUE, 'geo_type': 'state', 'geo_code': '42', 'geo_name': 'Pennsylvania', 'county_fips': ''},
                {**VALUE, 'geo_type': 'nation', 'geo_code': 'US', 'geo_name': 'United States', 'county_fips': '', 'value': '0'},
                {**VALUE, 'geo_type': 'municipality', 'geo_code': '4209144976', 'geo_name': 'Lower Merion township', 'county_fips': '42091'}]
        mapping, (dataset, measures, records, _) = self.build(rows)
        found = {(r['geo'][0], r['period']): r for r in records}
        self.assertEqual(len(found), 6)
        self.assertEqual(found['county:42101', '2023-07-01/2024-06-30']['suppressed'], 1)
        self.assertIsNone(found['county:42101', '2023-07-01/2024-06-30']['value'])
        self.assertEqual((found['county:42101', '2022']['value'], found['county:42101', '2022']['suppressed']), (None, 0))
        self.assertEqual(found['state:42', '2024']['geo'], ('state:42', 'state', '42', 'Pennsylvania', ''))
        self.assertEqual(found['nation:US', '2024']['value'], 0)
        self.assertEqual(found['municipality:4209144976', '2024']['geo'][4], '42091')
        self.assertEqual((measures[0]['label'], measures[0]['unit']), ('Deaths', 'deaths'))
        described = provenance.describe('regional:x', mapping, {'platform': 'document'}, dataset, measures, records, [], '2026-12-23')
        self.assertIn('scripts/regional-data/tables/x.py', described['measures'][0]['transformation'])

    def test_sites_keep_reviewed_attributes(self):
        _, (_, _, _, sites) = self.build([SITE], 'places')
        self.assertEqual((sites[0]['county'], sites[0]['attributes'], sites[0]['zip']), ('34007', {'Hours': '9 to 5'}, '08102'))

    def test_marks_describe_a_value_without_splitting_its_series(self):
        rows = [{**VALUE, 'other': 'Cancer · Unreliable'}, {**VALUE, 'period': '2023', 'other': 'Cancer'},
                {**VALUE, 'period': '2022', 'other': 'Cancer · short report: 92 days'}]
        _, (_, _, records, _) = self.build(rows)
        found = {r['period']: (r['other'], r.get('marks')) for r in records}
        self.assertEqual(found, {'2024': ('Cancer', 'unreliable'), '2023': ('Cancer', None),
                                 '2022': ('Cancer · short report: 92 days', None)})
        # A table that names its real splits turns everything else into a mark.
        row = c.split_marks({'other_dimensions': r'report \d+', 'drop_other': ['Final']}, {'other': 'report 12 · short report: 92 days · Final'})
        self.assertEqual((row['other'], row['marks']), ('report 12', 'short report: 92 days'))
        self.assertEqual(c.value_marks({'quality': {'field': 'flag', 'marks': {'Unreliable': 'unreliable'}}}, {'flag': 'Unreliable'}), 'unreliable')

    def test_a_large_loss_is_loaded_or_stops_the_load(self):
        loss = {**VALUE, 'measure': 'income', 'measure_label': 'Income', 'unit': 'USD', 'value': '-728084976'}
        with self.assertRaisesRegex(c.CommonsError, 'needs allow_large_negative_values'):
            self.build([loss])
        _, (_, _, records, _) = self.build([{**loss, 'low': '-800000000', 'high': '-700000000'}], allow_large_negative_values=True)
        self.assertEqual([records[0][k] for k in ('value', 'low', 'high')], [-728084976, -800000000, -700000000])

    def test_contract_violations_stop_the_load(self):
        for change, message in (
                ({'county_fips': '42011', 'geo_code': '42011'}, 'lost rows'),
                ({'geo_type': 'state', 'geo_code': '10', 'county_fips': ''}, 'lost rows'),
                ({'status': 'suppressed'}, 'disagree'),
                ({'value': ''}, 'disagree'),
                ({'status': 'estimated'}, 'unknown status'),
                ({'unit': ''}, 'needs a label and a unit')):
            with self.subTest(change=change), self.assertRaisesRegex(c.CommonsError, message):
                self.build([VALUE, {**VALUE, 'period': '2021', **change}])
        with self.assertRaisesRegex(c.CommonsError, 'repeated key'):
            self.build([VALUE, {**VALUE, 'value': '13'}])
        for change in ({'unit': 'percent'}, {'measure_label': 'Deaths, all causes'}):
            with self.assertRaisesRegex(c.CommonsError, 'more than one label or unit'):
                self.build([VALUE, {**VALUE, 'period': '2021', **change}])
        with self.assertRaisesRegex(c.CommonsError, 'columns differ'):
            self.build([VALUE], columns=(*reversed(c.TABLE_VALUES),))
        with self.assertRaisesRegex(c.CommonsError, 'invalid reviewed table name'):
            c.reviewed_table_mapping({'reviewed_table': '../x.csv.gz', 'kind': 'places'})


if __name__ == '__main__':
    unittest.main()
