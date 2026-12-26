import json
import sys
import unittest
from pathlib import Path
from unittest import mock

OPS = Path(__file__).resolve().parent
sys.path.insert(0, str(OPS))

import unified_search  # noqa: E402

ROOT = OPS.parent
CODE = ROOT / "scripts/regional-data/code-meanings"


class UnifiedSearch(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = unified_search.build(ROOT)
        cls.by_id = {(r["kind"], r["id"]): r for r in cls.rows}

    def test_shape_and_weights(self):
        for row in self.rows:
            self.assertEqual(set(row), {"name", "terms", "kind", "id", "county_fips", "weight"})
            self.assertTrue(row["name"])
            if row["kind"] == "code":
                self.assertEqual(row["weight"], 0.2 if row["id"].startswith("NDC:") else 0.4)
            else:
                self.assertEqual(row["weight"], {"drug": 0.9, "dataset": 0.5}[row["kind"]])
            self.assertLess(len(json.dumps(row, ensure_ascii=False).encode()), 80_000)
        self.assertEqual(len(self.by_id), len(self.rows))

    def test_never_indexes_licensed_code_text(self):
        systems = {r["id"].split(":", 1)[0] for r in self.rows if r["kind"] == "code"}
        self.assertFalse(systems & {"CPT", "RC", "CDT", "APR-DRG"})
        self.assertTrue({"HCPCS", "ICD10CM", "ICD10PCS", "MS-DRG", "HIPPS", "TRIS-DRG", "NDC"} <= systems)
        # Our own labels for revenue codes, CDT and APR-DRG stay out too.
        labels = set()
        for line in (CODE / "out/codes.jsonl").read_text(encoding="utf-8").splitlines():
            body = json.loads(line)
            if body["key"].split(":", 1)[0] in ("RC", "CDT", "APR-DRG") and body.get("label"):
                labels.add(body["label"])
        indexed = {r["name"] for r in self.rows} | {r["terms"] for r in self.rows}
        self.assertFalse(labels & indexed)
        self.assertFalse(any(label in text for label in labels for text in indexed if len(label) > 30))

    def test_rejects_a_licensed_row(self):
        bad = [{"name": "Office visit", "terms": "", "kind": "code", "id": "CPT:99213", "county_fips": None, "weight": 0.4}]
        with mock.patch.object(unified_search, "codes", return_value=bad), self.assertRaises(unified_search.SearchError):
            unified_search.build(ROOT)

    def test_drugs(self):
        drug_set = json.loads((CODE / "drugs/drug-set.json").read_text())["drugs"]
        self.assertEqual({r["id"] for r in self.rows if r["kind"] == "drug"}, {d["code"] for d in drug_set})
        prolia = self.by_id[("drug", "J0897")]
        self.assertEqual(prolia["name"], "Prolia")
        self.assertIn("Denosumab", prolia["terms"])
        self.assertNotIn("*", prolia["name"] + prolia["terms"])
        # A drug under a CPT code keeps only its brand name.
        for drug in drug_set:
            if unified_search.is_cpt(drug["code"]):
                row = self.by_id[("drug", drug["code"])]
                generic = unified_search.unmark(drug["generic"])
                self.assertNotIn(generic.casefold(), (row["name"] + " " + row["terms"]).casefold())

    def test_code_titles(self):
        self.assertIn("Pembrolizumab", self.by_id[("code", "HCPCS:J9271")]["name"].title())
        self.assertEqual(self.by_id[("code", "MS-DRG:001")]["name"], "HEART TRANSPLANT OR IMPLANT OF HEART ASSIST SYSTEM WITH MCC")
        self.assertIn("Stroke", self.by_id[("code", "HIPPS:A0101")]["name"])
        self.assertEqual(self.by_id[("code", "NDC:00002021301")]["name"], "Humulin")

    def test_datasets_from_included_mappings(self):
        ids = {r["id"] for r in self.rows if r["kind"] == "dataset"}
        included = {json.loads(p.read_text())["id"] for p in (ROOT / "scripts/regional-data/commons").glob("*.json")
                    if json.loads(p.read_text())["include"]}
        self.assertEqual(ids, included)

    def test_filing_supplement_publishes_only_named_codes(self):
        supplemental = json.loads((CODE / "filing-ndc.json").read_text())["codes"]
        named = {r["key"] for r in supplemental if "valid" in r["outcomes"]}
        self.assertEqual(len(named), 429)
        self.assertEqual({r["key"] for r in supplemental if ("code", r["key"]) in self.by_id}, named)

    def test_deterministic(self):
        self.assertEqual(unified_search.build(ROOT), self.rows)


if __name__ == "__main__":
    unittest.main()
