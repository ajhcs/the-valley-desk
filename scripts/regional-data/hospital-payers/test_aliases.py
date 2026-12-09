"""Offline checks on the hospital payer and plan name classification."""
import json
import random
import re
import unittest
from collections import Counter

import build
from network_aliases import reviewed_context
from observe import wide_pairs

HERE = build.HERE


class PayerAliasTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rules, cls.payers = build.load_rules()
        cls.observed = build.read_lines(HERE / "observed.jsonl")
        cls.files = json.loads((HERE / "observed-files.json").read_text())
        cls.aliases = build.read_lines(HERE / "aliases.jsonl")
        cls.by_pair = {(a["payer_name"], a["plan_name"]): a for a in cls.aliases}

    def one(self, payer, plan=""):
        return build.classify(self.rules, payer, plan)

    def test_outputs_are_current(self):
        built = build.build(self.observed, self.rules, self.payers, build.read_lines(HERE / "reviewed.jsonl"))
        self.assertEqual(built, self.aliases)
        self.assertEqual(build.summarize(built, self.observed), json.loads((HERE / "summary.json").read_text()))

    def test_every_observed_name_is_accounted_for_once(self):
        pairs = Counter((r["payer_name"], r["plan_name"]) for r in self.observed)
        self.assertEqual(set(pairs), set(self.by_pair))
        self.assertEqual(len(self.aliases), len(self.by_pair))
        for pair, alias in self.by_pair.items():
            self.assertEqual(alias["files"], pairs[pair])
        self.assertEqual(sum(a["records"] for a in self.aliases), sum(r["records"] for r in self.observed))
        self.assertEqual(sum(a["files"] for a in self.aliases), len(self.observed))
        statuses = Counter(a["status"] for a in self.aliases)
        self.assertEqual(sum(statuses.values()), len(self.aliases))
        self.assertLessEqual(set(statuses), set(build.STATUSES))

    def test_file_inventory_matches_the_observations(self):
        counts = Counter(r["source_sha256"] for r in self.observed)
        self.assertEqual({f["source_sha256"]: f["pairs"] for f in self.files}, dict(counts))
        for f in self.files:
            self.assertLessEqual(f["records_naming_a_payer"], f["records"])
            self.assertTrue(f["mrf_url"].startswith("https://"))

    def test_status_and_payer_agree(self):
        for a in self.aliases:
            if a["status"] in ("matched", "reviewed"):
                self.assertIn(a["payer"], self.payers)
                self.assertEqual(a["candidates"], [])
            else:
                self.assertIsNone(a["payer"])
            self.assertEqual(a["status"] == "conflict", len(a["candidates"]) > 1)
            self.assertIn(a["line"], [*self.rules["line_precedence"], "unspecified"])
            expected = None if a["line"] == "unspecified" else a["line"] in build.PAYER_FILE_LINES
            self.assertIs(a["in_payer_file_scope"], expected)

    def test_result_does_not_depend_on_rule_order(self):
        shuffled = {**self.rules}
        generator = random.Random(20261209)
        for group in ("payer_rules", "line_rules", "product_rules"):
            shuffled[group] = generator.sample(self.rules[group], len(self.rules[group]))
        for pair in self.by_pair:
            self.assertEqual(build.classify(shuffled, *pair), build.classify(self.rules, *pair))

    def test_every_payer_has_a_rule_and_every_rule_is_used(self):
        self.assertEqual({r["payer"] for r in self.rules["payer_rules"]}, set(self.payers))
        used = {a["payer"] for a in self.aliases} | {c for a in self.aliases for c in a["candidates"]}
        self.assertEqual(set(self.payers) - used, set())
        for payer in self.payers.values():
            self.assertIn(payer.get("parent", payer["id"]), self.payers)

    def test_lookalike_names_stay_apart(self):
        self.assertEqual(self.one("Keystone First", "HealthChoices")["payer"], "amerihealth-caritas")
        self.assertEqual(self.one("Keystone Health Plan East", "HMO")["payer"], "independence")
        self.assertEqual(self.one("AmeriHealth Caritas")["payer"], "amerihealth-caritas")
        self.assertEqual(self.one("AmeriHealth", "HMO & PPO")["payer"], "amerihealth")
        self.assertEqual(self.one("Cigna HealthSpring Medicare Adv")["payer"], "healthspring")
        self.assertEqual(self.one("Provider Partners Health Plan")["payer"], "provider-partners")
        self.assertEqual(self.one("Health Partners Plans")["payer"], "jefferson-health-plans")
        self.assertEqual(self.one("Managed Health Network")["status"], "unmatched")
        self.assertEqual(self.one("Keystone")["status"], "unmatched")

    def test_jefferson_ppo_comparison_keeps_the_affiliate_labels_apart(self):
        comparisons = {
            ("IBC", "JCC001 PPO"): "supports-alignment",
            ("IBC Employee Benefit", "JCC001_JCC002 Commercial"): "distinct-hospital-schedule",
            ("IBC Main Line Health", "JCC001_JCC002 Commercial"): "distinct-hospital-schedule",
        }
        for pair, assessment in comparisons.items():
            alias = self.by_pair[pair]
            self.assertEqual((alias["payer"], alias["line"]), ("independence", "commercial"))
            evidence = alias["rate_comparison"]
            self.assertEqual(evidence["assessment"], assessment)
            self.assertEqual(evidence["compared_network"], "Independence PPO")
            observed_sources = {
                row["source_sha256"] for row in self.observed
                if (row["payer_name"], row["plan_name"]) == pair
            }
            self.assertIn(evidence["hospital_source_sha256"], observed_sources)
        self.assertNotIn("rate_comparison", self.by_pair["IBC", "JCC001 HMO"])

        compared_file = self.by_pair["IBC", "JCC001 PPO"]["rate_comparison"]["hospital_source_sha256"]
        refreshed = [
            {**row, "source_sha256": "0" * 64} if row["source_sha256"] == compared_file else row
            for row in self.observed
        ]
        reviewed = build.read_lines(HERE / "reviewed.jsonl")
        for alias in build.build(refreshed, self.rules, self.payers, reviewed):
            if (alias["payer_name"], alias["plan_name"]) in comparisons:
                self.assertNotIn("rate_comparison", alias)

    def test_reviewed_evidence_preserves_only_the_scoped_jefferson_offset(self):
        measured_value = re.compile(r"\$\s*\d|\d\s*%|\d\s*(?:US\s*)?dollars?\b", re.IGNORECASE)
        for example in ("$1", "1 dollar", "1%"):
            self.assertIsNotNone(measured_value.search(example))

        pair = ("IBC", "JCC001 PPO")
        phrase = "approximately $1,370 payer-minus-hospital offset"
        offset = {"payer_minus_hospital_dollars": 1370, "approximate": True}
        reviewed = [((row["payer_name"], row["plan_name"]), row["basis"], row.get("rate_comparison", {}))
                    for row in build.read_lines(HERE / "reviewed.jsonl")]
        released = [(key, row["rate_comparison"]["basis"], row["rate_comparison"])
                    for key, row in self.by_pair.items() if "rate_comparison" in row]
        for key, basis, evidence in reviewed + released:
            if key == pair:
                self.assertEqual(evidence.get("fixed_offset"), offset)
                self.assertEqual(evidence["payer_file_scope"], "other-blue-members")
                self.assertEqual(basis.count(phrase), 1)
                self.assertIn("eight of ten comparable MS-DRGs", basis)
                self.assertIn("cause is unidentified", basis)
                basis = basis.replace(phrase, "", 1)
            else:
                self.assertNotIn("fixed_offset", evidence)
            self.assertIsNone(measured_value.search(basis))

        alias = self.by_pair[pair]
        source_sha = alias["rate_comparison"]["hospital_source_sha256"]
        context, = reviewed_context(alias, [source_sha])
        self.assertEqual(context["status"], "comparison_context_only")
        self.assertEqual(context["fixed_offset"], offset)
        self.assertEqual(context["payer_file_scope"], "other-blue-members")
        self.assertEqual(reviewed_context(alias, ["0" * 64]), [])

    def test_specific_names_outrank_generic_ones(self):
        self.assertEqual(self.one("BLUE CROSS - PA (INDEPENDENCE)")["payer"], "independence")
        self.assertEqual(self.one("BLUE SHIELD - PA (HIGHMARK)")["payer"], "highmark")
        self.assertEqual(self.one("Blue Cross", "All plans")["payer"], "blue-plan-unspecified")
        self.assertEqual(self.one("BCBS", "Highmark ACA Exchange")["payer"], "highmark")
        cited = self.one("Aetna", "First Health")
        self.assertEqual((cited["payer"], cited["plan_cites"]), ("aetna", ["first-health"]))

    def test_two_organizations_in_one_name_are_a_conflict(self):
        row = self.one("Jeff NJ AmeriHealth_IBC", "Admin_Indemnity")
        self.assertEqual((row["status"], row["payer"], row["candidates"]), ("conflict", None, ["amerihealth", "independence"]))

    def test_category_rules_ignore_the_plan_name(self):
        row = self.one("AFFINITY HEALTH PLAN MEDICAID ADVANTAGE", "MEDICAID")
        self.assertEqual((row["status"], row["line"]), ("unmatched", "medicaid-managed"))
        self.assertEqual(self.one("Medicare", "Traditional")["payer"], "medicare")
        self.assertEqual(self.one("Medicare", "Traditional")["line"], "medicare-ffs")

    def test_lines_of_business(self):
        cases = {
            ("Aetna", "Medicare HMO"): "medicare-advantage",
            ("Aetna Better Health", "Medicaid"): "medicaid-managed",
            ("Keystone First VIP Choice", "Medicare Medicaid"): "dual-eligible",
            ("IBC", "Commercial PPO"): "commercial",
            ("Jefferson Health Plan ACA QHP Exchange", ""): "exchange",
            ("UnitedHealthcare", "VACCN"): "military-va",
            ("Cigna", "Cigna"): "unspecified",
            ("Horizon BCBS Casualty", "Workers Comp"): "workers-comp",
        }
        for (payer, plan), line in cases.items():
            self.assertEqual(self.one(payer, plan)["line"], line, (payer, plan))
        self.assertTrue(self.one("IBC", "Commercial PPO")["in_payer_file_scope"])
        self.assertFalse(self.one("Aetna", "Medicare HMO")["in_payer_file_scope"])
        self.assertIsNone(self.one("Cigna", "Cigna")["in_payer_file_scope"])

    def test_wide_headers_yield_payer_and_plan(self):
        columns = ["description", "standard_charge|gross", "standard_charge | Aetna | All Commercial Plans | negotiated_dollar",
                   "standard_charge|Aetna|All Commercial Plans|methodology", "additional_payer_notes|Aetna|All Commercial Plans"]
        self.assertEqual(wide_pairs(columns), {("Aetna", "All Commercial Plans"): [2, 3]})


if __name__ == "__main__":
    unittest.main()
