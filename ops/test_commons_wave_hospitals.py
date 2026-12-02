"""Exercise hospital source snapshots through the same staging SQL used for D1."""

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from commons_wave_data import ROOT, WAVES, stage
from commons_wave_refresh import load_policies
from regional_commons import COUNTIES


class HospitalReporting(unittest.TestCase):
    def test_all_hospital_sources_load_with_regional_scope_and_refresh_policies(self):
        policies, errors = load_policies(WAVES)
        self.assertFalse(errors)
        folders = sorted(WAVES.glob('hospital-*/sources.json'))
        keys = {f"{p.parent.name}:{s['source_id']}" for p in folders
                for s in json.loads(p.read_text())}
        self.assertTrue(keys)
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(':memory:') as db:
            out = Path(directory)
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript((ROOT / 'migrations-data/0003_reviewed_records.sql').read_text())
            sources = stage(out, '2026-12-02', sorted(keys))
            self.assertEqual(keys, set(sources))
            for key, receipt in sources.items():
                track, source = key.split(':', 1)
                with self.subTest(source=source):
                    if key == 'hospital-workforce:osha-ita-300a':
                        # OSHA blocks the automated probe. Refresh uses its pinned files.
                        self.assertNotIn(source, policies)
                        releases = json.loads((WAVES / track / 'releases.json').read_text())
                        self.assertTrue(releases)
                    else:
                        self.assertEqual(policies[source][1].name, track)
                    db.executescript((out / receipt['sql']).read_text())
                    rows = db.execute(
                        'SELECT count(*) FROM commons_records WHERE track=? AND source_id=?',
                        (track, source),
                    ).fetchone()[0]
                    self.assertEqual(rows, receipt['records'])
            counties = {fips for fips, in db.execute(
                'SELECT DISTINCT county_fips FROM commons_records WHERE county_fips IS NOT NULL'
            )}
            self.assertEqual(counties, set(COUNTIES))
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
