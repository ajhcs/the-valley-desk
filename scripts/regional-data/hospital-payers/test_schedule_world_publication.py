"""Draft 3 publication stops unsupported claims and preserves the legacy projection."""

from dataclasses import replace
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
import unittest

from publish_schedule_evidence import load, validate
from schedule_world_measurement import CASE_SCOPE, Schedule
from schedule_world_publication import RULE, ResolvedLabel, fixed_difference_scope, qualify_claim


def schedule(owner, prices, eligible=None):
    amounts = {str(code): Fraction(value) for code, value in prices.items()}
    return Schedule((owner,), CASE_SCOPE, frozenset(amounts if eligible is None else eligible), amounts)


def resolved(name, hospital, payers, assignment="confirmed_file", payer_versions=None):
    return ResolvedLabel(
        hospital, tuple(payers), "2026-09-15", "2026-12-01", assignment,
        {
            "hospital": {"url": f"https://hospital.example/{name}", "sha256": "a" * 64},
            "snapshot": {"url": "https://payer.example/index", "sha256": "b" * 64},
            "payer_files": [
                {"url": f"https://payer.example/rates/{payer.owner[0]}",
                 "sha256": "c" * 64, "posted_on": "2026-10-31", "network": "Group",
                 "provider_group_id": str(i), "provider_pointer": f"/provider_references/{i}"}
                for i, payer in enumerate(payers)
            ],
            "plan_occurrence_pointers": ["/reporting_structure/0/reporting_plans/0"],
            "scope_sources": [{"url": "https://hospital.example/plans", "locator": "Group"}],
        },
        payer_versions or {},
    )


def approval(label, gap="500"):
    return {
        "rule": RULE, "form": "fixed_difference", "scope_sha256": fixed_difference_scope(label),
        "gap": gap, "approval_ref": "test-approved-gap-1",
    }


class ScheduleWorldPublicationTests(unittest.TestCase):
    def setUp(self):
        self.prices = {str(i): 1000 + 2000 * i for i in range(20)}
        self.hospital = schedule("hospital", self.prices)

    def shifted(self, name, shift):
        return schedule(name, {code: amount + shift for code, amount in self.prices.items()})

    def test_same_schedule_distinguishes_full_domain_identity(self):
        label = resolved("a", self.hospital, [self.shifted("payer-exact", 0), self.shifted("payer-near", 1)])
        request = {"form": "same_schedule", "labels": ["a"]}
        tolerant = qualify_claim(request, {"a": label})
        self.assertEqual(tolerant["status"], "eligible")
        self.assertEqual(tolerant["finding"], {
            "identity": "tolerant", "tolerance_dollars": 1, "support": 20, "shared": 20,
            "source_eligible": 20, "target_eligible": 20,
        })
        self.assertEqual(tolerant["sources"][0]["hospital_file_date"], "2026-09-15")
        self.assertEqual(tolerant["sources"][0]["index_snapshot_date"], "2026-12-01")
        self.assertEqual(len(tolerant["sources"][0]["evidence"]["payer_files"]), 2)
        self.assertEqual(qualify_claim({**request, "identity": "exact"}, {"a": label})["status"], "set_aside")
        incomplete = schedule("unresolved", self.prices, [*self.prices, "extra"])
        single = resolved("a", self.hospital, [incomplete])
        self.assertEqual(qualify_claim({**request, "identity": "exact"}, {"a": single})["status"], "set_aside")

    def test_same_schedule_requires_common_measured_values_and_confirmed_set_agreement(self):
        payer_short = schedule("short", dict(list(self.prices.items())[:10]))
        different_coverage = resolved("a", self.hospital, [payer_short, self.shifted("exact", 0)])
        request = {"form": "same_schedule", "labels": ["a"]}
        self.assertEqual(qualify_claim(request, {"a": different_coverage})["reason"], "finding_not_established")
        unresolved_set = resolved(
            "a", self.hospital, [self.shifted("positive", 1), self.shifted("negative", -1)], "confirmed_set",
        )
        self.assertEqual(qualify_claim(request, {"a": unresolved_set})["reason"], "schedule_scope_unresolved")

    def test_shared_method_has_fits_and_joint_base_as_distinct_findings(self):
        old = {str(i): Fraction(40 - i) for i in range(20)}
        new = {str(i): Fraction(1 + i) for i in range(20)}
        tables = {"2019": old, "2026": new}
        hospital = schedule("hospital", {code: 1000 * weight for code, weight in new.items()})
        payer = schedule("payer", {code: 1200 * weight for code, weight in old.items()})
        label = resolved("a", hospital, [payer], "documented_comparison", {payer.owner: "2019"})
        request = {"form": "shared_method", "labels": ["a"]}
        finding = qualify_claim(request, {"a": label}, tables=tables)["finding"]
        self.assertEqual(finding["hospital_fit"]["basis"], "inferred")
        self.assertEqual(finding["payer_fit"]["basis"], "stated")
        self.assertNotIn("common_base", finding)
        self.assertNotIn("base", finding["hospital_fit"])
        self.assertIsNone(qualify_claim({**request, "base": "equal_base"}, {"a": label}, tables=tables)["finding"])
        scaled = qualify_claim({**request, "base": "scaled_base"}, {"a": label}, tables=tables)
        self.assertEqual(scaled["finding"]["common_base"], {
            "comparison": "scaled_base", "support": 20, "comparable": 20,
        })
        blocked = qualify_claim(request, {"a": replace(label, payer_versions={})}, tables=tables)
        self.assertEqual(blocked["reason"], "finding_not_established")
        self.assertEqual(qualify_claim({"form": "same_schedule", "labels": ["a"]}, {"a": label})["reason"],
                         "assignment_unresolved")
        disagreement = {"form": "disagreement", "labels": ["a", "b"]}
        confirmed = replace(label, assignment="confirmed_file")
        self.assertEqual(qualify_claim(disagreement, {"a": label, "b": confirmed})["reason"],
                         "assignment_unresolved")

    def test_fixed_difference_approval_pins_gap_and_complete_comparison(self):
        values = {code: amount + (500 if i < 15 else 60000 + 5000 * i)
                  for i, (code, amount) in enumerate(self.prices.items())}
        label = resolved("a", self.hospital, [schedule("payer", values)], "documented_comparison")
        request = {"form": "fixed_difference", "labels": ["a"], "gap": "500.00"}
        self.assertEqual(qualify_claim(request, {"a": label})["reason"], "gap_approval_missing")
        checked = qualify_claim(request, {"a": label}, approvals=[approval(label)])
        self.assertEqual(checked["status"], "eligible")
        self.assertEqual({k: checked["finding"][k] for k in ("support", "comparable", "gap_dollars")}, {
            "support": 15, "comparable": 20, "gap_dollars": "500",
        })
        self.assertNotIn("approval_ref", checked["finding"])
        for variant in (replace(label, snapshot_date="2026-12-02"),
                        resolved("a", self.hospital, [schedule("different-payer", values)])):
            result = qualify_claim(request, {"a": variant}, approvals=[approval(label)])
            self.assertEqual(result["reason"], "gap_approval_missing")
        broadened = resolved("a", self.hospital, [*label.payers, self.shifted("second-group", 499)])
        result = qualify_claim(request, {"a": broadened}, approvals=[approval(broadened)])
        self.assertEqual(result["reason"], "finding_not_established")
        self.assertEqual(qualify_claim(request, {"a": label}, approvals=[approval(label, "499")])["reason"],
                         "gap_approval_missing")
        document = {**label.evidence["scope_sources"][0], "sha256": "d" * 64}
        changed_document = replace(label, evidence={**label.evidence, "scope_sources": [document]})
        self.assertEqual(qualify_claim(request, {"a": changed_document}, approvals=[approval(label)])["reason"],
                         "gap_approval_missing")

    def test_disagreement_counts_partitions_and_preserves_pair_evidence(self):
        labels = {
            name: resolved("hospital-file", self.hospital, [self.shifted(f"payer-{name}", shift)])
            for name, shift in (("a", 0), ("b", 0), ("c", 2))
        }
        request = {"form": "disagreement", "labels": ["c", "a", "b"]}
        result = qualify_claim(request, labels)
        self.assertEqual(result["status"], "eligible")
        self.assertEqual(result["finding"]["hospital_groups"], [["a", "b", "c"]])
        self.assertEqual(result["finding"]["payer_groups"], [["a", "b"], ["c"]])
        self.assertEqual(len(result["finding"]["pairs"]), 3)

        labels["b"] = resolved("hospital-file", self.hospital, [self.shifted("middle-payer", 1)])
        result = qualify_claim(request, labels)
        self.assertEqual(result["status"], "pair_findings")
        self.assertEqual([pair["labels"] for pair in result["finding"]["pairs"]], [["a", "c"]])
        self.assertNotIn("payer_groups", result["finding"])
        self.assertEqual(result["finding"]["pairs"][0]["payer"]["comparable"], 20)

    def test_disagreement_requires_every_eligible_payer_combination(self):
        labels = {
            "a": resolved("hospital-file", self.hospital, [self.shifted("group-one", 0), self.shifted("group-two", 2)]),
            "b": resolved("hospital-file", self.hospital, [self.shifted("other-label", 0)]),
        }
        result = qualify_claim({"form": "disagreement", "labels": ["a", "b"]}, labels)
        self.assertEqual(result["status"], "set_aside")
        self.assertEqual(result["reason"], "grouping_unresolved")

    def test_disagreement_can_report_scope_specific_coverage_for_one_verdict(self):
        shortened = schedule("shortened", dict(list(self.prices.items())[:10]))
        labels = {
            "a": resolved("same-file", self.hospital, [self.shifted("full", 0), shortened]),
            "b": resolved("same-file", self.hospital, [self.shifted("different", 3)]),
        }
        finding = qualify_claim({"form": "disagreement", "labels": ["a", "b"]}, labels)["finding"]
        self.assertEqual(finding["payer_groups"], [["a"], ["b"]])
        pair = finding["pairs"][0]["payer"]
        self.assertEqual(pair["verdict"], "different")
        self.assertEqual(sorted(result["comparable"] for result in pair["scoped_comparisons"]), [10, 20])

    def test_disagreement_unavailable_label_yields_pair_only(self):
        labels = {
            "a": resolved("same-file", self.hospital, [self.shifted("full", 0)]),
            "b": resolved("same-file", self.hospital, [self.shifted("different", 3)]),
            "c": resolved("same-file", self.hospital, [], "unverified"),
        }
        result = qualify_claim({"form": "disagreement", "labels": ["a", "b", "c"]}, labels)
        self.assertEqual(result["status"], "pair_findings")
        self.assertEqual(result["finding"]["unresolved_labels"], ["c"])
        self.assertNotIn("payer_groups", result["finding"])
        self.assertEqual([row["label"] for row in result["sources"]], ["a", "b"])

    def test_disagreement_requires_common_source_revision_snapshot_and_site_scope(self):
        a = resolved("same-file", self.hospital, [self.shifted("full", 0)])
        b = resolved("same-file", self.hospital, [self.shifted("different", 3)])
        request = {"form": "disagreement", "labels": ["a", "b"]}
        for field, value in (("hospital", {"sha256": "e" * 64}),
                             ("snapshot", {"sha256": "e" * 64}),
                             ("hospital", {"site_ids": ["pa:a", "pa:b"]})):
            with self.subTest(field=field, value=value):
                incompatible = replace(a, evidence={**a.evidence, field: {**a.evidence[field], **value}})
                result = qualify_claim(request, {"a": incompatible, "b": b})
                self.assertEqual(result["reason"], "disagreement_scope_mismatch")

    def test_publication_rejects_unbound_claim_fields_and_private_citations(self):
        label = resolved("a", self.hospital, [self.shifted("payer", 0)])
        for bad_field in ("approval", "wording", "payer_group"):
            with self.subTest(field=bad_field), self.assertRaises(ValueError):
                qualify_claim({"form": "same_schedule", "labels": ["a"], bad_field: "injected"}, {"a": label})
        private = {**label.evidence, "hospital": {**label.evidence["hospital"], "ein": "123456789"}}
        with self.assertRaisesRegex(ValueError, "unsupported field"):
            qualify_claim({"form": "same_schedule", "labels": ["a"]}, {"a": replace(label, evidence=private)})
        missing = {key: value for key, value in label.evidence.items() if key != "scope_sources"}
        with self.assertRaisesRegex(ValueError, "documentary schedule scope"):
            qualify_claim({"form": "same_schedule", "labels": ["a"]}, {"a": replace(label, evidence=missing)})
        signed = {**label.evidence["payer_files"][0],
                  "url": "https://payer.example/rates?variant=a&X-Amz-Signature=private"}
        public = qualify_claim({"form": "same_schedule", "labels": ["a"]}, {
            "a": replace(label, evidence={**label.evidence, "payer_files": [signed]}),
        })
        self.assertEqual(public["sources"][0]["evidence"]["payer_files"][0]["url"],
                         "https://payer.example/rates?variant=a")
        second_pointer = {**signed, "provider_pointer": "/provider_references/5"}
        aliases = replace(label, evidence={**label.evidence, "payer_files": [signed, second_pointer]})
        public = qualify_claim({"form": "same_schedule", "labels": ["a"]}, {"a": aliases})
        self.assertEqual(len(public["sources"][0]["evidence"]["payer_files"]), 2)

    def test_frozen_jefferson_release_and_projection(self):
        directory = Path(__file__).resolve().parent
        release_path = directory / "schedule-release.json"
        projection_path = directory / "published-schedules.json"
        self.assertEqual(sha256(release_path.read_bytes()).hexdigest(),
                         "c69f32cb08d5ca9ffb303047bc47adac2597b4b99b93ce9f39d494aeac8aa294")
        self.assertEqual(sha256(projection_path.read_bytes()).hexdigest(),
                         "ede4167c07642efe2c970c1465481e2d46ab4772f6b0d64aa90612dc021c0441")
        review = load(release_path)
        actual, = load(projection_path)["schedules"]
        validate(actual, review)
        self.assertEqual((review["expected"]["fixed_offset"], actual["shared_codes"], actual["offset_dollars"]),
                         (202, 239, 1370))
        self.assertEqual(review["expected"]["different_payment_units"], 10)

    def test_citation_preserves_document_anchor_and_drops_signing_parameters(self):
        label = resolved("a", self.hospital, [self.shifted("payer", 0)])
        document_url = "https://payer.example/guide.pdf?variant=a&X-Amz-Signature=private#page=8"
        evidence = {**label.evidence, "scope_sources": [{"url": document_url}]}
        request = {"form": "same_schedule", "labels": ["a"]}
        result = qualify_claim(request, {"a": replace(label, evidence=evidence)})
        self.assertEqual(result["sources"][0]["evidence"]["scope_sources"][0]["url"],
                         "https://payer.example/guide.pdf?variant=a#page=8")
        for section in ("hospital", "snapshot", "payer_files"):
            with self.subTest(section=section), self.assertRaisesRegex(ValueError, "published HTTPS"):
                if section == "payer_files":
                    references = [{**evidence[section][0], "url": document_url}]
                else:
                    references = {**evidence[section], "url": document_url}
                invalid = replace(label, evidence={**evidence, section: references})
                qualify_claim(request, {"a": invalid})

    def test_citation_preserves_empty_payer_or_plan_literal(self):
        label = resolved("a", self.hospital, [self.shifted("payer", 0)])
        request = {"form": "same_schedule", "labels": ["a"]}
        for payer, plan in (("", " PPO "), ("Carrier", "")):
            evidence = {**label.evidence, "hospital": {
                **label.evidence["hospital"], "payer_name": payer, "plan_name": plan,
            }}
            result = qualify_claim(request, {"a": replace(label, evidence=evidence)})
            cited = result["sources"][0]["evidence"]["hospital"]
            self.assertEqual((cited["payer_name"], cited["plan_name"]), (payer, plan))
        empty = {**label.evidence, "hospital": {
            **label.evidence["hospital"], "payer_name": "", "plan_name": "",
        }}
        with self.assertRaisesRegex(ValueError, "nonblank payer or plan"):
            qualify_claim(request, {"a": replace(label, evidence=empty)})


if __name__ == "__main__":
    unittest.main()
