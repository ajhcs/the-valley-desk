"""Tests for the patient cost build: parsing rules, arithmetic and published-output rules.

Run from this folder:  python3 -B -m unittest test_patient_cost
"""

from decimal import Decimal
from hashlib import sha256
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import build_patient_cost as b  # noqa: E402


def entry(limit, pct, awp=False, dosage="1 MG"):
    return {"dosage": dosage, "limit": limit, "coins_pct": pct, "awp": awp}


class Arithmetic(unittest.TestCase):
    def test_standard_twenty_percent(self):
        r = b.coinsurance_row(entry("62.253", "20.000"))
        self.assertEqual(r["rule"], "standard_20")
        self.assertEqual(r["coinsurance_per_unit"], "12.451")  # 12.4506 rounds half up
        self.assertEqual(r["reduction_per_unit"], "0.000")
        self.assertEqual(r["payment_limit"], "62.253")

    def test_inflation_adjusted(self):
        r = b.coinsurance_row(entry("60.391", "17.068"))
        self.assertEqual(r["rule"], "inflation_adjusted")
        self.assertEqual(r["coinsurance_per_unit"], "10.308")
        self.assertEqual(r["coinsurance_per_unit_at_20pct"], "12.078")
        # The reduction is the difference of the published, rounded amounts, so the three figures add up.
        self.assertEqual(Decimal(r["coinsurance_per_unit"]) + Decimal(r["reduction_per_unit"]),
                         Decimal(r["coinsurance_per_unit_at_20pct"]))

    def test_vaccine_zero(self):
        r = b.coinsurance_row(entry("122.522", "0.000", awp=True, dosage="0.5 ML"))
        self.assertEqual(r["rule"], "no_cost_sharing")
        self.assertEqual(r["coinsurance_per_unit"], "0.000")
        self.assertIsNone(r["coinsurance_per_unit_at_20pct"])
        self.assertEqual(r["limit_basis"], "awp")

    def test_not_numeric(self):
        r = b.coinsurance_row(entry("N/A", "20.000"))
        self.assertEqual(r["rule"], "not_numeric")
        self.assertIsNone(r["coinsurance_per_unit"])

    def test_above_twenty_is_an_error(self):
        with self.assertRaises(ValueError):
            b.coinsurance_row(entry("10", "25"))


class Numbers(unittest.TestCase):
    def test_plain(self):
        self.assertEqual(b.plain(Decimal("20.000")), "20")
        self.assertEqual(b.plain(Decimal("0.00")), "0")
        self.assertEqual(b.plain(Decimal("9250.00")), "9250")
        self.assertEqual(b.plain(Decimal("17.890")), "17.89")
        self.assertIsNone(b.plain(None))

    def test_dollars(self):
        self.assertEqual(b.dollars("$40722307"), Decimal("40722307"))
        self.assertEqual(b.dollars("1,234.5"), Decimal("1234.5"))
        self.assertEqual(b.dollars("(12)"), Decimal("-12"))
        self.assertIsNone(b.dollars(""))
        with self.assertRaises(ValueError):
            b.dollars("N/A")

    def test_deductible_sentence(self):
        text = ("The annual deductible for all Medicare Part B beneficiaries will be $283 in 2026, an increase of $26 "
                "from the annual deductible of $257 in 2025.")
        m = b.DEDUCTIBLE_RE.search(text)
        self.assertEqual(m.groups(), ("283", "2026", "257", "2025"))


def b15(**kw):
    row = {k: "" for k in (
        "mrx_b_coins_yn", "mrx_b_coins_ehc", "mrx_b_chemo_coins_min_pct", "mrx_b_chemo_coins_max_pct",
        "mrx_b_coins_min_pct", "mrx_b_coins_max_pct", "mrx_b_copay_yn", "mrx_b_copay_ehc",
        "mrx_b_chemo_copay_amt_min", "mrx_b_chemo_copay_amt_max", "mrx_b_copay_min_amt", "mrx_b_copay_max_amt",
        "mrx_b_ded_yn", "mrx_b_ded_amt", "mrx_b_max_oop_yn", "mrx_b_max_oop_amt", "mrx_b_auth_yn",
        "mrx_b_step_tpy_yn")}
    row.update(kw)
    return row


class PartBDrugTerms(unittest.TestCase):
    def test_both_classes_coinsurance(self):
        t = b.part_b_drug_terms(b15(mrx_b_coins_yn="1", mrx_b_coins_ehc="11", mrx_b_chemo_coins_min_pct="0",
                                    mrx_b_chemo_coins_max_pct="20", mrx_b_coins_min_pct="0",
                                    mrx_b_coins_max_pct="20", mrx_b_copay_yn="2", mrx_b_ded_yn="2",
                                    mrx_b_max_oop_yn="2", mrx_b_auth_yn="1", mrx_b_step_tpy_yn="2"))
        self.assertEqual(b.pattern(t["chemo"]), "coinsurance 0-20%")
        self.assertEqual(b.pattern(t["other"]), "coinsurance 0-20%")
        self.assertTrue(t["prior_authorization"])
        self.assertFalse(t["step_therapy"])
        self.assertEqual(b.max_coins(t["chemo"]), Decimal("20"))

    def test_ehc_positions(self):
        # Character 1 = other Part B drugs, character 2 = chemotherapy. '10' puts the copay on other drugs only.
        t = b.part_b_drug_terms(b15(mrx_b_coins_yn="1", mrx_b_coins_ehc="11", mrx_b_chemo_coins_min_pct="0",
                                    mrx_b_chemo_coins_max_pct="20", mrx_b_coins_min_pct="0",
                                    mrx_b_coins_max_pct="20", mrx_b_copay_yn="1", mrx_b_copay_ehc="10",
                                    mrx_b_copay_min_amt="0.00", mrx_b_copay_max_amt="0.00"))
        self.assertIsNone(t["chemo"]["copay"])
        self.assertEqual(t["other"]["copay"], {"min": "0", "max": "0"})
        self.assertEqual(b.pattern(t["other"]), "coinsurance 0-20% + copay $0")

    def test_copay_only_and_none(self):
        t = b.part_b_drug_terms(b15(mrx_b_coins_yn="2", mrx_b_copay_yn="1", mrx_b_copay_ehc="11",
                                    mrx_b_chemo_copay_amt_min="0.00", mrx_b_chemo_copay_amt_max="0.00",
                                    mrx_b_copay_min_amt="0.00", mrx_b_copay_max_amt="0.00"))
        self.assertEqual(b.pattern(t["chemo"]), "copay $0")
        self.assertIsNone(b.max_coins(t["chemo"]))
        t = b.part_b_drug_terms(b15(mrx_b_coins_yn="2", mrx_b_copay_yn="2"))
        self.assertEqual(b.pattern(t["chemo"]), "none")

    def test_blank_record(self):
        self.assertIsNone(b.part_b_drug_terms(b15()))
        self.assertIsNone(b.part_b_drug_terms(None))
        self.assertEqual(b.pattern(None), "not_reported")

    def test_segments(self):
        base = {"pbp_a_eghp_yn": "2", "pbp_a_special_need_flag": "2", "pbp_a_special_need_plan_type": "",
                "pbp_a_plan_type": "01"}
        self.assertEqual(b.segment_of(base), "individual")
        self.assertEqual(b.segment_of({**base, "pbp_a_eghp_yn": "1"}), "employer")
        self.assertEqual(b.segment_of({**base, "pbp_a_special_need_flag": "1", "pbp_a_special_need_plan_type": "3"}),
                         "snp_dual")
        self.assertEqual(b.segment_of({**base, "pbp_a_plan_type": "20"}), "pace")


def plan(contract, plan_id, seg, max_pct):
    coins = {"min": "0", "max": max_pct} if max_pct else None
    return {"contract": contract, "plan": plan_id, "segment_id": seg,
            "part_b_drugs": {"chemo": {"coinsurance_pct": coins, "copay": None}}}


class Enrollment(unittest.TestCase):
    def test_weights_and_suppression(self):
        plans = [plan("H1", "001", "0", "20"), plan("H2", "002", "0", "15"),
                 plan("H3", "003", "1", "20"), plan("H3", "003", "2", "15")]
        enroll = {("H1", "001"): {"42101": 100, "34007": None}, ("H2", "002"): {"42101": 50},
                  ("H3", "003"): {"42101": 30}}
        w = b.enrollment_weights(plans, enroll)
        self.assertEqual(w["enrollment_by_max_chemo_coinsurance_pct"], {"20": 100, "15": 50})
        self.assertEqual(w["unassigned"], 30)  # two segments with different maxima share one count
        self.assertEqual(w["suppressed_cells"], 1)
        w = b.enrollment_weights(plans, enroll, "34007")
        self.assertEqual(w["enrollment_by_max_chemo_coinsurance_pct"], {})
        self.assertEqual(w["suppressed_cells"], 1)


class AspReader(unittest.TestCase):
    def test_header_notes_and_awp(self):
        csv_text = ("Payment Allowance Limits for Medicare Part B Drugs\n\n"
                    "Note 2: The absence or presence of a HCPCS code does not indicate coverage,,,\n"
                    "HCPCS Code,Short Description,HCPCS Code Dosage,Payment Limit,Co-insurance Percentage,"
                    "Vaccine AWP%,Vaccine Limit,Blood AWP%,Blood limit,Clotting Factor,Notes\n"
                    "J9047,Some text,1 MG,60.391,17.068,,,,,,Inflation-adjusted coinsurance\n"
                    "90662,Some text,0.5 ML,122.522,0.000,95,122.522,,,,\n"
                    ",,,,,,,,,,\n"
                    "Trailing note,,,,,,,,,,\n")
        buf = io.BytesIO()
        with ZipFile(buf, "w") as z:
            z.writestr("section 508 version of Test Medicare Part B Payment Limit File.csv", csv_text)
        data = buf.getvalue()
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "asp.zip").write_bytes(data)
            src = {"id": "t", "path": "asp.zip", "bytes": len(data), "sha256": sha256(data).hexdigest()}
            table = b.read_asp_quarter(tmp, src)
            self.assertEqual(sorted(table), ["90662", "J9047"])
            self.assertEqual(table["J9047"]["coins_pct"], "17.068")
            self.assertFalse(table["J9047"]["awp"])
            self.assertTrue(table["90662"]["awp"])
            self.assertNotIn("Some text", json.dumps(table))  # descriptions are never kept
            bad = dict(src, sha256="0" * 64)
            with self.assertRaises(ValueError):
                b.read_asp_quarter(tmp, bad)


class PublishedOutputs(unittest.TestCase):
    NAMES = ("medicare-coinsurance.json", "ma-part-b-drug-cost-sharing.json", "marketplace-data-access.json")

    def test_size_and_format(self):
        total = 0
        for n in self.NAMES:
            text = (b.OUT / n).read_text()
            total += len(text.encode())
            self.assertEqual(text, b.dumps(json.loads(text)), n)  # sorted keys, stable layout
        self.assertLess(total, 5 * 1024 * 1024)

    def test_medicare_rows(self):
        m = json.loads((b.OUT / "medicare-coinsurance.json").read_text())
        drug_set = json.loads((b.HERE.parent.parent / "drugs" / "drug-set.json").read_text()) if hasattr(b, "HERE") else None
        self.assertEqual(m["summary"]["drugs"], len(drug_set["drugs"]) if drug_set else 113)
        years = {d["year"]: d["amount"] for d in m["part_b_deductible"]}
        self.assertEqual(years, {2025: "257", 2026: "283", 2027: "292"})
        for d in m["drugs"]:
            for r in d["quarters"]:
                self.assertIn(r["billing_code"], d["billing_codes"])
                if r["rule"] == "no_cost_sharing":
                    self.assertFalse(r["deductible_applies"])
                elif r["rule"] != "not_numeric":
                    self.assertEqual(Decimal(r["coinsurance_per_unit"]),
                                     (Decimal(r["payment_limit"]) * Decimal(r["coinsurance_pct"]) / 100)
                                     .quantize(Decimal("0.001"), rounding="ROUND_HALF_UP"))

    def test_no_asp_short_descriptions(self):
        # Short descriptions from the ASP files (some are AMA CPT text) must never be published.
        text = "".join((b.OUT / n).read_text() for n in self.NAMES)
        for phrase in ("Inj pembrolizumab", "Iiv no prsv increased ag im", "Injection,onabotulinumtoxina"):
            self.assertNotIn(phrase, text)

    def test_ma_plans_in_region(self):
        m = json.loads((b.OUT / "ma-part-b-drug-cost-sharing.json").read_text())
        fips = {c[0] for c in b.COUNTIES}
        for y in m["plan_years"]:
            ids = [p["bid_id"] for p in y["plans"]]
            self.assertEqual(ids, sorted(ids))
            for p in y["plans"]:
                self.assertTrue(p["counties"] and set(p["counties"]) <= fips)
                self.assertIn(p["segment"], b.SEGMENTS)


if __name__ == "__main__":
    unittest.main()
