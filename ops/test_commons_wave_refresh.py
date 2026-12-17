import fcntl
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from commons_wave_refresh import ARCHIVE_AVAILABILITY, load_policies, refresh
from regional_data_freshness import PublisherChallenge


class WaveRefreshTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(dir=Path(__file__).resolve().parent.parent)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.waves = self.root / 'waves'
        self.state = self.root / 'state' / 'waves.json'
        self.receipt = self.root / 'run' / 'waves-receipt.json'
        self.probed = []
        self.collected = []

    def row(self, source, *, mode='monitor', days=7, urls=None):
        row = {'source_id': source, 'mode': mode, 'interval_days': days,
               'probes': urls or ['https://publisher.example/' + source]}
        if mode == 'auto':
            row['collector'] = 'collect.py'
        return row

    def manifest(self, rows, name='track'):
        track = self.waves / name
        track.mkdir(parents=True, exist_ok=True)
        (track / 'refresh.json').write_text(json.dumps(rows))
        (track / 'collect.py').write_text('# Stub for policy validation.\n')
        return track

    def version(self, url):
        self.probed.append(url)
        return 'publisher version one'

    def collect(self, policy, track):
        self.collected.append((policy['source_id'], track))
        return True

    def check(self, today='2026-12-02', **kwargs):
        kwargs.setdefault('probe', self.version)
        return refresh(self.waves, self.state, self.receipt, today=today, **kwargs)

    def test_monitor_is_pinned_and_due_on_policy_interval(self):
        self.manifest([self.row('pinned')])
        first = self.check(collect=self.collect)
        self.assertEqual(first['sources']['pinned']['status'], 'baseline')
        self.assertEqual(json.loads(self.receipt.read_text()), first)
        self.assertEqual(self.check('2026-12-08')['sources']['pinned']['status'], 'not_due')
        self.assertEqual(len(self.probed), 1)
        due = self.check('2026-12-09', probe=lambda url: 'publisher version two',
                         collect=self.collect, auto_source_ids=['pinned'])
        self.assertEqual(due['sources']['pinned']['status'], 'changed')
        self.assertEqual(self.collected, [])
        self.assertNotIn('publisher version', self.state.read_text())

    def test_review_change_remains_pending_without_collecting(self):
        self.manifest([self.row('restricted', mode='review', days=1)])
        self.check()
        changed = self.check('2026-12-03', probe=lambda url: 'two', collect=self.collect)
        self.assertEqual(changed['sources']['restricted']['status'], 'review_needed')
        self.assertTrue(self.check('2026-12-03')['sources']['restricted']['review_pending'])
        later = self.check('2026-12-04', probe=lambda url: 'two', collect=self.collect)
        self.assertEqual(later['sources']['restricted']['status'], 'review_needed')
        self.assertFalse(later['sources']['restricted']['changed'])
        self.assertEqual(self.collected, [])
        self.manifest([self.row('restricted')])
        reclassified = self.check('2026-12-04', probe=lambda url: 'two')['sources']['restricted']
        self.assertEqual(reclassified['status'], 'current')
        self.assertNotIn('review_pending', reclassified)

    def test_auto_runs_initially_after_monitor_and_on_revision_change(self):
        track = self.manifest([self.row('auto', mode='auto', days=1)])
        self.check()
        self.assertEqual(self.check(collect=self.collect, auto_source_ids=())['attempted'], 0)
        initial = self.check(collect=self.collect, auto_source_ids=['auto'])
        self.assertEqual(initial['sources']['auto']['status'], 'collected')
        self.assertEqual(self.collected, [('auto', track)])
        scheduled = self.check('2026-12-03', collect=self.collect)
        self.assertEqual(scheduled['sources']['auto']['status'], 'collected')
        self.assertEqual(self.collected, [('auto', track), ('auto', track)])
        # Observing a new revision without publication does not advance its collection baseline.
        self.check('2026-12-04', probe=lambda url: 'two')
        changed = self.check('2026-12-04', probe=lambda url: 'two', collect=self.collect)
        self.assertEqual(changed['sources']['auto']['status'], 'collected')
        self.assertEqual(self.collected, [('auto', track), ('auto', track), ('auto', track)])

    def test_unversioned_auto_sources_collect_at_their_interval(self):
        self.manifest([self.row('auto', mode='auto', days=2)])
        missing = lambda url: None
        self.assertEqual(self.check(probe=missing)['sources']['auto']['status'], 'no_revision_signal')
        self.assertEqual(self.check(probe=missing, collect=self.collect)['sources']['auto']['status'], 'collected')
        self.assertEqual(self.check('2026-12-03', probe=missing, collect=self.collect)['attempted'], 0)
        self.assertEqual(self.check('2026-12-04', probe=missing, collect=self.collect)['sources']['auto']['status'],
                         'collected')
        self.assertEqual(len(self.collected), 2)

    def test_probe_failure_does_not_advance_baseline_and_isolated_from_other_sources(self):
        self.manifest([self.row('broken', days=7), self.row('other', days=7)])
        self.check()

        def partly_down(url):
            if url.endswith('broken'):
                raise ValueError('exception contents are private')
            return 'publisher version two'

        failed = self.check('2026-12-09', probe=partly_down)
        self.assertEqual(failed['sources']['broken']['phase'], 'probe')
        self.assertEqual(failed['sources']['broken']['next_due'], '2026-12-09')
        self.assertEqual(failed['sources']['other']['status'], 'changed')
        self.assertNotIn('exception contents', self.receipt.read_text())
        state = json.loads(self.state.read_text())
        self.assertEqual(state['sources']['broken']['checked_on'], '2026-12-02')
        recovered = self.check('2026-12-09', probe=lambda url: 'publisher version two')
        self.assertEqual(recovered['sources']['broken']['status'], 'changed')
        self.assertEqual(recovered['sources']['other']['status'], 'not_due')

    def test_failed_or_deferred_forced_collection_remains_pending(self):
        self.manifest([self.row('auto', mode='auto')])
        self.check(collect=self.collect)

        def fail(policy, track):
            raise RuntimeError('refresh failed')

        failing = self.check(force=True, collect=fail)['sources']['auto']
        self.assertEqual((failing['status'], failing['phase']), ('failed', 'collect'))
        self.check()  # A monitor-only run can recover the probe, but preserves collection pending.
        incomplete = self.check(collect=lambda policy, track: False)['sources']['auto']
        self.assertEqual(incomplete['status'], 'collection_pending')
        self.assertEqual(self.check(collect=self.collect)['sources']['auto']['status'], 'collected')

    def test_probe_budget_rotates_due_sources_even_when_the_first_fails(self):
        self.manifest([self.row('bad'), self.row('next')])

        def probe(url):
            if url.endswith('bad'):
                raise TimeoutError
            return 'ok'

        first = self.check(probe=probe, max_probes=1)
        self.assertEqual(first['attempted'], 1)
        self.assertEqual(first['probe_count'], 1)
        self.assertEqual(first['sources']['next']['status'], 'deferred')
        second = self.check(probe=probe, max_probes=1)
        self.assertEqual(second['probe_count'], 1)
        self.assertEqual(second['sources']['next']['status'], 'baseline')
        self.assertEqual(second['sources']['bad']['status'], 'deferred')

    def test_invalid_manifests_and_duplicate_sources_are_isolated(self):
        self.manifest([self.row('shared'), self.row('valid')], name='first')
        self.manifest([self.row('shared'),
                       self.row('bad-url', urls=['https://host.example@evil.example/path']),
                       {**self.row('bad-collector', mode='auto'), 'collector': '../first/collect.py'},
                       {**self.row('disabled'), 'collector': 'collect.py'}], name='second')
        bad = self.manifest([], name='third')
        (bad / 'refresh.json').write_text('{')
        policies, errors = load_policies(self.waves)
        self.assertEqual(set(policies), {'valid'})
        self.assertEqual(len(errors), 5)
        checked = self.check(collect=self.collect)
        self.assertEqual(set(checked['sources']), {'valid'})
        self.assertEqual(checked['invalid_policies'], errors)
        self.assertEqual(self.collected, [])

    def test_blocked_index_does_not_mask_changed_document(self):
        self.manifest([self.row('publisher', mode='review', urls=['https://example.org/index', 'https://example.org/doc'])])
        def probe(url):
            if url.endswith('index'):
                raise ValueError('HTTP failure')
            return version
        for day, version in [('02', 'A'), ('03', 'B')]:
            result = self.check('2026-12-' + day, probe=probe, nightly=True)
            self.assertEqual(result['probe_count'], 2)
            self.assertEqual(result['sources']['publisher']['failed_probes'], [1])
        self.assertTrue(result['sources']['publisher']['review_pending'])
        self.assertNotIn('checked_on', json.loads(self.state.read_text())['sources']['publisher'])

    def test_capture_change_flags_review_without_advancing_blocked_primary(self):
        urls = ['https://example.org/prices', ARCHIVE_AVAILABILITY + 'url=example']
        self.manifest([self.row('hospital', days=30, mode='review', urls=urls)])

        def read(url):
            if url == urls[0]:
                raise PublisherChallenge(403)
            return stamp

        stamp = '2024-08-19T19:52:04Z'
        first = self.check('2026-12-02', nightly=True, probe=read)['sources']['hospital']
        self.assertEqual(first['reason'], 'browser challenge')
        self.assertEqual(first['successful_probes'], [2])
        self.assertEqual(first['next_due'], '2026-12-09')
        waiting = self.check('2026-12-03', nightly=True)
        self.assertEqual(waiting['probe_count'], 0)
        self.assertEqual(waiting['sources']['hospital']['challenge_probes'], [1])
        stamp = '2026-10-12T19:52:04Z'
        later = self.check('2026-12-09', nightly=True, probe=read)['sources']['hospital']
        self.assertTrue(later['review_pending'])
        entry = json.loads(self.state.read_text())['sources']['hospital']
        self.assertEqual(entry['archive_capture_utc'], stamp)
        self.assertNotIn('checked_on', entry)
        recovered = self.check('2026-12-16', nightly=True, probe=lambda url: stamp)['sources']['hospital']
        self.assertNotIn('challenge_probes', recovered)
        self.assertTrue(recovered['review_pending'])

    def test_nightly_backoff_does_not_advance_baseline_or_hide_recovery(self):
        self.manifest([self.row('bad', days=30)])
        def fail(url):
            raise ValueError('unsafe redirect')
        for day, next_day in [('02', '03'), ('03', '05'), ('05', '09'), ('09', '16')]:
            result = self.check('2026-12-' + day, probe=fail, nightly=True)['sources']['bad']
            self.assertEqual(result['next_due'], '2026-12-' + next_day)
            self.assertEqual(result['reason'], 'unsafe redirect')
            self.assertNotIn('checked_on', json.loads(self.state.read_text())['sources']['bad'])
            self.assertEqual(self.check('2026-12-' + day, nightly=True)['probe_count'], 0)
        self.assertEqual(self.check('2026-12-16', nightly=True)['sources']['bad']['status'], 'baseline')
        self.assertNotIn('retry_on', json.loads(self.state.read_text())['sources']['bad'])

    def test_malformed_state_fails_closed_and_overlapping_runner_is_locked(self):
        self.manifest([self.row('auto', mode='auto')])
        self.state.parent.mkdir()
        self.state.write_text('{')
        with self.assertRaises(ValueError):
            self.check(collect=self.collect)
        self.assertEqual(self.state.read_text(), '{')
        self.assertEqual(self.probed + self.collected, [])
        self.state.unlink()
        with self.state.with_name(self.state.name + '.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.check(collect=self.collect)
        self.assertFalse(self.receipt.exists())


if __name__ == '__main__':
    unittest.main()
