"""Tests for the parsing and arithmetic rules of build_population.py and for
the published out/county-population.json.

Run from this folder: python3 -B -m unittest
"""

import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import build_population as bp  # noqa: E402

OUT = os.path.join(HERE, "out", "county-population.json")


class ParsingRules(unittest.TestCase):
    def test_acs_estimate(self):
        self.assertEqual(bp.parse_acs_int("1579706"), 1579706)
        self.assertEqual(bp.parse_acs_int(" 0 "), 0)
        self.assertIsNone(bp.parse_acs_int(""))
        self.assertIsNone(bp.parse_acs_int("-666666666"))
        self.assertIsNone(bp.parse_acs_int("-999999999"))

    def test_acs_moe(self):
        self.assertEqual(bp.parse_acs_moe("3816"), 3816)
        self.assertIsNone(bp.parse_acs_moe("-555555555"))  # controlled: not applicable
        self.assertIsNone(bp.parse_acs_moe("-222222222"))
        self.assertIsNone(bp.parse_acs_moe("-888888888"))
        self.assertIsNone(bp.parse_acs_moe(""))

    def test_cms_count(self):
        self.assertEqual(bp.parse_count("106983.0"), 106983)
        self.assertEqual(bp.parse_count("42"), 42)
        self.assertIsNone(bp.parse_count("*"))
        self.assertIsNone(bp.parse_count(""))
        with self.assertRaises(ValueError):
            bp.parse_count("12.5")
        with self.assertRaises(ValueError):
            bp.parse_count("-3")

    def test_month_key(self):
        self.assertEqual(bp.month_key(2026, "August") - bp.month_key(2025, "August"), 12)
        self.assertGreater(bp.month_key(2026, "January"), bp.month_key(2025, "December"))


class Arithmetic(unittest.TestCase):
    def test_sum_moe_root_sum_squares(self):
        self.assertEqual(bp.sum_moe([3, 4]), 5)
        self.assertEqual(bp.sum_moe([0, 0]), 0)
        self.assertEqual(bp.sum_moe([1, 1]), 1)  # 1.414 -> 1
        self.assertEqual(bp.sum_moe([1, 1, 1]), 2)  # 1.732 -> 2
        self.assertEqual(bp.sum_moe([1, 2]), 2)  # 2.236 -> 2
        self.assertIsNone(bp.sum_moe([5, None]))

    def test_sum_moe_half_up(self):
        # sqrt(6.25) = 2.5 is not reachable with integers; check the boundary
        # around 2.5: total 6 -> 2.449 -> 2, total 7 -> 2.646 -> 3.
        self.assertEqual(bp.sum_moe([1, 1, 2]), 2)
        self.assertEqual(bp.sum_moe([1, 1, 1, 2]), 3)

    def test_pct(self):
        self.assertEqual(bp.pct(1, 3), 33.3)
        self.assertEqual(bp.pct(1, 8), 12.5)
        self.assertEqual(bp.pct(1, 16), 6.3)  # 6.25 half up
        self.assertIsNone(bp.pct(None, 5))
        self.assertIsNone(bp.pct(5, 0))

    def test_pct_change(self):
        self.assertEqual(bp.pct_change(110, 100), 10.0)
        self.assertEqual(bp.pct_change(266850, 266073), 0.29)
        self.assertIsNone(bp.pct_change(5, None))


class FigureDefinitions(unittest.TestCase):
    def test_line_counts(self):
        f = bp.ACS_FIGURES
        self.assertEqual(len(f["population_65_and_over"]["lines"]), 12)
        self.assertEqual(len(f["with_medicare"]["lines"]), 6)
        self.assertEqual(len(f["with_medicaid_means_tested"]["lines"]), 6)
        self.assertEqual(len(f["with_public_coverage"]["lines"]), 18)
        self.assertEqual(f["uninsured"]["lines"], ["B27010_017", "B27010_033", "B27010_050", "B27010_066"])

    def test_sources_named(self):
        with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as fh:
            ids = {s["id"] for s in json.load(fh)["sources"]}
        for fig in bp.ACS_FIGURES.values():
            self.assertIn(fig["source"], ids)
        self.assertIn(bp.MEDICARE_SOURCE, ids)


@unittest.skipUnless(os.path.exists(OUT), "out/county-population.json not built")
class PublishedOutput(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(OUT, encoding="utf-8") as fh:
            cls.doc = json.load(fh)

    def test_nine_counties_sorted(self):
        fips = [c["fips"] for c in self.doc["counties"]]
        self.assertEqual(fips, sorted(bp.COUNTIES))

    def test_every_figure_has_source(self):
        ids = set(self.doc["sources"])
        for c in self.doc["counties"]:
            for fig in c["acs_2020_2024"].values():
                self.assertIn(fig["source"], ids)
            for period in ("latest", "year_earlier"):
                self.assertIn(c["medicare_enrollment"][period]["source"], ids)

    def test_region_is_sum_of_counties(self):
        region = self.doc["region"]
        for name, fig in region["acs_2020_2024"].items():
            self.assertEqual(fig["value"], sum(c["acs_2020_2024"][name]["value"] for c in self.doc["counties"]))
        for period in ("latest", "year_earlier"):
            for k in bp.MEDICARE_FIELDS:
                self.assertEqual(region["medicare_enrollment"][period][k],
                                 sum(c["medicare_enrollment"][period][k] for c in self.doc["counties"]))

    def test_original_plus_ma_is_total(self):
        for c in self.doc["counties"]:
            for period in ("latest", "year_earlier"):
                m = c["medicare_enrollment"][period]
                self.assertEqual(m["original_medicare"] + m["medicare_advantage_and_other"], m["total_beneficiaries"])

    def test_months_a_year_apart(self):
        m = self.doc["medicare_months"]
        y1, m1 = map(int, m["latest"].split("-"))
        y0, m0 = map(int, m["year_earlier"].split("-"))
        self.assertEqual((y1 - y0, m1 - m0), (1, 0))

    def test_shares_recompute(self):
        for c in self.doc["counties"]:
            a = c["acs_2020_2024"]
            for key, (num, den) in bp.ACS_SHARES.items():
                self.assertEqual(c["acs_shares_pct"][key], bp.pct(a[num]["value"], a[den]["value"]))

    def test_subsets_not_larger_than_universe(self):
        for c in self.doc["counties"]:
            a = c["acs_2020_2024"]
            civ = a["civilian_noninstitutionalized_population"]["value"]
            self.assertLessEqual(civ, a["total_population"]["value"])
            for k in ("with_medicare", "with_medicaid_means_tested", "with_public_coverage", "uninsured"):
                self.assertLessEqual(a[k]["value"], civ)
            self.assertLessEqual(a["with_medicare"]["value"], a["with_public_coverage"]["value"])
            self.assertLessEqual(a["with_medicaid_means_tested"]["value"], a["with_public_coverage"]["value"])

    def test_size_limit(self):
        self.assertLess(os.path.getsize(OUT), 5 * 1024 * 1024)


if __name__ == "__main__":
    unittest.main()
