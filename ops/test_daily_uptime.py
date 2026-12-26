import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import directory_uptime as monitor


class UptimeTests(unittest.TestCase):
    def test_response_contract(self):
        heading = "What’s new".encode()
        for body, status, rc, expected in [
            (heading, b"200", 0, "up"),
            (heading, b"302", 0, "http"),
            (heading, b"503", 0, "http"),
            (heading, b"200", 28, "transport"),
            (b"Unexpected page", b"200", 0, "missing_heading"),
            (heading + b" DIRECTORY temporarily UNAVAILABLE", b"200", 0, "unavailable"),
        ]:
            with self.subTest(expected=expected), patch.object(monitor.subprocess, "run") as run:
                run.return_value = subprocess.CompletedProcess([], rc, body + b"\n" + status)
                self.assertEqual(monitor.probe(), expected)
                args = run.call_args.args[0]
                self.assertIn("Cache-Control: no-cache", args)
                self.assertEqual(args[-1], "https://thevalleydesk.org/discover/new")
                self.assertNotIn("--location", args)
        with patch.object(monitor.subprocess, "run", side_effect=subprocess.TimeoutExpired("curl", 18)):
            self.assertEqual(monitor.probe(), "transport")

    def test_retry_failure_recovery_and_status(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(monitor, "probe", side_effect=["http"] * 4 + ["up"]) as probe, \
                patch.object(monitor.time, "sleep") as sleep, \
                contextlib.redirect_stdout(io.StringIO()):
            path = Path(directory) / "latest.json"
            self.assertEqual(monitor.check(path, status_only=True), 2)
            self.assertEqual(monitor.check(path), 1)
            self.assertEqual(monitor.check(path, status_only=True), 1)
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(monitor.check(path), 0)
            self.assertEqual(monitor.check(path, status_only=True), 0)
            self.assertEqual(probe.call_count, 5)
            self.assertEqual(sleep.call_count, 3)
            self.assertEqual(json.loads(path.read_text())["attempts"], 2)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_missed_or_invalid_check_is_reported_before_recovery(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(monitor, "probe", return_value="up"), \
                patch.object(monitor.time, "time", return_value=2000), \
                contextlib.redirect_stdout(io.StringIO()) as journal:
            path = Path(directory) / "latest.json"
            valid = {"result": "up", "checked": 2000, "attempts": 1, "gap_before_check": False}
            malformed = [
                {"checked": 2000, "result": "up"},
                dict(valid, checked=1000), dict(valid, checked=2100),
                dict(valid, attempts=0), dict(valid, attempts=True),
                dict(valid, result="unknown"), dict(valid, gap_before_check="no"),
            ]
            for data in ["broken", "{}", *map(json.dumps, malformed)]:
                path.write_text(data)
                self.assertEqual(monitor.check(path, status_only=True), 2)
                self.assertEqual(monitor.check(path), 0)
                self.assertTrue(json.loads(path.read_text())["gap_before_check"])
            self.assertIn("<3>Directory monitor missed", journal.getvalue())
            self.assertEqual(monitor.check(path), 0)
            self.assertFalse(json.loads(path.read_text())["gap_before_check"])
