"""Unit tests for the enrollment parsers, arithmetic checks and payer-name rules.

Run from this folder: python3 -B -m unittest test_enrollment
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_enrollment as b  # noqa: E402
import payer_rules as r  # noqa: E402


class Counts(unittest.TestCase):
    def test_parse_count(self):
        self.assertEqual(b.parse_count("1,234"), 1234)
        self.assertEqual(b.parse_count("17"), 17)
        self.assertEqual(b.parse_count("-"), 0)
        self.assertIsNone(b.parse_count("*"))
        self.assertIsNone(b.parse_count("***"))
        self.assertIsNone(b.parse_count(""))
        for bad in ("1,23", "12.5", "abc", "1 234"):
            with self.assertRaises(ValueError):
                b.parse_count(bad)

    def test_parse_percent(self):
        self.assertEqual(b.parse_percent("6.47%"), "6.47")
        self.assertEqual(b.parse_percent("0.00% New Plan"), "0.00")
        with self.assertRaises(ValueError):
            b.parse_percent("6.47")

    def test_share(self):
        self.assertEqual(b.share(1, 3), "0.3333")
        self.assertIsNone(b.share(1, 0))


class MedicareAdvantage(unittest.TestCase):
    def test_product(self):
        self.assertEqual(b.ma_product("Local CCP", "HMO/HMOPOS", "No", "No", None), "HMO")
        self.assertEqual(b.ma_product("Local CCP", "Local PPO", "No", "No", None), "PPO")
        self.assertEqual(b.ma_product("Local CCP", "Local PPO", "No", "Yes", None), "Employer group PPO")
        self.assertEqual(b.ma_product("Local CCP", "HMO/HMOPOS", "Yes", "No", "D-SNP"), "D-SNP")
        self.assertEqual(b.ma_product("Local CCP", "HMO/HMOPOS", "Yes", "No", None), "SNP (type not reported)")
        self.assertEqual(b.ma_product("National PACE", "National PACE", "No", "No", None), "PACE")
        self.assertEqual(b.ma_product("Regional CCP", "Regional PPO", "No", "No", None), "Regional PPO")

    def test_is_ma_excludes_drug_plans(self):
        self.assertTrue(b.is_ma("Local CCP", "HMO/HMOPOS"))
        self.assertTrue(b.is_ma("National PACE", "National PACE"))
        self.assertFalse(b.is_ma("Employer/Union Only Direct Contract PDP", "Employer/Union Only Direct Contract PDP"))
        self.assertFalse(b.is_ma("Medicare Prescription Drug Plan", "Medicare Prescription Drug Plan"))


SE_SORTED = """
                 SOUTHEAST
  45 Jefferson Health   County   42 United   47 Keystone   3D Geisinger*   3E UPMC*   TOTAL   Plans EverWell+
  09 Bucks            10   20   30   1   2   63
  15 Chester          1    2    3    1   1   8
  23 Delaware         5    5    5    5   5   25
  46 Montgomery       0    1    0    0   0   1
  51 Philadelphia     100  200  300  10  20  630
  TOTAL               116  228  338  17  28  727
                 SOUTHWEST
"""
SE_PLAIN = "SOUTHEAST\nCounty\n42 United\n45 Jefferson Health\nPlans EverWell+\n47 Keystone\n3D Geisinger*\n3E UPMC*\nTOTAL\n"


class Pennsylvania(unittest.TestCase):
    def test_southeast_table(self):
        rows, total = b.parse_pa_southeast(SE_SORTED, SE_PLAIN)
        self.assertEqual(rows["Bucks"], [10, 20, 30, 1, 2, 63])
        self.assertEqual(total, [116, 228, 338, 17, 28, 727])

    def test_southeast_row_must_add_up(self):
        with self.assertRaises(ValueError):
            b.parse_pa_southeast(SE_SORTED.replace("63\n", "64\n"), SE_PLAIN)

    def test_southeast_column_order_checked(self):
        swapped = SE_PLAIN.replace("42 United", "XX").replace("47 Keystone", "42 United\n47 Keystone")
        with self.assertRaises(ValueError):
            b.parse_pa_southeast(SE_SORTED, swapped)

    def test_named_rows(self):
        text = "Bucks   12,448\nBucks County 5\nGrand Total   410,424\n"
        self.assertEqual(b.parse_named_rows(text, ["Bucks", "Grand Total"], 1),
                         {"Bucks": [12448], "Grand Total": [410424]})


IHC = """
                        Get Covered New Jersey Enrollment         2,409
Ambetter from WellCare of New Jersey*         Off-Exchange Enrollment                   38
                                 Total Enrollment                     2,447
                        Get Covered New Jersey Enrollment      118,986
AmeriHealth HMO and Ins Company**           Off-Exchange Enrollment                  9,682
                                 Total Enrollment                   128,668
                        Get Covered New Jersey Enrollment      1
Horizon Blue Cross Blue Shield of New Jersey     Off-Exchange Enrollment     1
                                 Total Enrollment                   2
                        Get Covered New Jersey Enrollment      0
Oscar Garden State Ins Corporation             Off-Exchange Enrollment                  0
                                 Total Enrollment                   0
                        Get Covered New Jersey Enrollment         0
UnitedHealthcare Insurance Company           Off-Exchange Enrollment                  0
                                 Total Enrollment                   0
                        Get Covered New Jersey Enrollment      121,396
Total Individual Market Enrollment              Off-Exchange Enrollment                 9,721
                                 Total Enrollment                   131,117
"""

SEH = """CURRENT QUARTER
AmeriHealth HMO      10   0.04%   22   11    10   0.03%   22   11   33
AmeriHealth Ins Co   2,935  10.35%  10,630  6,638   17,268
Horizon Health Services   391 100.00%  1,423  1,127   99,127
Oscar Garden State Ins Corp.   -   0.00%   -   -   -
Oxford Health Ins Co   5,620  19.83%  22,414  17,668   40,082
Oxford Health Plans of NJ   -  0.00%  -  -  -
       Total Plans & Covered Lives   391  100.00%   156,510
PREVIOUS QUARTER
Horizon Health Services 1 2 3
"""


class Commercial(unittest.TestCase):
    def test_nj_individual(self):
        got = b.parse_nj_ihc_summary(IHC)
        self.assertEqual(got["AmeriHealth HMO and Ins Company"],
                         {"marketplace": 118986, "off_exchange": 9682, "total": 128668})

    def test_nj_individual_must_add_up(self):
        with self.assertRaises(ValueError):
            b.parse_nj_ihc_summary(IHC.replace("128,668", "128,669"))

    def test_nj_small_employer(self):
        got = b.parse_nj_seh(SEH)
        self.assertEqual(got["Horizon Health Services"], 99127)
        self.assertEqual(got["Oscar Garden State Ins Corp."], 0)
        self.assertEqual(got["Total Plans & Covered Lives"], 156510)

    def test_nj_off_marketplace(self):
        text = ("Members/Covered Lives HIOS Carrier Name Grand Total 16789 Ambetter from WellCare of New Jersey 38 "
                "1 AmeriHealth HMO and Ins Company 9,682 2 Horizon Blue Cross Blue Shield of New Jersey* 44,228 "
                "3 Oscar Garden State Ins Corporation 3,704 4 UnitedHealthcare Insurance Company 501 Grand Total 58,153")
        members, total = b.parse_nj_off_marketplace_members(text)
        self.assertEqual(total, 58153)
        self.assertEqual(members["Horizon Blue Cross Blue Shield of New Jersey"], 44228)

    def test_pid_tables(self):
        html = ("<h3>Individual Market Plans</h3><table><tr><th>Company Name</th><th>2026 Market Share</th></tr>"
                "<tr><th>Keystone Health Plan East</th><td>21.06%</td></tr></table>"
                "<h3>Small Group Market Plans</h3><table><tr><th>Company Name</th><th>2026 Market Share</th></tr>"
                "<tr><th>QCC</th><td>0.00% New Plan</td></tr></table>")
        got = b.parse_pid_shares(html)
        self.assertEqual(got["individual"], [{"company": "Keystone Health Plan East", "share_pct": "21.06"}])
        self.assertEqual(got["small_group"], [{"company": "QCC", "share_pct": "0.00"}])


class PayerRules(unittest.TestCase):
    def test_payer_ids(self):
        cases = {
            ("Keystone First VIP Choice", "Medicare Advantage"): "amerihealth-caritas",
            ("Keystone HMO Proactive", "HMO"): "independence",
            ("Blue Cross", "Ibc Ppo"): "independence",
            ("BLUE CROSS - NJ (HORIZON)", "INDEPENDENCE BLUE CROSS HMO/PPO"): "horizon",
            ("BLUE CROSS - AK (PREMERA)", "INDEPENDENCE BLUE CROSS HMO/PPO"): "blue-plan-out-of-area",
            ("Cigna HealthSpring Medicare Adv", "Medicare"): "cigna",
            ("Gateway Health Plan", "Medicare Advantage"): "highmark",
            ("Optum VA CCN", "Commercial"): "military-va",
            ("WTC Health Program", "Government"): "military-va",
            ("City of Philadelphia Behavioral Health", "City of Philadelphia Behavioral Health"): "community-behavioral-health",
            ("COMMUNITY BEHAVIORAL HEALTH", "COMMUNITY BEHAVIORAL HEALTH"): "community-behavioral-health",
            ("United Behavioral Health", "UBH"): "behavioral-health",
            ("JUP United Medicare", "Dual SNP"): "unitedhealthcare",
            ("Horizon Blue Cross Blue Shield of New Jersey (Horizon)", "Workers' Comp"): "workers-comp-auto",
            ("Health", "Partners"): None,
        }
        for (payer, plan), want in cases.items():
            self.assertEqual(r.payer_id(payer, plan), want, (payer, plan))

    def test_lines(self):
        self.assertEqual(r.line_of_business("centene", "PA Health and Wellness Commercial", "JAB001 Exchange",
                                            "medicaid"), "commercial")
        self.assertEqual(r.line_of_business("horizon", "Horizon NJ Health", "Medicaid", "medicaid"), "medicaid")
        self.assertEqual(r.line_of_business("medicare-generic", "Medicare", "Medicare", "medicare"), "medicare_ffs")
        self.assertEqual(r.line_of_business("aetna", "Aetna", "PPO", "other"), "other")
        self.assertEqual(r.line_of_business("aetna", "Aetna", "Commercial PPO", "other"), "commercial")
        self.assertEqual(r.line_of_business("unitedhealthcare", "UHC Dual Complete", "Medicare Advantage",
                                            "medicare"), "medicare_advantage")

    def test_state_hint(self):
        self.assertEqual(r.state_hint("UHC Community Plans PA", "All plan types"), "PA")
        self.assertEqual(r.state_hint("Fidelis Care of NJ", "Managed Medicaid"), "NJ")
        self.assertIsNone(r.state_hint("United Healthcare", "Medicaid"))


class MapOne(unittest.TestCase):
    parents = {"Independence Health Group, Inc.": {"published_total": 100},
               "Health Care Service Corporation": {"published_total": 50}}
    se = {m: {"total": 10} for m in r.PA_SE_MCO.values()}
    cms = {("NJ", "Horizon NJ Health"): {"total": 860036}, ("PA", "Philadelphia County HealthChoices"): {"total": 645875}}

    def run_map(self, payer, plan, ptype):
        return b.map_one(payer, plan, ptype, self.parents, self.se, self.cms,
                         {"Keystone Health Plan East"}, {"Horizon Blue Cross Blue Shield of New Jersey"}, 7)

    def test_medicare_advantage(self):
        e = self.run_map("IBC Medicare", "Medicare Advantage", "medicare")
        self.assertEqual((e["status"], e["group"]["key"]), ("clear", "Independence Health Group, Inc."))
        e = self.run_map("CIGNA MEDICARE ADVANTAGE", "CIGNA MEDICARE ADVANTAGE", "medicare")
        self.assertEqual(e["group"]["key"], "Health Care Service Corporation")
        e = self.run_map("Humana", "Medicare", "medicare")
        self.assertEqual(e["status"], "no_public_enrollment")

    def test_medicaid(self):
        e = self.run_map("Keystone First", "Medicaid Managed Care Plan", "medicaid")
        self.assertEqual(e["group"]["key"], "pa_healthchoices_southeast:Keystone")
        e = self.run_map("Horizon NJ Health", "Medicaid", "medicaid")
        self.assertEqual(e["group"]["statewide_2024"], 860036)
        e = self.run_map("United Healthcare", "Medicaid", "medicaid")
        self.assertEqual(e["status"], "unclear")
        e = self.run_map("Keystone First", "CHIP", "medicaid")
        self.assertEqual(e["status"], "no_public_enrollment")
        e = self.run_map("Keystone First", "Medicaid & CHIP", "medicaid")
        self.assertEqual(e["status"], "clear")

    def test_philadelphia_behavioral_plan_is_medicaid(self):
        for name in ("Community Behavioral Health", "COMMUNITY BEHAVIORAL HEALTH", "City of Philadelphia Behavioral Health", "CBH"):
            e = self.run_map(name, name, "medicaid")
            self.assertEqual((e["line"], e["status"], e["group"]["key"], e["group"]["county_2024"]),
                             ("medicaid", "clear", "pa_behavioral_healthchoices:Philadelphia County HealthChoices", 645875))
        # Other behavioral health networks do not run Philadelphia's plan.
        for name in ("Quest Behavioral Health", "Community Care Behavioral Health"):
            self.assertNotEqual(r.line_of_business(r.payer_id(name, name), name, name, "other"), "medicaid")

    def test_the_same_blue_words_are_equally_unclear(self):
        for payer in ("BLUE CROSS - PA (INDEPENDENCE)", "BLUE CROSS - NY (ANTHEM)", "BLUE CROSS - FEDERAL",
                      "BLUE SHIELD - CA", "BLUE CROSS - PA (CAPITAL)", "BLUE CROSS - NJ (HORIZON)"):
            e = self.run_map(payer, "INDEPENDENCE BLUE CROSS HMO/PPO", "unknown")
            self.assertEqual((e["line"], e["status"], e["group"]), ("other", "unclear", None), payer)
        e = self.run_map("BLUE CROSS - NY (ANTHEM)", "Commercial HMO/PPO", "other")
        self.assertEqual((e["ratios_plan_group"], e["status"]), ("commercial_other", "no_public_enrollment"))

    def test_the_same_type_in_other_words(self):
        for payer, plan in (("Independence Blue Cross", "HMO PPACA"), ("IBC", "JAB001 PPACA"),
                            ("Blue Cross Blue Shield of Pennsylvania (Independence)", "Tiered PPACA"),
                            ("IBC", "JAB001 Indem_Trad"), ("Independence Blue Cross", "IBC Traditional"),
                            ("Horizon BCBS of NJ PRO", "JCP2 Abington Traditional_PPO"),
                            ("Horizon Blue Cross Blue Shield of New Jersey", "State Benefit Plan")):
            e = self.run_map(payer, plan, "other")
            self.assertEqual((e["line"], e["line_differs_from_ratios"]), ("commercial", False), plan)
            self.assertEqual(r.stated_type(payer, plan)[0], "other")
        for payer, plan in (("Independence Blue Cross", "HMO"), ("Horizon Blue Cross", "Omnia"), ("Cigna", "Shared Administration")):
            self.assertIsNone(r.stated_type(payer, plan)[0], plan)

    def test_todays_options_is_medicare_without_a_count(self):
        for payer, plan in (("Todays Option", "Todays Option"), ("TODAYS OPTIONS", "MEDICARE"), ("Today’s Options", "Today's Options")):
            e = self.run_map(payer, plan, "medicare")
            self.assertEqual((e["payer_id"], e["line"], e["status"], e["group"]), ("todays-options", "medicare_advantage", "unclear", None))
            self.assertEqual(r.stated_type(payer, plan)[0], "medicare")

    def test_a_plan_that_says_commercial_is_commercial(self):
        for payer, plan in (("Inspira Life", "Commercial"), ("Jefferson Health Partners", "Commerical")):
            self.assertEqual(r.stated_type(payer, plan)[0], "other")
            e = self.run_map(payer, plan, "other")
            self.assertEqual((e["line"], e["line_differs_from_ratios"]), ("commercial", False))
        self.assertEqual(self.run_map("Inspira Life", "PACE", "medicare")["line"], "pace")

    def test_other_lines(self):
        self.assertEqual(self.run_map("Medicare", "Medicare", "medicare")["group"]["region_count"], 7)
        self.assertEqual(self.run_map("MultiPlan", "MultiPlan", "other")["status"], "no_public_enrollment")
        self.assertEqual(self.run_map("Independence Blue Cross", "Commercial PPO", "other")["group"]["pa_companies"],
                         ["Keystone Health Plan East"])
        self.assertEqual(self.run_map("Cigna", "Commercial PPO", "other")["status"], "no_public_enrollment")
        self.assertIn("split", self.run_map("Health", "Partners", "medicaid")["reason"])

    def test_brand_alone_never_confirms_a_product(self):
        cases = [
            ("Cigna", "Cigna HealthSpring"),
            ("Cigna HealthSpring", "Cigna HealthSpring"),
            ("Clover Health Plan", "Clover Health Plan"),
            ("Devoted", "Health"),
            ("Highmark", "Wholecare"),
            ("Highmark Wholecare", "All plan types"),
            ("Independence Blue Cross", "Blue Cross 65"),
            ("UnitedHealthcare Community", "UnitedHealthcare Community"),
            ("Aetna", "PPO"),
            ("Aetna", "HMO"),
            ("Wellcare", "Wellcare"),
            ("United Healthcare NJ", "All Payer"),
            ("Health Partners", "All plan types"),
            ("CIGNA", "CIGNA"),
        ]
        for payer, plan in cases:
            self.assertIsNone(r.stated_type(payer, plan)[0])
            for incoming in ("other", "unknown"):
                e = self.run_map(payer, plan, incoming)
                self.assertEqual((e["line"], e["status"], e["group"]), ("other", "unclear", None))
                self.assertIsNotNone(e["payer_id"])
                if incoming == "unknown":
                    self.assertFalse(e["line_differs_from_ratios"])
        for brand in ("Cigna HealthSpring", "Clover", "Highmark Wholecare"):
            self.assertEqual(r.line_of_business(r.payer_id(brand, "Medicare Advantage"), brand,
                                                "Medicare Advantage", "medicare"), "medicare_advantage")

    def test_overrides_and_networks(self):
        for payer, plan, group in (
            ("Horizon Blue Cross Blue Shield of New Jersey", "Worker's Comp", "workers-comp-auto"),
            ("Horizon", "Worker’s Comp", "workers-comp-auto"),
            ("Aetna", "Aetna Automobile Network", "workers-comp-auto"),
            ("Cigna", "Cigna Lifesource", "specialty-network"),
            ("Humana Choice Care", "Humana Choice Care", "rental-network"),
            ("Aetna Rental Network", "Aetna Rental Network", "rental-network"),
        ):
            e = self.run_map(payer, plan, "other")
            self.assertEqual((e["payer_id"], e["line"], e["status"], e["group"]),
                             (group, "other", "no_public_enrollment", None))
        for payer, plan in r.PRODUCT_UNSTATED:
            e = self.run_map(payer, plan, "medicaid")
            self.assertEqual((e["line"], e["status"], e["group"]), ("other", "unclear", None))

    def test_penn_global_embassy_payer(self):
        name = "PGM - Embassy of the United Emirates/IPC"
        e = self.run_map(name, name, "other")
        self.assertEqual((e["payer_id"], e["line"], e["status"], e["group"]),
                         ("international-patients", "other", "no_public_enrollment", None))
        self.assertEqual(e["ratios_plan_group"], "commercial_other")
        self.assertFalse(e["line_differs_from_ratios"])
        self.assertEqual(r.payer_id("UnitedHealthcare", name), "unitedhealthcare")
        self.assertEqual(r.payer_id("United", "Commercial"), "unitedhealthcare")
        self.assertEqual(r.payer_id("JUP United Medicare", "Dual SNP"), "unitedhealthcare")

    def test_self_pay_supplemental_lines(self):
        # Self-pay, Medigap and military lines are never commercial, whoever runs the network.
        for payer, plan, ptype in (("SELF-PAY", "SELF-PAY", "self_pay"), ("MEDIGAP", "MEDIGAP", "supplement"),
                                   ("TRICARE", "TRICARE", "military"), ("United Healthcare", "VA CCN", "military"),
                                   ("UnitedHealthcare", "VACCN", "military"),
                                   ("US", "Family", "military")):
            e = self.run_map(payer, plan, ptype)
            self.assertEqual((e["line"], e["status"]), ("self_pay_supplemental", "no_public_enrollment"), payer)
            self.assertEqual(e["ratios_plan_group"], "self_pay_supplemental")
            self.assertFalse(e["line_differs_from_ratios"])
        self.assertEqual(r.line_of_business("unitedhealthcare", "United Healthcare", "VA CCN", "military"),
                         "self_pay_supplemental")
        self.assertEqual(r.ratios_group_for("medicare_advantage"), "medicare")
        self.assertEqual(r.ratios_group_for("other"), "commercial_other")


class PayerMapOutput(unittest.TestCase):
    def test_committed_map_matches_ratio_groups(self):
        import json
        data = json.loads((Path(__file__).resolve().parent / "out" / "payer-map.json").read_text())
        for e in data["names"]:
            group = r.RATIOS_PLAN_GROUPS[e["ratios_plan_type"]]
            self.assertEqual(e["ratios_plan_group"], group)
            self.assertEqual(e["line"] == "self_pay_supplemental", group == "self_pay_supplemental", e["payer"])
            if e["line"] == "commercial":
                self.assertEqual(r.stated_type(e["payer"], e["plan"])[0], "other", e["plan"])
            if group == "unknown":
                self.assertIsNone(e["group"])
                self.assertEqual(e["status"], "unclear")


class PlanTypeStatements(unittest.TestCase):
    def test_stated_type(self):
        self.assertEqual(r.stated_type("Wellcare", "Ambetter Health Commercial")[0], "other")
        self.assertEqual(r.stated_type("Aetna", "Aetna Better Health")[0], "medicaid")
        self.assertEqual(r.stated_type("St Agnes", "Medicare")[0], "medicare")
        self.assertEqual(r.stated_type("Elder Health", "PACE")[0], "medicare")
        self.assertEqual(r.stated_type("PENN LIFE (Living Independently For Elders)", "PENN LIFE")[0], "medicare")
        self.assertEqual(r.stated_type("AETNA MEDICAID", "AETNA BETTER HEALTH MEDICAID")[0], "medicaid")
        self.assertEqual(r.stated_type("PA Medical Assistance", "Medicaid")[0], "medicaid")
        self.assertEqual(r.stated_type("Commercial Other", "Commercial Other")[0], "other")
        for payer, plan in (("Preferred Care", "Preferred Care"), ("Health", "Partners"), ("PA", "Health")):
            self.assertIsNone(r.stated_type(payer, plan)[0])

    def test_line_differs_can_fail(self):
        # An unplaced insurer (line 'other') keeps the ratio group only where its own text states the plan type.
        self.assertFalse(b.line_differs("other", "Kaiser Permanente", "Kaiser Transplant Medicare", "medicare", "medicare"))
        self.assertTrue(b.line_differs("other", "Acme Network", "Acme Network", "medicaid", "medicaid"))
        self.assertFalse(b.line_differs("other", "Acme Network", "Acme Network", "other", "commercial_other"))
        self.assertTrue(b.line_differs("commercial", "Acme", "Acme", "medicaid", "medicaid"))
        self.assertFalse(b.line_differs("commercial", "Acme", "Acme", "unknown", "unknown"))

    def test_committed_map_has_no_difference(self):
        import json
        payer_map = json.loads((Path(b.__file__).resolve().parent / "out/payer-map.json").read_text())
        self.assertEqual([n for n in payer_map["names"] if n["line_differs_from_ratios"]], [])
        # An unclear name is 'unknown' only when its text states no plan type.
        for n in payer_map["names"]:
            if n["status"] == "unclear" and n["ratios_plan_type"] == "unknown":
                self.assertIsNone(r.stated_type(n["payer"], n["plan"])[0], (n["payer"], n["plan"]))


if __name__ == "__main__":
    unittest.main()
