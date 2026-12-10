"""Exercise the frozen prospective rules with synthetic schedules."""

import copy
import gzip
import json
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

import schedule_relationships
from compare_rates import evaluate_prospective
from schedule_relationships import (
    assess_prospective,
    date_order,
    identifier_format,
    one_amount_per_code,
)


def schedule(amounts):
    return {f"MS-DRG:{i}": {Decimal(str(value))} for i, value in enumerate(amounts, 1)}


def scope():
    side = {"version": "example-v1", "version_source": "version-document",
            "terms": {"start": "2026-01-01", "end": "2026-12-31", "source": "contract-terms", "unit": "case"}}
    return {"contract_evidence": "independent-contract-document", "reference_day": "2026-12-01",
            "hospital": copy.deepcopy(side), "payer": copy.deepcopy(side) | {"ein": "123456789", "npi": "1234567893"}}


class ProspectiveRelationshipTests(unittest.TestCase):
    def test_relation_exact(self):
        hospital = schedule([100] * 10 + [110, 120])
        payer = schedule([100] * 12)
        result = assess_prospective(hospital, payer, scope())
        self.assertEqual(result["relationship"], "exact")
        self.assertEqual(result["paired_amount_agreement"], {"supporting_codes": 10, "evaluable_codes": 12})
        self.assertEqual(result["unexplained_codes"], 2)
        self.assertEqual(result["paired_flat_patterns"], [{"parameter": "100", "supporting_codes": 12}])

    def test_relation_offset(self):
        hospital = schedule([100 if i % 2 else 101 for i in range(10)])
        payer = schedule(["98.5" if i % 2 else "99.5" for i in range(10)])
        result = assess_prospective(hospital, payer, scope(), prediction={"kind": "fixed_offset", "parameter": "-2"})
        self.assertEqual(result["relationship"], "fixed_offset")
        self.assertEqual(result["parameter"], "-2")
        self.assertEqual(result["prediction"]["supporting_codes"], 10)

    def test_prediction_misses_leave_observed_residual_unchanged(self):
        hospital = payer = schedule(range(100, 110))
        prediction = {"kind": "fixed_offset", "parameter": "2"}

        observed = assess_prospective(hospital, payer, scope())
        replay = assess_prospective(hospital, payer, scope(), prediction=prediction)

        self.assertEqual(observed["relationship"], "exact")
        self.assertEqual(observed["unexplained_codes"], 0)
        self.assertEqual(replay["unexplained_codes"], observed["unexplained_codes"])
        self.assertEqual(replay["paired_amount_agreement"], {"supporting_codes": 10, "evaluable_codes": 10})
        self.assertEqual(replay["shared_dispositions"], {"evaluable": 10})
        self.assertEqual(replay["prediction"], prediction | {
            "supporting_codes": 0, "non_supporting_codes": 10, "evaluable_codes": 10,
        })

    def test_relation_ratio(self):
        result = assess_prospective(schedule(range(100, 110)),
                                    schedule([Decimal(i) * Decimal("1.5") for i in range(100, 110)]), scope())
        self.assertEqual(result["relationship"], "fixed_ratio")
        self.assertEqual(result["parameter"], "3/2")
        self.assertEqual(result["ratio_basis"], "exact_source_precision")
        values = [Decimal(i) / 100 for i in range(60, 90, 3)]
        payer = [Decimal(i) / 100 for i in range(20, 30)]
        repeating_fraction = assess_prospective(schedule(values), schedule(payer), scope())
        self.assertEqual(repeating_fraction["parameter"], "1/3")
        no_ratio = assess_prospective(schedule(range(-10, 0)), schedule(range(-30, 0, 3)), scope())
        self.assertEqual(no_ratio["relationship"], "unexplained")

    def test_rounded_case_ratio_qualifies_without_exact_rational(self):
        hospital = schedule(range(1000, 5000, 100))
        payer = schedule([Decimal(amount) * Decimal("1.022") + Decimal(index) / 100
                          for index, amount in enumerate(range(1000, 2000, 100))])
        prediction = {"kind": "fixed_ratio", "ratio_basis": "posted_case_three_decimals", "parameter": "1.066"}

        result = schedule_relationships.assess_posted_case(hospital, payer, prediction=prediction)

        self.assertEqual(result["basis"], "posted_case_assumption")
        self.assertEqual(result["relationship"], "fixed_ratio")
        self.assertEqual(result["ratio_basis"], "posted_case_three_decimals")
        self.assertEqual(result["parameter"], "1.022")
        self.assertEqual(result["paired_amount_agreement"], {"supporting_codes": 10, "evaluable_codes": 10})
        self.assertEqual(result["unexplained_codes"], 0)
        self.assertEqual(result["prediction"], prediction | {
            "supporting_codes": 0, "non_supporting_codes": 10, "evaluable_codes": 10,
        })
        self.assertEqual(result["exact_rational_ratio"]["strongest_supporting_codes"], 1)
        self.assertEqual(result["hospital_only_codes"], 30)
        self.assertEqual(assess_prospective(hospital, payer, scope())["relationship"], "unexplained")

        lower_coverage = schedule_relationships.assess_posted_case(
            hospital | {"MS-DRG:41": {Decimal(5000)}}, payer)
        self.assertEqual(lower_coverage["relationship"], "insufficient")

        payer["MS-DRG:1"].add(Decimal(1100))
        multivalue = schedule_relationships.assess_posted_case(hospital, payer)
        self.assertEqual(multivalue["relationship"], "insufficient")
        self.assertEqual(multivalue["shared_dispositions"], {"evaluable": 9, "multivalue": 1})

    def test_rounded_case_ratio_requires_diversity_and_case_units(self):
        hospital = schedule([1000] * 10)
        payer = schedule([Decimal("1066") + Decimal(index) / 100 for index in range(10)])
        level_hospital = schedule_relationships.assess_posted_case(hospital, payer)
        self.assertNotIn("fixed_ratio", {row["kind"] for row in level_hospital["dominant_candidates"]})

        hospital = schedule(range(1000, 2000, 100))
        payer = schedule([Decimal(amount) * Decimal("1.066") + Decimal(index) / 100
                          for index, amount in enumerate(range(1000, 2000, 100))])
        daily_scope = scope()
        for side in ("hospital", "payer"):
            daily_scope[side]["terms"]["unit"] = "day"
        daily = assess_prospective(hospital, payer, daily_scope)
        self.assertNotIn("fixed_ratio", {row["kind"] for row in daily["dominant_candidates"]})

    def test_rounded_case_ratio_prediction_uses_exact_boundary_arithmetic(self):
        hospital_amounts = range(1000, 2200, 100)
        ratios = ["1.0655"] * 4 + ["1.066499999999999"] * 6 + ["1.0665"] * 2
        payer = schedule([Decimal(amount) * Decimal(ratio) for amount, ratio in zip(hospital_amounts, ratios)])
        prediction = {"kind": "fixed_ratio", "ratio_basis": "posted_case_three_decimals", "parameter": "1.066"}

        result = schedule_relationships.assess_posted_case(schedule(hospital_amounts), payer, prediction=prediction)

        self.assertEqual(result["relationship"], "fixed_ratio")
        self.assertEqual(result["ratio_basis"], "posted_case_three_decimals")
        self.assertEqual(result["unexplained_codes"], 2)
        self.assertEqual(result["prediction"], prediction | {
            "supporting_codes": 10, "non_supporting_codes": 2, "evaluable_codes": 12,
        })

        hospital = schedule(range(1000, 2300, 100))
        payer["MS-DRG:13"] = {Decimal(2200) * Decimal("1.070")}
        below_support = schedule_relationships.assess_posted_case(hospital, payer, prediction=prediction)
        self.assertEqual(below_support["relationship"], "unexplained")
        self.assertEqual(below_support["prediction"], prediction | {
            "supporting_codes": 10, "non_supporting_codes": 3, "evaluable_codes": 13,
        })

    def test_rounded_case_ratio_does_not_hide_coqualifying_offset(self):
        hospital = schedule([100, 101] * 5)
        payer = schedule([Decimal(amount) * Decimal("1.022") + Decimal(index) / 10000
                          for index, amount in enumerate([100, 101] * 5)])

        result = schedule_relationships.assess_posted_case(hospital, payer)

        self.assertEqual(result["relationship"], "ambiguous")
        self.assertEqual({row["kind"] for row in result["dominant_candidates"]},
                         {"fixed_offset", "fixed_ratio"})

        exact = schedule_relationships.assess_posted_case(schedule([100] * 10 + [110, 120]), schedule([100] * 12))
        self.assertEqual(exact["relationship"], "exact")
        self.assertEqual({row["kind"] for row in exact["dominant_candidates"]}, {"exact", "flat_payer"})

    def test_payer_level_repeat_and_relation_flat_payer(self):
        hospitals = schedule(range(100, 125))
        payers = schedule([200] * 10 + list(range(250, 280, 2)) + [200])
        result = assess_prospective(hospitals, payers, scope())
        self.assertEqual(result["relationship"], "unexplained")
        self.assertEqual(result["paired_flat_patterns"], [{"parameter": "200", "supporting_codes": 10}])
        self.assertEqual(result["payer_level_repeats"],
                         {"eligible_codes": 26, "levels": [{"parameter": "200", "supporting_codes": 11, "qualifies": True}]})
        nine = assess_prospective(schedule(range(100, 110)), schedule([200] * 9 + [201]), scope())
        self.assertEqual(nine["paired_flat_patterns"], [])
        self.assertFalse(nine["payer_level_repeats"]["levels"][0]["qualifies"])

    def test_relation_unit(self):
        scoped = scope()
        scoped["payer"]["terms"]["unit"] = "day"
        result = assess_prospective(schedule(range(100, 110)), schedule(range(100, 110)), scoped)
        self.assertEqual(result["relationship"], "different_payment_unit")
        self.assertEqual(result["shared_dispositions"], {"different_payment_unit": 10})
        self.assertEqual(result["units_known"], 10)
        self.assertEqual(result["paired_amount_agreement"], {"supporting_codes": 0, "evaluable_codes": 0})

    def test_relation_unexplained_and_insufficient_coverage(self):
        hospital = schedule(range(100, 111))
        payer = schedule([100 + index * index for index in range(11)])
        replay = assess_prospective(hospital, payer, scope(), prediction={"kind": "exact"})
        self.assertEqual(replay["relationship"], "unexplained")
        self.assertEqual(replay["unexplained_codes"], 11)
        self.assertEqual(replay["prediction"], {"kind": "exact", "supporting_codes": 2,
                                                "non_supporting_codes": 9, "evaluable_codes": 11})
        insufficient = assess_prospective(schedule(range(100, 150)), schedule(range(100, 110)), scope(),
                                          prediction={"kind": "exact"})
        self.assertEqual(insufficient["relationship"], "insufficient")
        self.assertEqual(insufficient["reason"], "insufficient_evaluable_coverage")
        self.assertIsNone(insufficient["unexplained_codes"])
        self.assertEqual(insufficient["prediction"], {"kind": "exact", "supporting_codes": 10,
                                                      "non_supporting_codes": 0, "evaluable_codes": 10})

    def test_schedule_threshold_boundaries(self):
        paired = schedule(range(100, 110))
        coverage_boundary = assess_prospective(schedule(range(100, 140)), paired, scope())
        self.assertEqual(coverage_boundary["relationship"], "exact")
        self.assertEqual(assess_prospective(schedule(range(100, 141)), paired, scope())["relationship"], "insufficient")
        self.assertEqual(assess_prospective(schedule(range(100, 109)), schedule(range(100, 109)), scope())["relationship"],
                         "insufficient")
        hospital = schedule(range(100, 115))
        payer = schedule([*range(100, 112), 200, 300, 400])
        self.assertEqual(assess_prospective(hospital, payer, scope())["relationship"], "exact")
        payer["MS-DRG:12"] = {Decimal(500)}
        self.assertEqual(assess_prospective(hospital, payer, scope())["relationship"], "unexplained")

    def test_frozen_prediction_parameter_requires_exact_text(self):
        hospital, payer = schedule(range(100, 110)), schedule(range(120, 130))
        with self.assertRaises(ValueError):
            assess_prospective(hospital, payer, scope(), prediction={"kind": "fixed_offset", "parameter": 20.99})
        with self.assertRaises(ValueError):
            assess_prospective(hospital, payer, scope(), prediction={"kind": "fixed_ratio", "parameter": 1.10})

    def test_coqualifying_offset_and_ratio_are_ambiguous(self):
        hospital = schedule([100] * 5 + [101] * 5)
        payer = schedule(["102"] * 5 + ["103.02"] * 5)
        replay = assess_prospective(hospital, payer, scope(), prediction={"kind": "exact"})
        self.assertEqual(replay["relationship"], "ambiguous")
        self.assertEqual({candidate["kind"] for candidate in replay["dominant_candidates"]},
                         {"fixed_offset", "fixed_ratio"})
        self.assertIsNone(replay["unexplained_codes"])
        self.assertEqual(replay["prediction"], {"kind": "exact", "supporting_codes": 0,
                                                "non_supporting_codes": 10, "evaluable_codes": 10})

    def test_unknown_dates_units_version_and_contract_are_distinct(self):
        hospital = schedule(range(100, 110))
        for reason, broken in (
            ("unknown_contract_scope", {"contract_evidence": ""}),
            ("unknown_code_version", {"payer": scope()["payer"] | {"version": ""}}),
            ("incompatible_code_version", {"payer": scope()["payer"] | {"version": "example-v2"}}),
            ("unknown_effective_terms", {"payer": scope()["payer"] | {"terms": {"source": "source-file",
                                                                                "published": "2026-01-01"}}}),
            ("outside_effective_terms", {"reference_day": "2027-01-01"}),
            ("unknown_payment_unit", {"payer": scope()["payer"] | {"terms": scope()["payer"]["terms"] | {"unit": ""}}}),
        ):
            with self.subTest(reason=reason):
                replay = assess_prospective(hospital, hospital, scope() | broken)
                self.assertEqual(replay["relationship"], "insufficient")
                self.assertEqual(replay["shared_dispositions"], {reason: 10})
                self.assertEqual(replay["paired_amount_agreement"]["evaluable_codes"], 0)

    def test_identifier_format(self):
        self.assertEqual(identifier_format("123456789", "1234567893"), {"invalid": [], "missing": []})
        self.assertEqual(identifier_format("12-3456789", "1234567890"), {"invalid": ["ein", "npi"], "missing": []})
        self.assertEqual(identifier_format("", None), {"invalid": [], "missing": ["ein", "npi"]})

    def test_one_amount_per_code(self):
        hospital = schedule(range(100, 110))
        hospital["MS-DRG:1"].add(Decimal(200))
        hospital["MS-DRG:2"].clear()
        self.assertEqual(one_amount_per_code(hospital), {"conflicting_codes": 1, "missing_amount_codes": 1})
        replay = assess_prospective(hospital, schedule(range(100, 110)), scope())
        self.assertEqual(replay["shared_dispositions"], {"evaluable": 8, "missing_amount": 1, "multivalue": 1})

    def test_date_order(self):
        self.assertEqual(date_order({"start": "2026-12-09", "end": ""}), {"invalid": [], "missing": ["end"], "reversed": False})
        self.assertEqual(date_order({"start": "2026-12-09", "end": "2026-02-30"}), {"invalid": ["end"], "missing": [], "reversed": False})
        self.assertTrue(date_order({"start": "2026-12-09", "end": "2026-11-09"})["reversed"])

    def test_prospective_scope_uses_only_selected_canonical_observations(self):
        sha = "a" * 64
        scoped = scope()
        scoped["hospital"].update({"sha256": sha, "payer_name": "Example Payer", "plan_name": "Scoped PPO"})
        scoped["payer"].update({"file": "canonical.json.gz", "group_id": 3, "network": "Documented label"})
        scoped.update({"id": "selected-contract", "code_system": "MS-DRG", "billing_class": "facility", "setting": "inpatient"})
        h_rows, p_rows = [], []
        for code in range(1, 11):
            h_rows.append({"code": f"MS-DRG:{code}", "payer": "Example Payer", "plan": "Scoped PPO",
                           "setting": "inpatient", "classes": ["facility"], "amount": str(100 + code)})
            p_rows.append({"code": f"MS-DRG:{code}", "file": "canonical.json.gz", "group_id": 3,
                           "network": "Documented label", "ein": "123456789", "npi": "1234567893",
                           "billing_class": "institutional", "setting": "inpatient", "amount": str(100 + code),
                           "version": "example-v1"})
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "hospital-rates").mkdir()
            h_path = folder / "hospital-rates" / f"{sha}.jsonl.gz"
            p_path = folder / "payer-rates.jsonl.gz"

            def write(path, records):
                path.write_bytes(gzip.compress("".join(json.dumps(row) + "\n" for row in records).encode()))

            write(h_path, h_rows + [h_rows[0] | {"plan": "Other PPO", "amount": "500"}])
            write(p_path, p_rows + [p_rows[0] | {"group_id": 4, "amount": "999"}])
            selection = {"comparisons": [scoped]}
            receipt, = evaluate_prospective(folder, selection)
            self.assertEqual(receipt["relationship"], "exact")
            self.assertEqual(receipt["shared_dispositions"], {"evaluable": 10})
            write(p_path, p_rows[:1] + [p_rows[1] | {"version": "other-version"}] + p_rows[2:])
            receipt, = evaluate_prospective(folder, selection)
            self.assertEqual(receipt["shared_dispositions"], {"incompatible_code_version": 10})


if __name__ == "__main__":
    unittest.main()
