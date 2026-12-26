"""Check coverage and the limits of the Census B08301 comparison."""
from collections import Counter
import csv
import gzip
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

TABLES = Path(__file__).resolve().parents[1] / "scripts/regional-data/tables"
spec = importlib.util.spec_from_file_location("acs_driver", TABLES / "census_acs_build.py")
driver = importlib.util.module_from_spec(spec)
with patch.object(sys, "path", sys.path.copy()):
    spec.loader.exec_module(driver)


class TransitSeries(unittest.TestCase):
    def test_comparability_requires_the_five_components_and_separate_taxi(self):
        old = {10: "Public transportation (excluding taxicab):", 11: "Bus", 12: "Rail", 13: "Subway",
               14: "Streetcar", 15: "Ferryboat", 16: "Taxicab"}
        current = {**old, 10: "Public transportation:", 16: "Taxi or ride-hailing services"}
        shells = {"B08301": {"lines": {k: (k, v, v) for k, v in current.items()}}}

        def compare(before, span):
            with patch.object(driver.L, "seq_line_labels", return_value=before.copy()):
                return driver.same_lines(".", shells, "B08301", span)[0]

        for span in ("1", "5"):
            self.assertEqual(compare(old, span), [10, 11, 12, 13, 14, 15])
            for row in range(10, 17):
                self.assertNotIn(10, compare({**old, row: "Different category"}, span))

    def test_all_restored_transit_estimates_match_the_five_modes(self):
        cells = {}
        with gzip.open(TABLES / "acs-2024-commute.csv.gz", "rt", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if row["period"] not in {"2019", "2015-2019"} or not "b08301-010" <= row["measure"] <= "b08301-015":
                    continue
                values = cells.setdefault((row["period"], row["geo_type"], row["geo_code"]), {})
                code = int(row["measure"][-3:])
                self.assertNotIn(code, values)
                values[code] = int(row["value"])
        self.assertEqual(len(cells), 1406)
        for key, values in cells.items():
            # Sampling errors are published separately. Only estimates add.
            self.assertEqual(values[10], sum(values[n] for n in range(11, 16)), key)

    def test_tract_vintages_and_survey_intervals_stay_separate(self):
        places = Counter()
        transit = {}
        with gzip.open(TABLES / "acs-2024-commute.csv.gz", "rt", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                period, level = row["period"], row["geo_type"]
                if row["measure"] == "b08301-010":
                    places[period, level] += 1
                    if level == "county" and row["geo_code"] == "42101":
                        self.assertNotIn(period, transit)
                        transit[period] = tuple(int(row[k]) for k in ("value", "low", "high"))
                elif row["measure"] == "b08301-016":
                    self.assertNotIn(period, ("2019", "2015-2019"))
                    self.assertIn("ride-hailing added in 2024", row["measure_label"])
        self.assertEqual(places["2015-2019", "tract-2010"], 1379)
        self.assertEqual(places["2015-2019", "tract"], 0)
        self.assertEqual(places["2020-2024", "tract-2010"], 0)
        self.assertEqual(places["2019", "county"], 9)
        self.assertEqual(transit["2015-2019"], (170411, 167148, 173674))
        self.assertEqual(transit["2019"], (181698, 172811, 190585))
        self.assertEqual(transit["2020-2024"], (121228, 117318, 125138))
        self.assertNotIn("2020", transit)


if __name__ == "__main__":
    unittest.main()
