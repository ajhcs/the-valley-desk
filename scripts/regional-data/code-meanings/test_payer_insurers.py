import json
import unittest
import payer_insurers as p


class PayerInsurersTest(unittest.TestCase):
    def test_every_filed_name_has_an_insurer_or_a_recorded_cannot_tell(self):
        names = json.loads(p.MAP.read_text(encoding="utf-8"))["names"]
        built = p.build()["names"]
        self.assertEqual(len(built), len({(r["payer"], r["plan"]) for r in names}))
        for value in built.values():
            self.assertIn(value[1], ("i", "g", "c"))
            self.assertEqual(bool(value[0]), value[1] != "c")

    def test_no_guess_for_names_that_do_not_say(self):
        built = p.build()["names"]
        self.assertEqual(built["St Agnes" + p.KEY + "Medicare"], ["", "c"])
        self.assertEqual(built["Health Net" + p.KEY + "Health Net"], ["", "c"])
        self.assertEqual(built["ALIGN SENIOR CARE" + p.KEY + "ALLY ALIGN HEALTH"], ["Align Senior Care", "i"])

    def test_the_three_blue_payers_stay_three(self):
        built = p.build()["names"]
        shown = {v[0] for v in built.values()}
        self.assertTrue({"Independence Blue Cross", "AmeriHealth", "AmeriHealth Caritas"} <= shown)

    def test_the_shipped_file_matches_the_build(self):
        self.assertEqual(p.main(["--check"]), 0)


if __name__ == "__main__":
    unittest.main()
