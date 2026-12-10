from decimal import Decimal
import unittest

from label_collapse import ConfirmedFileSet, PayerGroup, classify_label_collapse, compare_case_schedules


def schedule(count=20):
    return {f"MS-DRG:{code}": {Decimal(code)} for code in range(1, count + 1)}


class LabelCollapseTests(unittest.TestCase):
    def test_exact_collapse_includes_threshold_but_excludes_next_code(self):
        left, right = schedule(), schedule()
        right["MS-DRG:1"] = {Decimal(2)}
        self.assertTrue(compare_case_schedules(left, right)["equal_schedule"])
        right["MS-DRG:2"] = {Decimal(3)}
        self.assertFalse(compare_case_schedules(left, right)["equal_schedule"])

    def test_scaled_ratio_threshold_and_rounded_unit(self):
        left = schedule()
        right = {code: {next(iter(value)) * 2} for code, value in left.items()}
        for code in range(1, 5):
            right[f"MS-DRG:{code}"] = {Decimal(code)}
        result = compare_case_schedules(left, right)
        self.assertTrue(result["scaled_schedule"])
        self.assertEqual(result["ratio_support_codes"], 16)
        self.assertNotIn("ratio", result)
        right["MS-DRG:5"] = {Decimal(5)}
        self.assertFalse(compare_case_schedules(left, right)["scaled_schedule"])
        right = {code: {next(iter(value)) * Decimal("1.0004")} for code, value in left.items()}
        self.assertFalse(compare_case_schedules(left, right)["scaled_schedule"])

    def test_missing_invalid_multiple_and_one_sided_codes_close(self):
        left, right = schedule(12), schedule(12)
        right["MS-DRG:1"] = set()
        right["MS-DRG:2"] = {Decimal(2), Decimal(3)}
        right["MS-DRG:3"] = {Decimal("NaN")}
        del right["MS-DRG:4"]
        result = compare_case_schedules(left, right)
        self.assertEqual(result["code_accounting"], {
            "left_only": 1, "right_only": 0, "missing_amount": 1,
            "multiple_posted_amounts": 1, "invalid_amount": 1, "evaluable": 8,
        })
        self.assertFalse(result["testable"])
        self.assertFalse(result["equal_schedule"])
        self.assertFalse(result["scaled_schedule"])


PAIR = ("012345678", "1234567890")


def scaled(multiplier):
    return {code: {amount * multiplier for amount in values} for code, values in schedule().items()}


def aligned(labels, files, mappings=None):
    receipts = []
    result = classify_label_collapse(
        {label: scaled(level) for label, level in labels.items()},
        mappings if mappings is not None else {label: (label,) for label in labels},
        {file: {file: PayerGroup(frozenset({PAIR}), scaled(level))} for file, level in files.items()},
        record_pair=receipts.append,
    )
    return result, receipts


class AlignedLabelCollapseTests(unittest.TestCase):
    def test_inspira_shape_is_consistent(self):
        result, rows = aligned({"a": 1, "b": 1, "c": 2}, {"a": 1, "b": 1, "c": 2})
        self.assertEqual(result["rollup"], "consistent")
        self.assertEqual(result["pair_classes"], {"agree_equal": 1, "agree_scaled": 2})
        self.assertEqual(rows[0]["files"], ("a", "b"))
        self.assertEqual(rows[0]["provider_groups"], ("a", "b"))
        for side in ("hospital", "payer"):
            self.assertNotIn("ratio", rows[0][side])
            self.assertNotIn("parameter", rows[0][side])

    def test_capital_shape_with_three_distinct_files_is_full_collapse(self):
        result, _ = aligned(
            dict.fromkeys("abcd", 1), {"a": 1, "c": 2, "d": 3}, {"a": ("a",), "b": ("a",), "c": ("c",), "d": ("d",)},
        )
        self.assertEqual(result["rollup"], "full_collapse")
        self.assertEqual(result["pair_classes"], {"hospital_equal_payer_scaled": 5, "not_testable": 1})
        self.assertEqual(result["pair_set_aside"], {"same_file": 1})

    def test_one_equal_agreement_and_one_collapse_do_not_meet_the_rollup_minimum(self):
        all_codes = schedule()
        first_half = {f"MS-DRG:{n}": {Decimal(n)} for n in range(1, 11)}
        second_half = {f"MS-DRG:{n}": {Decimal(n)} for n in range(11, 21)}
        hospital = {"a": all_codes, "b": first_half, "c": second_half}
        payer = {"a": all_codes, "b": first_half, "c": {
            code: {amount * 2 for amount in values} for code, values in second_half.items()
        }}
        result = classify_label_collapse(
            hospital, {label: (label,) for label in hospital},
            {file: {file: PayerGroup(frozenset({PAIR}), values)} for file, values in payer.items()},
        )
        self.assertEqual(result["rollup"], "not_classifiable")
        self.assertEqual(result["rollup_reason"], "single_collapse_pair")
        self.assertEqual(result["pair_classes"], {"agree_equal": 1, "hospital_equal_payer_scaled": 1, "not_testable": 1})
        self.assertEqual(result["pair_set_aside"], {"insufficient_shared_codes": 1})

    def test_scaled_hospital_and_equal_payer_are_reverse(self):
        result, _ = aligned({"a": 1, "b": 2}, {"a": 1, "b": 1})
        self.assertEqual(result["rollup"], "reverse")
        self.assertEqual(result["pair_classes"], {"hospital_scaled_payer_equal": 1})

    def test_different_rounded_ratios_are_a_disagreement(self):
        result, rows = aligned({"a": 1, "b": Decimal("2.0004")}, {"a": 1, "b": Decimal("2.0006")})
        self.assertEqual(result["rollup"], "not_classifiable")
        self.assertEqual(result["rollup_reason"], "scaled_ratio_disagreement")
        self.assertEqual(result["pair_classes"], {"scaled_ratio_disagreement": 1})
        self.assertNotIn("2.000", str(rows))
        equal, _ = aligned({"a": 1, "b": Decimal("2.0004")}, {"a": 1, "b": 2})
        self.assertEqual(equal["pair_classes"], {"agree_scaled": 1})

    def test_missing_and_ambiguous_mappings_never_compare_rates(self):
        result, rows = aligned(
            {"a": 1, "b": 1, "c": 1, "d": 2}, {"a": 1, "b": 1, "c": 2},
            {"a": ("a",), "b": ("b",), "d": ("a", "c")},
        )
        self.assertEqual(result["rollup"], "consistent")
        self.assertEqual(result["label_mapping"], {"mapped": 2, "no_reviewed_mapping": 1, "ambiguous_file_mapping": 1})
        self.assertEqual(result["pair_classes"], {"agree_equal": 1, "not_testable": 5})
        self.assertEqual(sum(result["pair_set_aside"].values()), 5)
        self.assertEqual(len(rows), 6)
        self.assertTrue(all("provider_groups" not in row for row in rows if row["class"] == "not_testable"))

    def test_single_collapse_is_below_the_rollup_minimum(self):
        result, _ = aligned({"a": 1, "b": 1}, {"a": 1, "b": 2})
        self.assertEqual(result["rollup"], "not_classifiable")
        self.assertEqual(result["rollup_reason"], "single_collapse_pair")

    def test_group_pair_requires_one_shared_billing_identity_and_no_ambiguity(self):
        common = PayerGroup(frozenset({PAIR}), schedule())
        other = PayerGroup(frozenset({("123456789", "1234567890")}), schedule())
        labels = {"a": schedule(), "b": schedule()}
        mapping = {"a": ("file-a",), "b": ("file-b",)}
        files = {"file-a": {"a": common}, "file-b": {"b": other}}
        result = classify_label_collapse(labels, mapping, files)
        self.assertEqual(result["pair_set_aside"], {"no_common_billing_pair": 1})
        files["file-b"] = {"b": common, "c": common}
        result = classify_label_collapse(labels, mapping, files)
        self.assertEqual(result["pair_set_aside"], {"ambiguous_provider_group_pair": 1})

    def test_empty_units_and_pairs_close(self):
        results = [
            aligned({}, {})[0],
            aligned({"a": 1}, {"a": 1})[0],
            aligned({"a": 1, "b": 1}, {"a": 1, "b": 2})[0],
            aligned({"a": 1, "b": 2}, {"a": 1, "b": 1})[0],
        ]
        accounted = [row["rollup"] for row in results]
        self.assertEqual(accounted, ["not_classifiable", "not_classifiable", "not_classifiable", "reverse"])
        for result in results:
            label_count = sum(result["label_mapping"].values())
            self.assertEqual(sum(result["pair_classes"].values()), label_count * (label_count - 1) // 2)

    def test_capital_with_an_agreeing_payer_equal_pair_is_full_collapse(self):
        result, _ = aligned({"a": 1, "b": 1, "c": 1}, {"a": 1, "b": 1, "c": 2})
        self.assertEqual(result["rollup"], "full_collapse")
        self.assertEqual(result["pair_classes"], {"agree_equal": 1, "hospital_equal_payer_scaled": 2})

    def test_collapse_and_scaled_agreement_make_partial(self):
        result, _ = aligned({"a": 1, "b": 1, "c": 2}, {"a": 1, "b": 2, "c": 2})
        self.assertEqual(result["rollup"], "mixed")
        self.assertEqual(result["pair_classes"], {
            "agree_scaled": 1, "hospital_equal_payer_scaled": 1, "hospital_scaled_payer_equal": 1,
        })
        result, _ = aligned({"a": 1, "b": 1, "c": 3}, {"a": 1, "b": 2, "c": 3})
        self.assertEqual(result["rollup"], "partial_collapse")

    def test_confirmed_set_requires_every_member_to_agree(self):
        mapping = {"a": ConfirmedFileSet(("a1", "a2")), "b": ("b",)}
        result, rows = aligned({"a": 1, "b": 1}, {"a1": 1, "a2": 1, "b": 2}, mapping)
        self.assertEqual(result["pair_classes"], {"hospital_equal_payer_scaled": 1})
        self.assertEqual(len(rows[0]["aligned_file_pairs"]), 2)
        result, _ = aligned({"a": 1, "b": 1}, {"a1": 1, "a2": 3, "b": 2}, mapping)
        self.assertEqual(result["label_mapping"]["set_with_differing_schedules"], 1)
        self.assertEqual(result["pair_classes"], {"not_testable": 1})

    def test_an_observed_set_difference_is_retained_with_an_undercovered_member(self):
        files = {
            "a1": {"one": PayerGroup(frozenset({PAIR}), schedule(8))},
            "a2": {"two": PayerGroup(frozenset({PAIR}), schedule())},
            "a3": {"three": PayerGroup(frozenset({PAIR}), scaled(3))},
        }
        result = classify_label_collapse({"a": schedule()},
                                         {"a": ConfirmedFileSet(("a1", "a2", "a3"))}, files)
        self.assertEqual(result["label_mapping"], {"set_with_differing_schedules": 1})
