import importlib.util
import json
import pathlib
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("ipf_project", HERE / "project.py")
project = importlib.util.module_from_spec(spec)
spec.loader.exec_module(project)


class IPFProjectionTests(unittest.TestCase):
    def test_measure_dates_and_missing_values(self):
        rows = [json.loads(line) for line in (HERE / "records.jsonl").read_text().splitlines()]
        by = {(r["subject_id"], r["fields"]["measure_id"]): r for r in rows}
        rec = by[("facility:394062", "readm30ipf_rate")]
        self.assertEqual(rec["status"], "suppressed")
        self.assertIsNone(rec["fields"]["value"])
        self.assertEqual(
            rec["period_start"], project.date(rec["fields"]["source_details"]["readm30ipf_start_date"])
        )
        zero = next(r for r in rows if r["fields"]["value"] == 0)
        self.assertEqual(zero["status"], "reported")
        self.assertTrue(all(r["source_id"] == "cms-ipf-quality-2026-11" for r in rows))
        for row in rows:
            fields = row["fields"]
            raw = fields["source_details"][fields["measure_id"]]
            if row["status"] == "reported":
                self.assertEqual(fields["value"], float(raw))
            else:
                self.assertIsNone(fields["value"])
                self.assertEqual(row["status"], {"1": "suppressed", "5": "unavailable", "7": "unavailable"}[fields["footnote"]])
        self.assertNotEqual(by[("facility:310057", "faph7")]["fields"]["measure_label"],
                            by[("facility:310057", "faph30")]["fields"]["measure_label"])

    def test_hash_rejects_changed_input(self):
        with tempfile.TemporaryDirectory() as d:
            for pin in json.loads((HERE / "inputs.json").read_text()):
                (pathlib.Path(d) / pin["file"]).write_text("{}")
            with self.assertRaisesRegex(ValueError, "hash mismatch"):
                project.project(pathlib.Path(d))


if __name__ == "__main__":
    unittest.main()
