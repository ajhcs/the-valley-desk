"""Tests for build_program_340b.py and out/file-status.json.

Run from this folder: python3 -B -m unittest test_program_340b

The output checks re-derive each status straight from the OPAIS registration records, without the ops code.
"""
import json
import re
import sys
import unittest
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_program_340b as b  # noqa: E402

FORBIDDEN_KEY = re.compile(r"phone|contact|official|street|address|zip|email", re.I)


class StatusRule(unittest.TestCase):
    by_ccn = {
        "390001": {"status": "participating"},
        "390002": {"status": "ended"},
        "390003": {"status": "future"},
        "390004": {"status": "none", "dsh_pct": 30.1},   # DSH or remedy records only, no registration
    }

    def test_registration_statuses_pass_through(self):
        for ccn in ("390001", "390002", "390003"):
            self.assertEqual(b.status_of(ccn, True, self.by_ccn), self.by_ccn[ccn]["status"])

    def test_dsh_never_decides(self):
        self.assertEqual(b.status_of("390004", True, self.by_ccn), "none")
        # A hospital with no DSH value and no registration is 'none', never 'participating' or 'ended'.
        self.assertEqual(b.status_of("390099", True, self.by_ccn), "none")

    def test_outside_region_and_unmapped(self):
        self.assertEqual(b.status_of("310010", False, self.by_ccn), "outside_region")
        self.assertEqual(b.status_of(None, None, self.by_ccn), "unmapped")
        self.assertEqual(b.status_of("", None, self.by_ccn), "unmapped")

    def test_build_shapes_one_row_per_file(self):
        entities = [
            ("price-file", "a" * 16, {"ccn": "390001", "hospital": {"basis": "name_address", "in_region": True}}),
            ("price-file", "b" * 16, {"ccn": None, "hospital": None, "crosswalk": {"basis": "no_cost_report"}}),
            ("hospital", "facility:390001", {}),
        ]
        p340b = {"by_ccn": {"390001": {"status": "participating", "entity_id": "facility:390001", "as_of": "2026-12-10",
                                       "registrations": [{"id_340b": "DSH390001"}], "dsh_pct": None,
                                       "dsh_period_end": None,
                                       "sites": {"participating": 1, "ended": 0, "future": 0, "total": 1}}}}
        listing = [{"id": "b" * 16, "name": "B", "publisher": "P"}, {"id": "a" * 16, "name": "A", "publisher": "P"}]
        out = b.build(entities, p340b, listing, {"a" * 16})
        self.assertEqual([f["file"] for f in out["files"]], ["a" * 16, "b" * 16])
        self.assertEqual([f["program_340b"] for f in out["files"]], ["participating", "unmapped"])
        self.assertEqual(out["files"][0]["id_340b"], ["DSH390001"])
        self.assertEqual(out["files"][1]["ccn_basis"], "no_cost_report")
        self.assertEqual(out["counts"]["drug_files_by_status"]["participating"], 1)
        with self.assertRaises(SystemExit):
            b.build(entities, p340b, listing + [{"id": "c" * 16, "name": "C", "publisher": "P"}], set())


class Output(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(b.OUT.read_text(encoding="utf-8"))
        cls.files = cls.data["files"]
        regs = defaultdict(list)
        with open(b.ROOT / "scripts/regional-data/waves/drug-pricing-340b/records.jsonl", encoding="utf-8") as fh:
            for line in fh:
                r = json.loads(line)
                if r["record_type"] == "340b-registration" and r["subject_id"].startswith("facility:"):
                    regs[r["subject_id"].split(":", 1)[1]].append(r["fields"])
        cls.regs = regs

    def derived(self, ccn):
        rows = self.regs.get(ccn, [])
        if not rows:
            return None
        if any(f["participating"] for f in rows):
            return "participating"
        if any((f["participating_start_date"] or "") > self.data["as_of"] for f in rows):
            return "future"
        return "ended"

    def test_every_indexed_file_once(self):
        listing = json.loads((b.CODE / "drugs" / "price-files.json").read_text())["files"]
        self.assertEqual(sorted(f["file"] for f in self.files), sorted(f["id"] for f in listing))
        self.assertEqual(len(self.files), 77)

    def test_statuses_match_the_registrations(self):
        for f in self.files:
            status, ccn = f["program_340b"], f["ccn"]
            self.assertIn(status, b.STATUSES)
            self.assertEqual(status == "unmapped", not ccn, f["file"])
            if status in ("participating", "future", "ended"):
                self.assertEqual(self.derived(ccn), status, f["file"])
                self.assertEqual(f["entity_id"], "facility:" + ccn)
                self.assertTrue(f["id_340b"])
            elif status == "none":
                self.assertIsNone(self.derived(ccn), f["file"])
                self.assertTrue(f["in_region"])
                self.assertEqual(f["id_340b"], [])
            elif status == "outside_region":
                self.assertIsNone(self.derived(ccn), f["file"])
                self.assertFalse(f["in_region"])

    def test_ccn_agrees_with_the_cost_report_crosswalk(self):
        crosswalk = json.loads((b.CODE / "context/hcris/ccn-crosswalk.json").read_text())["files"]
        reviewed = {row["id"]: row["ccn"] for row in crosswalk if row.get("ccn")}
        by_file = {f["file"]: f for f in self.files}
        for fid, ccn in reviewed.items():
            self.assertEqual(by_file[fid]["ccn"], ccn, fid)

    def test_counts_close(self):
        counts = self.data["counts"]
        self.assertEqual(sum(counts["by_status"].values()), counts["files"])
        self.assertEqual(sum(counts["drug_files_by_status"].values()), counts["files_with_drug_lines"])
        drug_files = {json.loads(line)["file"] for line in open(b.CODE / "drugs/hospital-drug-ratios.jsonl")}
        self.assertEqual({f["file"] for f in self.files if f["drug_lines"]}, drug_files)

    def test_no_contact_or_address_fields(self):
        def keys(value):
            if isinstance(value, dict):
                for k, v in value.items():
                    yield k
                    yield from keys(v)
            elif isinstance(value, list):
                for v in value:
                    yield from keys(v)
        bad = sorted({k for k in keys(self.data) if FORBIDDEN_KEY.search(k)})
        self.assertEqual(bad, [])
        self.assertNotRegex(json.dumps(self.data), r"\(?\d{3}\)?[ -]\d{3}-\d{4}")

    def test_rebuild_matches(self):
        unified_hospitals, unified_340b = b.load_builders()
        listing = json.loads((b.CODE / "drugs" / "price-files.json").read_text())["files"]
        drug_files = {json.loads(line)["file"] for line in open(b.CODE / "drugs/hospital-drug-ratios.jsonl")}
        fresh = b.render(b.build(unified_hospitals.build(b.ROOT)["entities"], unified_340b.build(b.ROOT), listing, drug_files))
        self.assertEqual(fresh, b.OUT.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
