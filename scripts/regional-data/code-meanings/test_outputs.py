"""Checks on the committed outputs in out/. They need no private inputs."""

import json
from pathlib import Path
import re
import unittest

from build import LISTED_SYSTEMS

from normalize import OUTCOMES

OUT = Path(__file__).resolve().parent / "out"


def lines(name):
    with open(OUT / name, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh]


class OutputTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.codes = lines("codes.jsonl")
        cls.summary = json.loads((OUT / "summary.json").read_text())
        cls.rbcs = json.loads((OUT / "rbcs.json").read_text())
        cls.rx = json.loads((OUT / "rxnorm.json").read_text())
        cls.products = {p["id"]: p for p in lines("fda-products.jsonl")}

    def test_partition_closes(self):
        total = 0
        for system, s in self.summary["by_system"].items():
            self.assertLessEqual(set(s["outcomes"]), set(OUTCOMES))
            self.assertEqual(sum(s["outcomes"].values()), s["occurrences"], system)
            self.assertEqual(sum(s["outcome_rows"].values()), s["rows"], system)
            total += s["occurrences"]
        self.assertEqual(total, self.summary["totals"]["occurrences"])
        self.assertEqual(sum(self.summary["by_outcome"].values()), total)
        self.assertEqual(sum(sum(f.values()) for f in self.summary["by_file"].values()), total)

    def test_licensed_text_is_absent(self):
        for c in self.codes:
            system, code = c["key"].split(":", 1)
            self.assertIn(system, LISTED_SYSTEMS)
            if system in ("APR-DRG", "RC", "CDT"):
                # Licensed vocabularies: code parts and our own labels only, never the owner's descriptions.
                meaning = {k for k in c if k not in ("key", "files", "occurrence_rows", "reported_as", "outcomes")}
                self.assertLessEqual(meaning, {"group", "label", "label_source", "range", "drg", "severity",
                                               "severity_label", "mdc", "versions", "sources"}, c["key"])
                if "label" in c:
                    self.assertEqual(c["label_source"], "The Valley Desk")
            if system == "CPT":
                self.assertNotIn("descriptor", c)
                self.assertNotIn("short_descriptor", c)
            if "descriptor" in c:
                self.assertEqual(system, "HCPCS")
                self.assertRegex(code, r"^[A-CE-V][0-9]{4}$")

    def test_keys_are_normalized_and_unique(self):
        keys = [c["key"] for c in self.codes]
        self.assertEqual(len(keys), len(set(keys)))
        self.assertEqual(keys, sorted(keys))
        pattern = {"CPT": r"[0-9]{4}[0-9AFMTU]", "HCPCS": r"[A-CE-V][0-9]{4}", "MS-DRG": r"[0-9]{3}", "NDC": r"[0-9]{11}",
                   "ICD10CM": r"[A-Z][0-9A-Z]{2}(\.[0-9A-Z]{1,4})?", "ICD10PCS": r"[0-9A-HJ-NP-Z]{7}", "APC": r"[0-9]{4}",
                   "HIPPS": r"[A-Z0-9]{5}", "CMG": r"[0-9]{4}", "TRIS-DRG": r"[0-9]{3}", "APR-DRG": r"[0-9]{3}(-[0-4])?",
                   "RC": r"[0-9]{4}", "CDT": r"D[0-9]{4}"}
        for key in keys:
            system, code = key.split(":", 1)
            self.assertTrue(re.fullmatch(pattern[system], code), key)

    def test_references_resolve(self):
        for c in self.codes:
            if "rbcs" in c:
                self.assertIn(c["rbcs"], self.rbcs)
            if "fda_product" in c:
                self.assertIn(c["fda_product"], self.products)
            for rxcui in c.get("rxcui", []) + c.get("ingredients", []):
                self.assertIn(rxcui, self.rx)
            for i in c.get("ingredients", []):
                self.assertEqual(self.rx[i]["tty"], "IN")

    def test_code_outcomes_match_their_files(self):
        for c in self.codes:
            self.assertEqual(sum(c["outcomes"].values()), sum(c["reported_as"].values()))
            self.assertLessEqual(c["files"], sum(c["outcomes"].values()))

    def test_edges_link_listed_codes(self):
        keys = {c["key"] for c in self.codes}
        for e in lines("edges.jsonl"):
            self.assertTrue(e["from"] in keys or e["to"] in keys, e)
            for t in e["terms"]:
                self.assertTrue(t["quarters"])


if __name__ == "__main__":
    unittest.main()
