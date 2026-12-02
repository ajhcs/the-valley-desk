import csv
import io
import unittest

from collect import csv_charges


class SourceHeaderTests(unittest.TestCase):
    def test_missing_plan_and_ambiguous_plan_boundaries(self):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerows([
            ["hospital_name", "last_updated_on"],
            ["Test Hospital", "2026-09-15"],
            ["description", "code|1", "code|1|type", "setting",
             "standard_charge|Tricare|negotiated_dollar", "standard_charge|Tricare|methodology",
             "standard_charge|Cigna|Commercial|Non|PPO|negotiated_dollar",
             "standard_charge |Cigna|Commercial|Non|PPO|negotiated_percentage",
             "standard_charge|Other payer|Plan 1|negotiated_dollar"],
            ["Service", "70450", "CPT", "outpatient", "97.9104", "Fee Schedule", "205.46", "41", "0"],
        ])
        stream.seek(0)
        _, entries = csv_charges(stream)
        _, _, pointer, _, _, plans = next(entries)
        self.assertEqual(pointer, "r4")
        self.assertEqual([(payer, plan) for payer, plan, terms in plans],
                         [("Tricare", None), (None, None), ("Other payer", "Plan 1")])
        self.assertEqual(plans[0][2]["negotiated_dollar"], "97.9104")
        self.assertEqual(plans[1][2], {"negotiated_dollar": "205.46", "negotiated_percentage": "41",
                                      "source_payer_plan_label": "Cigna|Commercial|Non|PPO"})
        self.assertEqual(plans[2][2]["negotiated_dollar"], "0")


if __name__ == "__main__":
    unittest.main()
