import json
import sqlite3
import unittest

import hospital_coverage_sql as loader


class HospitalCoverageImport(unittest.TestCase):
    def test_reload_preserves_every_site_domain_and_unmatched_subject(self):
        matrix = json.loads(loader.MATRIX.read_text())
        sql = loader.stage(matrix)
        with sqlite3.connect(':memory:') as connection:
            connection.executescript((loader.ROOT / 'migrations-data/0005_hospital_site_coverage.sql').read_text())
            connection.executescript(sql)
            connection.executescript(sql)
            sites = connection.execute('SELECT id, in_hospital_denominator, domains FROM hospital_coverage_sites')
            restored = {site: (bool(included), json.loads(domains)) for site, included, domains in sites}
            self.assertEqual(restored, {s['id']: (s['in_hospital_denominator'], s['domains']) for s in matrix['sites']})
            self.assertEqual(connection.execute('SELECT COUNT(DISTINCT county_fips) FROM hospital_coverage_sites').fetchone()[0], 9)
            unlinked = connection.execute('SELECT details FROM hospital_coverage_unmatched')
            key = lambda item: (item['domain'], item['source_id'], item['subject_id'])
            self.assertEqual(sorted((json.loads(row[0]) for row in unlinked), key=key),
                             sorted(matrix['unmatched'], key=key))
            published = dict(connection.execute('SELECT id, track FROM hospital_coverage_sources'))
            self.assertEqual(published, {s['source_id']: s.get('track') for s in matrix['sources']})


if __name__ == '__main__':
    unittest.main()
