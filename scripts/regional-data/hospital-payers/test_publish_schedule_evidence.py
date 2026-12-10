"""Regression tests for the reviewed Commons schedule projection."""

import copy
import unittest
from pathlib import Path
from unittest.mock import patch

from compare_rates import PPO_FILE
from publish_schedule_evidence import project, validate


def reviewed_schedule(group_id=7, *, ratio_basis="exact_source_precision"):
    relationships = [
        {"kind": "exact", "count": 0, "codes": []},
        {"kind": "fixed_offset", "count": 1, "codes": [{"code": "MS-DRG:1"}]},
        {"kind": "flat_rate", "count": 0, "codes": []},
        {"kind": "unexplained", "count": 0, "codes": []},
    ]
    if ratio_basis is not None:
        relationships.insert(2, {
            "kind": "fixed_ratio", "count": 1, "codes": [{"code": "MS-DRG:2"}], "ratio_basis": ratio_basis,
        })
    group = {"group_id": group_id, "file": "example.json.gz", "sha256": "a" * 64}
    totals = sum(row["count"] for row in relationships)
    expected = {row["kind"]: row["count"] for row in relationships}
    expected["offset_within_ten_cents"] = 0
    if ratio_basis is not None:
        expected["ratio_basis"] = ratio_basis
    review = {"id": "example", "payer_source": group, "expected": expected}
    payload = {
        "id": "example", "payer_source": group, "hospital_codes": totals, "payer_codes": totals,
        "shared_codes": totals, "hospital_only_codes": 0, "payer_only_codes": 0, "relationships": relationships,
        "exceptions": {}, "offset_within_ten_cents": 0,
    }
    return copy.deepcopy(payload), copy.deepcopy(review)


class PublishScheduleEvidenceTests(unittest.TestCase):
    def test_private_weight_table_relationship_cannot_enter_reviewed_projection(self):
        payload, review = reviewed_schedule()
        payload["relationships"][2] = {"kind": "weight_table", "count": 1, "codes": [{"code": "MS-DRG:2"}],
                                      "base_relationship": "scaled_base", "base_ratio": "1.153"}
        with self.assertRaisesRegex(ValueError, "relationship groups"):
            validate(payload, review)

    def test_accepts_fixed_ratio_beside_fixed_offset_and_original_shape(self):
        for basis in ("exact_source_precision", "posted_case_three_decimals", None):
            with self.subTest(basis=basis):
                validate(*reviewed_schedule(ratio_basis=basis))

    def test_ratio_basis_must_be_known_and_reviewed(self):
        payload, review = reviewed_schedule(ratio_basis="unreviewed_computation")
        with self.assertRaisesRegex(ValueError, "ratio basis"):
            validate(payload, review)
        payload, review = reviewed_schedule()
        del payload["relationships"][2]["ratio_basis"]
        with self.assertRaisesRegex(ValueError, "ratio basis"):
            validate(payload, review)
        payload, review = reviewed_schedule()
        payload["relationships"][2]["ratio_basis"] = "posted_case_three_decimals"
        with self.assertRaisesRegex(ValueError, "ratio basis"):
            validate(payload, review)
        payload, review = reviewed_schedule()
        del review["expected"]["ratio_basis"]
        with self.assertRaisesRegex(ValueError, "ratio basis"):
            validate(payload, review)

    def test_requires_a_valid_group_in_the_reviewed_source(self):
        for invalid in (None, "", True, 1.5, -1, "7x", 2**53):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(ValueError, "provider group"):
                    validate(*reviewed_schedule(invalid, ratio_basis=None))
        payload, review = reviewed_schedule(ratio_basis=None)
        del payload["payer_source"]["group_id"], review["payer_source"]["group_id"]
        with self.assertRaisesRegex(ValueError, "provider group"):
            validate(payload, review)
        payload, review = reviewed_schedule(1, ratio_basis=None)
        payload["payer_source"]["group_id"] = True
        with self.assertRaisesRegex(ValueError, "provider group"):
            validate(payload, review)
        validate(*reviewed_schedule("9007199254740993", ratio_basis=None))

    def test_ratio_group_uses_only_reviewed_codes_and_counts(self):
        for field in ("ratio", "amount"):
            for at_group in (True, False):
                with self.subTest(field=field, at_group=at_group):
                    payload, review = reviewed_schedule()
                    group = payload["relationships"][2]
                    (group if at_group else group["codes"][0])[field] = 2
                    with self.assertRaisesRegex(ValueError, "Invalid relationship group|unexpected source price"):
                        validate(payload, review)

    def test_group_requires_a_pinned_file_and_rejects_extra_source_fields(self):
        for fields in ({"file": ""}, {"sha256": "short"}, {"file": {"amount": 25}}, {"negotiated_rate": 25}):
            with self.subTest(fields=fields):
                payload, review = reviewed_schedule()
                for record in (payload, review):
                    record["payer_source"].update(fields)
                with self.assertRaisesRegex(ValueError, "payer file|source metadata"):
                    validate(payload, review)

    def test_ratio_codes_participate_in_the_shared_ledger(self):
        payload, review = reviewed_schedule()
        payload["relationships"][2]["codes"][0]["code"] = "MS-DRG:1"
        with self.assertRaisesRegex(ValueError, "duplicate DRG"):
            validate(payload, review)

    def test_only_the_explicitly_reviewed_derived_offset_can_leave_the_workspace(self):
        payload, review = reviewed_schedule(ratio_basis=None)
        payload["offset_dollars"] = 25
        with self.assertRaisesRegex(ValueError, "unreviewed metadata"):
            validate(payload, review)
        review["expected"]["offset_dollars"] = 25
        validate(payload, review)
        payload["offset_dollars"] = 26
        with self.assertRaisesRegex(ValueError, "Results differ"):
            validate(payload, review)

    def test_ratio_only_review_does_not_need_offset_fields(self):
        payload, review = reviewed_schedule()
        payload["relationships"][1].update(count=0, codes=[])
        payload.update(hospital_codes=1, payer_codes=1, shared_codes=1)
        review["expected"]["fixed_offset"] = 0
        del payload["offset_within_ten_cents"], review["expected"]["offset_within_ten_cents"]
        validate(payload, review)

    def test_legacy_projection_binds_the_group_to_the_original_payer_file(self):
        payload, review = reviewed_schedule(ratio_basis=None)
        hospital = {"sha256": "a" * 64, "url": "https://example.org/hospital", "date": "2026-01-01"}
        payer = {"group_id": 7, "file": PPO_FILE, "sha256": "b" * 64, "date": "2026-01-01"}
        review.update(hospital_source=hospital, payer_source=payer, site_id="example-site")
        alternate = "an-unrelated-file-with-group-7.json.gz"
        summary = {
            "target_patterns": {"jefferson": {
                "hospital_file": hospital["sha256"], "payer_group": 7, "rate_relationships": payload,
            }},
            "payer_profile": [
                {"file": name, "compressed_sha256": payer["sha256"], "date": payer["date"], "hash_checked": True}
                for name in (PPO_FILE, alternate)
            ],
        }
        source_inventory = [{
            "source_sha256": hospital["sha256"], "source_url": hospital["url"], "date": hospital["date"],
            "site_ids": [review["site_id"]],
        }]
        with patch("publish_schedule_evidence.load", side_effect=[summary, source_inventory, summary, source_inventory]):
            self.assertEqual(project(Path("example"), review)["payer_source"], payer)
            review["payer_source"] = {**payer, "file": alternate}
            with self.assertRaisesRegex(ValueError, "reviewed.*file"):
                project(Path("example"), review)
