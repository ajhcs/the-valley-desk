"""Boundary and receipt regressions for the Draft 3 arithmetic."""

from copy import deepcopy
from decimal import Decimal
from fractions import Fraction
from itertools import combinations, product
import json
import unittest

from schedule_world_measurement import (
    CASE_SCOPE, Schedule, below_exp, check_cms_relation, check_relation, cms_relation,
    fixed_difference, measure, pair_verdict, same_schedule, schedule_partition,
)


def code(number):
    return f"MS-DRG:{number}"


def schedule(name, amounts, *, domain=None, scope=CASE_SCOPE):
    return Schedule((name,), scope, frozenset(map(code, amounts if domain is None else domain)),
                    {code(index): value for index, value in amounts.items()})


def linear(size):
    return {index: 1000 + 1000 * index for index in range(1, size + 1)}


def weight_tables():
    return {"39": {code(i): 31 - i for i in range(1, 31)},
            "43": {code(i): Decimal(i) for i in range(1, 31)}}


def weighted_schedule(name, weights, multiplier, indices, outliers=()):
    return schedule(name, {i: weights[code(i)] * multiplier * (2 if i in outliers else 1) for i in indices})


class ScheduleMeasurementTests(unittest.TestCase):
    def test_agreement_boundary_and_incomplete_domain(self):
        h = schedule("h", linear(40))
        amounts = linear(10)
        amounts[1] = Decimal("2001.00")
        amounts[2] += 500
        p = schedule("p", amounts)
        self.assertEqual(same_schedule(h, p), {
            "full_domain_exact": False, "tolerance_dollars": 1, "support": 9,
            "shared": 10, "source_eligible": 40, "target_eligible": 10,
        })
        amounts[1] = Decimal("2001.000000000000000001")
        self.assertIsNone(same_schedule(h, schedule("p", amounts)))
        self.assertEqual(pair_verdict(h, p), "agree")
        self.assertEqual(pair_verdict(schedule("sparse", linear(10), domain=range(1, 42)), p), "unevaluable")

    def test_unqualified_identity_needs_compatible_scope_and_full_resolution(self):
        h = schedule("h", linear(10))
        self.assertTrue(same_schedule(h, schedule("p", linear(10)))["full_domain_exact"])
        unresolved = schedule("p", linear(10), domain=range(1, 12))
        self.assertFalse(same_schedule(h, unresolved)["full_domain_exact"])
        case = measure(h, schedule("p", linear(10), scope=(*CASE_SCOPE[:-1], "per_diem")))
        self.assertEqual(case["class"], "insufficient")
        self.assertEqual(case["codes"], [])

    def test_comparison_requires_diversity_on_both_sides_of_a_label_pair(self):
        flat = schedule("p", dict.fromkeys(range(1, 11), 5000))
        diverse = schedule("h", linear(10))
        self.assertNotEqual(measure(diverse, flat)["class"], "insufficient")
        self.assertEqual(pair_verdict(diverse, flat), "unevaluable")
        self.assertEqual(pair_verdict(flat, diverse), "unevaluable")

    def test_partial_gap_approval_and_reproducible_exact_median(self):
        h = schedule("h", linear(20))
        amounts = {i: val + (Decimal("1370.05") if i <= 13 else val * 8) for i, val in linear(20).items()}
        p = schedule("p", amounts)
        self.assertEqual(measure(h, p)["class"], "partial")
        fit = fixed_difference(h, p, approved_gap="1370.05")
        self.assertEqual((fit["parameter"], fit["support"], fit["denominator"]), ("27401/20", 13, 20))
        self.assertIsNone(fixed_difference(h, p, approved_gap="1370"))
        self.assertIsNone(fixed_difference(h, p, approved_gap=None))
        almost = schedule("p", {i: val + (500 if i <= 9 else val * 8) for i, val in linear(14).items()})
        self.assertIsNone(fixed_difference(schedule("h", linear(14)), almost, approved_gap="500"))

    def test_two_dominant_transforms_do_not_qualify_as_fixed_difference(self):
        h = schedule("h", {i: 1000 + i for i in range(1, 11)})
        p = schedule("p", {i: 1100 + i for i in range(1, 11)})
        result = measure(h, p)
        self.assertEqual(result["class"], "coqualifying")
        self.assertEqual(result["dominant_families"], ["multiplicative", "additive"])
        self.assertIsNone(fixed_difference(h, p, approved_gap="100"))

    def test_receipt_recomputation_rejects_unrelated_or_type_changed_fields(self):
        h, p = schedule("h", linear(10)), schedule("p", linear(10))
        actual = measure(h, p)
        recorded = json.loads(json.dumps(actual))
        self.assertEqual(check_relation(h, p, recorded), actual)
        for field, value in (("support", 9), ("parameter", "1"), ("exceptions", [code(8)]), ("denominator", 9)):
            changed = deepcopy(recorded)
            changed["families"]["equality"][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "recomputation"):
                check_relation(h, p, changed)
        with self.assertRaisesRegex(ValueError, "recomputation"):
            check_relation(h, p, recorded, bilateral=True)
        with self.assertRaisesRegex(ValueError, "recomputation"):
            check_relation(h, p, {**recorded, "full_domain_exact": 1})
        with self.assertRaisesRegex(ValueError, "recomputation"):
            check_relation(schedule("different-hospital", linear(10)), p, recorded)

    def test_input_pin_is_immutable_and_exact(self):
        source_values = {code(1): "1234.50"}
        h = Schedule(("h",), CASE_SCOPE, {code(1)}, source_values)
        original = h.digest()
        source_values[code(1)] = "0.01"
        self.assertEqual(h.digest(), original)
        self.assertEqual(h.amounts[code(1)], Fraction("1234.50"))
        for invalid in (True, float("nan"), Decimal("NaN"), 0, -1):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                schedule("p", {1: invalid})


class CMSMeasurementTests(unittest.TestCase):
    def test_individual_fits_joint_result_and_missing_version(self):
        tables = weight_tables()
        h = weighted_schedule("h", tables["43"], 1000, range(1, 21))
        p = weighted_schedule("p", tables["39"], 1200, range(1, 21))
        result = cms_relation(h, p, tables, "39.0")
        self.assertEqual(result["hospital_fit"]["version"], "43")
        self.assertEqual(result["hospital_fit"]["version_basis"], "inferred")
        self.assertEqual(result["payer_fit"]["version"], "39")
        self.assertEqual(result["payer_fit"]["version_basis"], "stated")
        self.assertEqual(result["joint_base"]["class"], "scaled_base")
        self.assertEqual(result["joint_base"]["ratio"], "6/5")
        self.assertIsNone(cms_relation(h, p, tables, None)["payer_fit"])
        self.assertIsNone(cms_relation(h, p, {**tables, "44": tables["43"]}, "39")["hospital_fit"])
        check_cms_relation(h, p, tables, "39", json.loads(json.dumps(result)))
        changed = deepcopy(result)
        changed["joint_base"]["hospital_base"] = "1"
        with self.assertRaisesRegex(ValueError, "recomputation"):
            check_cms_relation(h, p, tables, "39", changed)
        with self.assertRaisesRegex(ValueError, "recomputation"):
            check_cms_relation(h, p, tables, "43", result)

    def test_two_separate_fits_can_fail_common_code_intersection_or_joint_support(self):
        tables = weight_tables()
        h = weighted_schedule("h", tables["43"], 1000, range(1, 13))
        p = weighted_schedule("p", tables["39"], 1000, range(10, 22))
        result = cms_relation(h, p, tables, "39")
        self.assertIsNotNone(result["hospital_fit"])
        self.assertIsNotNone(result["payer_fit"])
        self.assertIsNone(result["joint_base"])
        h = weighted_schedule("h", tables["43"], 1000, range(1, 21), (1, 2))
        p = weighted_schedule("p", tables["39"], 1000, range(1, 21), (3, 4))
        result = cms_relation(h, p, tables, "39")
        self.assertEqual((result["hospital_fit"]["support"], result["payer_fit"]["support"]), (18, 18))
        self.assertEqual(result["joint_base"]["support"], 16)
        self.assertEqual(result["joint_base"]["class"], "indeterminate")

    def test_cms_denominator_includes_missing_weights_and_unresolved_amounts(self):
        tables = weight_tables()
        h = weighted_schedule("h", tables["43"], 1000, range(1, 11))
        p = schedule("p", {i: 1000 * tables["39"][code(i)] for i in range(1, 11)}, domain=range(1, 13))
        self.assertIsNone(cms_relation(h, p, tables, "39")["payer_fit"])
        available = {code(i): 31 - i for i in range(1, 10)}
        self.assertIsNone(cms_relation(h, p, {**tables, "39": available}, "39")["payer_fit"])

    def test_log_cutoffs_are_exact_and_base_direction_is_symmetric(self):
        self.assertTrue(below_exp(Fraction("1.001000500166708341668055753993058"), Fraction("0.001")))
        self.assertFalse(below_exp(Fraction("1.001000500166708341668055753993059"), Fraction("0.001")))
        tables = weight_tables()
        h = weighted_schedule("h", tables["43"], 1000, range(1, 11))
        for multiplier, expected in (("999.50", "equal_base"), ("1000.50", "equal_base"),
                                     ("998.00", "indeterminate"), ("1002.00", "indeterminate"),
                                     ("987.00", "scaled_base"), ("1013.00", "scaled_base")):
            p = weighted_schedule("p", tables["39"], Decimal(multiplier), range(1, 11))
            with self.subTest(multiplier=multiplier):
                self.assertEqual(cms_relation(h, p, tables, "39")["joint_base"]["class"], expected)


class DisagreementMeasurementTests(unittest.TestCase):
    def test_nontransitive_agreement_records_pairs_without_partition(self):
        schedules = [schedule(str(i), {key: value + i for key, value in linear(10).items()}) for i in range(3)]
        pairs = {frozenset((a, b)): pair_verdict(schedules[a], schedules[b]) for a, b in combinations(range(3), 2)}
        self.assertEqual(pairs, {frozenset((0, 1)): "agree", frozenset((0, 2)): "different",
                                 frozenset((1, 2)): "agree"})
        self.assertIsNone(schedule_partition(range(3), pairs))
        pairs[frozenset((1, 2))] = "different"
        self.assertEqual(schedule_partition(range(3), pairs), [[0, 1], [2]])
        pairs.pop(frozenset((1, 2)))
        self.assertIsNone(schedule_partition(range(3), pairs))

    def test_every_complete_four_label_pair_matrix(self):
        labels = list(range(4))
        pairs = [frozenset(pair) for pair in combinations(labels, 2)]
        for values in product(("agree", "different"), repeat=len(pairs)):
            verdicts = dict(zip(pairs, values))
            valid_partitions = {
                frozenset(frozenset(i for i in labels if grouping[i] == label) for label in grouping)
                for grouping in product(labels, repeat=len(labels))
                if all((grouping[a] == grouping[b]) == (verdicts[frozenset((a, b))] == "agree") for a, b in
                       combinations(labels, 2))
            }
            result = schedule_partition(labels, verdicts)
            if not valid_partitions:
                self.assertIsNone(result)
            else:
                self.assertEqual(valid_partitions, {frozenset(frozenset(group) for group in result)})


if __name__ == "__main__":
    unittest.main()
