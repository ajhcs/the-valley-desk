"""Tests for build_hcris.py: parsing, line selection and arithmetic, plus output invariants.

Run from this folder: python3 -B -m unittest test_hcris
"""
import json
import os
import unittest
from decimal import Decimal

import build_hcris as b

D = Decimal


class Arithmetic(unittest.TestCase):
    def test_round_half_up(self):
        self.assertEqual(b.q(D("0.12345"), 4), "0.1235")
        self.assertEqual(b.q(D("0.1234499"), 4), "0.1234")
        self.assertEqual(b.q(D("2.5"), 0), "3")

    def test_median(self):
        self.assertEqual(b.median([D(3), D(1), D(2)]), D(2))
        self.assertEqual(b.median([D(4), D(1), D(2), D(3)]), D("2.5"))
        with self.assertRaises(ValueError):
            b.median([])

    def test_ccr(self):
        self.assertEqual(b.drug_ccr(D(243506238), D(1435647204)), D("0.169614"))
        self.assertIsNone(b.drug_ccr(D(5), D(0)))
        self.assertIsNone(b.drug_ccr(None, D(10)))
        self.assertIsNone(b.drug_ccr(D(5), None))

    def test_estimate(self):
        # Abington J1745: gross median 18.4885 x drug CCR 0.282983
        self.assertEqual(b.estimate(D("18.4885"), D("0.282983")), D("5.2319"))
        self.assertEqual(b.estimate(D("1"), D("0.5")), D("0.5000"))

    def test_parse_amount(self):
        self.assertEqual(b.parse_amount("42630"), D(42630))
        self.assertEqual(b.parse_amount("0.169614"), D("0.169614"))
        self.assertIsNone(b.parse_amount(" "))

    def test_iso(self):
        self.assertEqual(b.iso("07/01/2024"), "2024-07-01")

    def test_spread(self):
        s = b.spread([D("0.5"), D("0.95"), D("0.93"), D("2")])
        self.assertEqual(s["drugs"], 4)
        self.assertEqual(s["median"], "0.9400")
        self.assertEqual(s["drugs_below_1"], 3)
        self.assertEqual(s["drugs_below_asp_0_94"], 2)
        self.assertEqual((s["min"], s["max"]), ("0.5000", "2.0000"))


class CostCenters(unittest.TestCase):
    def test_line_73_always(self):
        self.assertTrue(b.is_drug_subscript("07300", "07300DRUGS CHARGED TO PATIENTS"))
        self.assertTrue(b.is_drug_subscript("07300", ""))

    def test_subscripts_need_drug_label(self):
        self.assertTrue(b.is_drug_subscript("07301", "07301DRUGS CHARGED - CART-T"))
        self.assertFalse(b.is_drug_subscript("07301", "07301INFUSION MOORESTOWN"))
        self.assertFalse(b.is_drug_subscript("07302", "07302PHARMACEUTICAL MONITORING CLINIC"))
        self.assertFalse(b.is_drug_subscript("07301", "07301RENAL TREATMENT"))
        self.assertFalse(b.is_drug_subscript("07301", ""))

    def test_other_lines_never(self):
        self.assertFalse(b.is_drug_subscript("07400", "07400RENAL DIALYSIS"))
        self.assertFalse(b.is_drug_subscript("07100", "07100DRUG SUPPLIES"))

    def test_summarise_sums_included_lines(self):
        # HUP FY2023: line 73 plus 73.01 CAR-T, from the raw file
        values = {
            ("07300", "00100"): D(139155309), ("07300", "00800"): D(492360272), ("07300", "00900"): D("0.282629"),
            ("07301", "00100"): D(71622681), ("07301", "00800"): D(330000011),
            ("07302", "00100"): D(5), ("07302", "00800"): D(10),
        }
        labels = {"07300": "07300DRUGS CHARGED TO PATIENTS", "07301": "07301DRUGS CHARGED - CART-T",
                  "07302": "07302INFUSION"}
        r = b.summarise_report(values, labels)
        self.assertEqual(r["drug_cost"], "210777990")
        self.assertEqual(r["drug_charges_total"], "822360283")
        self.assertEqual(r["drug_ccr"], "0.256309")
        self.assertEqual(r["line_73_reported_ratio"], "0.282629")
        self.assertEqual([x["line"] for x in r["lines_included"]], ["073.00", "073.01"])
        self.assertEqual(r["lines_excluded"], [{"line": "073.02", "label": "INFUSION"}])
        self.assertEqual(r["flags"], [])

    def test_flags(self):
        self.assertEqual(b.summarise_report({}, {})["flags"], ["no_line_73"])
        r = b.summarise_report({("07300", "00100"): D(91951), ("07300", "00800"): D(57735)}, {})
        self.assertEqual(r["drug_ccr"], "1.592639")
        self.assertEqual(r["flags"], ["ccr_above_1"])
        r = b.summarise_report({("07300", "00100"): D(10)}, {})
        self.assertEqual(r["flags"], ["no_drug_charges"])

    def test_latest_two(self):
        reps = [
            {"rpt_rec_num": "3", "fiscal_year_begin": "2023-07-01", "fiscal_year_end": "2024-06-30"},
            {"rpt_rec_num": "1", "fiscal_year_begin": "2024-07-01", "fiscal_year_end": "2025-06-30"},
            {"rpt_rec_num": "2", "fiscal_year_begin": "2022-07-01", "fiscal_year_end": "2023-06-30"},
        ]
        self.assertEqual([r["rpt_rec_num"] for r in b.latest_two(reps)], ["1", "3"])
        self.assertEqual(len(b.latest_two(reps[:1])), 1)


class Outputs(unittest.TestCase):
    """Invariants of the published files, when they exist."""

    @classmethod
    def setUpClass(cls):
        cls.out = {}
        for name in ("drug-ccr.json", "estimated-cost-ratios.json"):
            path = os.path.join(b.OUT_DIR, name)
            if os.path.exists(path):
                with open(path, "rb") as f:
                    cls.out[name] = f.read()

    def test_size_and_canonical_form(self):
        if not self.out:
            self.skipTest("outputs not built")
        self.assertLess(sum(len(v) for v in self.out.values()), 5 * 1024 * 1024)
        for data in self.out.values():
            self.assertEqual(b.render(json.loads(data)), data)

    def test_estimates_reproduce(self):
        if "estimated-cost-ratios.json" not in self.out:
            self.skipTest("outputs not built")
        est = json.loads(self.out["estimated-cost-ratios.json"])
        self.assertTrue(est["label"].startswith("ESTIMATE"))
        for f in est["files"]:
            for d in f["drugs"]:
                self.assertEqual(d["estimated_cost_ratio"],
                                 b.q(b.estimate(D(d["gross_median_ratio"]), D(f["drug_ccr"])), 4))

    def test_ccr_reproduces_and_matches_reported(self):
        if "drug-ccr.json" not in self.out:
            self.skipTest("outputs not built")
        ccr = json.loads(self.out["drug-ccr.json"])
        for h in ccr["hospitals"]:
            for r in h["reports"]:
                if r["drug_ccr"] is None:
                    continue
                self.assertEqual(r["drug_ccr"], str(b.drug_ccr(D(r["drug_cost"]), D(r["drug_charges_total"]))))
                if len(r["lines_included"]) == 1 and r["line_73_reported_ratio"] is not None:
                    self.assertEqual(r["drug_ccr"], r["line_73_reported_ratio"])

    def test_estimates_cover_the_current_drug_set(self):
        if "estimated-cost-ratios.json" not in self.out:
            self.skipTest("outputs not built")
        est = json.loads(self.out["estimated-cost-ratios.json"])
        here = os.path.dirname(os.path.abspath(__file__))
        drugs_dir = os.path.join(here, "..", "..", "drugs")
        with open(os.path.join(drugs_dir, "drug-set.json"), encoding="utf-8") as f:
            drug_set = {d["code"] for d in json.load(f)["drugs"]}
        with open(os.path.join(drugs_dir, "summary.json"), encoding="utf-8") as f:
            summary = json.load(f)
        gross = set()
        with open(os.path.join(drugs_dir, "hospital-drug-ratios.jsonl"), encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                if row["kind"] == "gross":
                    gross.add((row["file"], row["drug"]))
        estimated = {(f["id"], d["drug"]) for f in est["files"] for d in f["drugs"]}
        skipped = {s["id"] for s in est["files_skipped"]}
        self.assertEqual(estimated, {(fid, drug) for fid, drug in gross if fid not in skipped})
        self.assertLessEqual({drug for _, drug in estimated}, drug_set)
        self.assertEqual(est["counts"]["ratio_files_with_gross"], len({fid for fid, _ in gross}))
        # The band text names both bands the ratio build uses, and they match drugs/summary.json.
        low, high = summary["bands"]["gross"]
        self.assertIn(f"{low}-{high}", est["rules"]["band"])
        self.assertIn("-".join(summary["bands"]["default"]), est["rules"]["band"])
        region = est["region"]
        self.assertEqual(region["drugs"]["drugs"], len(region["by_drug"]))
        self.assertEqual(region["drugs"]["drugs_below_1"], sum(1 for d in region["by_drug"] if D(d["median"]) < 1))

    def test_every_price_file_accounted_for(self):
        if "drug-ccr.json" not in self.out:
            self.skipTest("outputs not built")
        ccr = json.loads(self.out["drug-ccr.json"])
        ids = [f["id"] for f in ccr["price_files"]]
        self.assertEqual(len(ids), len(set(ids)))
        unmapped = {f["id"] for f in ccr["unmapped_price_files"]}
        self.assertEqual(unmapped, {f["id"] for f in ccr["price_files"] if not f["ccn"]})


if __name__ == "__main__":
    unittest.main()
