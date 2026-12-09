import gzip
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from payer_index import compare_label, index_tables, ledger, payload_labels, private_output, unsigned_url
from payer_payload import read_payer_payload


def plan(name, identifier, issuer="Fixture issuer"):
    return {
        "plan_name": name, "issuer_name": issuer, "plan_id_type": "ein",
        "plan_id": identifier, "plan_market_type": "group", "plan_sponsor_name": "Fixture employer",
    }


def file(url):
    return {"location": url}


class PayerIndexTests(unittest.TestCase):
    def test_signed_url_bridge_preserves_non_signing_query(self):
        self.assertEqual(
            unsigned_url("https://fixture.invalid/part?object=x&X-Amz-Signature=synthetic#row"),
            "https://fixture.invalid/part?object=x",
        )
        self.assertEqual(
            unsigned_url("https://fixture.invalid/a?policy=fixture&signature=a&key-pair-id=b&month=April"),
            "https://fixture.invalid/a?month=April",
        )
        self.assertIsNone(unsigned_url("https://username@fixture.invalid/part"))

    def test_network_labels_keep_literal_locators_and_count_omissions(self):
        raw = {
            "last_updated_on": "2026-12-01",
            "provider_references": [
                {"network_name": ["Network A", "Network B", ""]},
                {"network_name": ["Network A"]},
                {"location": "https://fixture.invalid/external"},
            ],
        }
        labels = payload_labels(json.dumps(raw).encode())
        self.assertEqual(labels["embedded_labels"], {
            "Network A": "/provider_references/0/network_name/0",
            "Network B": "/provider_references/0/network_name/1",
        })
        self.assertEqual(labels["accounting"]["literal_labels"], {
            "input": 4, "emitted": 2,
            "set_aside": {"empty_or_invalid_label": 1, "repeated_label": 1},
        })
        self.assertEqual(compare_label(" NETWORK\u00a0A ", labels), ("match", True))
        self.assertEqual(compare_label("Network", labels), ("mismatch", False))
        self.assertEqual(compare_label("Network", None), ("unverified_not_acquired", False))
        self.assertEqual(
            compare_label("Network", {"embedded_labels": {}}), ("unverified_no_embedded_label", False)
        )

    def test_complete_links_close_and_incomplete_links_keep_source_pointers(self):
        a = plan("Network A", "000000001")
        b = plan("Network A", "000000002")
        incomplete = plan("Unknown issuer", "000000003", issuer="")
        same, absent = "https://fixture.invalid/retained", "https://fixture.invalid/unread"
        fixture = {
            "version": "2.0.0",
            "reporting_structure": [
                {"reporting_plans": [a, b], "in_network_files": [file(same)]},
                {"reporting_plans": [a], "in_network_files": [file(same), file(absent)]},
                {"reporting_plans": [incomplete], "in_network_files": [file(absent)]},
                {"reporting_plans": [b], "allowed_amount_file": file(absent)},
            ],
        }
        result = index_tables(
            fixture, {"sha256": "fixture"},
            {same: {"family": "fixture", "embedded_labels": {"Network A": "/fixture/0", "Network B": "/fixture/1"}}},
        )
        counts = result["counts"]
        self.assertEqual(counts["plan_records"], {
            "input": 5, "emitted": 3, "set_aside": {"duplicate_complete_plan": 2},
        })
        self.assertEqual(counts["plan_file_link_occurrences"], {
            "input": 5, "emitted": 3, "set_aside": {"duplicate_complete_link": 1, "incomplete_plan": 1},
        })
        self.assertEqual(counts["primary_label_comparison"]["matches_with_discordant_co_label"], 2)
        self.assertEqual(counts["secondary_label_comparison"]["matches_with_discordant_co_label"], 1)
        self.assertEqual(counts["primary_label_comparison"]["unverified"], 1)
        incomplete_link = next(row for row in result["links"] if row["identity_status"] == "incomplete")
        self.assertEqual(incomplete_link["locator_pairs"], [[
            "/reporting_structure/2/reporting_plans/0", "/reporting_structure/2/in_network_files/0",
        ]])

    def test_frozen_toc_occurrence_keeps_https_url_with_format_warning(self):
        url = "https://fixture.invalid/raw link"
        fixture = {
            "version": "2.0.0",
            "reporting_structure": [
                {"reporting_plans": [plan("Known", "000000001")], "in_network_files": [file(url)]},
            ],
        }
        results = index_tables(fixture, {"sha256": "fixture"}, {})
        self.assertEqual(results["counts"]["url_format_warnings"], {"source_url_contains_literal_whitespace": 1})
        self.assertEqual(results["counts"]["plan_file_link_occurrences"]["emitted"], 1)
        self.assertEqual(results["links"][0]["label_comparison"], "unverified_not_acquired")

    def test_payer_payload_checks_both_receipt_hashes(self):
        payload = b"{}"
        compressed = gzip.compress(payload)
        part = {"file": "fixture.gz", "compressed_sha256": sha256(compressed).hexdigest(),
                "json_sha256": sha256(payload).hexdigest()}
        with patch.object(Path, "read_bytes", return_value=compressed):
            self.assertEqual(read_payer_payload(Path("fixture"), part), payload)
            with self.assertRaisesRegex(ValueError, "Payer gzip differs"):
                read_payer_payload(Path("fixture"), part | {"compressed_sha256": "wrong"})
            with self.assertRaisesRegex(ValueError, "Payer JSON differs"):
                read_payer_payload(Path("fixture"), part | {"json_sha256": "wrong"})
        with self.assertRaisesRegex(ValueError, "accounting"):
            ledger(10, 3, {"expected_reason": 6})

    def test_output_preserves_existing_evidence_and_rejects_checkout_paths(self):
        with self.assertRaisesRegex(ValueError, "outside the checkout"):
            with private_output(Path(__file__).parent / "synthetic-index"):
                self.fail("A checkout path was opened for private output")
        with TemporaryDirectory(dir=Path(__file__).resolve().parents[4]) as directory:
            destination = Path(directory) / "outside"
            destination.mkdir()
            with private_output(destination) as staging:
                (staging / "fixture.json").write_text("original", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "must be empty"):
                with private_output(destination):
                    self.fail("A nonempty evidence folder was opened for private output")
            self.assertEqual((destination / "fixture.json").read_text(encoding="utf-8"), "original")


if __name__ == "__main__":
    unittest.main()
