"""Run directly with the locked Polars wheels and base R. All data stays local."""
from contextlib import redirect_stderr, redirect_stdout
import csv
from datetime import date
import gzip
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import polars as pl

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "ops"))
import native_observations as native  # noqa: E402
import regional_commons as commons  # noqa: E402


def row(**fields):
    return dict(geo_type="facility", geo_code="000007", geo_name="Saint-José, East",
                county_fips="42101", measure="patient-count", measure_label="Patients",
                unit="people", topic="Care", period="2024", sex="", race="", age="", other="",
                value="0", low="", high="", status="reported") | fields


def write_table(path, rows):
    with gzip.open(path, "wt", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=commons.TABLE_VALUES, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


class ReviewedObservations(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.out = Path(scratch.name)
        self.path = self.out / "test-table.csv.gz"
        self.mapping = commons.reviewed_table_mapping({
            "id": "regional:test-table", "kind": "observations", "reviewed_table": self.path.name})

    def project(self, *rows, audit=False, **options):
        write_table(self.path, rows)
        mapping = self.mapping | options
        return native.project(self.path, mapping, mapping["id"], check_r=audit)

    def test_zero_missing_suppression_intervals_and_signed_amounts(self):
        measures, records = self.project(
            row(low="-2", high="2"),
            row(period="2023", value="", status="missing"),
            row(period="2022", value="", status="suppressed"),
            row(period="2021", value="", low="6", high="7.9"),
            row(period="2020", value="-120000000", other="report 42 · Preliminary"),
            audit=True, allow_large_negative_values=True)
        self.assertEqual(measures[0]["n"], 5)
        self.assertEqual(records[0]["geo"][2], "000007")
        self.assertEqual([(r["value"], r["low"], r["high"], r["suppressed"]) for r in records], [
            (0, -2, 2, 0), (None, None, None, 0), (None, None, None, 1),
            (None, 6, 7.9, 0), (-120000000, None, None, 0)])
        self.assertEqual((records[-1]["other"], records[-1]["marks"]), ("report 42", "preliminary"))

    def test_noncanonical_or_contradictory_data_is_rejected(self):
        for changes in ({"value": ""}, {"value": "", "high": "1"}, {"value": "NaN"},
                        {"low": "1e999"}, {"high": "-100000000"}, {"value": "12%"},
                        {"status": "suppressed"}, {"status": "missing", "value": "", "low": "0"},
                        {"status": "unknown"}, {"unit": ""}, {"measure_label": ""}, {"geo_type": "moon"}):
            with self.subTest(changes=changes), self.assertRaises((ValueError, pl.exceptions.PolarsError)):
                self.project(row(**changes))
        write_table(self.path, [row()])
        raw = gzip.decompress(self.path.read_bytes())
        for invalid in (raw.replace(b"geo_code", b"id"), raw.replace(b"000007", b'"000007"')):
            with self.assertRaises(ValueError):
                native.read_table(invalid)

    def test_duplicate_raw_keys_and_collisions_after_normalization(self):
        for second, reason in ((row(value="7"), "repeated source key"),
                               (row(other="modeled"), "after normalizing"),
                               (row(measure="patient_count"), "ambiguous reviewed measure"),
                               (row(period="2023", unit="percent"), "label or unit")):
            with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                self.project(row(), second)

    def test_nonstandard_mapping_cannot_silently_skip_its_rules(self):
        custom = self.mapping | {"missing_codes": [-999]}
        with self.assertRaisesRegex(commons.CommonsError, "standard reviewed observation"):
            commons.build(custom["id"], custom, {}, {}, {}, None, "2026-12-27", table_engine="native-audit")

    def test_offline_only_and_fresh_destination(self):
        ident = "regional:acs-income"
        target = self.out / "new"
        for args in ([], [ident, "--load"], [ident, "regional:cms-dialysis-facilities"]):
            argv = ["regional_commons.py", str(target), "--table-engine", "native-audit", *args]
            with self.subTest(args=args), patch.object(sys, "argv", argv), redirect_stderr(io.StringIO()), \
                    patch("daily_d1.D1", side_effect=AssertionError("opened D1")), self.assertRaises(SystemExit) as error:
                commons.main()
            self.assertEqual(error.exception.code, 2)
            self.assertFalse(target.exists())
        stale = self.out / "prior.sql"
        stale.write_text("previous run")
        with self.assertRaisesRegex(commons.SelectionError, "new or empty"):
            commons.refresh(None, self.out, "2026-12-27", [ident], plan=True, table_engine="native-audit")
        self.assertEqual(list(self.out.iterdir()), [stale])
        self.assertEqual(stale.read_text(), "previous run")

    def test_success_exit_alone_cannot_pass_the_audit(self):
        for proof in ("", "verified 2 0 1 0", "verified 1 1 1 0", "verified 1 0 0 0", "verified 1 0 1 99"):
            result = subprocess.CompletedProcess([], 0, stdout=proof)
            with self.subTest(proof=proof), patch.object(subprocess, "run", return_value=result), \
                    self.assertRaisesRegex(ValueError, "R did not confirm"):
                self.project(row(), audit=True)

    def test_cli_emits_the_same_sql_and_stops_on_an_unconfirmed_audit(self):
        ident = "regional:nj-overdose-deaths"

        def stage(engine, folder):
            args = ["regional_commons.py", str(folder), ident, "--table-engine", engine]
            with patch.object(sys, "argv", args), redirect_stdout(io.StringIO()):
                commons.main()

        with patch.object(commons, "date", wraps=date) as clock:
            clock.today.return_value = date(2026, 12, 27)
            for engine in ("python", "native-audit"):
                stage(engine, self.out / engine)
        for filename in ("nj-overdose-deaths.sql", "commons-receipt.json"):
            self.assertEqual((self.out / "python" / filename).read_bytes(),
                             (self.out / "native-audit" / filename).read_bytes())
        failed = self.out / "failed"
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stdout="")), \
                self.assertRaises(SystemExit) as error:
            stage("native-audit", failed)
        self.assertTrue(error.exception.code)
        self.assertEqual(json.loads((failed / "commons-receipt.json").read_bytes())[ident]["status"], "failed")
        self.assertEqual(list(failed.glob("*.sql")), [])

    def test_cost_report_rounding_at_a_binary_half_step(self):
        path = self.out / "cms-hospital-cost-report-history.csv.gz"
        mapping = commons.mappings()[commons.CMS_HISTORY]
        amounts = {"days-covered": 365, "net-patient-revenue": 20000, "other-income": 0,
                   "net-income-all-sources": 463, "total-margin": 2.31}
        # The builder rounds 100 * 463 / 20000 to 2.31. R's round(x, 2) gives 2.32.
        amounts.update({f"other-{i}": 0 for i in range(15)})
        rows = [row(measure=k, value=str(v), other="report 42", period="2023-01-01/2023-12-31")
                for k, v in amounts.items()]
        write_table(path, rows)
        native.project(path, mapping, commons.CMS_HISTORY, check_r=True)
        next(r for r in rows if r["measure"] == "total-margin")["value"] = "2.32"
        write_table(path, rows)
        run = subprocess.run
        with patch.object(subprocess, "run", side_effect=lambda *a, **kw: run(*a, **kw, stderr=subprocess.PIPE)), \
                self.assertRaises(subprocess.CalledProcessError) as error:
            native.project(path, mapping, commons.CMS_HISTORY, check_r=True)
        self.assertIn("margin", error.exception.stderr)

    def test_frozen_observations_match_python_in_source_order(self):
        mappings = commons.mappings()
        for slug in ("acs-2024-health-insurance", "acs-2024-poverty", "pa-vitals-births-deaths",
                     "cms-hospital-cost-report-history", "acs-income"):
            with self.subTest(table=slug):
                ident = "regional:" + slug
                mapping = mappings[ident]
                measures, records, sites = commons.map_rows(ident, mapping, {}, None, None)
                self.assertFalse(sites)
                actual, projected = native.project(commons.TABLES / mapping["reviewed_table"],
                                                   mapping, ident, check_r=True)
                self.assertEqual(len(projected), len(records))
                self.assertEqual(actual, measures)
                if slug == "acs-income":
                    self.assertTrue(any(r["suppressed"] for r in projected))
                # Report only the first discrepancy, never diff a 200k-row list.
                if projected != records:
                    for index, (left, right) in enumerate(zip(records, projected, strict=True)):
                        self.assertEqual(left, right, f"row {index + 2}")
                del records, projected


if __name__ == "__main__":
    unittest.main()
