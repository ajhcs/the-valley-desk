"""Tests for drug line parsing and the per-unit rules. Run: python3 -B -m unittest test_drugs"""

from decimal import Decimal as D
import json
import unittest

from drug_lines import csv_lines, dollar, json_lines
from drug_prices import (choose_divisor, plan_type, dosage, file_convention, quarter_for, stated_billing_units,
                         strength_mg_per_ml)


class LineTests(unittest.TestCase):
    def test_dollars(self):
        self.assertEqual(dollar("$1,234.50"), D("1234.50"))
        self.assertEqual(dollar(125.28), D("125.28"))
        for bad in ("", None, "N/A", "-3", "NaN", "Infinity"):
            self.assertIsNone(dollar(bad), bad)

    def test_tall_csv(self):
        cols = ["Description", "Code|1", "Code|1|Type", "Code|2", "Code|2|Type", "Drug_Unit_Of_Measurement",
                "Drug_Type_Of_Measurement", "Standard_Charge|Gross", "Payer_Name", "Plan_Name",
                "Standard_Charge|Negotiated_Dollar", "Standard_Charge|Methodology", "Setting"]
        row = ["DENOSUMAB", "J0897", "HCPCS", "55513-730-01", "NDC", "1", "ea", "16630", "Aetna", "PPO", "120.5",
               "Fee Schedule", "Outpatient"]
        [line] = csv_lines(cols, row)
        self.assertEqual(line["codes"], [("J0897", "HCPCS"), ("55513-730-01", "NDC")])
        self.assertEqual((line["drug_unit"], line["drug_type"], line["setting"]), ("1", "EA", "outpatient"))
        self.assertEqual(line["amounts"], [
            {"kind": "gross", "amount": "16630"},
            {"kind": "negotiated", "amount": "120.5", "payer": "Aetna", "plan": "PPO", "methodology": "fee schedule"}])

    def test_wide_csv_keeps_payer_and_plan_case(self):
        cols = ["code|1", "code|1|type", "standard_charge|gross", "standard_charge|Devon|All Plans|negotiated_dollar",
                "standard_charge|Devon|All Plans|methodology", "standard_charge|Other|X|negotiated_dollar"]
        [line] = csv_lines(cols, ["J0897", "HCPCS", "114.05", "111.77", "percent of total billed charges", ""])
        self.assertEqual(line["amounts"][1], {"kind": "negotiated", "amount": "111.77", "payer": "Devon",
                                              "plan": "All Plans", "methodology": "percent of total billed charges"})
        self.assertEqual(len(line["amounts"]), 2)

    def test_json_item(self):
        item = {"description": "X", "drug_information": {"unit": 1.0, "type": "ea"},
                "code_information": [{"code": "J0595", "type": "HCPCS"}],
                "standard_charges": [{"gross_charge": 125.28, "setting": "both",
                                      "payers_information": [{"payer_name": "A", "plan_name": "B",
                                                              "standard_charge_dollar": 10, "methodology": "other"}]},
                                     {"discounted_cash": 99, "setting": "inpatient"}]}
        lines = json_lines(json.dumps(item))
        self.assertEqual(len(lines), 2)
        self.assertEqual((lines[0]["drug_unit"], lines[0]["drug_type"]), ("1.0", "EA"))
        self.assertEqual([a["kind"] for a in lines[0]["amounts"]], ["gross", "negotiated"])
        self.assertEqual(lines[1]["amounts"], [{"kind": "cash", "amount": "99"}])


class UnitTests(unittest.TestCase):
    def test_dosage(self):
        self.assertEqual(dosage("10 MG"), (D(10), "MG"))
        self.assertEqual(dosage("0.25 MG"), (D("0.25"), "MG"))
        self.assertEqual(dosage("1 SQ CM"), (D(1), "SQ CM"))
        self.assertIsNone(dosage("3 mg/1 mg"))
        self.assertIsNone(dosage("1 microCurie"))

    def test_strength(self):
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "25", "active_ingred_unit": "mg/mL"}), D(25))
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "120", "active_ingred_unit": "mg/1.7mL"}),
                         D(120) / D("1.7"))
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "1", "active_ingred_unit": "g/10mL"}), D(100))
        self.assertIsNone(strength_mg_per_ml({"active_numerator_strength": "3; 1", "active_ingred_unit": "mg/mL; mg/mL"}))
        self.assertIsNone(strength_mg_per_ml({"active_numerator_strength": "100", "active_ingred_unit": "[USP'U]/1"}))

    def test_stated_billing_units(self):
        mg1, mg500, ml05, unit1, mcg1 = (D(1), "MG"), (D(500), "MG"), (D("0.5"), "ML"), (D(1), "UNIT"), (D(1), "MCG")
        line = lambda t, u: {"drug_type": t, "drug_unit": u}
        sbu = stated_billing_units
        self.assertEqual(sbu(line("ME", "120"), mg1, [], [], []), (D(120), "same_unit"))
        self.assertEqual(sbu(line("GR", "10"), mg500, [], [], []), (D(20), "same_unit"))
        self.assertEqual(sbu(line("ME", "0.25"), mcg1, [], [], []), (D(250), "same_unit"))
        self.assertEqual(sbu(line("UN", "100"), unit1, [], [], []), (D(100), "same_unit"))
        # Vaccines are billed per dose: a 0.7 mL high-dose syringe is still one dose.
        self.assertEqual(sbu(line("ML", "0.7"), ml05, [], [], []), (None, "per_dose_code"))
        self.assertEqual(sbu(line("EA", "2"), mg1, [D(100)], [D(100)], []), (D(200), "ndc_item"))
        # A 2 x 200 mg kit: 'each' could be one syringe or the kit.
        self.assertEqual(sbu(line("EA", "1"), mg1, [D(200)], [D(400)], []), (None, "ndc_item_or_package"))
        self.assertEqual(sbu(line("EA", "1"), mg1, [D(100), D(200)], [D(100)], []), (None, "ndc_terms_disagree"))
        self.assertEqual(sbu(line("EA", "1"), mg1, [], [], []), (None, "ndc_terms_missing"))
        self.assertEqual(sbu(line("ML", "4"), mg1, [], [], [D(25)]), (D(100), "ndc_strength"))
        self.assertEqual(sbu(line("ML", "4"), mg1, [], [], []), (None, "ndc_strength_missing"))
        self.assertEqual(sbu(line("UN", "1"), mg1, [], [], []), (None, "unit_mismatch"))
        self.assertEqual(sbu(line(None, None), mg1, [], [], []), (None, "no_quantity"))
        self.assertEqual(sbu(line("ME", "abc"), mg1, [], [], []), (None, "bad_quantity"))
        self.assertEqual(sbu(line("ME", "1"), None, [], [], []), (None, "no_dosage"))

    def test_file_convention(self):
        scaling = {d: {(D(u), D(u) * 10) for u in (1, 4, 10)} for d in "abc"}
        flat = {d: {(D(u), D(7)) for u in (1, 4, 10)} for d in "abc"}
        self.assertEqual(file_convention(scaling)["decision"], "stated")
        self.assertEqual(file_convention(flat)["decision"], "per_unit")
        self.assertEqual(file_convention({"a": scaling["a"], "b": scaling["b"]})["decision"], "untested")
        half = {d: {(D(u), D(u).sqrt()) for u in (1, 4, 16)} for d in "abc"}
        self.assertEqual(file_convention(half)["decision"], "mixed")

    def test_quarter_for(self):
        quarters = {"2025-01", "2025-04", "2026-10"}
        self.assertEqual(quarter_for("2025-05-30", quarters), "2025-04")
        self.assertEqual(quarter_for("2026-03-01", quarters), "2025-04")
        self.assertEqual(quarter_for("2026-12-15", quarters), "2026-10")
        self.assertIsNone(quarter_for("2024-12-31", quarters))


class PlanTypeTests(unittest.TestCase):
    def test_plan_type(self):
        self.assertEqual(plan_type("Aetna", "Medicare Advantage HMO"), "medicare")
        self.assertEqual(plan_type("Keystone First", "Medicaid"), "medicaid")
        self.assertEqual(plan_type("PA Medical Assistance", "Medicaid"), "medicaid")
        self.assertEqual(plan_type("Aetna", "Better Health CHIP"), "medicaid")
        self.assertEqual(plan_type("Cigna", "PPO"), "other")
        self.assertEqual(plan_type("Horizon NJ Health", "Horizon NJ Health"), "medicaid")
        self.assertEqual(plan_type("UnitedHealthcare Community (fka AmeriChoice MA)", ""), "medicaid")
        self.assertEqual(plan_type("Keystone First", "Keystone First VIP Choice"), "medicare")
        self.assertEqual(plan_type("UPMC", "UPMC MEDICAID ADVANTAGE"), "medicaid")
        self.assertEqual(plan_type("JMR001", "Dual SNP"), "medicare")
        self.assertEqual(plan_type("Highmark", "Medicare Advantage PPO"), "medicare")
        self.assertEqual(plan_type(None, None), "other")


class DivisorTests(unittest.TestCase):
    candidates = {D(1): ["unit"], D(60): ["stated", "ndc_item"]}

    def test_only_one_reading_in_band(self):
        # A 60 mg vial charged at $13,626 against a $60.70 limit per mg: only the vial reading is plausible.
        self.assertEqual(choose_divisor(D(13626), D("60.70"), self.candidates, "gross", None, "untested"),
                         (D(60), "only_in_band"))
        # A fee-schedule rate of $60.29 on the same row is per mg.
        self.assertEqual(choose_divisor(D("60.29"), D("60.70"), self.candidates, "negotiated", "fee schedule", "stated"),
                         (D(1), "only_in_band"))

    def test_file_rule_breaks_ties_for_charges_only(self):
        both = {D(1): ["unit"], D(4): ["stated"]}
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "stated"), (D(4), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "per_unit"), (D(1), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "negotiated", "percent of total billed charges", "stated"),
                         (D(4), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "negotiated", "fee schedule", "stated"),
                         (None, "several_in_band"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "mixed"), (None, "several_in_band"))

    def test_file_rule_narrows_charges(self):
        # A stated-quantity file listing a 10 mg vial with no quantity or NDC: one unit is not accepted.
        self.assertEqual(choose_divisor(D(2370), D("60.29"), {D(1): ["unit"]}, "gross", None, "stated"),
                         (None, "file_rule_excludes_all"))
        # The same amount as a fee-schedule rate is not narrowed.
        self.assertEqual(choose_divisor(D(60), D("60.29"), {D(1): ["unit"]}, "negotiated", "fee schedule", "stated"),
                         (D(1), "only_in_band"))
        # A per-unit file: a price outside the band at one unit is not rescued by a vial reading.
        self.assertEqual(choose_divisor(D("924.22"), D("5.24"), {D(1): ["unit"], D(400): ["ndc_item"]}, "gross", None,
                                        "per_unit"), (None, "none_in_band"))

    def test_gross_floor(self):
        # A gross charge at a third of Medicare's payment is not read as a vial price.
        cands = {D(1): ["unit"], D(150): ["ndc_item"]}
        self.assertEqual(choose_divisor(D(2152), D("44.44"), cands, "gross", None, "untested"), (None, "none_in_band"))
        self.assertEqual(choose_divisor(D(2152), D("44.44"), cands, "negotiated", "other", "untested"),
                         (D(150), "only_in_band"))

    def test_none_in_band_and_zero(self):
        self.assertEqual(choose_divisor(D(1), D(1000), self.candidates, "gross", None, "stated"), (None, "none_in_band"))
        self.assertEqual(choose_divisor(D(0), D(10), self.candidates, "gross", None, "stated"), (None, "zero_amount"))


if __name__ == "__main__":
    unittest.main()
