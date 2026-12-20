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


if __name__ == '__main__':
    unittest.main()
