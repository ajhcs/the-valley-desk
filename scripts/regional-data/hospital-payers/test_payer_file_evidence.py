import gzip
from hashlib import sha256
from io import BytesIO
import unittest

from payer_file_evidence import disposition, horizon_targets, scan_gzip


HOST = "https://horizonblue.sapphiremrfhub.com"
CURRENT = HOST + "/mrfs/202612/2026-11-02_OMNIA_OMT1_in-network-rates.json.gz"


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


if __name__ == "__main__":
    unittest.main()
