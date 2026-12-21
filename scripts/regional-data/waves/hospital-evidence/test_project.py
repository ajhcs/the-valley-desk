import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

import project as evidence


class HospitalEvidence(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.approved = self.root / 'approved.jsonl'
        self.catalog = self.root / 'sources.json'
        self.roster = self.root / 'sites.jsonl'
        self.write_rows(self.roster, [
            {'site_id': 'pa:one', 'county_fips': '42101'},
            {'site_id': 'nj:two', 'county_fips': '34007'},
        ])
        self.source = {
            'source_id': 'verified-report', 'publisher': 'Example Publisher', 'title': 'Example tables',
            'url': 'https://example.org/reports', 'reuse_evidence_url': 'https://example.org/reuse',
            'attribution': 'Example public reporting tables.',
            'reuse_basis': 'Reviewed public numeric facts.',
            'evidence_urls': ['https://example.org/reports/22.csv', 'https://example.org/reports/23.pdf'],
        }
        self.catalog.write_text(json.dumps([self.source]), encoding='utf-8')
        self.fact = {
            'site_id': 'pa:one', 'domain': 'capacity', 'publisher': self.source['publisher'],
            'source_url': self.source['evidence_urls'][0], 'source_locator': 'Data table, row 4, licensed beds',
            'scope': 'site', 'period_start': '2023', 'period_end': '2023-12', 'measure': 'Licensed beds',
            'value': 120, 'unit': 'beds', 'notes': 'Published facility count for the exact licensed site.',
            'sha256': 'a' * 64, 'details': {'licensed_facility': 'PA1234'},
        }

    def write_rows(self, path, rows):
        path.write_text(''.join(json.dumps(row) + '\n' for row in rows), encoding='utf-8')

    def project(self, rows, operation='build'):
        self.write_rows(self.approved, rows)
        out = self.root / operation / evidence.TRACK
        count = evidence.project(self.approved, self.catalog, None, out, roster=self.roster)
        return out, count

    def records(self, out):
        return [json.loads(line) for line in (out / 'records.jsonl').read_text().splitlines()]

    def test_wave_preserves_scope_dates_or_missingness_and_replays_exactly(self):
        out, count = self.project([
            self.fact,
            {**self.fact, 'domain': 'finance', 'scope': 'organization', 'measure': 'Net income',
             'value': -12345, 'unit': 'USD', 'period_start': None, 'period_end': None},
            {**self.fact, 'domain': 'quality', 'scope': 'provider', 'measure': 'Readmission rate',
             'value': 2.34, 'unit': '%', 'period_start': '2023-02-14', 'period_end': '2023-02-14'},
            {**self.fact, 'domain': 'prices', 'site_id': 'nj:two', 'measure': 'Cash price', 'unit': 'USD',
             'source_url': self.source['evidence_urls'][1] + '#page=2', 'source_locator': 'Page 2, code 00101, outpatient'},
            {'decision': 'hold', 'decision_reason': 'Private reporting-scope question'},
            {'decision': 'excluded', 'decision_reason': 'Superseded publisher file'},
        ])
        self.assertEqual(count, 4)
        by_kind = {row['record_type']: row for row in self.records(out)}
        self.assertEqual(set(by_kind), set(evidence.RECORD_TYPES.values()))
        capacity = by_kind['hospital-capacity-evidence']
        finance = by_kind['hospital-finance-evidence']
        quality = by_kind['hospital-quality-evidence']
        prices = by_kind['hospital-price-evidence']
        self.assertEqual((capacity['period_start'], capacity['period_end'], capacity['county_fips']), ('2023', '2023-12', '42101'))
        self.assertEqual((finance['period_start'], finance['period_end'], finance['county_fips']), (None, None, None))
        self.assertEqual((quality['county_fips'], quality['fields']['reporting_scope']), (None, 'provider'))
        self.assertEqual((prices['subject_id'], prices['source_url']), ('nj:two', self.source['evidence_urls'][1] + '#page=2'))
        self.assertEqual(capacity['fields']['evidence_sha256'], self.fact['sha256'])
        inputs = (out / 'inputs.json').read_text()
        self.assertEqual(json.loads(inputs)['decisions'], {'approved': 4, 'excluded': 1, 'hold': 1})
        self.assertEqual(json.loads(inputs)['sources'][0]['reuse_basis'], self.source['reuse_basis'])
        self.assertNotIn('Private reporting-scope question', inputs)
        replay = self.root / 'replay' / evidence.TRACK
        self.assertEqual(evidence.project(None, None, out / 'inputs.json', replay, roster=self.roster), count)
        for file in out.iterdir():
            self.assertEqual(file.read_bytes(), (replay / file.name).read_bytes())

    def test_projection_loads_through_existing_local_wave_sql(self):
        out, _ = self.project([self.fact])
        sql_dir = self.root / 'sql'
        result = evidence.wave.stage(sql_dir, '2026-12-21', waves=out.parent)
        self.assertEqual(len(result), 1)
        source, info = next(iter(result.items()))
        self.assertEqual(source, 'hospital-evidence:hospital-evidence-verified-report')
        self.assertEqual(info['records'], 1)
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('PRAGMA foreign_keys=ON')
        db.executescript((evidence.ROOT / 'migrations-data/0003_reviewed_records.sql').read_text())
        db.executescript((sql_dir / info['sql']).read_text())
        rows = db.execute("SELECT track,subject_id,record_type,json_extract(fields,'$.value') FROM commons_records").fetchall()
        self.assertEqual(rows, [(evidence.TRACK, 'pa:one', 'hospital-capacity-evidence', 120)])
        self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
        policies, errors = evidence.refresh.load_policies(out.parent)
        self.assertEqual(errors, {})
        policy, _ = policies['hospital-evidence-verified-report']
        self.assertEqual((policy['mode'], policy['probes']), ('review', [self.source['url']]))

    def test_fails_before_writing_on_unapproved_or_invalid_evidence(self):
        for number, (patch, reason) in enumerate((
            ({'site_id': 'pa:unknown'}, 'unknown hospital site'),
            ({'domain': 'workforce'}, 'evidence domain'),
            ({'scope': 'system'}, 'reporting scope'),
            ({'source_url': 'https://example.org/unreviewed'}, 'exact publisher and artifact URL'),
            ({'source_url': self.fact['source_url'] + '?unreviewed=1'}, 'exact publisher and artifact URL'),
            ({'source_id': 'a-different-source'}, 'exact publisher and artifact URL'),
            ({'sha256': 'hash-not-bytes'}, 'artifact SHA-256'),
            ({'value': True}, 'numeric value'),
            ({'value': float('nan')}, 'numeric value'),
            ({'period_start': '2023-02-29'}, 'reporting period'),
            ({'period_start': '2024'}, 'reporting period'),
            ({'details': ['not an object']}, 'details must be an object'),
            ({'decision': 'hold'}, 'held or excluded row needs a reason'),
        )):
            with self.subTest(number=number):
                with self.assertRaisesRegex(ValueError, reason):
                    self.project([{**self.fact, **patch}], operation=str(number))
                self.assertFalse((self.root / str(number) / evidence.TRACK).exists())
        with self.assertRaisesRegex(ValueError, 'no approved facts'):
            self.project([{'decision': 'hold', 'decision_reason': 'Publisher identity unclear'}])

    def test_duplicate_and_conflicting_cross_links_fail_closed(self):
        provider = {**self.fact, 'scope': 'provider'}
        other_site = {**provider, 'site_id': 'nj:two'}
        out, _ = self.project([provider, other_site], operation='linked')
        rows = self.records(out)
        self.assertEqual(len({record['source_record_id'] for record in rows}), 1)
        self.assertEqual(len({record['id'] for record in rows}), 2)
        with self.assertRaisesRegex(ValueError, 'duplicate reviewed fact'):
            self.project([provider, provider], operation='duplicate')
        with self.assertRaisesRegex(ValueError, 'more than one reviewed site'):
            self.project([self.fact, {**self.fact, 'site_id': 'nj:two'}], operation='site-conflict')
        with self.assertRaisesRegex(ValueError, 'different values'):
            self.project([provider, {**other_site, 'value': 125}], operation='conflict')

    def test_frozen_replay_detects_roster_drift(self):
        out, _ = self.project([self.fact])
        self.write_rows(self.roster, [{'site_id': 'pa:one', 'county_fips': '42017'}])
        replay = self.root / 'replay' / evidence.TRACK
        with self.assertRaisesRegex(ValueError, 'hospital roster changed'):
            evidence.project(None, None, out / 'inputs.json', replay, roster=self.roster)
        self.assertFalse(replay.exists())

    def test_default_roster_covers_the_existing_nine_counties(self):
        sites = evidence.roster_counties(evidence.read_bytes(evidence.ROSTER))
        self.assertEqual(set(sites.values()), evidence.COUNTIES.keys())


if __name__ == '__main__':
    unittest.main()
