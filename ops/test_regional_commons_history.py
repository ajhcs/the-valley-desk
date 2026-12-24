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

    def test_each_publisher_is_loaded_under_one_name(self):
        table = json.loads(loader.PUBLISHERS.read_text(encoding='utf-8'))
        names = loader.publisher_names()
        # Every spelling maps to one name, and each name has exactly one kind.
        kinds = {}
        for row in table['publishers'].values():
            self.assertEqual(kinds.setdefault(row['name'], row['kind']), row['kind'], row['name'])
            self.assertIn(row['kind'], table['kinds'])
        self.assertEqual(len(names), 88)
        self.assertEqual(len(set(names.values())), len(kinds))
        for name in ('6abc / WPVI-TV', '6abc Philadelphia (WPVI)', 'WPVI-TV 6abc'):
            self.assertEqual(names[name], 'WPVI-TV (6abc)')
        self.assertEqual({names[n] for n in ('CBS News Philadelphia', 'CBS Philadelphia', 'CBS Philadelphia (KYW-TV)')}, {'CBS Philadelphia (KYW-TV)'})
        connection, *_ = self.load(fixture_records())
        for (publisher,) in connection.execute('SELECT DISTINCT publisher FROM history_sources'):
            self.assertEqual(names.get(publisher, publisher), publisher)

    def test_private_review_fields_are_refused_and_never_staged(self):
        # The register identifier, the decision's reasoning and the reviewer's name and method are kept privately
        # outside the repository; a record that still carries any of them is refused.
        self.invalid(lambda r: r.update(register_event_id='history-ed-event:example-closure-2025'), 'unexpected field')
        self.invalid(lambda r: r.update(decision_reason='Sources agree.'), 'unexpected field')
        self.invalid(lambda r: r['reviewed'].update(by='claude'), 'unexpected field')
        self.invalid(lambda r: r['reviewed'].update(method='Read the sources.'), 'unexpected field')
        for record in fixture_records():
            self.assertEqual(set(record['reviewed']), {'date'})
            self.assertFalse({'register_event_id', 'decision_reason'} & set(record))
        _, sql, _, _ = self.load(fixture_records())
        for word in ('"by"', '"decision"', 'decision_reason', '"method"', 'register_event_id'):
            self.assertNotIn(word, sql)

    def test_public_text_cannot_name_the_register_or_the_review(self):
        def note(text):
            return lambda r: r['stages'][0].update(note=text)
        self.invalid(note('The register tracks it as history-ed-event:example-opening-2025.'), 'register identifier')
        self.invalid(note('Also filed as history-ed-event:example-closure-2025.'), 'register identifier')
        self.invalid(lambda r: r['competing_evidence'][0].update(claim="The register's date is May 1."), 'private review')
        self.invalid(note('Dates from pos.py.'), 'private review')
        self.invalid(note('No source I read gives the day.'), 'private review')
        self.invalid(note('No source read gives the day.'), 'private review')
        self.invalid(lambda r: r['sources'][0].update(locator='Page 2 (archived copy; live site returns 403)'), 'private review')

    def test_held_records_are_public_text_too(self):
        records = fixture_records()
        records[2]['summary'] = 'Held until history-ed-event:example-held-2024 is resolved.'
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(loader.InvalidRecord, 'register identifier'):
            loader.read(write(records, folder), self.roster)
        records[2]['summary'] = 'The reviewer could not read the notice.'
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(loader.InvalidRecord, 'private review'):
            loader.read(write(records, folder), self.roster)

    def test_evidence_published_inside_a_point_stage_window_needs_a_stated_occurrence(self):
        """A month-dated stage whose evidence appeared mid-month may rest on a plan: a person must state what it reports."""
        def mid_month(statement):
            def change(r):
                # Stage 0 (announcement, April 21, public April 21) widened to April: its evidence is now mid-window.
                r['stages'][0].update(date_start='2025-04-01', date_end='2025-04-30', precision='month',
                                      evidence_reports_occurrence=statement)
            return change
        self.invalid(mid_month(None), 'evidence_reports_occurrence')
        self.invalid(mid_month('  '), 'evidence_reports_occurrence')
        records = fixture_records()
        mid_month('The April 21 declaration reports the closure plan as already announced.')(records[0])
        connection, *_ = self.load(records)
        record = json.loads(connection.execute('SELECT record FROM history_events WHERE id=?', (records[0]['event_id'],)).fetchone()[0])
        self.assertTrue(record['stages'][0]['evidence_reports_occurrence'].startswith('The April 21 declaration'))
        # Not allowed where evidence came out on or after the last possible day.
        self.invalid(lambda r: r['stages'][0].update(evidence_reports_occurrence='Reported as done.'), 'only for a point stage')
        # An interval was under way from its first day, so it needs no statement.
        records = fixture_records()
        records[0]['stages'][2].update(date_kind='interval', date_end='2025-05-03')
        self.load(records)

    def test_stages_keep_distinct_dates_bounds_and_knowable_from(self):
        connection, *_ = self.load(fixture_records())
        rows = connection.execute("""SELECT stage, service, date_low, date_high, knowable_from, status FROM history_stages
            WHERE event_id='fixture:crozer-chester-closure-2025' ORDER BY position""").fetchall()
        self.assertEqual(rows, [
            ('announcement', 'all', '2025-04-21', '2025-04-21', '2025-04-21', 'confirmed'),
            ('service_change', 'emergency', '2025-04-30', '2025-04-30', '2025-07-30', 'confirmed'),
            ('last_patient', 'inpatient', '2025-05-02', '2025-05-02', '2025-07-04', 'confirmed'),
            ('provider_termination', 'all', '2025-06-21', '2025-06-21', None, 'reported'),
            ('property_sale', 'other', '2026-01-21', '2026-01-21', None, 'confirmed'),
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

    def test_plans_stay_apart_from_evidence_that_a_stage_happened(self):
        connection, sql, *_ = self.load(fixture_records())
        row = connection.execute("""SELECT date_kind, date_low, began_by, knowable_from, planned_low, planned_high, planned_knowable_from
            FROM history_stages WHERE event_id='fixture:inspira-woodbury-to-mullica-hill-2019' AND stage='service_change' AND service='inpatient'""").fetchone()
        # A November projection of December 8; the move happened, and was reported, on December 15. The plan's
        # source is dated only to November 2019, so it was certainly public by November 30.
        self.assertEqual(row, ('point', '2019-12-15', '2019-12-15', '2019-12-15', '2019-12-08', '2019-12-08', '2019-11-30'))
        record = json.loads(connection.execute("SELECT record FROM history_events WHERE id='fixture:inspira-woodbury-to-mullica-hill-2019'").fetchone()[0])
        self.assertEqual(record['stages'][1]['planned']['source_ids'], ['inspira-plan'])
        self.assertEqual(record['stages'][1]['source_ids'], ['inspira-opening'])
        # A source published before the stage could have happened can only be a plan.
        def plan_as_evidence(r):
            r['sources'][0]['published'] = '2025-04-20'
        self.invalid(plan_as_evidence, 'can only support a plan')
        self.invalid(lambda r: r['stages'][1].update(knowable_from='2025-04-21'), 'earliest publication date')
        self.invalid(lambda r: r['stages'][1].update(planned={'date_start': '2025-04-30', 'date_end': None, 'precision': 'day',
            'knowable_from': '2025-04-25', 'source_ids': ['delco-april25'], 'note': None, 'extra': 1}), 'unexpected')
        self.invalid(lambda r: r['stages'][1].update(planned={'date_start': '2025-04-30', 'date_end': None, 'precision': 'day',
            'knowable_from': '2025-04-24', 'source_ids': ['delco-april25'], 'note': None}), 'earliest publication date')
        self.invalid(lambda r: r['stages'][0].update(planned={'date_start': '2025-04-21', 'date_end': None, 'precision': 'day',
            'knowable_from': '2025-07-30', 'source_ids': ['pema-20250730'], 'note': None}), 'not a plan')
        self.invalid(lambda r: r['stages'][0].update(date_kind='range'), 'date_kind')
        self.invalid(lambda r: r['stages'][0].update(date_kind='interval'), 'interval needs exact')
        self.invalid(lambda r: r['stages'][0].update(date_kind='interval', date_start='2025-04', precision='month', date_end='2025-05'), 'interval needs exact')

    def test_a_point_had_certainly_happened_only_by_the_end_of_its_dates_and_an_interval_by_its_first_day(self):
        records = fixture_records()
        # Widened to April, the stage's April 21 evidence is mid-window, so it needs a stated occurrence.
        records[0]['stages'][0].update(date_start='2025-04', precision='month', evidence_reports_occurrence='Announced April 21.')
        records[0]['stages'][2].update(date_kind='interval', date_end='2025-05-03')
        connection, *_ = self.load(records)
        rows = connection.execute("SELECT date_kind, date_low, date_high, began_by FROM history_stages WHERE event_id=? AND position IN (0, 2) ORDER BY position",
                                  (records[0]['event_id'],)).fetchall()
        self.assertEqual(rows, [('point', '2025-04-01', '2025-04-30', '2025-04-30'), ('interval', '2025-05-02', '2025-05-03', '2025-05-02')])

    def test_month_precision_widens_bounds(self):
        records = fixture_records()
        # Widened to April, the stage's April 21 evidence is mid-window, so it needs a stated occurrence.
        records[0]['stages'][0].update(date_start='2025-04', precision='month', evidence_reports_occurrence='Announced April 21.')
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
        self.invalid(lambda r: r['stages'][0].pop('planned'), 'missing')
        # change is a code; pages build the readable title from it and the sites.
        self.invalid(lambda r: r.update(change='Crozer-Chester closes'), 'lowercase code')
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

    def test_command_fails_closed_on_a_missing_or_empty_input(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / 'history.sql'
            for path in (Path(folder) / 'absent.jsonl', write([], folder)):
                with redirect_stderr(io.StringIO()) as stderr:
                    self.assertEqual(loader.main([str(out), '--input', str(path)]), 1)
                self.assertFalse(out.exists())
                self.assertIn('No SQL staged', stderr.getvalue())
            with redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(loader.main([str(out), '--input', str(FIXTURE)]), 0)
            receipt = json.loads(stdout.getvalue())
            self.assertEqual((receipt['published'], receipt['held']), (2, 1))
            self.assertTrue(out.read_text().startswith('DELETE FROM history_events;'))
            bad = write([{**fixture_records()[0], 'category': 'x'}], folder)
            with redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(loader.main([str(out), '--input', str(bad)]), 1)
            self.assertIn('category', stderr.getvalue())

    def test_no_implicit_source_for_a_release(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / 'history.sql'
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                loader.main([str(out)])
            self.assertEqual(error.exception.code, 2)
            self.assertFalse(out.exists())

    def test_all_held_is_a_valid_explicit_withdrawal(self):
        db, _, withheld, _ = self.load([fixture_records()[2]])
        self.assertEqual(withheld['hold'], 1)
        self.assertEqual(db.execute('SELECT count(*) FROM history_events').fetchone()[0], 0)
        db.close()


if __name__ == '__main__':
    unittest.main()
