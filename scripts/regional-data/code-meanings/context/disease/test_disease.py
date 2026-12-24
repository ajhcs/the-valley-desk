"""Tests for the disease context parsing and arithmetic rules.

Run from this folder: python3 -B -m unittest test_disease
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_disease as b  # noqa: E402
import disease_spec as spec  # noqa: E402


class UscsParsing(unittest.TestCase):
    def test_values(self):
        self.assertEqual(b.parse_uscs_value("463.9"), (463.9, None))
        self.assertEqual(b.parse_uscs_value("21608"), (21608, None))
        self.assertEqual(b.parse_uscs_value("~"), (None, "fewer_than_16"))
        self.assertEqual(b.parse_uscs_value("-"), (None, "state_requested"))
        self.assertEqual(b.parse_uscs_value("+"), (None, "complementary"))
        self.assertEqual(b.parse_uscs_value("."), (None, "not_available"))
        self.assertEqual(b.parse_uscs_value(""), (None, "missing"))
        with self.assertRaises(ValueError):
            b.parse_uscs_value("12a")

    def test_county_fips(self):
        self.assertEqual(b.county_fips("PA: Bucks County (42017)"), "42017")
        self.assertEqual(b.county_fips("AK: Aleutians East Borough (02013) - 1994+"), "02013")
        self.assertIsNone(b.county_fips("Pennsylvania"))


class Arithmetic(unittest.TestCase):
    def test_compare_ci(self):
        self.assertEqual(b.compare_ci(510.5, 526.6, 483.0), "above")
        self.assertEqual(b.compare_ci(134.8, 141.6, 149.6), "below")
        self.assertEqual(b.compare_ci(457.4, 470.4, 458.3), "similar")
        self.assertEqual(b.compare_ci(457.4, 470.4, 457.4), "similar")  # touching the limit is not outside it
        self.assertIsNone(b.compare_ci(None, 1.0, 2.0))
        self.assertIsNone(b.compare_ci(1.0, 2.0, None))

    def test_crude_rate(self):
        self.assertEqual(b.crude_rate(167766, 29463482), 569.4)
        self.assertEqual(b.crude_rate(1, 200000), 0.5)  # half rounds away from zero
        self.assertEqual(b.crude_rate(3, 2000000), 0.2)  # 0.15 -> 0.2
        self.assertIsNone(b.crude_rate(5, 0))

    def test_cancer_region_sums_and_suppression(self):
        rows = []
        for i, f in enumerate(sorted(spec.COUNTIES)):
            rows.append({"geo": f, "geo_level": "county", "geo_name": spec.COUNTIES[f], "site": "lung",
                         "event": "incidence", "period": "2019-2023", "age_adjusted_rate": 50.0,
                         "rate_low": 48.0, "rate_high": 52.0, "count": 100 + i, "population": 100000,
                         "suppressed": None})
        for geo, level in (("PA", "state"), ("NJ", "state"), ("US", "nation")):
            rows.append({"geo": geo, "geo_level": level, "geo_name": geo, "site": "lung", "event": "incidence",
                         "period": "2019-2023", "age_adjusted_rate": 47.0, "rate_low": 46.0, "rate_high": 48.0,
                         "count": 1, "population": 1, "suppressed": None})
        out, region = b.cancer_block(rows)
        lung = [r for r in region if r["site"] == "lung" and r["event"] == "incidence"][0]
        self.assertEqual(lung["count"], sum(100 + i for i in range(9)))
        self.assertEqual(lung["person_years"], 900000)
        self.assertEqual(lung["crude_rate"], b.crude_rate(936, 900000))
        self.assertTrue(all(r["vs_state"] == "above" for r in out if r["geo_level"] == "county"))
        # one suppressed county makes the region total unknown
        rows[0] = dict(rows[0], count=None, suppressed="fewer_than_16")
        _, region = b.cancer_block(rows)
        lung = [r for r in region if r["site"] == "lung" and r["event"] == "incidence"][0]
        self.assertIsNone(lung["count"])
        self.assertIsNone(lung["crude_rate"])
        self.assertEqual(lung["counties_suppressed"], [sorted(spec.COUNTIES)[0]])
        # sites with no rows at all list every county as suppressed
        myeloma = [r for r in region if r["site"] == "myeloma" and r["event"] == "mortality"][0]
        self.assertEqual(len(myeloma["counties_suppressed"]), 9)

    def test_latest_places(self):
        rows = [
            {"county": "42101", "measure": "ARTHRITIS", "value_type": "AgeAdjPrv", "source": "cdc-places-county-2023", "year": "2021"},
            {"county": "42101", "measure": "ARTHRITIS", "value_type": "AgeAdjPrv", "source": "cdc-places-county-2024", "year": "2022"},
            {"county": "42101", "measure": "COLON_SCREEN", "value_type": "AgeAdjPrv", "source": "cdc-places-county-2024", "year": "2022"},
            {"county": "42101", "measure": "COLON_SCREEN", "value_type": "AgeAdjPrv", "source": "cdc-places-county-2025", "year": "2022"},
        ]
        latest = {r["measure"]: r for r in b.latest_places(rows)}
        self.assertEqual(latest["ARTHRITIS"]["source"], "cdc-places-county-2024")
        self.assertEqual(latest["COLON_SCREEN"]["source"], "cdc-places-county-2025")


class Categories(unittest.TestCase):
    def cats(self, text):
        return b.categorize(text)

    def test_hodgkin_split(self):
        main, _ = self.cats("Classical Hodgkin Lymphoma (cHL). Non-Hodgkin's Lymphoma (NHL).")
        self.assertIn("hodgkin_lymphoma", main)
        self.assertIn("non_hodgkin_lymphoma", main)
        main, _ = self.cats("relapsed non-Hodgkin lymphoma")
        self.assertNotIn("hodgkin_lymphoma", main)

    def test_false_friends(self):
        main, _ = self.cats("overactive bladder; cervical dystonia; urinary incontinence due to detrusor overactivity "
                            "associated with a neurologic condition [e.g., spinal cord injury (SCI), multiple sclerosis (MS)]")
        self.assertNotIn("bladder_urothelial_cancer", main)
        self.assertNotIn("cervical_cancer", main)
        self.assertNotIn("multiple_sclerosis", main)
        self.assertIn("overactive_bladder", main)
        self.assertIn("spasticity_dystonia", main)
        main, _ = self.cats("relapsing forms of multiple sclerosis (MS); primary progressive MS")
        self.assertIn("multiple_sclerosis", main)

    def test_limitations_removed(self):
        main, _ = self.cats("indicated for asthma. Limitations of Use: not indicated for melanoma. Also urticaria.")
        self.assertIn("asthma", main)
        self.assertIn("chronic_urticaria", main)
        self.assertNotIn("melanoma", main)

    def test_supportive(self):
        main, supp = self.cats(
            "to increase bone mass in men at high risk for fracture receiving androgen deprivation therapy (ADT) for "
            "nonmetastatic prostate cancer; women receiving adjuvant aromatase inhibitor therapy for breast cancer; "
            "prevention of skeletal-related events in patients with multiple myeloma and in patients with bone "
            "metastases from solid tumors")
        self.assertIn("osteoporosis", main)
        self.assertIn("cancer_bone_complications", main)
        for c in ("prostate_cancer", "breast_cancer", "multiple_myeloma", "tumor_agnostic_solid"):
            self.assertNotIn(c, main)
            self.assertIn(c, supp)

    def test_amyloidosis_split(self):
        main, _ = self.cats("light chain (AL) amyloidosis in combination with bortezomib")
        self.assertIn("al_amyloidosis", main)
        main, _ = self.cats("the polyneuropathy of hereditary transthyretin-mediated amyloidosis in adults; the "
                            "cardiomyopathy of wild-type or hereditary transthyretin-mediated amyloidosis (ATTR-CM)")
        self.assertNotIn("al_amyloidosis", main)
        self.assertIn("attr_polyneuropathy", main)
        self.assertIn("attr_cardiomyopathy", main)

    def test_transplant_and_emphysema(self):
        main, _ = self.cats("in patients who are ineligible for autologous stem cell transplant; combined pulmonary "
                            "fibrosis and emphysema (CPFE)")
        self.assertNotIn("transplant_rejection", main)
        self.assertNotIn("alpha1_antitrypsin_emphysema", main)
        main, _ = self.cats("prophylaxis of organ rejection in adult patients receiving a kidney transplant")
        self.assertIn("transplant_rejection", main)

    def test_spec_links(self):
        for cid, (group, label, pats, sites, measures) in spec.CATEGORIES.items():
            for s in sites:
                self.assertIn(s, spec.USCS_SITES, cid)
            for m in measures:
                self.assertIn(m, spec.PLACES_MEASURES, cid)
        drug_set = json.load(open(b.DRUG_SET, encoding="utf-8"))
        codes = {d["code"] for d in drug_set["drugs"]}
        # The disease context covers the original 113-drug panel; drugs added later (647 in all) have none yet.
        self.assertLessEqual(set(spec.DRUG_LABELS) | set(spec.SKIN_SUBSTITUTES), codes)
        self.assertEqual(len(codes), 647)


class SplParsing(unittest.TestCase):
    def test_indications(self):
        xml = b"""<?xml version="1.0"?>
<document xmlns="urn:hl7-org:v3"><setId root="abc"/><versionNumber value="7"/><effectiveTime value="20260101"/>
<title>TEST (DRUG) INJECTION</title>
<component><structuredBody><component><section><code code="34067-9"/><title>1 INDICATIONS AND USAGE</title>
<text><paragraph>Indicated for <content>rheumatoid arthritis</content>.</paragraph></text></section></component>
<component><section><code code="34084-4"/><text>Adverse reactions: melanoma</text></section></component>
</structuredBody></component></document>"""
        sid, version, eff, title, text = b.spl_indications(xml)
        self.assertEqual((sid, version, eff, title), ("abc", "7", "20260101", "TEST (DRUG) INJECTION"))
        self.assertIn("rheumatoid arthritis", text)
        self.assertNotIn("melanoma", text)


class Outputs(unittest.TestCase):
    def setUp(self):
        self.paths = [os.path.join(b.OUT, n) for n in ("county-burden.json", "drug-conditions.json")]
        if not all(os.path.exists(p) for p in self.paths):
            self.skipTest("outputs not built")

    def test_size_and_shape(self):
        self.assertLess(sum(os.path.getsize(p) for p in self.paths), 5 * 1024 * 1024)
        drugs = json.load(open(self.paths[1], encoding="utf-8"))["drugs"]
        self.assertEqual(len(drugs), 113)
        self.assertEqual([d["rank"] for d in drugs], list(range(1, 114)))
        for d in drugs:
            self.assertTrue(d["categories"], d["code"])
            self.assertEqual(d["categories"], sorted(d["categories"]))
        burden = json.load(open(self.paths[0], encoding="utf-8"))
        self.assertEqual(len([r for r in burden["cancer"]["rows"] if r["geo_level"] == "county"]),
                         9 * 2 * len(spec.USCS_SITES))
        self.assertEqual(burden["places"]["missing"], [])


if __name__ == "__main__":
    unittest.main()
