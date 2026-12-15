import json
import unittest
from facts import csv_layout, project


class PriceFacts(unittest.TestCase):
    def test_sparse_wide_columns_and_conditional_rates(self):
        columns = ["description", "standard_charge | A | Plan | negotiated_dollar",
                   "standard_charge|A|Plan|negotiated_algorithm", "standard_charge|A|Plan|negotiated_percentage",
                   "median_amount | A | Plan", "additional_payer_notes|A|Plan", "count|A|Plan",
                   "standard_charge|B|negotiated_dollar", "standard_charge|B|methodology"]
        layout = csv_layout(columns)
        row = {"c": [["0040", "RC"]], "v": ["omitted", "120.000", "secret", "75", "0", "private", "1 through 10", "0"]}
        codes, v = project(row, layout)
        fields = dict(zip([k for k, _, _ in layout], v))
        self.assertEqual(codes, row["c"])
        self.assertEqual(fields, {"standard_charge|A|Plan|negotiated_dollar": "120.000",
            "standard_charge|A|Plan|formula_required": "yes", "standard_charge|A|Plan|negotiated_percentage": "75",
            "standard_charge|A|Plan|median_amount": "0", "standard_charge|A|Plan|count": "1 through 10",
            "standard_charge|B|negotiated_dollar": "0", "standard_charge|B|methodology": ""})

    def test_json_preserves_plan_scope_and_rate_basis(self):
        item = {"description": "hidden", "standard_charges": [{"estimated_discounted_cash": 100,
                "payers_information": [{"payer_name": "A", "methodology": "Per Diem",
                    "standard_charge_algorithm": "hidden", "standard_charge_dollar": 0},
                    {"payer_name": "B", "standard_charge_percentage": 20, "additional_payer_notes": "hidden"}]}]}
        _, raw = project({"c": [], "v": json.dumps(item)}, None)
        self.assertNotIn("hidden", raw)
        charge = json.loads(raw)["standard_charges"][0]
        self.assertEqual(charge["estimated_discounted_cash"], "100")
        self.assertEqual(charge["payers_information"], [
            {"payer_name":"A", "methodology":"per diem", "formula_required":"yes", "standard_charge_dollar":"0"},
            {"payer_name":"B", "standard_charge_percentage":"20"}])

    def test_unknown_fields_and_text_in_amounts_are_rejected(self):
        for col in ("new_notes", "standard_charge|unreviewed"):
            with self.assertRaises(ValueError):
                csv_layout([col])
        with self.assertRaises(ValueError):
            project({"c": [], "v": ["free text"]}, csv_layout(["standard_charge|gross"]))
        with self.assertRaises(ValueError):
            project({"c": [], "v": '{"vendor_text":"omit"}'}, None)
        with self.assertRaises(ValueError):
            csv_layout(["standard_charge|A|gross", "standard_charge | A | gross"])

    def test_local_description_is_replaced(self):
        row = {"c": [["An example procedure", "LOCAL"]], "v": ["0"]}
        codes, _ = project(row, csv_layout(["standard_charge|gross"]))
        self.assertRegex(codes[0][0], r"^TVD-LOCAL-[a-f0-9]{16}$")
