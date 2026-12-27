"""Offline expansion checks using public release files and the locked native dependencies."""
from functools import partial
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

import polars as pl

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import native_expansion as native  # noqa: E402

OUTSIDE = "6003faeadb2be3b5"
FILES = {"1": {"publisher": "A"}, "2": {"publisher": "A"}, "03": {"publisher": "Café, NJ"},
         OUTSIDE: {"publisher": "Outside"}}


def line(file, ratio, plan=None, *, kind="cash", drug="01"):
    return dict(drug=drug, file=file, kind="negotiated" if plan else kind, plan_type=plan, median_ratio=ratio)


def stats(n, low, mid=None, high=None):
    return dict(publishers=n, min_ratio=low, median_ratio=mid or low, max_ratio=high or low)


class NativeExpansionTest(unittest.TestCase):
    def test_half_and_quarter_ticks_survive_until_the_last_round(self):
        # A contributes 1.00005 and 1.00015 respectively. With the second publisher at 1.0001,
        # both regional medians round to 1.0001. Premature rounding would miss in both directions.
        rows = [line("1", "1.0000"), line("2", "1.0001"), line("03", "1.0001"),
                line("1", "1.0001", drug="1"), line("2", "1.0002", drug="1"), line("03", "1.0001", drug="1"),
                line("1", "1.0001", kind="gross"), line("2", "1.0002", kind="gross")]
        self.assertEqual(native.summarize(rows, FILES, check_r=True), {
            ("01", "cash"): stats(2, "1.0000", "1.0001", "1.0001"),
            ("1", "cash"): stats(2, "1.0001", "1.0001", "1.0002"),
            ("01", "gross"): stats(1, "1.0002"),
        })

    def test_each_contract_counts_and_each_publisher_gets_one_vote(self):
        # Distinct contracts that project to the same fields must retain their multiplicity.
        rows = [line("1", "1.2000", "other") | {"plan": "A"}, line("1", "1.2000", "other") | {"plan": "B"},
                line("2", "1.9000", "other"), line("03", "2.2000", "unknown"),
                line("03", "7.3000", "military"), line("1", "7.4000", "supplement"),
                line("1", "7.5000", "self_pay"), line(OUTSIDE, "7.6000", "medicaid")]
        self.assertEqual(native.summarize(rows, FILES, check_r=True), {
            ("01", "negotiated"): stats(2, "1.2000", "1.7000", "2.2000"),
            ("01", "negotiated_other"): stats(1, "1.2000"),
            ("01", "negotiated_unknown"): stats(1, "2.2000"),
            ("01", "negotiated_military"): stats(1, "7.3000"),
            ("01", "negotiated_supplement"): stats(1, "7.4000"),
            ("01", "negotiated_self_pay"): stats(1, "7.5000"),
        })
        self.assertEqual(native.summarize(rows[-1:], FILES, check_r=True), {})

    def test_invalid_lines_and_membership_cannot_be_coerced_or_dropped(self):
        base = line("1", "1.0000")
        for change in ({"drug": 3}, {"drug": ""}, {"drug": " "}, {"drug": "01 02"}, {"file": 1},
                       {"file": "unknown"}, {"kind": "min"}, {"kind": "negotiated"}, {"plan_type": "medicare"},
                       {"kind": "negotiated", "plan_type": "invalid"}, {"plan_type": 7},
                       {"median_ratio": 1.0}, {"median_ratio": None}, {"median_ratio": "1.0"},
                       {"median_ratio": "1.00001"}, {"median_ratio": "NaN"}, {"median_ratio": "-1.0000"},
                       {"drug": "x\0"}, {"file": OUTSIDE, "median_ratio": "214748.3648"},
                       {"median_ratio": "0.2499"}, {"median_ratio": "40.0001"},
                       {"median_ratio": "0.7999", "kind": "gross"}, {"file": OUTSIDE, "median_ratio": "unreported"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                native.summarize([base, base | change], FILES, check_r=False)
        for publisher in (None, 123, "", " ", " A", "A\u00a0"):
            with self.subTest(publisher=publisher), self.assertRaises(ValueError):
                native.summarize([base], FILES | {"unused": {"publisher": publisher}}, check_r=False)
        with self.assertRaises(ValueError):
            native.summarize([base], {1: {"publisher": "A"}}, check_r=False)
        with self.assertRaises((ValueError, pl.exceptions.InvalidOperationError)):
            native.summarize([line("1", "214748.3648")], FILES, check_r=False)

    def test_price_bands_include_the_endpoints(self):
        rows = [line("1", "0.2500"), line("2", "0.8000", kind="gross"), line("03", "40.0000", "unknown")]
        result = native.summarize(rows, FILES, check_r=True)
        self.assertEqual(result["01", "cash"], stats(1, "0.2500"))
        self.assertEqual(result["01", "gross"], stats(1, "0.8000"))
        self.assertEqual(result["01", "negotiated"], stats(1, "40.0000"))

    def test_r_rejects_incorrect_missing_and_duplicate_summaries(self):
        rows = [line("1", "1.0000"), line("2", "1.0001"), line("03", "1.0001")]
        with patch.object(native, "verify") as check:
            native.summarize(rows, FILES, check_r=True)
        lines, files, summary = check.call_args.args
        rounded_early = summary.with_columns(pl.lit("1.0000").alias("median_ratio"))
        with patch.object(native.subprocess, "run", partial(subprocess.run, stderr=subprocess.PIPE)):
            for bad in (rounded_early, summary.head(0), pl.concat([summary, summary])):
                with self.subTest(rows=bad.height), self.assertRaises(subprocess.CalledProcessError):
                    native.verify(lines, files, bad)

    def test_zero_exit_requires_an_exact_r_receipt(self):
        rows = [line("1", "1.0000", "unknown")]
        for output in ("", "verified 0 2 2", "verified 1 1 2", "verified 1 2 1", "verified 1 2 2 extra"):
            with self.subTest(output=output), patch.object(native.subprocess, "run") as run:
                run.return_value = subprocess.CompletedProcess([], 0, stdout=output)
                with self.assertRaisesRegex(ValueError, "R did not confirm"):
                    native.summarize(rows, FILES, check_r=True)

    def test_published_lines_and_every_updated_regional_summary(self):
        drugs = HERE.parent / "drugs"
        old = HERE / "baseline"
        old_codes = {row["code"] for row in json.loads((old / "drug-set.json").read_bytes())["drugs"]}
        old_files = {row["id"] for row in json.loads((old / "price-files.json").read_bytes())["files"]}
        listing = json.loads((HERE / "price-files.json").read_bytes())
        self.assertEqual(listing, json.loads((drugs / "price-files.json").read_bytes()))
        files = {row["id"]: row for row in listing["files"]}
        self.assertEqual((len(old_codes), len(old_files), len(files)), (113, 75, 77))

        updated = set()
        number = 0
        path = drugs / "hospital-drug-ratios.jsonl"
        with path.open("rb") as source:
            for number, raw in enumerate(source, 1):
                row = native.decode(raw)
                if row != json.loads(raw):
                    self.fail(f"Native decoding changed price line {number}")
                if native.ratio_line(row) != raw:
                    self.fail(f"Native serialization changed price line {number}")
                if row["drug"] not in old_codes or row["file"] not in old_files:
                    updated.add(row["drug"])
        self.assertEqual((number, len(updated), len(updated & old_codes)), (197317, 535, 1))
        released = json.loads((drugs / "drug-set.json").read_bytes())["drugs"]
        self.assertSetEqual(old_codes | updated, {row["code"] for row in released})

        # Include original filings for the refreshed drug. Leave untouched legacy summaries alone.
        with path.open("rb") as source:
            rows = [r for r in map(native.decode, source) if r["drug"] in updated]
        self.assertEqual((len(rows), sum(r["file"] == OUTSIDE for r in rows)), (54963, 3052))
        published = json.loads((drugs / "summary.json").read_bytes())["regional_by_drug"]
        expected = {(drug, kind): fields for drug in updated for kind, fields in published.get(drug, {}).items()
                    if kind != "limit_basis"}
        self.assertEqual((len(expected), sum(r["publishers"] for r in expected.values())), (4688, 16454))
        result = native.summarize(rows, files, check_r=True)
        self.assertSetEqual(set(result), set(expected))
        for key, fields in expected.items():
            want = json.dumps(fields, sort_keys=True, separators=(",", ":")).encode() + b"\n"
            self.assertEqual(native.ratio_line(result[key]), want, key)


if __name__ == "__main__":
    unittest.main()
