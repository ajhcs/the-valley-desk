import json
from pathlib import Path
import tempfile
import unittest

import commons_source_changes as monitor
import regional_commons as commons
import test_regional_commons as fixtures


class LocalD1:
    def __init__(self, db):
        self.db = db
        self.writes = 0
        self.fail_readback = False

    def rows(self, sql, label):
        if self.fail_readback and label == 'verify Commons loads':
            return []
        result = self.db.execute(sql)
        columns = [col[0] for col in result.description]
        return [dict(zip(columns, row)) for row in result]

    def execute(self, flag, path, label):
        try:
            self.db.executescript('BEGIN;\n' + path.read_text() + '\nCOMMIT;')
        except Exception:
            self.db.rollback()
            raise
        self.writes += 1


class PlacesMonitor(unittest.TestCase):
    def test_review_is_candidate_specific_and_only_readback_advances_baseline(self):
        fixture = fixtures.PennsylvaniaHospitalRelease()
        fixture.setUp()
        key = fixture.identifier
        previous = {**fixtures.DATASET, 'kind': 'places', 'id': key, 'revision': 'published', 'source_updated': None}
        older = [{'id': 'legacy', 'dataset_id': key, 'name': 'Historical', 'category': 'Hospital', 'address': '',
                  'city': '', 'zip': '', 'county': '42045', 'lat': None, 'lon': None, 'date': '', 'attributes': {}}]
        with tempfile.TemporaryDirectory() as temp, fixtures.database() as db:
            state = Path(temp) / 'state'
            d1 = LocalD1(db)
            db.executescript(commons.dataset_sql(previous, [], [], older, '2026-12-14'))

            def refresh(label, token=None):
                out = Path(temp) / label
                result = commons.refresh(d1, out, '2026-12-20', [key], force=True, fetch=fixture.fetch,
                                         monitor_state=state, reviewed_change=token)
                return result[key], json.loads((out / 'source-changes.json').read_text())['datasets'][key]

            receipt, report = refresh('held')
            self.assertEqual((receipt['status'], report['status'], d1.writes), ('failed', 'held', 0))
            self.assertEqual(report['changes']['ids_removed'], ['legacy'])
            self.assertEqual(report['changes']['fields_removed'], ['ID_NUMBER'])
            self.assertEqual(report['changes']['counties_removed'], ['42045'])
            self.assertFalse(state.exists())
            token = report['review_token']
            fixture.rows[0]['NAME'] = 'Changed after inspection'
            self.assertEqual(refresh('stale-review', token)[1]['status'], 'held')
            fixture.rows[0]['NAME'] = 'Licensed Site'
            d1.fail_readback = True
            receipt, report = refresh('unverified', token)
            self.assertEqual((receipt['status'], report['status'], d1.writes), ('failed', 'reviewed', 1))
            self.assertFalse(state.exists())
            d1.fail_readback = False
            receipt, report = refresh('verified')
            self.assertEqual((receipt['status'], d1.writes), ('loaded', 2))
            saved = json.loads(next(state.glob('*.json')).read_text())
            self.assertEqual(saved['row_count'], len(fixture.rows))
            self.assertEqual(saved['revision'], db.execute('SELECT revision FROM datasets').fetchone()[0])
            receipt, report = refresh('recheck')
            self.assertEqual(report['status'], 'unchanged')
            self.assertEqual(report['baseline']['field_basis'], 'last_successful_load')

    def test_small_service_lists_track_churn_and_coordinate_changes(self):
        key = 'regional:nj-naloxone365'
        self.assertTrue(monitor.detailed({'kind': 'places', 'id': key}))
        prior = dict(monitor.layout([{'id': 'old', 'county': '34007'}]), fields={}, field_basis='unknown')
        candidate = monitor.layout([{'id': 'new', 'county': '34007', 'lat': 39.9, 'lon': -75}])
        report = monitor.compare(key, prior, {}, candidate, drop_limit=0.25)
        self.assertEqual(report['status'], 'changed')
        self.assertEqual(report['changes']['coordinate_delta'], 1)
        self.assertEqual(report['changes']['ids_removed'], ['old'])
        self.assertEqual(report['changes']['ids_added'], ['new'])

    def test_observation_count_coverage_and_release_date_regressions(self):
        baseline = {'row_count': 10, 'county_counts': {'34007': 5, '42101': 5}, 'measure_ids': ['measure'],
                    'fields': {'key': 'text', 'value': 'number'}, 'field_basis': 'last_successful_load',
                    'release_date': '2026-11-15', 'regional_row_count': 10}
        metadata = {'fields': {'key': 'text', 'value': 'text', 'extra': 'number'},
                    'release_date': '2026-11-01', 'regional_row_count': 6}
        candidate = {'row_count': 6, 'county_counts': {'34007': 6}, 'measure_ids': ['replacement']}
        report = monitor.compare('example', baseline, metadata, candidate, revision='candidate', drop_limit=0.25)
        self.assertEqual(report['status'], 'held')
        self.assertEqual(report['changes']['row_count_delta'], -4)
        self.assertEqual(report['changes']['counties_removed'], ['42101'])
        self.assertEqual(report['changes']['measures_removed'], ['measure'])
        self.assertEqual(report['changes']['field_types_changed'], ['value'])
        self.assertEqual(report['changes']['fields_added'], ['extra'])
        self.assertEqual(report['changes']['release_date']['candidate'], '2026-11-01')
        self.assertEqual(len(report['reasons']), 5)


class NursingHomeIds(unittest.TestCase):
    """Pennsylvania's roster served its facility IDs as numbers (105502.00000000), then as text (105502)."""
    key = 'regional:pa-nursing-homes'

    def setUp(self):
        self.updated, self.columns, self.rows = 1797292800, {}, []  # 2026-12-15

    def home(self, facility, name, county, lat='40.01468400', lon='-75.78654000'):
        return {'facility_id_number': facility, 'facility_name': name, 'street': '1 Main St', 'city': 'Town',
                'zip_code': '19320', 'county': county, 'latitude': lat, 'longitude': lon}

    def publish(self, *rows, id_type, updated, extra=()):
        names = dict.fromkeys(['facility_name', 'street', 'city', 'county', *extra], 'text')
        self.columns = {**names, 'facility_id_number': id_type, 'zip_code': id_type, 'latitude': 'number', 'longitude': 'number'}
        self.rows, self.updated = list(rows), updated

    def fetch(self, url, **_):
        if '/api/views/' in url:
            return {'createdAt': 1657032843, 'rowsUpdatedAt': self.updated,
                    'columns': [{'fieldName': k, 'name': k, 'dataTypeName': v} for k, v in self.columns.items()]}
        return [{'n': str(len(self.rows))}] if 'count%28' in url else self.rows

    def test_both_formats_give_one_id(self):
        mapping = commons.mappings()[self.key]
        for facility in ('105502.00000000', '105502', 105502, 105502.0):
            self.assertEqual([s['id'] for s in commons.places(mapping, [self.home(facility, 'Inn', 'Chester')], self.key)], ['105502'])
        # Only a zero fraction is a number format. Anything else is the publisher's own ID.
        for facility in ('105502.5', '1055A.00', '0105502'):
            self.assertEqual(commons.place_key(mapping, facility), facility)
        self.assertEqual(commons.place_key({'key': 'id'}, '105502.00000000'), '105502.00000000')

    def test_operating_companies_show_the_name_of_the_home(self):
        mapping = commons.mappings()[self.key]
        site = lambda facility, name: commons.places(mapping, [self.home(facility, name, 'Philadelphia')], self.key)[0]
        home = site('330402', 'Cl Operating, Llc')
        self.assertEqual(home['name'], 'Cliveden Nursing and Rehabilitation Center')
        self.assertEqual(home['attributes']['Name note'], 'Listed by the state as "Cl Operating, Llc".')
        self.assertNotIn('Name as cut in the CMS file', home['attributes'])
        renamed = site('122002', 'Yeadon Snf Operations, Llc')
        self.assertEqual(renamed['name'], 'Edenbrook of Yeadon')
        self.assertIn('Formerly listed as Yeadon Rehabilitation and Nursing Center.', renamed['attributes']['Name note'])
        # A wording nobody has reviewed is shown as the state gives it.
        changed = site('330402', 'Cliveden Post Acute')
        self.assertEqual((changed['name'], changed['attributes']), ('Cliveden Post Acute', {}))
        for facility, reviewed in mapping['reviewed_names'].items():
            self.assertRegex(facility, r'^\d+$')
            self.assertRegex(reviewed['medicare_number'], r'^39\d{4}$')
            self.assertIn(f'"{reviewed["when"]}"', reviewed['note'])

    def test_a_new_format_reports_only_real_openings_and_moves(self):
        self.publish(self.home('105502.00000000', 'Inn at Freedom Village, the', 'Chester'),
                     self.home('24600201.00000000', 'Accelerate Exton', 'Bucks'),
                     id_type='number', updated=1797292800, extra=['exec_title'])
        with tempfile.TemporaryDirectory() as temp, fixtures.database() as db:
            d1, state = LocalD1(db), Path(temp) / 'state'

            def refresh(label, token=None):
                out = Path(temp) / label
                result = commons.refresh(d1, out, '2026-12-25', [self.key], force=True, fetch=self.fetch,
                                         monitor_state=state, reviewed_change=token)
                report = json.loads((out / 'source-changes.json').read_text())['datasets'][self.key]
                return result[self.key], report, (out / 'source-changes.md').read_text()

            self.assertEqual(refresh('first')[0]['status'], 'loaded')
            db.execute("UPDATE places SET id=id||'.00000000'")  # As the site published them before this rule.
            db.commit()

            self.publish(self.home('105502', 'The Inn at Freedom Village', 'Chester'),
                         self.home('24600201', 'Exton Post Acute', 'Chester'),
                         self.home('23802', 'York Nursing and Rehabilitation Center', 'Philadelphia'),
                         id_type='text', updated=1797897600)
            receipt, report, text = refresh('held')
            self.assertEqual((receipt['status'], report['status'], d1.writes), ('failed', 'held', 1))
            changes = report['changes']
            self.assertEqual((changes['ids_added'], changes['ids_removed']), (['23802'], []))
            self.assertEqual(changes['county_count_deltas'], {'42017': -1, '42029': 1, '42101': 1})
            self.assertEqual(changes['fields_removed'], ['exec_title'])
            self.assertEqual(changes['field_types_changed'], ['facility_id_number', 'zip_code'])
            self.assertIn('- 2 published IDs take a new format for the same sites.', text)

            self.assertEqual(refresh('reviewed', report['review_token'])[0]['status'], 'loaded')
            self.assertEqual(db.execute('SELECT id,name,county_fips FROM places ORDER BY id').fetchall(),
                             [('105502', 'The Inn at Freedom Village', '42029'),
                              ('23802', 'York Nursing and Rehabilitation Center', '42101'),
                              ('24600201', 'Exton Post Acute', '42029')])
            # The next nightly check finds nothing left to review.
            receipt, report, text = refresh('next')
            self.assertEqual((receipt['status'], report['status']), ('loaded', 'unchanged'))
            self.assertNotIn('new format', text)


if __name__ == '__main__':
    unittest.main()
