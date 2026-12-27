"""Exercise hospital source snapshots through the same staging SQL used for D1."""

import importlib.util
import json
from pathlib import Path
import re
import sqlite3
import tempfile
import unittest

from commons_wave_data import ROOT, WAVES, stage
from commons_wave_refresh import load_policies
from regional_commons import COUNTIES


class HospitalReporting(unittest.TestCase):
    def test_hcahps_withholding_note_keeps_the_result_column(self):
        spec = importlib.util.spec_from_file_location('hospital_quality', WAVES/'hospital-quality'/'project.py')
        quality = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(quality)
        source = dict(key='patient-experience', source_id='example', url='https://example.org')
        score = 'HCAHPS Linear Mean Value'
        count = 'Number of Completed Surveys Footnote'
        rate = 'Survey Response Rate Percent Footnote'
        base = {
            'Facility ID': '000001', 'Facility Name': 'Example', 'State': 'PA', 'County/Parish': 'BUCKS',
            'HCAHPS Measure ID': 'H_CLEAN_LINEAR_SCORE', 'HCAHPS Answer Description': 'Cleanliness',
            'HCAHPS Question': 'Clean?', 'Number of Completed Surveys': '', 'Survey Response Rate Percent': '',
        }

        def record(row):
            measure = quality.project_measure(source['key'], row)
            return quality.make_record(source, row, row, '42017', None, measure, ('2025-01-01', '2025-12-31'))

        for raw, first, second, note, status in (
                ('Not Available', '1', '19', count, 'suppressed'),
                ('Not Available', '', '19', rate, 'unavailable'),
                ('Not Available', '', '', None, 'unavailable'),
                ('0', '1', '19', None, 'reported')):
            row = base | {score: raw, count: first, rate: second}
            result = record(row)
            fields = result['fields']
            self.assertEqual(result['status'], status)
            self.assertEqual(fields['source_column'], score)
            self.assertEqual(fields['value'], 0 if raw == '0' else None)
            self.assertEqual(fields.get('footnote_column'), note)
            self.assertEqual(fields.get('footnotes', []), [row[note]] if note else [])
        # A note attached to the result itself takes precedence over a count note.
        for code, column in [('H_CLEAN_STAR_RATING', 'Patient Survey Star Rating'),
                             ('H_CLEAN_A_P', 'HCAHPS Answer Percent')]:
            row = base | {'HCAHPS Measure ID': code, column: 'Not Available', column+' Footnote': '15',
                          count: '1', rate: ''}
            result = record(row)
            self.assertEqual(result['status'], 'suppressed')
            self.assertEqual(result['fields']['source_column'], column)
            self.assertEqual(result['fields']['footnotes'], ['15'])
            self.assertNotIn('footnote_column', result['fields'])

    def test_published_hcahps_result_columns(self):
        withheld = set()
        for path in (WAVES/'hospital-quality').glob('records*.jsonl'):
            with path.open(encoding='utf-8') as stream:
                for line in stream:
                    row = json.loads(line)
                    if row['record_type'] != 'hospital-patient-experience':
                        continue
                    fields = row['fields']
                    expected = {'linear mean score': 'HCAHPS Linear Mean Value', 'percent': 'HCAHPS Answer Percent',
                                'stars': 'Patient Survey Star Rating'}[fields['unit']]
                    self.assertEqual(fields['source_column'], expected, row['id'])
                    if 'footnote_column' in fields:
                        self.assertIsNone(fields['value'])
                        self.assertTrue(fields['footnotes'])
                        self.assertNotEqual(row['status'], 'reported')
                        withheld.add(row['status'])
        self.assertEqual(withheld, {'suppressed', 'unavailable'})

    def test_all_hospital_sources_load_with_regional_scope_and_refresh_policies(self):
        policies, errors = load_policies(WAVES)
        self.assertFalse(errors)
        manual_prices = json.loads((ROOT / 'scripts/regional-data/hospital-full-prices/manual-checks.json').read_text())
        manual_price_keys = {"hospital-prices:prices-" + re.sub("[^a-z0-9]+", "-", publisher.lower()).strip("-")
                             for publisher in manual_prices}
        self.assertTrue(all(url.startswith("https://") for url in manual_prices.values()))
        # The terms for both Leapfrog sites prohibit automated retrieval. Even an HTML HEAD
        # policy can fall back to GET, so review the terms manually for each lookup.
        leapfrog_dir = WAVES / 'hospital-safety-grades'
        manual_leapfrog = json.loads((leapfrog_dir / 'manual-checks.json').read_text())
        self.assertEqual(manual_leapfrog, {
            source['source_id']: source['reuse_evidence_url']
            for source in json.loads((leapfrog_dir / 'sources.json').read_text())
        })
        manual_keys = manual_price_keys | {f'hospital-safety-grades:{source}' for source in manual_leapfrog}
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
                    if key in manual_keys:
                        self.assertNotIn(source, policies)
                    elif key == 'hospital-workforce:osha-ita-300a':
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
