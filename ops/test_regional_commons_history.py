import copy
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path

import commons_history as loader

FIXTURE = loader.ROOT / 'test/fixtures/history/reviewed-events.fixture.jsonl'
MIGRATION = loader.ROOT / 'migrations-data/0008_institutional_history.sql'


def fixture_records():
    return [json.loads(line) for line in FIXTURE.read_text(encoding='utf-8').splitlines() if line.strip()]


def write(records, folder):
    path = Path(folder) / 'events.jsonl'
    path.write_text(''.join(json.dumps(r) + '\n' for r in records), encoding='utf-8')
    return path


class HistoryLoader(unittest.TestCase):
    def setUp(self):
        self.roster = loader.roster_sites(loader.MATRIX)

    def load(self, records):
        with tempfile.TemporaryDirectory() as folder:
            published, withheld = loader.read(write(records, folder), self.roster)
        sql, revision = loader.stage(published, loaded='2026-12-13T00:00:00Z')
        connection = sqlite3.connect(':memory:')
        connection.executescript(MIGRATION.read_text())
        connection.executescript(sql)
        return connection, sql, withheld, revision

    def invalid(self, change, message):
        records = fixture_records()
        change(records[0])
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(loader.InvalidRecord, message):
            loader.read(write(records, folder), self.roster)

    def test_publishes_only_reviewed_publish_records_and_reloads_atomically(self):
        connection, sql, withheld, _ = self.load(fixture_records())
        self.assertEqual(withheld, {'hold': 1, 'reject': 0})
        self.assertNotIn('HELD FIXTURE', sql)
        self.assertEqual([r[0] for r in connection.execute('SELECT id FROM history_events ORDER BY id')],
                         ['fixture:crozer-chester-closure-2025', 'fixture:inspira-woodbury-to-mullica-hill-2019'])
        # A second import of the same file leaves exactly one copy.
        connection.executescript(sql)
        self.assertEqual(connection.execute('SELECT COUNT(*) FROM history_stages').fetchone()[0], 11)
        self.assertEqual(connection.execute('SELECT event_count FROM history_meta').fetchone()[0], 2)

    def test_private_register_identifiers_and_reviewer_names_stay_out(self):
        _, sql, _, _ = self.load(fixture_records())
        for record in fixture_records():
            self.assertNotIn(record['register_event_id'], sql)
        self.assertNotIn('"by"', sql)
        self.assertNotIn('"decision"', sql)

    def test_stages_keep_distinct_dates_bounds_and_knowable_from(self):
        connection, *_ = self.load(fixture_records())
        rows = connection.execute("""SELECT stage, service, date_low, date_high, knowable_from, status FROM history_stages
            WHERE event_id='fixture:crozer-chester-closure-2025' ORDER BY position""").fetchall()
        self.assertEqual(rows, [
            ('announcement', 'all', '2025-04-21', '2025-04-21', '2025-04-21', 'confirmed'),
            ('service_change', 'emergency', '2025-04-30', '2025-04-30', '2025-07-30', 'confirmed'),
            ('last_patient', 'inpatient', '2025-05-02', '2025-05-02', '2025-07-04', 'confirmed'),
            ('provider_termination', 'all', '2025-06-21', '2025-06-21', None, 'reported'),
            ('property_sale', 'other', '2026-01-21', '2026-01-21', '2026-01-21', 'confirmed'),
        ])
        event = connection.execute("SELECT date_low, date_high, knowable_from, record FROM history_events WHERE id='fixture:crozer-chester-closure-2025'").fetchone()
        self.assertEqual(event[:3], ('2025-04-21', '2026-01-21', '2025-04-21'))
        record = json.loads(event[3])
        self.assertEqual(record['sites'][0]['site_id'], 'pa:037201')
        self.assertEqual(len(record['competing_evidence']), 2)

    def test_indexes_answer_site_county_service_and_research_queries(self):
        connection, *_ = self.load(fixture_records())
        self.assertEqual(connection.execute("SELECT role FROM history_event_sites WHERE site_id='nj:NJ310069'").fetchall(), [('receiving',)])
        self.assertEqual(connection.execute("SELECT event_id FROM history_event_counties WHERE county_fips='34015'").fetchall(),
                         [('fixture:inspira-woodbury-to-mullica-hill-2019',)])
        plan = ' '.join(r[3] for r in connection.execute("EXPLAIN QUERY PLAN SELECT event_id FROM history_stages WHERE service='emergency' AND date_low<='2025-05-01'"))
        self.assertIn('history_stages_service', plan)
        plan = ' '.join(r[3] for r in connection.execute("EXPLAIN QUERY PLAN SELECT event_id FROM history_event_sites WHERE site_id='pa:037201'"))
        self.assertIn('history_event_sites_site', plan)
        self.assertEqual(connection.execute("SELECT kind FROM history_research_links").fetchall(), [('site_relationship',)])

    def test_month_precision_widens_bounds(self):
        records = fixture_records()
        records[0]['stages'][0].update(date_start='2025-04', precision='month')
        connection, *_ = self.load(records)
        self.assertEqual(connection.execute("SELECT date_low, date_high FROM history_stages WHERE event_id=? AND position=0",
                                            (records[0]['event_id'],)).fetchone(), ('2025-04-01', '2025-04-30'))

    def test_rejects_records_outside_the_format(self):
        self.invalid(lambda r: r.update(category='merger'), 'category')
        self.invalid(lambda r: r.update(county_fips=['42003']), 'county_fips')
        self.invalid(lambda r: r.update(notes='private'), 'unexpected field')
        self.invalid(lambda r: r['stages'][0].update(stage='closure'), 'stage must be')
        self.invalid(lambda r: r['stages'][0].update(source_ids=['missing']), 'source_ids')
        self.invalid(lambda r: r['stages'][0].update(site_id='pa:999999'), "record's sites")
        self.invalid(lambda r: r['stages'][0].update(date_start='2025', precision='day'), 'coarser')
        self.invalid(lambda r: r['stages'][0].update(date_end='2025-04-01'), 'date_end')
        self.invalid(lambda r: r['stages'][0].update(knowable_from='2025-04'), 'knowable_from')
        self.invalid(lambda r: r['sources'][0].update(url='file:///private/register.sqlite'), 'https')
        self.invalid(lambda r: r['sites'][0].update(site_id='pa:000000'), 'roster')
        self.invalid(lambda r: r['sites'][0].update(role='original'), 'role')
        self.invalid(lambda r: r['related_research'][0].update(kind='study'), 'kind')
        self.invalid(lambda r: r['reviewed'].update(date='2026-12'), 'reviewed.date')
        self.invalid(lambda r: r.update(decision='maybe'), 'decision')

    def test_held_records_still_need_the_format_but_not_publishable_content(self):
        records = fixture_records()
        held = copy.deepcopy(records[2])
        held['stages'] = []
        with tempfile.TemporaryDirectory() as folder:
            published, withheld = loader.read(write([held], folder), self.roster)
        self.assertEqual((published, withheld), ([], {'hold': 1, 'reject': 0}))
        held['private_note'] = 'x'
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(loader.InvalidRecord, 'unexpected'):
            loader.read(write([held], folder), self.roster)

    def test_duplicate_event_ids_fail(self):
        records = fixture_records()
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(loader.InvalidRecord, 'duplicate'):
            loader.read(write([records[0], records[0]], folder), self.roster)

    def test_command_tolerates_a_missing_file_and_writes_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / 'history.sql'
            with redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(loader.main([str(out), '--input', str(Path(folder) / 'absent.jsonl')]), 0)
            self.assertFalse(out.exists())
            self.assertIn('nothing staged', stdout.getvalue())
            with redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(loader.main([str(out), '--input', str(FIXTURE)]), 0)
            receipt = json.loads(stdout.getvalue())
            self.assertEqual((receipt['published'], receipt['held']), (2, 1))
            self.assertTrue(out.read_text().startswith('DELETE FROM history_events;'))
            bad = write([{**fixture_records()[0], 'category': 'x'}], folder)
            with redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(loader.main([str(out), '--input', str(bad)]), 1)
            self.assertIn('category', stderr.getvalue())

    def test_default_input_is_the_reviewed_history_file(self):
        self.assertEqual(loader.INPUT.relative_to(loader.ROOT).as_posix(), 'scripts/regional-data/history/reviewed-events.jsonl')


if __name__ == '__main__':
    unittest.main()
