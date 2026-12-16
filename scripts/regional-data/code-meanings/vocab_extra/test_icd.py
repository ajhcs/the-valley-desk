"""Tests for icd.py. Run from this directory: python3 -B -m unittest test_icd"""

from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

import icd

REAL_RAW = Path(os.environ.get("ICD_RAW", "/workspace/build/builderbob/tvd-code-meanings-20261215/raw"))


def order_text(rows):
    return "\r\n".join(f"{i:05d} {code:<7} {flag} {short:<60} {long}" for i, (code, flag, short, long) in enumerate(rows, 1)) + "\r\n"


CM_BASE = [("E11", 0, "Type 2 diabetes mellitus", "Type 2 diabetes mellitus"),
           ("E119", 1, "Type 2 diabetes mellitus without complications", "Type 2 diabetes mellitus without complications"),
           ("F32", 0, "Depressive episode", "Depressive episode"),
           ("F328", 0, "Other depressive episodes", "Other depressive episodes"),
           ("F3281", 1, "Premenstrual dysphoric disorder", "Premenstrual dysphoric disorder"),
           ("F23", 1, "Brief psychotic disorder", "Brief psychotic disorder"),
           ("D691", 1, "Qualitative platelet defects", "Qualitative platelet defects"),
           ("D020DZZ", 1, "Synthetic seven-character CM code", "Synthetic seven-character CM code"),
           ("QA0", 0, "Genetic disorders", "Genetic disorders")]
CM_APRIL = CM_BASE[:6] + [("D691", 0, "Qualitative platelet defects", "Qualitative platelet defects"),
                          ("D6910", 1, "Platelet defect, unsp", "Qualitative platelet defect, unspecified"),
                          ("D020DZZ", 1, "Synthetic seven-character CM code", "Synthetic seven-character CM code"),
                          ("F329", 1, "Major depressive disorder, single episode, unsp",
                           "Major depressive disorder, single episode, unspecified (revised)")]
CM_OLD = [("F329", 1, "Major depressive disorder, single episode, unsp", "Major depressive disorder, single episode, unspecified"),
          ("K5900", 1, "Constipation, unspecified", "Constipation, unspecified")]
PCS_BASE = [("0BY", 0, "Respiratory System, Transplantation", "Respiratory System, Transplantation"),
            ("0BYC0Z0", 1, "Transplant R Up Lung Lobe, Allo, Open", "Transplantation of Right Upper Lung Lobe, Allogeneic, Open Approach"),
            ("D02", 0, "Radiation Therapy, Nervous System, Beam Radiation", "Radiation Therapy, Nervous System, Beam Radiation"),
            ("D020DZZ", 1, "Beam Radiation of Brain using Electrons", "Beam Radiation of Brain using Electrons")]
PCS_OLD = [("30230G2", 1, "Transfuse Allo Rel Bone Marrow in Periph Vein, Open",
            "Transfusion of Allogeneic Related Bone Marrow into Peripheral Vein, Open Approach")]
TABULAR = """<?xml version="1.0" encoding="utf-8"?>
<ICD10CM.tabular><version>2026</version>
<chapter><name>4</name><desc>Endocrine, nutritional and metabolic diseases (E00-E89)</desc>
 <section id="E08-E13"><desc>Diabetes mellitus (E08-E13)</desc><diag><name>E11</name><desc>Type 2 diabetes mellitus</desc></diag></section>
</chapter>
<chapter><name>5</name><desc>Mental, Behavioral and Neurodevelopmental disorders (F01-F99)</desc>
 <section id="F20-F29"><desc>Schizophrenia, schizotypal, delusional, and other non-mood psychotic disorders (F20-F29)</desc>
  <diag><name>F23</name><desc>Brief psychotic disorder</desc></diag></section>
 <section id="F30-F39"><desc>Mood [affective] disorders (F30-F39)</desc><diag><name>F32</name><desc>Depressive episode</desc></diag></section>
</chapter>
<chapter><name>17</name><desc>Congenital malformations, deformations, chromosomal abnormalities, and genetic disorders (Q00-QA1)</desc>
 <section id="QA0-QA1"><desc>Genetic disorders (QA0-QA1)</desc><diag><name>QA0</name><desc>Genetic disorders</desc></diag></section>
</chapter>
</ICD10CM.tabular>
"""


def write_zip(root, rel, members):
    path = Path(root) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w") as z:
        for name, text in members.items():
            z.writestr(name, text)
    data = path.read_bytes()
    return {"bytes": len(data), "sha256": sha256(data).hexdigest()}


def fixture(root):
    specs = [
        ("icd10cm-fy2020", "icd10cm", "2019-10-01", "2020-09-30", "cm/old.zip", {"icd10cm_order_2020.txt": order_text(CM_OLD)}),
        ("icd10cm-fy2026", "icd10cm", "2025-10-01", "2026-03-31", "cm/base.zip",
         {"Code Descriptions/icd10cm_order_2026.txt": order_text(CM_BASE), "Code Descriptions/icd10cm_codes_2026.txt": "x"}),
        ("icd10cm-fy2026-april", "icd10cm", "2026-04-01", "2026-09-30", "cm/april.zip",
         {"icd10cm_order_2026.txt": order_text(CM_APRIL)}),
        ("icd10pcs-fy2020", "icd10pcs", "2019-10-01", "2020-09-30", "pcs/old.zip", {"icd10pcs_order_2020.txt": order_text(PCS_OLD)}),
        ("icd10pcs-fy2026", "icd10pcs", "2025-10-01", "2026-09-30", "pcs/base.zip", {"icd10pcs_order_2026.txt": order_text(PCS_BASE)}),
        ("icd10cm-tabular-fy2026", "icd10cm_tabular", "2025-10-01", "2026-09-30", "tab/t.zip",
         {"Table and Index/icd10cm_tabular_2026.xml": TABULAR}),
    ]
    sources = []
    for sid, kind, start, end, rel, members in specs:
        sources.append({"id": sid, "kind": kind, "effective_from": start, "effective_to": end, "url": "https://example.invalid/" + rel,
                        "path": rel, "license_basis": "test"} | write_zip(root, rel, members))
    return sources


class FixtureCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.saved = (dict(icd.MIN_BILLABLE), icd.MIN_CATEGORIES, icd.WINDOW)
        icd.MIN_BILLABLE.update({"icd10cm": 1, "icd10pcs": 1})
        icd.MIN_CATEGORIES = 1
        icd.WINDOW = ("2025-10-01", "2026-09-30")
        cls.tmp = tempfile.TemporaryDirectory()
        cls.sources = fixture(cls.tmp.name)
        cls.obj = icd.load(cls.tmp.name, cls.sources)

    @classmethod
    def tearDownClass(cls):
        icd.MIN_BILLABLE.clear()
        icd.MIN_BILLABLE.update(cls.saved[0])
        icd.MIN_CATEGORIES, icd.WINDOW = cls.saved[1], cls.saved[2]
        cls.tmp.cleanup()

    def c(self, code, day="2026-02-01", system="ICD"):
        return icd.classify(self.obj, system, code, day)


class ShapeTest(unittest.TestCase):
    def test_shapes(self):
        self.assertEqual(icd.shape("ICD", "e11.9"), ((("CM", "E119"),), None))
        self.assertEqual(icd.shape("ICD", " F23 "), ((("CM", "F23"),), None))
        self.assertEqual(icd.shape("ICD", "0BYC0Z0"), ((("PCS", "0BYC0Z0"),), None))
        self.assertEqual(icd.shape("ICD", "D020DZZ"), ((("CM", "D020DZZ"), ("PCS", "D020DZZ")), None))
        self.assertEqual(icd.shape("ICD", "QA0"), ((("CM", "QA0"),), None))
        self.assertEqual(icd.shape("ICD", "0BYI0Z0"), ((), None))  # PCS never uses I
        self.assertEqual(icd.shape("ICD", "250.00"), ((), "250.00"))
        self.assertEqual(icd.shape("ICD", "F3.28"), ((), None))
        self.assertEqual(icd.shape("ICD", "F32.81234"), ((), None))

    def test_labels_restrict(self):
        self.assertEqual(icd.shape("ICD-10-PCS", "D020DZZ"), ((("PCS", "D020DZZ"),), None))
        self.assertEqual(icd.shape("ICD-10-CM", "D020DZZ"), ((("CM", "D020DZZ"),), None))
        self.assertEqual(icd.shape("ICD-10-CM", "250.00"), ((), None))
        self.assertEqual(icd.shape("ICD-9", "E11.9"), ((), None))
        self.assertEqual(icd.shape("ICD-9", "V22.0"), ((), "V22.0"))

    def test_fiscal_year(self):
        self.assertEqual(icd.fiscal_year("2025-09-30"), "FY2025")
        self.assertEqual(icd.fiscal_year("2025-10-01"), "FY2026")

    def test_keys(self):
        self.assertEqual(icd.key_for("CM", "E119"), "ICD10CM:E11.9")
        self.assertEqual(icd.key_for("CM", "F23"), "ICD10CM:F23")
        self.assertEqual(icd.parse_key("ICD10CM:E11.9"), ("CM", "E119"))
        self.assertEqual(icd.parse_key("ICD10PCS:0BYC0Z0"), ("PCS", "0BYC0Z0"))


class ClassifyTest(FixtureCase):
    def test_valid(self):
        self.assertEqual(self.c("E11.9"), ("valid", "ICD10CM:E11.9"))
        self.assertEqual(self.c("E119"), ("valid", "ICD10CM:E11.9"))
        self.assertEqual(self.c("0byc0z0"), ("valid", "ICD10PCS:0BYC0Z0"))
        self.assertEqual(self.c("F23"), ("valid", "ICD10CM:F23"))

    def test_header_is_valid_but_not_billable(self):
        self.assertEqual(self.c("F32.8"), ("valid", "ICD10CM:F32.8"))
        self.assertFalse(icd.billable(self.obj, "ICD10CM:F32.8", "2026-02-01"))
        self.assertTrue(icd.billable(self.obj, "ICD10CM:F32.81", "2026-02-01"))

    def test_billable_changes_within_year(self):
        self.assertTrue(icd.billable(self.obj, "ICD10CM:D69.1", "2026-03-31"))
        self.assertFalse(icd.billable(self.obj, "ICD10CM:D69.1", "2026-04-01"))
        self.assertTrue(icd.billable(self.obj, "ICD10CM:D69.1", None))
        self.assertIsNone(icd.billable(self.obj, "ICD10CM:D69.10", "2026-03-31"))

    def test_day_selects_release(self):
        self.assertEqual(self.c("D69.10", "2026-03-31"), ("not_in_effect", "ICD10CM:D69.10"))
        self.assertEqual(self.c("D69.10", "2026-04-01"), ("valid", "ICD10CM:D69.10"))
        self.assertEqual(self.c("QA0", "2026-04-01"), ("not_in_effect", "ICD10CM:QA0"))
        self.assertEqual(self.c("D69.10", "2027-01-01"), ("valid", "ICD10CM:D69.10"))  # clamped to the latest release
        self.assertEqual(self.c("D69.10", None), ("valid", "ICD10CM:D69.10"))
        self.assertEqual(self.c("QA0", None), ("valid", "ICD10CM:QA0"))

    def test_retired(self):
        self.assertEqual(self.c("K59.00"), ("not_in_effect", "ICD10CM:K59.00"))
        self.assertEqual(self.c("30230G2"), ("not_in_effect", "ICD10PCS:30230G2"))
        self.assertEqual(self.c("K59.00", "2020-01-01"), ("valid", "ICD10CM:K59.00"))
        self.assertEqual(self.c("K59.00", None), ("not_in_effect", "ICD10CM:K59.00"))

    def test_unlisted(self):
        self.assertEqual(self.c("Z99.99"), ("unlisted", "ICD10CM:Z99.99"))
        self.assertEqual(self.c("0BYC0Z9"), ("unlisted", "ICD10PCS:0BYC0Z9"))
        self.assertEqual(self.c("B020DZZ"), ("unlisted", None))  # reads as either system; listed in neither

    def test_ambiguous(self):
        self.assertEqual(self.c("D020DZZ"), ("ambiguous", None))
        self.assertEqual(self.c("D020DZZ", system="ICD-10-PCS"), ("valid", "ICD10PCS:D020DZZ"))
        self.assertEqual(self.c("D02.0DZZ"), ("valid", "ICD10CM:D02.0DZZ"))  # a dot settles it

    def test_other_outcomes(self):
        self.assertEqual(self.c(""), ("malformed", None))
        self.assertEqual(self.c("E11 9"), ("malformed", None))
        self.assertEqual(self.c("250.00"), ("unverifiable", "ICD9:250.00"))
        self.assertEqual(self.c("E11.9", system="CPT"), ("unknown_system", None))
        for code in ("E11.9", "x", "", "0BYC0Z0", "D020DZZ", "250.00"):
            self.assertIn(self.c(code)[0], ("valid", "not_in_effect", "unlisted", "ambiguous", "malformed", "unverifiable",
                                            "local", "unknown_system"))


class MeaningTest(FixtureCase):
    def test_cm(self):
        m = icd.meaning(self.obj, "ICD10CM:F32.81")
        self.assertEqual(m["system"], "ICD-10-CM")
        self.assertEqual(m["code"], "F32.81")
        self.assertEqual(m["description"], "Premenstrual dysphoric disorder")
        self.assertTrue(m["billable_latest"])
        self.assertEqual(m["category"], {"code": "F32", "title": "Depressive episode"})
        self.assertEqual(m["chapter"], {"number": 5, "title": "Mental, Behavioral and Neurodevelopmental disorders", "range": "F01-F99"})
        self.assertEqual(m["block"], {"range": "F30-F39", "title": "Mood [affective] disorders"})
        self.assertEqual(m["fiscal_years"], ["FY2026"])
        self.assertEqual((m["first_release"], m["last_release"], m["source"]),
                         ("icd10cm-fy2026", "icd10cm-fy2026-april", "icd10cm-fy2026-april"))

    def test_cm_history(self):
        m = icd.meaning(self.obj, "ICD10CM:D69.1")
        self.assertFalse(m["billable_latest"])
        self.assertEqual(m["billable_by_release"], {"icd10cm-fy2026": True, "icd10cm-fy2026-april": False})
        m = icd.meaning(self.obj, "ICD10CM:F32.9")
        self.assertEqual(m["fiscal_years"], ["FY2020", "FY2026"])
        self.assertTrue(m["description"].endswith("(revised)"))
        self.assertEqual(set(m["description_history"]), {"icd10cm-fy2020", "icd10cm-fy2026-april"})
        self.assertEqual(icd.meaning(self.obj, "ICD10CM:QA0")["chapter"]["range"], "Q00-QA1")
        self.assertNotIn("chapter", icd.meaning(self.obj, "ICD10CM:K59.00"))  # retired category not in the tabular

    def test_pcs(self):
        m = icd.meaning(self.obj, "ICD10PCS:0BYC0Z0")
        self.assertEqual(m["system"], "ICD-10-PCS")
        self.assertEqual(m["section"], {"code": "0", "title": "Medical and Surgical"})
        self.assertEqual(m["table"], {"code": "0BY", "title": "Respiratory System, Transplantation"})
        self.assertEqual(m["description"], "Transplantation of Right Upper Lung Lobe, Allogeneic, Open Approach")
        self.assertNotIn("billable_latest", m)
        self.assertEqual(icd.meaning(self.obj, "ICD10PCS:30230G2")["fiscal_years"], ["FY2020"])

    def test_unknown(self):
        self.assertEqual(icd.meaning(self.obj, "ICD10CM:Z99.99"), {})
        self.assertEqual(icd.meaning(self.obj, "ICD9:250.00"), {})
        self.assertEqual(icd.meaning(self.obj, "HCPCS:J1234"), {})


class PinTest(unittest.TestCase):
    def test_checksum_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = fixture(tmp)[1] | {"sha256": "0" * 64}
            with self.assertRaises(ValueError):
                icd.read_order(tmp, src)

    def test_sources_shape(self):
        pins = icd.load_sources()
        keys = {"id", "kind", "effective_from", "effective_to", "url", "path", "license_basis", "bytes", "sha256"}
        self.assertEqual(len({p["id"] for p in pins}), len(pins))
        for p in pins:
            self.assertEqual(set(p), keys, p["id"])
            self.assertFalse(p["path"].startswith("/"))
            self.assertLessEqual(p["effective_from"], p["effective_to"])
        for kind in ("icd10cm", "icd10pcs", "icd10cm_tabular"):
            spans = sorted((p["effective_from"], p["effective_to"]) for p in pins if p["kind"] == kind)
            for a, b in zip(spans, spans[1:]):
                self.assertLess(a[1], b[0])
        fys = {icd.fiscal_year(p["effective_from"]) for p in pins if p["kind"] == "icd10cm"}
        self.assertTrue({"FY2025", "FY2026", "FY2027"} <= fys)


@unittest.skipUnless((REAL_RAW / "icd10cm").is_dir(), "pinned ICD archives not present")
class RealDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.obj = icd.load(REAL_RAW)

    def test_known_codes(self):
        c = lambda code, day="2026-11-08": icd.classify(self.obj, "ICD", code, day)
        self.assertEqual(c("E11.9"), ("valid", "ICD10CM:E11.9"))
        self.assertTrue(icd.billable(self.obj, "ICD10CM:E11.9", "2026-11-08"))
        self.assertEqual(c("E11"), ("valid", "ICD10CM:E11"))
        self.assertFalse(icd.billable(self.obj, "ICD10CM:E11", "2026-11-08"))
        self.assertEqual(c("U07.1"), ("valid", "ICD10CM:U07.1"))
        self.assertEqual(c("0BYC0Z0"), ("valid", "ICD10PCS:0BYC0Z0"))
        self.assertEqual(c("D020DZZ"), ("valid", "ICD10PCS:D020DZZ"))
        self.assertEqual(c("30230G2"), ("not_in_effect", "ICD10PCS:30230G2"))
        self.assertEqual(icd.meaning(self.obj, "ICD10CM:E11.9")["chapter"]["number"], 4)
        self.assertEqual(icd.meaning(self.obj, "ICD10PCS:D020DZZ")["section"]["title"], "Radiation Therapy")
        self.assertEqual(icd.meaning(self.obj, "ICD10PCS:30230G2")["fiscal_years"][-1], "FY2021")
        self.assertEqual(icd.meaning(self.obj, "ICD10CM:QA0")["chapter"]["number"], 17)

    def test_releases_cover_window(self):
        for system in ("CM", "PCS"):
            for day in ("2025-01-01", "2025-04-01", "2025-10-01", "2026-04-01", "2026-10-01", "2026-12-15"):
                r = self.obj.release_at(system, day)
                self.assertTrue(r["effective_from"] <= day <= r["effective_to"], (system, day))



class Guards(unittest.TestCase):
    def test_dates_must_be_iso(self):
        with self.assertRaises(ValueError):
            icd.checked_day("11/08/2026")
        self.assertEqual(icd.checked_day("2026-11-08"), "2026-11-08")
        self.assertIsNone(icd.checked_day(None))

    def test_window_matches_build(self):
        import sys
        from pathlib import Path
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
        import build
        self.assertEqual(icd.WINDOW, build.WINDOW)

if __name__ == "__main__":
    unittest.main()
