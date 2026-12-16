"""Tests for name links and NDC history. Run: python3 -B -m unittest test_drug_names"""

import json
import os
from pathlib import Path
import re
import tempfile
import unittest

from drug_names import Names, borrowed_ingredients, non_drug_product, salt_variants, tokens
from vocab_extra import ndc_history

HERE = Path(__file__).resolve().parent
PUBLIC_FILES = (HERE / "drugs" / "name-coverage.json", HERE / "drugs" / "name-coverage.md",
                HERE / "drugs" / "sources-ndc-extra.json")
BUILD = Path(os.environ.get("CODE_MEANINGS_BUILD", "/workspace/build/builderbob/tvd-code-meanings-20261215"))
# Subcode headings of the NUBC revenue code groups 025x (pharmacy), 063x (its extension) and the
# supply extension, as they are commonly reproduced. They are licensed text and must not be published.
NUBC_PHRASES = (
    "pharmacy - general classification", "general classification", "generic drugs", "non-generic drugs",
    "take home drugs", "drugs incident to other diagnostic services", "drugs incident to radiology",
    "experimental drugs", "non-prescription", "iv solutions", "other pharmacy", "extension of 025x",
    "extension of 027x", "single source drug", "multiple source drug", "restrictive prescription",
    "erythropoietin (epo) less than", "erythropoietin (epo) 10,000", "drugs requiring detailed coding",
    "drugs requiring specific identification", "self-administrable drugs", "self administrable drugs",
    "take home supplies", "medical/surgical supplies and devices")

IN = {"1": "lidocaine", "2": "epinephrine", "3": "sodium chloride", "4": "potassium chloride", "5": "glucose",
      "6": "hydrocodone", "7": "acetaminophen", "8": "vancomycin", "9": "phenylalanine", "10": "losartan",
      "11": "hydrochlorothiazide", "12": "ondansetron", "13": "hydrocortisone", "14": "sucrose", "15": "water",
      "16": "lactate", "17": "calcium chloride", "18": "aspirin", "19": "alteplase", "20": "magnesium sulfate",
      "21": "sodium bicarbonate", "22": "potassium phosphate", "23": "sodium phosphate", "24": "nitroglycerin",
      "25": "sulfamethoxazole", "26": "trimethoprim", "27": "vitamin b12", "28": "thiamine", "29": "pyridoxine",
      "30": "ascorbic acid", "31": "cholecalciferol", "32": "ergocalciferol", "33": "vitamin k1", "34": "norepinephrine",
      "35": "oxycodone", "36": "piperacillin", "37": "tazobactam", "38": "ampicillin", "39": "sulbactam",
      "40": "amoxicillin", "41": "clavulanate", "42": "activated charcoal", "43": "bupivacaine", "44": "hydrocodone x",
      "45": "factor viii", "46": "factor ix", "47": "immunoglobulin g", "48": "cholestyramine resin", "49": "penicillin g",
      "50": "penicillin v"}


def fixture():
    entries = [(name, {rx}, "in") for rx, name in IN.items() if rx != "44"]
    entries += [("ondansetron hydrochloride", {"12"}, "pin"), ("Hyzaar", {"10", "11"}, "bn"),
                ("Xylocaine", {"1"}, "bn"), ("Care", {"13"}, "bn"), ("S-2", {"2"}, "bn"),
                ("Bupap", {"7"}, "fda_brand"), ("Bupap", {"7", "6"}, "bn")]
    entries += [(v, {"4"}, "salt") for v in salt_variants("potassium chloride")]
    return Names(IN, entries)


class TokenTests(unittest.TestCase):
    def test_tokens_split_letters_numbers_and_percent(self):
        self.assertEqual(tokens("HC LIDOCAINE 2% 30GM JELLY"), ["HC", "LIDOCAINE", "2", "%", "30", "GM", "JELLY"])
        self.assertEqual(tokens("Ringer's 0.9%"), ["RINGERS", "0.9", "%"])

    def test_salt_variants(self):
        variants = salt_variants("potassium chloride")
        self.assertIn("POTASSIUM CHL", variants)
        self.assertIn("K CL", variants)
        self.assertNotIn("POTASSIUM CHLORIDE", variants)
        self.assertEqual(salt_variants("lidocaine"), [])


class MatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.names = fixture()

    def ingredients(self, text, marker=False):
        return sorted(IN[rx] for rx in self.names.match(text, marker)[0])

    def test_ingredient_with_strength(self):
        self.assertEqual(self.ingredients("HC LIDOCAINE 2% 30GM JELLY"), ["lidocaine"])
        self.assertEqual(self.ingredients("ONDANSETRON HCL 4MG/2ML INJ"), ["ondansetron"])

    def test_longest_name_wins(self):
        self.assertEqual(self.ingredients("ONDANSETRON HYDROCHLORIDE 8 MG TAB"), ["ondansetron"])
        self.assertEqual(self.names.match("POTASSIUM CHLORIDE 20 MEQ", False)[1], [("POTASSIUM CHLORIDE", "in")])

    def test_brands_combinations_and_salt_abbreviations(self):
        self.assertEqual(self.ingredients("HYZAAR TABLET 100-25 MG"), ["hydrochlorothiazide", "losartan"])
        self.assertEqual(self.ingredients("POTASSIUM CHL 20mEq/15ml Liquid"), ["potassium chloride"])
        self.assertEqual(self.ingredients("D 5-1/2 NS + 30 MEQ KCL/L"), ["glucose", "potassium chloride", "sodium chloride"])

    def test_curated_abbreviation_pairs(self):
        self.assertEqual(self.ingredients("HYDROCOD/ACET 7.5/325MG 15ML"), ["acetaminophen", "hydrocodone"])
        self.assertEqual(self.ingredients("LACTATED RINGERS 1000 ML"),
                         ["calcium chloride", "lactate", "potassium chloride", "sodium chloride"])

    def test_needs_drug_context(self):
        self.assertEqual(self.ingredients("XYLOCAINE"), [])
        self.assertEqual(self.ingredients("XYLOCAINE", marker=True), ["lidocaine"])
        self.assertEqual(self.names.match("LIDOCAINE", False)[2], "no_context")

    def test_excluded_words(self):
        for text in ("VANCOMYCIN LEVEL 1 MG", "GLUCOSE SERUM 5 MG", "INJECTION JOINT W/ LIDOCAINE 1%",
                     "KIT CENTRAL LINE LIDOCAINE 1%", "DRESSING HYDROCORTISONE 1%"):
            self.assertEqual(self.ingredients(text, marker=True), [], text)

    def test_weak_names_need_strength_or_marker(self):
        self.assertEqual(self.ingredients("GLUCOSE TAB"), [])
        self.assertEqual(self.names.match("GLUCOSE TAB", False)[2], "weak_without_strength")
        self.assertEqual(self.ingredients("GLUCOSE 4 GM TAB"), ["glucose"])
        self.assertEqual(self.ingredients("GLUCOSE TAB", marker=True), ["glucose"])

    def test_free_negates_the_name(self):
        self.assertEqual(self.ingredients("PHENYLALANINE FREE AMINO ACIDS IV SOLN", marker=True), [])
        self.assertEqual(self.ingredients("SUCROSE FREE ASPIRIN 81 MG TAB"), ["aspirin"])

    def test_vaccine_diluent_alone_does_not_link(self):
        self.assertEqual(self.ingredients("HC SARSCOV2 VACC 10MCG/0.3ML TRIS-SUCROSE IM USE"), [])

    def test_diluent_beside_an_unmatched_drug_does_not_link(self):
        for text in ("GENT 80 MG/VANCO 1 G/AMPHO 50 MG/NS 1000 ML IRR", "PCN G SODIUM 100,000U D5W",
                     "INDIGOTINDISULFONATE 0.8% IN NS", "NEO-SYNE-IV 80MG/250 NS", "INSULIN REG 100 UNITS IN NS 100 ML",
                     "INV-NS-050/NCNP-03/PLACEBO 1 ML"):
            ins, terms, reason = self.names.match(text, True)
            self.assertEqual((sorted(ins), reason), ([], "diluent_only"), text)

    def test_diluent_alone_or_beside_a_named_drug_links(self):
        self.assertEqual(self.ingredients("SODIUM CHLORIDE 0.9% 1000 ML BAG"), ["sodium chloride"])
        self.assertEqual(self.ingredients("NS 0.9% IRRIGATION 1000ML BOTTLE"), ["sodium chloride"])
        self.assertEqual(self.ingredients("DEXTROSE 50% 50 ML SYRINGE"), ["glucose"])
        self.assertEqual(self.ingredients("D5W 250 ML VIAFLEX"), ["glucose"])
        self.assertEqual(self.ingredients("KCL 20 MEQ IN D5W 1000 ML"), ["glucose", "potassium chloride"])
        self.assertEqual(self.ingredients("VANCOMYCIN 1 GM IN NS 250 ML"), ["sodium chloride", "vancomycin"])
        # Public descriptors (HCPCS, FDA) are not hospital shorthand: the rule and the supply words are off for them.
        self.assertEqual(self.ingredients("Injection, vancomycin, 500 mg (loading dose for infusion pump)"), [])
        self.assertEqual(sorted(self.names.match("Injection, vancomycin, 500 mg (loading dose for infusion pump)", True,
                                                 descriptor=True)[0]), ["8"])
        self.assertEqual(sorted(self.names.match("INFUSION, NORMAL SALINE SOLUTION, STERILE (500 ML=1 UNIT)", True,
                                                 descriptor=True)[0]), ["3"])

    def test_vitamin_d_is_not_dextrose(self):
        self.assertEqual(self.ingredients("CHOLECALCIFEROL (VIT D) 5 MCG TAB"), ["cholecalciferol"])
        self.assertEqual(self.ingredients("VITAMIN D 50 MCG CAP"), [])
        self.assertEqual(self.ingredients("D 5 1/2 NS 1000 ML"), ["glucose", "sodium chloride"])

    def test_truncated_names(self):
        self.assertEqual(self.ingredients("VANCOMY 1 GM VIAL"), ["vancomycin"])
        self.assertEqual(self.ingredients("HYDROCO 5 MG TAB"), [])  # hydrocodone or hydrocortisone
        self.assertEqual(self.ingredients("VANCO 1 GM VIAL"), [])  # under seven letters
        self.assertIsNone(self.names.prefix("TOPICAL"))

    def test_unique_first_word_of_longer_names(self):
        self.assertEqual(self.ingredients("CHOLESTYRAMINE 4 GM PACKET"), ["cholestyramine resin"])
        self.assertEqual(self.ingredients("PENICILLIN 250 MG TAB"), [])  # penicillin G or V

    def test_rejected_names(self):
        self.assertNotIn(("CARE",), self.names.table)  # common word
        self.assertNotIn(("S", "2"), self.names.table)  # short tokens only
        self.assertEqual(self.names.table[("BUPAP",)], (frozenset({"7", "6"}), "bn"))  # RxNorm brand outranks FDA

    def test_same_rank_conflict_is_dropped(self):
        names = Names(IN, [("Duotab", {"1"}, "bn"), ("Duotab", {"2"}, "bn"), ("Dualtab", {"1"}, "bn")])
        self.assertNotIn(("DUOTAB",), names.table)
        self.assertIn("DUOTAB", names.ambiguous)

    def test_excluded_products_borrow_ingredients_by_application(self):
        products = [
            {"id": "A", "substances": "ONDANSETRON HYDROCHLORIDE", "application": "ANDA078605"},
            {"id": "B", "substances": "", "application": "ANDA078605"},
            {"id": "C", "substances": "", "application": "M012"},  # monograph: shared by unrelated products
            {"id": "D", "substances": "ASPIRIN", "application": "M012"},
            {"id": "E", "substances": "", "application": "NDA999999"},  # no product names substances
        ]
        self.assertEqual(borrowed_ingredients(products, self.names), {"B": frozenset({"12"})})

    def test_skin_substitutes_are_not_drugs(self):
        self.assertTrue(non_drug_product("Q4108"))
        self.assertTrue(non_drug_product("Q4296"))
        self.assertFalse(non_drug_product("Q4081"))  # epoetin alfa
        self.assertFalse(non_drug_product("Q5101"))
        self.assertFalse(non_drug_product("J1100"))
        self.assertTrue(non_drug_product("A9999"))  # DME supply
        self.assertFalse(non_drug_product("A9541"))  # a radiopharmaceutical

    def test_fda_substances_strip_salts(self):
        self.assertEqual(self.names.substances("ONDANSETRON HYDROCHLORIDE DIHYDRATE"), {"12"})
        self.assertEqual(self.names.substances("LOSARTAN POTASSIUM; HYDROCHLOROTHIAZIDE"), {"10", "11"})
        self.assertIsNone(self.names.substances("LOSARTAN POTASSIUM; UNKNOWNIUM"))


class HistoryTests(unittest.TestCase):
    def cache(self, root, ndc, status, history=None):
        path = ndc_history.status_path(root, ndc)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"ndcStatus": status}))
        for rx, record in (history or {}).items():
            p = ndc_history.history_path(root, rx)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps({"rxcuiStatusHistory": record}))

    def obj(self, root, packages=None, products=None):
        o = ndc_history.History.__new__(ndc_history.History)
        o.packages, o.products, o.cache, o.rxnav_source = packages or {}, products or {}, Path(root), "rxnav-test"
        return o

    def test_rxnav_obsolete_ndc_resolves_with_ingredients(self):
        with tempfile.TemporaryDirectory() as root:
            self.cache(root, "00002141480", {"status": "OBSOLETE", "rxcui": "313782", "conceptName": "acetaminophen 325 MG Oral Tablet",
                                             "conceptStatus": "ACTIVE", "sourceList": {"sourceName": ["RXNORM"]},
                                             "ndcHistory": [{"activeRxcui": "313782", "originalRxcui": "313782", "startDate": "200706", "endDate": "201512"}]},
                       {"313782": {"derivedConcepts": {"ingredientConcept": [{"ingredientRxcui": "161", "ingredientName": "acetaminophen"}]}}})
            meaning = ndc_history.resolve(self.obj(root), "00002141480")
            self.assertEqual(meaning["rxcui"], "313782")
            self.assertEqual(meaning["ingredients"], [{"rxcui": "161", "name": "acetaminophen"}])
            self.assertEqual(meaning["history"][0]["endDate"], "201512")

    def test_unknown_and_unfetched_ndcs_do_not_resolve(self):
        with tempfile.TemporaryDirectory() as root:
            self.cache(root, "00000000036", {"status": "UNKNOWN", "rxcui": "", "conceptName": ""})
            o = self.obj(root)
            self.assertIsNone(ndc_history.resolve(o, "00000000036"))
            self.assertIsNone(ndc_history.resolve(o, "12345678901"))
            self.assertIsNone(ndc_history.resolve(o, "1234"))

    def test_fda_unfinished_listing_comes_first(self):
        with tempfile.TemporaryDirectory() as root:
            o = self.obj(root, {"00002001303": ("P1", "fda-unfinished-test")},
                         {"P1": {"nonproprietaryname": "Insulin human", "substancename": "INSULIN HUMAN", "listing": "unfinished"}})
            meaning = ndc_history.resolve(o, "00002001303")
            self.assertEqual((meaning["source"], meaning["name"]), ("fda-unfinished-test", "Insulin human"))

    def test_definitional_ingredients_fallback(self):
        record = {"derivedConcepts": {}, "definitionalFeatures": {"ingredientAndStrength": [{"baseRxcui": "161", "baseName": "acetaminophen"}]}}
        self.assertEqual(ndc_history.history_ingredients(record), [("161", "acetaminophen")])
        self.assertEqual(ndc_history.history_ingredients({}), [])

    def test_compendium_names_are_never_returned(self):
        name = "PEDIATRIC MULTIVIT NO.68/IRON 18 MG TABLET, CHEWABLE[BRAND KIDS]"
        with tempfile.TemporaryDirectory() as root:
            self.cache(root, "00005423720", {"status": "ALIEN", "rxcui": "1000", "conceptName": name,
                                             "sourceList": {"sourceName": ["GS", "MMSL"]}},
                       {"1000": {"derivedConcepts": {"ingredientConcept": [{"ingredientRxcui": "90176", "ingredientName": "iron"}]}}})
            meaning = ndc_history.resolve(self.obj(root), "00005423720")
            self.assertIsNone(meaning["name"])
            self.assertEqual(meaning["ingredients"], [{"rxcui": "90176", "name": "iron"}])
            self.assertNotIn("MULTIVIT", json.dumps(meaning).upper())
            # A government source on the list allows the name (VA National Drug File).
            self.cache(root, "57599080300", {"status": "ALIEN", "rxcui": "1001", "conceptName": "GLUCOSE READER",
                                             "sourceList": {"sourceName": ["VANDF"]}})
            self.assertEqual(ndc_history.resolve(self.obj(root), "57599080300")["name"], "GLUCOSE READER")

    def test_history_links_use_rxnorm_ingredients_only(self):
        import drug_names
        with tempfile.TemporaryDirectory() as root:
            self.cache(root, "57599080300", {"status": "ALIEN", "rxcui": "1001", "conceptName": "FREESTYLE (GLUCOSE) READER",
                                             "sourceList": {"sourceName": ["VANDF"]}}, {"1001": {}})
            saved = dict(drug_names.STATE)
            try:
                drug_names.init_state(history=self.obj(root), names=fixture())
                self.assertEqual(drug_names.history_link("57599080300"), (None, set()))  # the name is not matched
            finally:
                drug_names.STATE.clear()
                drug_names.STATE.update(saved)

    def test_manifest_is_order_free(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            for root, order in ((a, ("00000000001", "00000000002")), (b, ("00000000002", "00000000001"))):
                for ndc in order:
                    self.cache(root, ndc, {"status": "UNKNOWN"})
            self.assertEqual(ndc_history.manifest(a), ndc_history.manifest(b))


class PublicOutputTests(unittest.TestCase):
    """The public files hold no licensed descriptor text and no compendium concept names."""

    def test_no_nubc_heading_text(self):
        for path in PUBLIC_FILES:
            text = path.read_text().lower()
            for phrase in NUBC_PHRASES:
                self.assertNotIn(phrase, text, f"{path.name} quotes the NUBC heading {phrase!r}")

    def test_json_strings_are_ids_hashes_ingredients_or_hospitals(self):
        data = json.loads(PUBLIC_FILES[0].read_text())
        loose = []

        def walk(x, path):
            if isinstance(x, dict):
                for k, v in x.items():
                    walk(v, path + (k,))
            elif isinstance(x, list):
                for v in x:
                    walk(v, path + ("[]",))
            elif isinstance(x, str):
                if re.fullmatch(r"[0-9a-f]{64}|[0-9]{1,9}|[a-z0-9.-]+|[a-z_]+\.[a-z_]+", x):
                    return  # hashes, RxCUIs, source ids, the headline key
                if path[-1] in ("hospital", "method") or path[-3:] == ("top_ingredients", "[]", "name"):
                    return
                loose.append((path, x))

        walk(data, ())
        self.assertEqual(loose, [])

    @unittest.skipUnless((BUILD / "runs/drug-names/rxnav/ndcstatus").is_dir(), "private RxNav cache not present")
    def test_no_compendium_concept_name_in_public_files(self):
        public = "\n".join(p.read_text().lower() for p in PUBLIC_FILES)
        leaked = []
        for path in sorted((BUILD / "runs/drug-names/rxnav/ndcstatus").rglob("*.json")):
            status = json.loads(path.read_bytes()).get("ndcStatus") or {}
            if status.get("status") != "ALIEN":
                continue
            sources = (status.get("sourceList") or {}).get("sourceName") or []
            sources = set(sources if isinstance(sources, list) else [sources])
            name = (status.get("conceptName") or "").strip().lower()
            if name.upper() in ndc_history.PLACEHOLDER_NAMES or len(name) < 8:
                continue  # stand-ins such as PROPRIETARY are not names
            if not sources & ndc_history.NAME_SOURCES and name in public:
                leaked.append(name)
        self.assertEqual(leaked, [])


if __name__ == "__main__":
    unittest.main()
