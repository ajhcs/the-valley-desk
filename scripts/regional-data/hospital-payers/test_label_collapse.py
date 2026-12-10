from decimal import Decimal
import unittest

from label_collapse import compare_case_schedules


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
