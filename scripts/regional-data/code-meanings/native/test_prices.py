"""Run explicitly with the locked price dependencies. No network, service or D1 writes."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "ops"))
import code_meanings_d1 as loader  # noqa: E402
from native_prices import NativePrices  # noqa: E402

PLANS = loader.read_json("drugs/summary.json")["plan_groups"]["groups"]


def line(file, value, plan="unknown", amounts=1):
    return dict(drug="007", file=file, amounts=amounts, kind="negotiated" if plan else "cash",
                min_ratio=value, median_ratio=value, max_ratio=value, payer="Café, NJ" if plan else None,
                plan=None, plan_type=plan, plan_group=PLANS[plan] if plan else None)


class NativePricesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "ratios.jsonl"
        self.rows = [line("001", "0.2500"), line("002", "0.2501", "other", 2000),
                     line("002", "8.0000", "military"), line("002", "4.0000", None),
                     line("003", "0.2501", "medicare"), line("004", "0.2502", "medicaid"),
                     line("005", "0.2500"), line("006", "0.2501")]
        self.cases = [
            ("007", {"001": "A", "002": "A", "005": "B", "006": "C"}),
            ("007", {"003": "A", "004": "A", "005": "B", "006": "C", "001": "D"}),
            ("007", {"001": "A", "003": "B"}),
            ("007", {}),
        ]

    def load(self, rows, check=True):
        self.path.write_text("".join(loader.dumps(r) + "\n" for r in rows), encoding="utf-8")
        return NativePrices(self.path, PLANS, loader.NOT_NEGOTIATED_GROUP, check)

    def test_eligible_lines_and_identity_are_lossless(self):
        native = self.load(self.rows)
        self.assertEqual(native.source.to_dicts(), self.rows)
        self.assertEqual(loader.price_list_ids(native.list_rows()), loader.price_lists(self.rows))
        self.assertEqual(native.eligible.height, 6)
        for (drug, file), rollup in native.rollups.items():
            self.assertEqual(drug, "007")
            self.assertEqual(rollup, loader.kinds_of([row for row in self.rows if row["file"] == file]))
        self.assertEqual(native.medians(self.cases, 3),
                         [["0.2500", 3], ["0.2500", 4], [None, 2], [None, 0]])

    def test_malformed_data_cannot_be_coerced_or_omitted(self):
        for change in ({"amounts": 0}, {"amounts": 1.2}, {"median_ratio": "0.25"}, {"drug": 7},
                       {"max_ratio": "0.2499"}, {"plan_group": None}, {"plan_group": "commercial_other"},
                       {"new_source_field": "unexpected"}, {"max_ratio": "214748.3648"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.load([{**self.rows[0], **change}])

    def test_native_results_are_checked_before_use(self):
        native = self.load(self.rows, False)
        with self.assertRaisesRegex(ValueError, "missing eligible"):
            native.medians([("007", {"missing": "A"})], 3)
        for output in (b"", b"1,3,0.2500\n", b"0,2,0.2500\n", b"0,3,\n", b"0,3,1.0000\n"):
            with self.subTest(output=output), patch("native_prices.subprocess.run") as run:
                run.return_value.stdout = output
                with self.assertRaises(ValueError):
                    native.medians(self.cases[:1], 3)

    def test_an_empty_r_response_or_a_plausible_wrong_median_fails(self):
        native = self.load(self.rows)
        real_run = subprocess.run

        def corrupt(args, **kwargs):
            if args[0] == "cargo":
                return subprocess.CompletedProcess(args, 0, stdout=b"0,3,0.2501\n")
            return real_run(args, stderr=subprocess.PIPE, **kwargs)

        with patch("native_prices.subprocess.run", side_effect=corrupt):
            with self.assertRaises(subprocess.CalledProcessError) as failure:
                native.medians(self.cases[:1], 3)
            self.assertIn("median mismatch", failure.exception.stderr)
        with patch("native_prices.subprocess.run") as run:
            run.side_effect = [subprocess.CompletedProcess([], 0, stdout=b"0,3,0.2500\n"),
                               subprocess.CompletedProcess([], 0, stdout="")]
            with self.assertRaisesRegex(ValueError, "R did not confirm"):
                native.medians(self.cases[:1], 3)

    def test_release_matches_the_paired_filing_index(self):
        manifest = json.loads((ROOT / "scripts/filing-index/release.json").read_bytes())
        glossary = manifest["glossary"]
        receipt = loader.stage(Path(self.temp.name) / "staged", glossary["generation"], "2026-12-27",
                               price_engine="native-audit")
        self.assertTrue(receipt["filing_manifest_matched"])
        self.assertEqual(receipt["revision"], glossary["revision"])
        self.assertEqual(receipt["counts"]["code_meanings"], manifest["version"]["codes"])


if __name__ == "__main__":
    unittest.main()
