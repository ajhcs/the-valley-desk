"""Weight-table regressions using synthetic case schedules and source rows."""

from decimal import Decimal
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from compare_rates import evaluate_posted_case, evaluate_prospective
from schedule_relationships import assess_posted_case


CODES = tuple(f"MS-DRG:{i}" for i in range(1, 13))
HOSPITAL_WEIGHTS = {code: Decimal(i) for i, code in enumerate(CODES, 1)}
PAYER_WEIGHTS = {code: Decimal(i * i) for i, code in enumerate(CODES, 2)}
TABLES = {"36": PAYER_WEIGHTS, "43": HOSPITAL_WEIGHTS}


def prices(weights, base):
    return {code: {weight * Decimal(base)} for code, weight in weights.items()}


class WeightTableRelationshipTests(unittest.TestCase):
    def test_base_relationship_uses_the_reported_three_decimal_ratio(self):
        hospital = prices(HOSPITAL_WEIGHTS, "100")
        for base, ratio, relationship in (
            ("100", "1.000", "equal_base"),
            ("115.3", "1.153", "scaled_base"),
            ("100.04", "1.000", "equal_base"),
            ("100.06", "1.001", "scaled_base"),
        ):
            with self.subTest(base=base):
                result = assess_posted_case(hospital, prices(PAYER_WEIGHTS, base),
                                            payer_version="36", weight_tables=TABLES)
                self.assertEqual(result["relationship"], "weight_table")
                self.assertEqual(result["weight_table"]["base_ratio"], ratio)
                self.assertEqual(result["weight_table"]["base_relationship"], relationship)

    def test_different_weight_tables_recover_both_versions_and_base_ratio(self):
        result = assess_posted_case(prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125"),
                                    payer_version="36.0", weight_tables=TABLES)
        self.assertEqual(result["relationship"], "weight_table")
        fit = result["weight_table"]
        self.assertEqual((fit["payer_version"], fit["hospital_version"], fit["base_ratio"]), ("36", "43", "1.250"))
        self.assertFalse(fit["payer_version_inferred"])
        self.assertEqual(fit["shares"], {
            name: {"supporting_codes": 12, "evaluable_codes": 12, "missing_weight_codes": 0}
            for name in ("payer", "hospital", "base_ratio")
        })
        self.assertEqual(result["paired_amount_agreement"], {"supporting_codes": 12, "evaluable_codes": 12})
        self.assertEqual(result["unexplained_codes"], 0)

    def test_same_table_keeps_fixed_ratio_first(self):
        hospital, payer = prices(HOSPITAL_WEIGHTS, "100"), prices(HOSPITAL_WEIGHTS, "150")
        prior = assess_posted_case(hospital, payer)
        result = assess_posted_case(hospital, payer, payer_version="43", weight_tables=TABLES)
        self.assertEqual(result, prior)
        self.assertEqual(result["relationship"], "fixed_ratio")

    def test_exact_and_offset_also_keep_precedence(self):
        hospital = prices(HOSPITAL_WEIGHTS, "100")
        for expected, offset in (("exact", 0), ("fixed_offset", 25)):
            with self.subTest(expected=expected):
                payer = {code: {value + offset for value in values} for code, values in hospital.items()}
                prior = assess_posted_case(hospital, payer)
                result = assess_posted_case(hospital, payer, payer_version="43", weight_tables=TABLES)
                self.assertEqual(result, prior)
                self.assertEqual(result["relationship"], expected)

    def test_weight_fit_does_not_resolve_an_existing_offset_and_ratio_tie(self):
        hospital = {code: {Decimal(10_000 + i)} for i, code in enumerate(CODES)}
        payer = {code: {next(iter(values)) + Decimal(100)} for code, values in hospital.items()}
        weights = {"43": {code: next(iter(values)) / 100 for code, values in hospital.items()},
                   "36": {code: next(iter(values)) / 125 for code, values in payer.items()}}
        baseline = assess_posted_case(hospital, payer)
        self.assertEqual(baseline["relationship"], "ambiguous")
        self.assertEqual(assess_posted_case(hospital, payer, payer_version="36", weight_tables=weights), baseline)

    def test_unexplained_when_hospital_weights_do_not_fit(self):
        hospital = prices({code: Decimal(2**i) for i, code in enumerate(CODES)}, "100")
        result = assess_posted_case(hospital, prices(PAYER_WEIGHTS, "125"),
                                    payer_version="36", weight_tables=TABLES)
        self.assertEqual(result["relationship"], "unexplained")
        self.assertNotIn("weight_table", result)

    def test_stated_held_version_cannot_be_replaced_by_better_fit(self):
        result = assess_posted_case(prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125"),
                                    payer_version="43", weight_tables=TABLES)
        self.assertEqual(result["relationship"], "unexplained")

    def test_inferred_payer_version_requires_both_runner_ups_below_half(self):
        hospital, payer = prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125")
        inferred = assess_posted_case(hospital, payer, payer_version="2026", weight_tables=TABLES)
        self.assertEqual(inferred["relationship"], "weight_table")
        self.assertTrue(inferred["weight_table"]["payer_version_inferred"])
        for competing in (PAYER_WEIGHTS, HOSPITAL_WEIGHTS):
            # Six at the median and three on either side give exactly 50% support.
            alternate = {code: weight * scale for (code, weight), scale in zip(
                competing.items(), [Decimal(2)] * 3 + [Decimal(1)] * 6 + [Decimal("0.5")] * 3,
            )}
            result = assess_posted_case(hospital, payer, payer_version="2026",
                                        weight_tables=TABLES | {"37": alternate})
            self.assertEqual(result["relationship"], "unexplained")

    def test_hospital_version_must_have_a_unique_highest_share(self):
        weights = TABLES | {"42": {code: value * 2 for code, value in HOSPITAL_WEIGHTS.items()}}
        result = assess_posted_case(prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125"),
                                    payer_version="36", weight_tables=weights)
        self.assertEqual(result["relationship"], "unexplained")

    def test_each_share_and_the_joint_ratio_must_pass(self):
        hospital, payer = prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125")
        for code in CODES[:2]:
            hospital[code] = {next(iter(hospital[code])) * 2}
        for code in CODES[2:4]:
            payer[code] = {next(iter(payer[code])) * 3}
        result = assess_posted_case(hospital, payer, payer_version="36", weight_tables=TABLES)
        self.assertEqual(result["relationship"], "unexplained")

    def test_exact_thresholds_and_weight_minimum_do_not_change_nominal_coverage(self):
        multipliers = ("0.5", "0.99", "0.99", "1", "1", "1", "1", "1.01", "1.01", "1.5")
        hospital = {code: {HOSPITAL_WEIGHTS[code] * Decimal(scale) * 100}
                    for code, scale in zip(CODES, multipliers)}
        payer = {code: {PAYER_WEIGHTS[code] * Decimal(scale) * 125}
                 for code, scale in zip(CODES, multipliers)}
        hospital.update({f"MS-DRG:{code}": {Decimal(code)} for code in range(50, 100)})
        self.assertEqual(assess_posted_case(hospital, payer)["relationship"], "insufficient")
        result = assess_posted_case(hospital, payer, payer_version="36", weight_tables=TABLES)
        self.assertEqual(result["relationship"], "weight_table")
        self.assertEqual(result["weight_table"]["shares"]["hospital"]["supporting_codes"], 8)
        self.assertEqual(result["weight_table"]["shares"]["payer"]["supporting_codes"], 8)
        self.assertEqual(result["weight_table"]["shares"]["base_ratio"]["supporting_codes"], 10)

    def test_missing_weights_count_and_minimum_intersection(self):
        hospital, payer = prices(HOSPITAL_WEIGHTS, "100"), prices(PAYER_WEIGHTS, "125")
        trimmed = {"36": dict(list(PAYER_WEIGHTS.items())[:10]),
                   "43": dict(list(HOSPITAL_WEIGHTS.items())[:11])}
        result = assess_posted_case(hospital, payer, payer_version="36", weight_tables=trimmed)
        self.assertEqual(result["relationship"], "weight_table")
        self.assertEqual(result["weight_table"]["shares"]["base_ratio"],
                         {"supporting_codes": 10, "evaluable_codes": 10, "missing_weight_codes": 2})
        del trimmed["43"][CODES[0]]
        held = assess_posted_case(hospital, payer, payer_version="36", weight_tables=trimmed)
        self.assertEqual(held["relationship"], "unexplained")

    def test_scoped_entry_point_uses_case_rows_and_distinct_reported_versions(self):
        group = {"file": "synthetic.json.gz", "group_id": 30, "network": "Example", "ein": "123456789",
                 "npi": "1234567893", "version": "36"}
        scope = {"id": "example", "code_system": "MS-DRG", "setting": "inpatient", "billing_class": "facility",
                 "hospital": {"sha256": "a" * 64, "payer_name": "Example", "plan_name": "PPO", "version": "43"},
                 "payer": group}
        left = {"payer": "Example", "plan": "PPO", "setting": "inpatient", "billing_class": "facility",
                "method": "fee schedule"}
        right = group | {"setting": "inpatient", "billing_class": "institutional", "method": "negotiated",
                         "arrangement": "ffs", "version": "36.0"}
        hospital = [left | {"code": code, "amount": str(weight * 100)} for code, weight in HOSPITAL_WEIGHTS.items()]
        payer = [right | {"code": code, "amount": str(weight * 125)} for code, weight in PAYER_WEIGHTS.items()]
        hospital.append(left | {"code": "MS-DRG:13", "amount": "25", "method": "per diem"})
        payer.append(right | {"code": "MS-DRG:13", "amount": "30", "method": "per diem"})

        result = evaluate_posted_case(hospital, payer, scope, weight_tables=TABLES)
        self.assertEqual(result["relationship"], "weight_table")
        self.assertEqual(result["weight_table"]["base_ratio"], "1.250")
        self.assertEqual(result["weight_table"]["base_relationship"], "scaled_base")
        self.assertEqual(result["contract_status"], "unverified")
        self.assertEqual(result["unit_accounting"]["case"], {"input": 12, "emitted": 12, "set_aside": {}})
        self.assertEqual(result["unit_accounting"]["daily"]["input"], 1)
        self.assertEqual(result["source_references"]["payer_group_id"], 30)
        self.assertEqual(result["unexplained_codes"], 0)

        predicted = evaluate_posted_case(hospital, payer, scope | {"prediction": {"kind": "exact"}},
                                         weight_tables=TABLES)
        self.assertEqual(predicted["paired_amount_agreement"]["evaluable_codes"], 12)
        self.assertEqual(predicted["prediction"]["evaluable_codes"], 0)
        self.assertEqual(predicted["prediction"]["assessment_scope"], "nominal_version_qualified_case")

    def test_conflicting_group_versions_do_not_trigger_inference(self):
        group = {"file": "synthetic.json.gz", "group_id": 30, "network": "Example", "ein": "123456789",
                 "npi": "1234567893"}
        scope = {"id": "example", "code_system": "MS-DRG", "setting": "inpatient", "billing_class": "facility",
                 "hospital": {"sha256": "a" * 64, "payer_name": "Example", "plan_name": "PPO"}, "payer": group}
        hospital = [{"payer": "Example", "plan": "PPO", "setting": "inpatient", "billing_class": "facility",
                     "method": "case rate", "code": code, "amount": str(weight * 100)}
                    for code, weight in HOSPITAL_WEIGHTS.items()]
        payer = [group | {"setting": "inpatient", "billing_class": "institutional", "method": "negotiated",
                          "arrangement": "ffs", "code": code, "amount": str(weight * 125),
                          "version": "43" if code == CODES[-1] else "36"}
                 for code, weight in PAYER_WEIGHTS.items()]
        result = evaluate_posted_case(hospital, payer, scope, weight_tables=TABLES)
        self.assertEqual(result["relationship"], "unexplained")
        self.assertNotIn("weight_table", result)


class WeightTableSourceTests(unittest.TestCase):
    def test_pinned_tables_cover_nine_versions_and_the_original_counts(self):
        from cms_weight_tables import load_weight_tables

        tables = load_weight_tables()
        self.assertEqual(set(tables), {str(version) for version in range(35, 44)})
        self.assertEqual({version: len(codes) for version, codes in tables.items() if version != "37"}, {
            "35": 752, "36": 759, "38": 765, "39": 765, "40": 765, "41": 764, "42": 771, "43": 770,
        })
        self.assertGreater(len(tables["37"]), 750)

    def test_load_rejects_changed_derived_table_bytes(self):
        from cms_weight_tables import SOURCES, WEIGHTS, load_weight_tables

        with TemporaryDirectory() as folder:
            path = Path(folder) / "weights.csv"
            path.write_bytes(WEIGHTS.read_bytes() + b"\n")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                load_weight_tables(path, SOURCES)

    def test_prospective_receipt_loads_the_held_tables_by_default(self):
        from cms_weight_tables import load_weight_tables

        tables = load_weight_tables()
        codes = sorted(tables["36"].keys() & tables["43"].keys())
        revision = "f" * 64
        group = {"file": "synthetic.json.gz", "group_id": 31, "network": "Example", "ein": "123456789",
                 "npi": "1234567893"}
        scope = {"id": "weights", "basis": "posted_case_assumption", "code_system": "MS-DRG",
                 "setting": "inpatient", "billing_class": "facility",
                 "hospital": {"sha256": revision, "payer_name": "Example", "plan_name": "PPO"}, "payer": group}
        left = {"payer": "Example", "plan": "PPO", "setting": "inpatient", "billing_class": "facility",
                "method": "fee schedule"}
        right = group | {"setting": "inpatient", "billing_class": "institutional", "method": "negotiated",
                         "arrangement": "bundle", "version": "36.0"}
        hospital = (left | {"code": code, "amount": str(tables["43"][code] * 100)} for code in codes)
        payer = (right | {"code": code, "amount": str(tables["36"][code] * 125)} for code in codes)
        with TemporaryDirectory() as folder:
            output = Path(folder)
            (output / "hospital-rates").mkdir()
            for path, rows in ((output / "hospital-rates" / f"{revision}.jsonl.gz", hospital),
                               (output / "payer-rates.jsonl.gz", payer)):
                with gzip.open(path, "wt", encoding="utf-8") as out:
                    out.writelines(json.dumps(row) + "\n" for row in rows)
            result, = evaluate_prospective(output, {"comparisons": [scope]})
        self.assertEqual(result["relationship"], "weight_table")
        self.assertEqual(result["weight_table"]["base_ratio"], "1.250")
        self.assertEqual(result["weight_table"]["hospital_version"], "43")
        self.assertEqual(result["weight_table"]["payer_version"], "36")
        self.assertEqual(result["paired_amount_agreement"]["supporting_codes"], len(codes))
        self.assertNotIn("parameter", result)


if __name__ == "__main__":
    unittest.main()
