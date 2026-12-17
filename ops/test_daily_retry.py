import json
from pathlib import Path
from subprocess import CompletedProcess
import unittest
from unittest.mock import call, patch

from daily_d1 import D1, live_checks


OK = "HTTP/2 200\r\nx-directory-project-source: d1\r\n\r\n"
OVERLOAD = CompletedProcess([], 1, '{"error":{"notes":[{"text":"Private SQL [code: 7429]"}]}}', '')
ROOT = Path(__file__).resolve().parents[1]


class RetryTests(unittest.TestCase):
    def setUp(self):
        self.db = D1(ROOT)
        timer = patch('nightly_retry.time.sleep')
        self.sleep = timer.start()
        self.addCleanup(timer.stop)

    def test_overload_recovers_after_window_without_exposing_sql(self):
        success = CompletedProcess([], 0, '[{"success":true,"meta":{"rows_read":10},"results":[{"n":1}]}]', '')
        with patch('daily_d1.subprocess.run', side_effect=[OVERLOAD, OVERLOAD, success]):
            self.assertEqual(self.db.rows('SELECT 1', 'inbox schema'), [{'n': 1}])
        self.assertEqual(self.sleep.call_args_list, [call(15), call(45)])
        self.assertEqual(self.db.reads['inbox schema'], 10)
        self.assertEqual(len(self.db.read_events), 2)
        self.assertIn('7429', json.dumps(self.db.read_events))
        self.assertNotIn('Private', json.dumps(self.db.read_events))

    def test_exhaustion_and_nontransient_sql_errors(self):
        with patch('daily_d1.subprocess.run', return_value=OVERLOAD) as run:
            with self.assertRaisesRegex(RuntimeError, r'inbox schema: D1 code 7429 .*attempt 3'):
                self.db.rows('SELECT 1', 'inbox schema')
            self.assertEqual(run.call_count, 3)
        with patch('daily_d1.subprocess.run', return_value=CompletedProcess([], 1, '', 'private [code: 7500]')) as run:
            with self.assertRaisesRegex(RuntimeError, '7500'):
                self.db.rows('SELECT 1', 'release ids')
            run.assert_called_once()

    def test_authentication_is_rechecked_once_with_the_same_command(self):
        rejected = CompletedProcess([], 1, '', 'Authentication error [code: 10000]')
        with patch('daily_d1.subprocess.run', return_value=rejected) as run:
            with self.assertRaisesRegex(RuntimeError, '10000'):
                self.db.rows('SELECT 1', 'inbox schema')
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args_list[0], run.call_args_list[1])
            self.sleep.assert_called_once_with(45)

    def test_writes_never_retry(self):
        with patch('daily_d1.subprocess.run', return_value=OVERLOAD) as run:
            with self.assertRaises(RuntimeError):
                self.db.execute('--file', 'load.sql', 'directory load')
            with self.assertRaises(RuntimeError):
                self.db.rows('SELECT 1; DELETE FROM entries', 'multi statement')
            with self.assertRaises(RuntimeError):
                self.db.rows('UPDATE entries SET n=1', 'update')
            self.assertEqual(run.call_count, 3)
            self.sleep.assert_not_called()

    def test_county_failure_only_repeats_that_request(self):
        events = []
        unavailable = "HTTP/2 503\nRetry-After: 20\nSet-Cookie: private\n\n"
        with patch('daily_d1.command', side_effect=[OK, unavailable, OK, OK, OK]) as cmd:
            self.assertEqual(len(live_checks(ROOT, '123', events=events)), 4)
            self.assertEqual(cmd.call_args_list[1], cmd.call_args_list[2])
        self.sleep.assert_called_once_with(20)
        self.assertIn('philadelphia', events[0]['check'])
        self.assertIn('HTTP 503', events[0]['reason'])
        self.assertNotIn('private', json.dumps(events))

    def test_curl_connection_failure_and_detail_overload(self):
        records = {'study': {'NCT1': {'id': 'NCT1'}}}
        replies = [CompletedProcess([], 28, '', 'private timeout')]
        replies += [CompletedProcess([], 0, body, '') for body in
                    [OK] * 4 + ['HTTP/2 429\n\nprivate', 'HTTP/2 200\n\n{"study":{"id":"NCT1"}}']]
        with patch('daily_d1.subprocess.run', side_effect=replies):
            self.assertEqual(len(live_checks(ROOT, '123', records=records)), 5)
        self.assertEqual(self.sleep.call_args_list, [call(15), call(15)])

    def test_wrong_backend_permanent_errors_and_long_retry_after_stop(self):
        for header in (OK + 'HTTP/2 200\n\n', 'HTTP/2 403\n', 'HTTP/2 429\nRetry-After: 600\n'):
            with patch('daily_d1.command', return_value=header) as cmd:
                with self.assertRaisesRegex(RuntimeError, 'D1 header missing or invalid'):
                    live_checks(ROOT, '123')
                cmd.assert_called_once()
        self.sleep.assert_not_called()
