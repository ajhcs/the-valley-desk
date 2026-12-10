from contextlib import redirect_stderr, redirect_stdout
from fcntl import LOCK_EX, LOCK_NB, flock
import gzip
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import payer_file_evidence
from payer_file_evidence import disposition, horizon_targets, scan_gzip


HOST = "https://horizonblue.sapphiremrfhub.com"
CURRENT = HOST + "/mrfs/202612/2026-11-02_OMNIA_OMT1_in-network-rates.json.gz"
SECOND = HOST + "/mrfs/202612/2026-11-02_OMNIA_OMT2_in-network-rates.json.gz"
RETAINED = "https://archive.example.org/2026-11-02_Highmark_synthetic.json.gz"


class FileEvidenceTests(unittest.TestCase):
    def test_horizon_targets_use_exact_origin_date_and_rate_file(self):
        old = CURRENT.replace("2026-11-02", "2026-10-02")
        non_payload = CURRENT.replace(".json.gz", ".txt")
        links = [CURRENT, CURRENT, old, HOST, non_payload, CURRENT + "?sig=synthetic",
                 CURRENT.replace("https:", "http:"), CURRENT.replace("https://", "https://other.example@"),
                 CURRENT.replace("hub.com", "hub.com.example")]
        source = {"reporting_structure": [{"in_network_files": [{"location": url} for url in links]}]}
        self.assertEqual(horizon_targets(source), [CURRENT])

    def test_horizon_rejects_multiple_labels_and_incomplete_provider_section(self):
        complete = {"provider_references_complete": True, "network_labels": {"One": "/a"}}
        self.assertIsNone(disposition("horizon", complete))
        multiple = {**complete, "network_labels": {"One": "/a", "Two": "/b"}}
        self.assertEqual(disposition("horizon", multiple), "multiple_network_labels")
        self.assertIsNone(disposition("highmark", multiple))
        self.assertEqual(disposition("horizon", {**complete, "network_labels": {}}), "missing_network_label")
        self.assertEqual(disposition("horizon", {**complete, "provider_references_complete": False}),
                         "provider_section_incomplete")

    def test_full_digest_requires_verified_eof(self):
        document = b'{"provider_references": [], "in_network": []}'
        compressed = gzip.compress(document, mtime=0)

        def complete(stream):
            self.assertEqual(stream.read(), document)
            return {"read_complete": True}

        full = scan_gzip(BytesIO(compressed), complete, expected_size=len(compressed))
        self.assertEqual(full["compressed_sha256"], sha256(compressed).hexdigest())
        self.assertNotIn("compressed_prefix_sha256", full)
        incomplete = scan_gzip(BytesIO(compressed), lambda stream: {"read_complete": False},
                               expected_size=len(compressed))
        self.assertNotIn("compressed_sha256", incomplete)
        self.assertIn("compressed_prefix_sha256", incomplete)
        with self.assertRaises(ValueError):
            scan_gzip(BytesIO(compressed), complete, expected_size=len(compressed) + 1)


class AcquisitionScopeTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(dir=payer_file_evidence.REPO)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.output = self.root / "output"
        self.roster_a = self.create_roster("roster_a")
        self.roster_b = self.create_roster("roster_b")
        self.cohort = dict.fromkeys((CURRENT, SECOND))
        self.provider_document = json.dumps({
            "provider_references": [{"provider_group_id": 1, "network_name": ["Synthetic PPO"],
                                     "provider_groups": []}],
        }).encode()
        self.complete_document = self.provider_document[:-1] + b',"in_network":[]}'
        self.payload = self.complete_document
        mocks = (
            patch.object(payer_file_evidence, "REPO", self.root / "simulated-checkout"),
            patch.object(payer_file_evidence, "source_files", return_value=self.cohort),
        )
        for mock in mocks:
            mock.start()
            self.addCleanup(mock.stop)
        self.fetch = patch.object(payer_file_evidence, "horizon_file", side_effect=self.fetch_synthetic)
        self.acquire = self.fetch.start()
        self.addCleanup(self.fetch.stop)

    def create_roster(self, name):
        directory = self.root / name
        directory.mkdir()
        (directory / "sites.jsonl").write_text(json.dumps({"site_id": name}) + "\n", encoding="utf-8")
        identities = [{"site_id": name, "namespace": "ein", "identifier": "000000001"},
                      {"site_id": name, "namespace": "npi", "identifier": "0000000001"}]
        (directory / "identities.jsonl").write_text(
            "".join(json.dumps(identity) + "\n" for identity in identities), encoding="utf-8",
        )
        return directory

    def fetch_synthetic(self, url, reader, *, timeout):
        source = BytesIO(gzip.compress(self.payload, mtime=0))
        return {**scan_gzip(source, reader), "acquisition_url": url}

    def run_scan(self, url, roster, *options, payer="horizon"):
        args = ["payer_file_evidence.py", "--pilot", str(self.root), "--roster", str(roster),
                "--output", str(self.output), "--payer", payer, "--url", url, *options]
        with patch.object(sys, "argv", args), redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            return payer_file_evidence.main()

    def published(self):
        lines = (self.output / "file-evidence.jsonl").read_text().splitlines()
        rows = {row["source_url"]: row for row in map(json.loads, lines)}
        counts = json.loads((self.output / "acquisition-counts.json").read_text())
        self.assertEqual(len(rows), len(lines))
        self.assertEqual(counts["input"], counts["accepted"] + sum(counts["set_aside"].values()))
        self.assertEqual(len(rows), counts["input"] - counts["set_aside"].get("not_attempted", 0))
        self.assertEqual(counts["accepted"], sum(row["acquisition_status"] == "accepted" for row in rows.values()))
        return rows

    def test_disjoint_selection_rejects_mixed_roster_scope_before_reading(self):
        self.assertEqual(self.run_scan(CURRENT, self.roster_a), 0)
        before = self.published()
        settings = before[CURRENT]["request_settings"]
        self.assertEqual(settings["roster_sites_sha256"],
                         sha256((self.roster_a / "sites.jsonl").read_bytes()).hexdigest())
        self.assertEqual(settings["roster_identifiers_sha256"],
                         sha256((self.roster_a / "identities.jsonl").read_bytes()).hexdigest())
        with self.assertRaises(SystemExit) as raised:
            self.run_scan(SECOND, self.roster_b)
        self.assertEqual(raised.exception.code, 2)
        self.acquire.assert_called_once()
        self.assertEqual(self.published(), before)

    def test_saved_url_outside_current_cohort_stops_before_reading(self):
        self.assertEqual(self.run_scan(CURRENT, self.roster_a), 0)
        before = self.published()
        del self.cohort[CURRENT]
        with self.assertRaises(SystemExit) as raised:
            self.run_scan(SECOND, self.roster_a)
        self.assertEqual(raised.exception.code, 2)
        self.acquire.assert_called_once()
        self.assertEqual(self.published(), before)

    def test_saved_acquisition_url_mismatch_stops_disjoint_resume(self):
        self.assertEqual(self.run_scan(CURRENT, self.roster_a), 0)
        before = self.published()
        self.assertEqual(before[CURRENT]["acquisition_url"], CURRENT)
        current = self.output / "by-file"
        path = payer_file_evidence.receipt_path(current, CURRENT)
        inconsistent = json.dumps({**before[CURRENT], "acquisition_url": SECOND})
        path.write_text(inconsistent, encoding="utf-8")
        report_paths = [self.output / name for name in ("file-evidence.jsonl", "acquisition-counts.json")]
        reports = [report.read_bytes() for report in report_paths]

        with self.assertRaises(SystemExit) as raised:
            self.run_scan(SECOND, self.roster_a)
        self.assertEqual(raised.exception.code, 2)
        self.acquire.assert_called_once()
        self.assertEqual(sorted(current.glob("*.json")), [path])
        self.assertEqual(path.read_text(encoding="utf-8"), inconsistent)
        self.assertEqual([report.read_bytes() for report in report_paths], reports)

    def test_saved_highmark_receipt_requires_retained_checksums(self):
        raw = self.root / "raw"
        raw.mkdir()
        name = "retained.json.gz"
        compressed = gzip.compress(self.complete_document, mtime=0)
        (raw / name).write_bytes(compressed)
        retained = {"file": name, "compressed_sha256": sha256(compressed).hexdigest(),
                    "json_sha256": sha256(self.complete_document).hexdigest()}
        self.cohort.clear()
        for digest in ("compressed_sha256", "json_sha256"):
            with self.subTest(digest=digest), patch.object(
                payer_file_evidence, "highmark_file", wraps=payer_file_evidence.highmark_file,
            ) as acquire:
                self.cohort[RETAINED] = dict(retained)
                self.output = self.root / digest
                self.assertEqual(self.run_scan(RETAINED, self.roster_a, payer="highmark"), 0)
                before = self.published()
                self.cohort[RETAINED][digest] = "f" * 64
                with self.assertRaises(SystemExit) as raised:
                    self.run_scan(RETAINED, self.roster_a, payer="highmark")
                self.assertEqual(raised.exception.code, 2)
                acquire.assert_called_once()
                self.assertEqual(self.published(), before)

    def test_incomplete_full_scan_is_set_aside_and_retryable(self):
        self.payload = self.provider_document[:-1] + b',"in_network":['
        self.assertEqual(self.run_scan(CURRENT, self.roster_a, "--institutional", "full"), 1)
        incomplete = self.published()[CURRENT]
        self.assertEqual(incomplete["acquisition_status"], "set_aside")
        self.assertTrue(incomplete["provider_references_complete"])
        self.assertFalse(incomplete["read_complete"])
        self.assertEqual(incomplete["stop_reason"], "malformed_json")
        reason = incomplete["set_aside_reason"]
        self.assertTrue(reason)

        self.payload = self.complete_document
        self.assertEqual(self.run_scan(CURRENT, self.roster_a, "--institutional", "full", "--retry-set-aside"), 0)
        result = self.published()[CURRENT]
        self.assertEqual(result["acquisition_status"], "accepted")
        self.assertTrue(result["read_complete"])
        self.assertTrue(result["institutional_section_complete"])
        self.assertEqual(result["prior_set_aside_reasons"], [reason])
        self.assertEqual(self.acquire.call_count, 2)

    def test_full_scan_requires_institutional_traversal_at_eof(self):
        self.payload = self.provider_document
        self.assertEqual(self.run_scan(CURRENT, self.roster_a, "--institutional", "full"), 1)
        incomplete = self.published()[CURRENT]
        self.assertEqual(incomplete["acquisition_status"], "set_aside")
        self.assertTrue(incomplete["provider_references_complete"])
        self.assertTrue(incomplete["read_complete"])
        self.assertFalse(incomplete["institutional_section_complete"])

    def test_cached_incomplete_full_receipt_is_rejected_before_reuse(self):
        self.assertEqual(self.run_scan(CURRENT, self.roster_a, "--institutional", "full"), 0)
        before = self.published()
        previous = {**before[CURRENT], "read_complete": False, "institutional_section_complete": False,
                    "stop_reason": "stream_error"}
        path = payer_file_evidence.receipt_path(self.output / "by-file", CURRENT)
        path.write_text(json.dumps(previous), encoding="utf-8")
        with self.assertRaises(SystemExit) as raised:
            self.run_scan(CURRENT, self.roster_a, "--institutional", "full")
        self.assertEqual(raised.exception.code, 2)
        self.acquire.assert_called_once()
        self.assertEqual(self.published(), before)

    def test_output_scope_lock_held_through_fetch_and_publication(self):
        def while_locked(operation):
            def wrapped(*args, **kwargs):
                with (self.output / ".acquisition.lock").open("a+b") as competitor:
                    with self.assertRaises(BlockingIOError):
                        flock(competitor, LOCK_EX | LOCK_NB)
                return operation(*args, **kwargs)
            return wrapped

        self.acquire.side_effect = while_locked(self.fetch_synthetic)
        with patch.object(payer_file_evidence, "publish_receipts",
                          side_effect=while_locked(payer_file_evidence.publish_receipts)) as publish:
            self.assertEqual(self.run_scan(CURRENT, self.roster_a), 0)
        self.acquire.assert_called_once()
        publish.assert_called_once()
        self.assertEqual(set(self.published()), {CURRENT})


if __name__ == "__main__":
    unittest.main()
