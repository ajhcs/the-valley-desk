"""Tests for drug line parsing and the per-unit rules. Run: python3 -B -m unittest test_drugs"""

from decimal import Decimal as D
import drug_prices
import gzip
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from expansion import scan_pin
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "context", "enrollment"))
from payer_rules import stated_type
import json
import unittest
from types import SimpleNamespace

from drug_lines import csv_lines, dollar, json_lines
from drug_prices import (choose_divisor, plan_type, plan_type_from_words, dosage, file_convention, quarter_for, stated_billing_units,
                         strength_mg_per_ml)


class LineTests(unittest.TestCase):
    def test_dollars(self):
        self.assertEqual(dollar("$1,234.50"), D("1234.50"))
        self.assertEqual(dollar(125.28), D("125.28"))
        for bad in ("", None, "N/A", "-3", "NaN", "Infinity"):
            self.assertIsNone(dollar(bad), bad)

    def test_tall_csv(self):
        cols = ["Description", "Code|1", "Code|1|Type", "Code|2", "Code|2|Type", "Drug_Unit_Of_Measurement",
                "Drug_Type_Of_Measurement", "Standard_Charge|Gross", "Payer_Name", "Plan_Name",
                "Standard_Charge|Negotiated_Dollar", "Standard_Charge|Methodology", "Setting"]
        row = ["DENOSUMAB", "J0897", "HCPCS", "55513-730-01", "NDC", "1", "ea", "16630", "Aetna", "PPO", "120.5",
               "Fee Schedule", "Outpatient"]
        [line] = csv_lines(cols, row)
        self.assertEqual(line["codes"], [("J0897", "HCPCS"), ("55513-730-01", "NDC")])
        self.assertEqual((line["drug_unit"], line["drug_type"], line["setting"]), ("1", "EA", "outpatient"))
        self.assertEqual(line["amounts"], [
            {"kind": "gross", "amount": "16630"},
            {"kind": "negotiated", "amount": "120.5", "payer": "Aetna", "plan": "PPO", "methodology": "fee schedule"}])

    def test_wide_csv_keeps_payer_and_plan_case(self):
        cols = ["code|1", "code|1|type", "standard_charge|gross", "standard_charge|Devon|All Plans|negotiated_dollar",
                "standard_charge|Devon|All Plans|methodology", "standard_charge|Other|X|negotiated_dollar"]
        [line] = csv_lines(cols, ["J0897", "HCPCS", "114.05", "111.77", "percent of total billed charges", ""])
        self.assertEqual(line["amounts"][1], {"kind": "negotiated", "amount": "111.77", "payer": "Devon",
                                              "plan": "All Plans", "methodology": "percent of total billed charges"})
        self.assertEqual(len(line["amounts"]), 2)

    def test_json_item(self):
        item = {"description": "X", "drug_information": {"unit": 1.0, "type": "ea"},
                "code_information": [{"code": "J0595", "type": "HCPCS"}],
                "standard_charges": [{"gross_charge": 125.28, "setting": "both",
                                      "payers_information": [{"payer_name": "A", "plan_name": "B",
                                                              "standard_charge_dollar": 10, "methodology": "other"}]},
                                     {"discounted_cash": 99, "setting": "inpatient"}]}
        lines = json_lines(json.dumps(item))
        self.assertEqual(len(lines), 2)
        self.assertEqual((lines[0]["drug_unit"], lines[0]["drug_type"]), ("1.0", "EA"))
        self.assertEqual([a["kind"] for a in lines[0]["amounts"]], ["gross", "negotiated"])
        self.assertEqual(lines[1]["amounts"], [{"kind": "cash", "amount": "99"}])


class UnitTests(unittest.TestCase):
    def test_dosage(self):
        self.assertEqual(dosage("10 MG"), (D(10), "MG"))
        self.assertEqual(dosage("0.25 MG"), (D("0.25"), "MG"))
        self.assertEqual(dosage("1 SQ CM"), (D(1), "SQ CM"))
        self.assertIsNone(dosage("3 mg/1 mg"))
        self.assertIsNone(dosage("1 microCurie"))

    def test_strength(self):
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "25", "active_ingred_unit": "mg/mL"}), D(25))
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "120", "active_ingred_unit": "mg/1.7mL"}),
                         D(120) / D("1.7"))
        self.assertEqual(strength_mg_per_ml({"active_numerator_strength": "1", "active_ingred_unit": "g/10mL"}), D(100))
        self.assertIsNone(strength_mg_per_ml({"active_numerator_strength": "3; 1", "active_ingred_unit": "mg/mL; mg/mL"}))
        self.assertIsNone(strength_mg_per_ml({"active_numerator_strength": "100", "active_ingred_unit": "[USP'U]/1"}))

    def test_stated_billing_units(self):
        mg1, mg500, ml05, unit1, mcg1 = (D(1), "MG"), (D(500), "MG"), (D("0.5"), "ML"), (D(1), "UNIT"), (D(1), "MCG")
        line = lambda t, u: {"drug_type": t, "drug_unit": u}
        sbu = stated_billing_units
        self.assertEqual(sbu(line("ME", "120"), mg1, [], [], []), (D(120), "same_unit"))
        self.assertEqual(sbu(line("GR", "10"), mg500, [], [], []), (D(20), "same_unit"))
        self.assertEqual(sbu(line("ME", "0.25"), mcg1, [], [], []), (D(250), "same_unit"))
        self.assertEqual(sbu(line("UN", "100"), unit1, [], [], []), (D(100), "same_unit"))
        # Vaccines are billed per dose: a 0.7 mL high-dose syringe is still one dose.
        self.assertEqual(sbu(line("ML", "0.7"), ml05, [], [], []), (None, "per_dose_code"))
        self.assertEqual(sbu(line("EA", "2"), mg1, [D(100)], [D(100)], []), (D(200), "ndc_item"))
        # A 2 x 200 mg kit: 'each' could be one syringe or the kit.
        self.assertEqual(sbu(line("EA", "1"), mg1, [D(200)], [D(400)], []), (None, "ndc_item_or_package"))
        self.assertEqual(sbu(line("EA", "1"), mg1, [D(100), D(200)], [D(100)], []), (None, "ndc_terms_disagree"))
        self.assertEqual(sbu(line("EA", "1"), mg1, [], [], []), (None, "ndc_terms_missing"))
        self.assertEqual(sbu(line("ML", "4"), mg1, [], [], [D(25)]), (D(100), "ndc_strength"))
        self.assertEqual(sbu(line("ML", "4"), mg1, [], [], []), (None, "ndc_strength_missing"))
        self.assertEqual(sbu(line("UN", "1"), mg1, [], [], []), (None, "ndc_terms_missing"))
        self.assertEqual(sbu(line(None, None), mg1, [], [], []), (None, "no_quantity"))
        self.assertEqual(sbu(line("ME", "abc"), mg1, [], [], []), (None, "bad_quantity"))
        self.assertEqual(sbu(line("ME", "1"), None, [], [], []), (None, "no_dosage"))

    def test_file_convention(self):
        scaling = {d: {(D(u), D(u) * 10) for u in (1, 4, 10)} for d in "abc"}
        flat = {d: {(D(u), D(7)) for u in (1, 4, 10)} for d in "abc"}
        self.assertEqual(file_convention(scaling)["decision"], "stated")
        self.assertEqual(file_convention(flat)["decision"], "per_unit")
        self.assertEqual(file_convention({"a": scaling["a"], "b": scaling["b"]})["decision"], "untested")
        half = {d: {(D(u), D(u).sqrt()) for u in (1, 4, 16)} for d in "abc"}
        self.assertEqual(file_convention(half)["decision"], "mixed")

    def test_quarter_for(self):
        quarters = {"2025-01", "2025-04", "2026-10"}
        self.assertEqual(quarter_for("2025-05-30", quarters), "2025-04")
        self.assertEqual(quarter_for("2026-03-01", quarters), "2025-04")
        self.assertEqual(quarter_for("2026-12-15", quarters), "2026-10")
        self.assertIsNone(quarter_for("2024-12-31", quarters))


class FilingQuarterTests(unittest.TestCase):
    filing = dict(id="c01b1e8d0979f48d", updated=None, publisher="Test",
                  sha256="336156079a7147beabf29c2ec75af109dc07396d2c81f2ee5fa5d00988343d5a")

    def test_correction_requires_matching_bytes_and_nonconflicting_date(self):
        for change in (dict(sha256=None), dict(sha256="0" * 64), dict(updated="2026-04-01")):
            with self.assertRaises(ValueError):
                drug_prices.apply_date_corrections([{**self.filing, **change}])

    def test_march_filing_uses_first_quarter_payment_limit(self):
        # Synthetic limits make the December fallback observably different.
        vocab = SimpleNamespace(crosswalk={}, fda_packages={}, awp_limited={},
                                limits={"J1559": {"2026-01": ("1 MG", "10"), "2026-04": ("1 MG", "20"),
                                                  "2026-10": ("1 MG", "40")}})
        line = dict(file=self.filing["id"], drug="J1559", billing_codes=["J1559"], ndcs=[], n=1,
                    part=1, via="code", amounts=[dict(kind="cash", amount="60")])
        listing = [self.filing.copy()]
        for quarter, ratio in [("2026-10", "1.5000"), ("2026-01", "6.0000")]:
            private, _, ratios, _ = drug_prices.build(vocab, [line], listing)
            self.assertEqual(json.loads(private[0])["quarter"], quarter)
            self.assertEqual(json.loads(ratios[0])["median_ratio"], ratio)
            drug_prices.apply_date_corrections(listing)
            self.assertEqual(listing[0]["updated"], "2026-03-31")


class ScanPinTests(unittest.TestCase):
    def test_reviewed_pair_rejects_stale_receipt_and_wrong_private_input(self):
        receipt = (drug_prices.HERE / "expansion/scan-receipt.json").read_bytes()
        data = gzip.compress(b"sample\n", mtime=0)
        with patch.object(scan_pin, "PRIVATE_LINES_SHA256", sha256(data).hexdigest()):
            with self.assertRaisesRegex(ValueError, "scan receipt"):
                scan_pin.verify_scan(receipt + b" ", BytesIO(data))
            with self.assertRaisesRegex(ValueError, "private price lines"):
                scan_pin.verify_scan(receipt, BytesIO(data[:-1]))
            stream = BytesIO(data)
            self.assertEqual(scan_pin.verify_scan(receipt, stream), sha256(receipt).hexdigest())
            self.assertEqual(gzip.decompress(stream.read()), b"sample\n")

    def test_stale_baseline_metadata_cannot_enter_the_expansion(self):
        reviewed = drug_prices.HERE / "expansion/baseline"
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for path in reviewed.glob("*.json"):
                (folder / path.name).write_bytes(path.read_bytes())
            self.assertEqual(len(scan_pin.baseline_inputs(folder)), 5)
            for path in folder.glob("*.json"):
                data = path.read_bytes()
                path.write_bytes(b"{}")
                with self.subTest(path=path.name), self.assertRaisesRegex(ValueError, "113-drug panel"):
                    scan_pin.baseline_inputs(folder)
                path.write_bytes(data)

    def test_missing_or_altered_baseline_ratio_stops_expansion(self):
        rows = b'{"ratio":"1.00"}\n{"ratio":"2.00"}\n'
        with TemporaryDirectory() as tmp, patch.object(scan_pin, "BASELINE_RATIOS_SHA256", sha256(rows).hexdigest()):
            path = Path(tmp) / "hospital-drug-ratios.jsonl"
            path.write_bytes(rows)
            self.assertEqual(scan_pin.baseline_ratios(path), [{"ratio": "1.00"}, {"ratio": "2.00"}])
            for wrong in (rows.splitlines(keepends=True)[0], rows.replace(b"2.00", b"3.00")):
                path.write_bytes(wrong)
                with self.assertRaisesRegex(ValueError, "baseline ratios"):
                    scan_pin.baseline_ratios(path)

    def test_fresh_output_refuses_leftovers_and_keeps_them_intact(self):
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            previous = out / ".previous"
            previous.write_text("original")
            for path in (out, previous):
                with self.assertRaisesRegex(ValueError, "--out"):
                    scan_pin.prepare_output(path)
            self.assertEqual(list(out.iterdir()), [previous])
            self.assertEqual(previous.read_text(), "original")
            empty = out / "empty"
            empty.mkdir()
            for path in (empty, out / "new"):
                self.assertEqual(scan_pin.prepare_output(path), path / "receipts")
                with self.assertRaisesRegex(ValueError, "--out"):
                    scan_pin.prepare_output(path)


class BillingIndexTests(unittest.TestCase):
    def test_shared_index_keeps_conventions_and_excluded_amounts_separate(self):
        ndc = "00012345601"
        vocab = SimpleNamespace(crosswalk={("J1559", ndc): [("1 MG", "", "", "4", "4")]},
                                crosswalk_ndc={ndc: {"J1559"}}, fda_packages={}, awp_limited={},
                                limits={"J1559": {"2026-01": ("1 MG", "10")}})
        files = {fid: dict(id=fid, updated="2026-03", publisher=fid) for fid in ("a", "b")}
        locked = {"a": dict(decision="stated", me_is_units=True), "b": dict(decision="per_unit", me_is_units=False)}
        lines = [dict(file=fid, n=1, part=1, via="code", drug="J1559", billing_codes=["J1559"], ndcs=[ndc],
                      drug_unit="4", drug_type="ME", amounts=[dict(kind="gross", amount="80"),
                      dict(kind="negotiated", amount="80", methodology="case rate")]) for fid in files]
        index = drug_prices.BillingIndex(vocab)
        streamed = []
        for line, expected in zip(lines, (D(2), D(8))):
            tested, bases, records = drug_prices.filing_amounts(index, [line], files, locked)
            self.assertEqual(tested, {line["file"]: locked[line["file"]]})
            self.assertEqual(bases, {"J1559": {"asp"}})
            (gross, ratio), (bundled, excluded) = records
            self.assertEqual(ratio, expected)
            self.assertIsNone(excluded)
            self.assertEqual(bundled["reason"], "bundled_amount_not_per_unit")
            streamed.extend([gross, bundled])
        private, conventions, _, summary = drug_prices.build(vocab, lines, files.values(), locked)
        self.assertEqual(streamed, list(map(json.loads, private)))
        self.assertEqual(conventions, locked)
        self.assertEqual(summary["amounts_without_ratio_by_reason"], {"bundled_amount_not_per_unit": 2})

    def test_group_before_rounding_and_retain_basis_for_empty_line(self):
        vocab = SimpleNamespace(crosswalk={}, fda_packages={}, awp_limited={"J1559": {"2026-01"}},
                                limits={"J1559": {"2026-01": ("1 MG", "20"), "2026-04": ("1 MG", "10")}})
        files = [dict(id="a", updated="2026-04", publisher="A"), dict(id="b", updated="2026-01", publisher="B")]
        line = dict(file="a", drug="J1559", billing_codes=["J1559"], ndcs=[], n=1, part=1, via="code",
                    amounts=[dict(kind="cash", amount=x) for x in ("10.00049", "10.00069")])
        lines = [line, dict(line, file="b", amounts=[])]
        private, _, ratios, summary = drug_prices.build(vocab, lines, files)
        self.assertEqual([json.loads(rec)["ratio"] for rec in private], ["1.0000", "1.0001"])
        # The exact midpoint rounds up. Averaging the rounded amounts instead would round down.
        self.assertEqual(json.loads(ratios[0])["median_ratio"], "1.0001")
        self.assertEqual(summary["regional_by_drug"]["J1559"]["limit_basis"], ["asp", "awp"])


class PlanTypeTests(unittest.TestCase):
    def test_va_community_care_payer_id(self):
        for plan in ("VACCN", "VA CCN", "vaccn"):
            self.assertEqual(plan_type_from_words("UnitedHealthcare", plan), "military")
            self.assertEqual(drug_prices.plan_group(plan_type("UnitedHealthcare", plan)), "self_pay_supplemental")
        for plan in ("VACCNX", "X VACCN2", "VA", "Commercial"):
            self.assertEqual(plan_type("UnitedHealthcare", plan), "other")

    def test_plan_type_from_words(self):
        self.assertEqual(plan_type_from_words("Aetna", "Medicare Advantage HMO"), "medicare")
        self.assertEqual(plan_type_from_words("Keystone First", "Medicaid"), "medicaid")
        self.assertEqual(plan_type_from_words("PA Medical Assistance", "Medicaid"), "medicaid")
        self.assertEqual(plan_type_from_words("Aetna", "Better Health CHIP"), "medicaid")
        self.assertEqual(plan_type_from_words("Cigna", "PPO"), "other")
        self.assertEqual(plan_type_from_words("SELF-PAY", "SELF-PAY"), "self_pay")
        self.assertEqual(plan_type_from_words("Charity Care", "Charity Care"), "self_pay")
        self.assertEqual(plan_type_from_words("MEDIGAP", "MEDIGAP"), "supplement")
        self.assertEqual(plan_type_from_words("VA_Champus_Tricare", "JNJ001_JNJ002_JNJ003 Military"), "military")
        self.assertEqual(plan_type_from_words("TriCare", "TriCare"), "military")
        self.assertEqual(plan_type_from_words("Optum VA CCN", "JCC001_JCC002 VA CCN"), "military")
        self.assertEqual(plan_type_from_words("BLUE CROSS - VA (ANTHEM)", "INDEPENDENCE BLUE CROSS HMO/PPO"), "other")
        self.assertEqual(plan_type_from_words("Independence", "Keystone 65 Medicare"), "medicare")
        self.assertEqual(plan_type_from_words("Horizon NJ Health", "Horizon NJ Health"), "medicaid")
        self.assertEqual(plan_type_from_words("UnitedHealthcare Community (fka AmeriChoice MA)", ""), "medicaid")
        self.assertEqual(plan_type_from_words("Keystone First", "Keystone First VIP Choice"), "medicare")
        self.assertEqual(plan_type_from_words("UPMC", "UPMC MEDICAID ADVANTAGE"), "medicaid")
        self.assertEqual(plan_type_from_words("JMR001", "Dual SNP"), "medicare")
        self.assertEqual(plan_type_from_words("Highmark", "Medicare Advantage PPO"), "medicare")
        self.assertEqual(plan_type_from_words(None, None), "other")
        # US Family Health Plan is TRICARE Prime; one file splits the name into payer and plan.
        self.assertEqual(plan_type_from_words("US Family Health Plan", "US Family Health Plan"), "military")
        self.assertEqual(plan_type_from_words("US", "Family"), "military")
        self.assertEqual(plan_type_from_words("United Healthcare", "VA Community Care"), "military")
        self.assertEqual(plan_type_from_words("Not Adjusted", "Not Adjusted"), "self_pay")
        self.assertEqual(plan_type_from_words("WTC Health Program", "Government"), "military")
        for name in ("Community Behavioral Health", "City of Philadelphia Behavioral Health"):
            self.assertEqual(plan_type_from_words(name, name), "medicaid")
        self.assertEqual(plan_type_from_words("Quest Behavioral Health", "Quest Behavioral Health"), "other")
        self.assertEqual(plan_type_from_words("Aetna", "Medicare Supplement"), "supplement")
        self.assertEqual(plan_type_from_words("Uninsured", ""), "self_pay")

    def test_payer_map_corrections(self):
        self.assertEqual(plan_type_from_words("Wellcare", "Ambetter Health Commercial"), "other")
        self.assertEqual(plan_type_from_words("Aetna", "Aetna Better Health"), "medicaid")
        # A name the payer map cannot match to an enrollment table keeps the plan type its own text states.
        self.assertEqual(plan_type("PA Medical Assistance", "Medicaid"), "medicaid")
        self.assertEqual(plan_type("St Agnes", "Medicare"), "medicare")
        self.assertEqual(plan_type("Managed Medicaid NJ Other", "Managed Medicaid NJ Other"), "medicaid")
        self.assertEqual(plan_type("Commercial Other", "Commercial Other"), "other")
        # PACE and LIFE programs are Medicare plans; the name words alone say commercial.
        self.assertEqual(plan_type_from_words("Elder Health", "PACE"), "other")
        self.assertEqual(plan_type("Elder Health", "PACE"), "medicare")
        self.assertEqual(plan_type("PENN LIFE (Living Independently For Elders)", "PENN LIFE"), "medicare")
        # Only a name that states no plan type is 'unknown' (the words alone said Medicaid for 'Health | Partners').
        self.assertEqual(plan_type_from_words("Health", "Partners"), "medicaid")
        self.assertEqual(plan_type("Health", "Partners"), "unknown")
        self.assertEqual(plan_type("Preferred Care", "Preferred Care"), "unknown")
        self.assertEqual(drug_prices.plan_group("unknown"), "unknown")
        # The same filed words get the same group whichever Blue plan is named.
        for payer in ("BLUE CROSS - PA (INDEPENDENCE)", "BLUE CROSS - AL", "BLUE CROSS - FEDERAL", "BLUE SHIELD - CA"):
            self.assertEqual(plan_type(payer, "INDEPENDENCE BLUE CROSS HMO/PPO"), "unknown", payer)
        self.assertEqual(plan_type("BLUE CROSS - PA (INDEPENDENCE)", "INDEPENDENCE BLUE CROSS TRAD INDEMNITY"), "other")
        for payer, plan in (("Independence Blue Cross", "HMO PPACA"), ("IBC", "JAB002 Indem_Trad"), ("IBC", "IBC Traditional"),
                            ("Horizon Blue Cross Blue Shield of New Jersey", "State Benefit Plan")):
            self.assertEqual(plan_type(payer, plan), "other", plan)
        self.assertEqual(plan_type("Todays Option", "Todays Option"), "medicare")
        self.assertEqual(plan_type("Inspira Life", "Commercial"), "other")
        self.assertEqual(plan_type("Jefferson Health Partners", "Commerical"), "other")
        # Self-pay, Medigap and military lines are never corrected.
        self.assertEqual(plan_type("SELF-PAY", "SELF-PAY"), "self_pay")
        for entry in drug_prices.CORRECTIONS:
            self.assertEqual(len(entry), 3)
        self.assertGreater(len(drug_prices.CORRECTIONS), 60)
        unknown = [k for k, v in drug_prices.CORRECTIONS.items() if v == "unknown"]
        self.assertTrue(all(stated_type(k[0], k[1])[0] is None for k in unknown))

    def test_plan_group(self):
        self.assertEqual(drug_prices.plan_group("other"), "commercial_other")
        self.assertEqual(drug_prices.plan_group("medicare"), "medicare")
        self.assertEqual(drug_prices.plan_group("medicaid"), "medicaid")
        for ptype in ("self_pay", "supplement", "military"):
            self.assertEqual(drug_prices.plan_group(ptype), drug_prices.NOT_NEGOTIATED_GROUP)


class DivisorTests(unittest.TestCase):
    candidates = {D(1): ["unit"], D(60): ["stated", "ndc_item"]}

    def test_only_one_reading_in_band(self):
        # A 60 mg vial charged at $13,626 against a $60.70 limit per mg: only the vial reading is plausible.
        self.assertEqual(choose_divisor(D(13626), D("60.70"), self.candidates, "gross", None, "untested"),
                         (D(60), "only_in_band"))
        # A fee-schedule rate of $60.29 on the same row is per mg.
        self.assertEqual(choose_divisor(D("60.29"), D("60.70"), self.candidates, "negotiated", "fee schedule", "stated"),
                         (D(1), "only_in_band"))

    def test_file_rule_breaks_ties_for_charges_only(self):
        both = {D(1): ["unit"], D(4): ["stated"]}
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "stated"), (D(4), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "per_unit"), (D(1), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "negotiated", "percent of total billed charges", "stated"),
                         (D(4), "file_rule"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "negotiated", "fee schedule", "stated"),
                         (None, "several_in_band"))
        self.assertEqual(choose_divisor(D(200), D(20), both, "gross", None, "mixed"), (None, "several_in_band"))

    def test_file_rule_narrows_charges(self):
        # A stated-quantity file listing a 10 mg vial with no quantity or NDC: one unit is not accepted.
        self.assertEqual(choose_divisor(D(2370), D("60.29"), {D(1): ["unit"]}, "gross", None, "stated"),
                         (None, "file_rule_excludes_all"))
        # The same amount as a fee-schedule rate is not narrowed.
        self.assertEqual(choose_divisor(D(60), D("60.29"), {D(1): ["unit"]}, "negotiated", "fee schedule", "stated"),
                         (D(1), "only_in_band"))
        # A per-unit file: a price outside the band at one unit is not rescued by a vial reading.
        self.assertEqual(choose_divisor(D("924.22"), D("5.24"), {D(1): ["unit"], D(400): ["ndc_item"]}, "gross", None,
                                        "per_unit"), (None, "none_in_band"))

    def test_gross_floor(self):
        # A gross charge at a third of Medicare's payment is not read as a vial price.
        cands = {D(1): ["unit"], D(150): ["ndc_item"]}
        self.assertEqual(choose_divisor(D(2152), D("44.44"), cands, "gross", None, "untested"), (None, "none_in_band"))
        self.assertEqual(choose_divisor(D(2152), D("44.44"), cands, "negotiated", "other", "untested"),
                         (D(150), "only_in_band"))

    def test_none_in_band_and_zero(self):
        self.assertEqual(choose_divisor(D(1), D(1000), self.candidates, "gross", None, "stated"), (None, "none_in_band"))
        self.assertEqual(choose_divisor(D(0), D(10), self.candidates, "gross", None, "stated"), (None, "zero_amount"))



class VettedRules(unittest.TestCase):
    """Rules added when the drug set grew to 113 drugs (December 16, 2026 review)."""

    def test_cell_therapy_dose(self):
        self.assertEqual(drug_prices.dosage("up to 5.0 x 10^6 CAR-positive viable T cells"), (D(1), "DOSE"))
        line = {"drug_type": "ML", "drug_unit": "70"}
        self.assertEqual(drug_prices.stated_billing_units(line, (D(1), "DOSE"), [], [], []), (None, "per_dose_code"))

    def test_powder_strength_is_not_read(self):
        powder = {"dosageformname": "INJECTION, POWDER, LYOPHILIZED, FOR SOLUTION", "active_numerator_strength": "120", "active_ingred_unit": "mg/1.5mL"}
        self.assertIsNone(drug_prices.strength_mg_per_ml(powder))
        solution = dict(powder, dosageformname="INJECTION, SOLUTION")
        self.assertEqual(drug_prices.strength_mg_per_ml(solution), D(80))

    def test_tablets_count_by_strength_not_bottle(self):
        tablet = {"dosageformname": "TABLET, EXTENDED RELEASE", "active_numerator_strength": "4", "active_ingred_unit": "mg/1"}
        self.assertEqual(drug_prices.strength_mg_each(tablet), D(4))
        self.assertIsNone(drug_prices.strength_mg_each(dict(tablet, dosageformname="INJECTION, SOLUTION")))
        line = {"drug_type": "EA", "drug_unit": "1"}
        # Envarsus: 0.25 mg billing unit, one 4 mg tablet is 16 units, not a 1,600-unit bottle.
        self.assertEqual(drug_prices.stated_billing_units(line, (D("0.25"), "MG"), [D(1600)], [D(1600)], [], [D(4)]),
                         (D(16), "ndc_each_strength"))

    def test_depot_dose_below_smallest_item(self):
        line = {"drug_type": "ME", "drug_unit": "1"}
        self.assertEqual(drug_prices.stated_billing_units(line, (D("7.5"), "MG"), [], [], [], (), D(1)), (None, "below_smallest_item"))
        line = {"drug_type": "ME", "drug_unit": "22.5"}
        self.assertEqual(drug_prices.stated_billing_units(line, (D("7.5"), "MG"), [], [], [], (), D(1)), (D(3), "same_unit"))

    def test_me_in_billing_units_by_file(self):
        inspira = [(D(40), D(40), D(400), D(10)), (D(12), D(12), D(6), D("0.5")), (D(100), D(100), D(500), D(5)), (D(10), D(10), D(100), D(10))]
        self.assertTrue(drug_prices.me_convention(inspira))
        capital = [(D(10), D(10), D(100), D(10)), (D(10), D(12), D(120), D(10)), (D("7.5"), D(6), D(45), D("7.5")), (D(10), D(12), D(120), D(10))]
        self.assertFalse(drug_prices.me_convention(capital))
        self.assertFalse(drug_prices.me_convention([(D(400), D(40), D(400), D(10)), (D(40), D(40), D(400), D(10))]))
        line = {"drug_type": "ME", "drug_unit": "40"}
        self.assertEqual(drug_prices.stated_billing_units(line, (D(10), "MG"), [D(40)], [D(40)], [], (), None, True), (D(40), "stated_units"))
        # Where the number is not the package's billing units, the file means milligrams after all.
        self.assertEqual(drug_prices.stated_billing_units(line, (D(10), "MG"), [D(10)], [D(10)], [], (), None, True), (D(4), "same_unit"))
        self.assertEqual(drug_prices.stated_billing_units(line, (D(10), "MG"), [], [], []), (D(4), "same_unit"))

    def test_un_counts_items_on_mass_codes(self):
        line = {"drug_type": "UN", "drug_unit": "0.23"}
        self.assertEqual(drug_prices.stated_billing_units(line, (D(1), "MG"), [D(4)], [D(4)], []), (D("0.92"), "ndc_item"))

    def test_fill_volume_snaps_to_package_units(self):
        line = {"drug_type": "ML", "drug_unit": "1.91"}
        strength = D(210) / D("1.9")
        self.assertEqual(drug_prices.stated_billing_units(line, (D(1), "MG"), [D(210)], [D(210)], [strength]), (D(210), "ndc_strength_item"))

    def test_package_stated_file_breaks_charge_ties(self):
        candidates = {D(1): ["unit"], D(20): ["stated", "ndc_item", "ndc_package"]}
        self.assertEqual(drug_prices.choose_divisor(D("2926.38"), D("80.555"), candidates, "cash", None, "mixed"), (None, "several_in_band"))
        self.assertEqual(drug_prices.choose_divisor(D("2926.38"), D("80.555"), candidates, "cash", None, "mixed", True), (D(20), "file_rule"))
        self.assertEqual(drug_prices.choose_divisor(D("146.32"), D("80.555"), candidates, "negotiated", "fee schedule", "mixed", True),
                         (D(1), "only_in_band"))

    def test_specific_other_code_blocks_ndc_match(self):
        import extract_drugs
        saved = dict(extract_drugs.STATE)
        try:
            extract_drugs.STATE.update({"codes": {"J0881": "J0881"}, "listed": {"55513002101"},
                                        "ndc_map": {"55513002101": {"J0881", "J0882"}}})
            self.assertIsNone(extract_drugs.match([("J0882", "HCPCS"), ("55513002101", "NDC")]))
            self.assertEqual(extract_drugs.match([("J3490", "HCPCS"), ("55513002101", "NDC")])[:2], ("J0881", "ndc"))
            self.assertEqual(extract_drugs.match([("55513002101", "NDC")])[:2], ("J0881", "ndc"))
        finally:
            extract_drugs.STATE.clear(); extract_drugs.STATE.update(saved)

class PayerLineOutputs(unittest.TestCase):
    """The committed ratio rows and summary keep self-pay, Medigap and military lines out of negotiated medians."""

    @classmethod
    def setUpClass(cls):
        with open(drug_prices.OUT / "hospital-drug-ratios.jsonl", encoding="utf-8") as fh:
            cls.rows = [json.loads(line) for line in fh]
        cls.summary = json.loads((drug_prices.OUT / "summary.json").read_text())

    def test_every_negotiated_row_has_its_group(self):
        for r in self.rows:
            if r["kind"] == "negotiated":
                if r["payer"] != "Aggregate of reported contracts":  # look-up-only files name only the plan type
                    self.assertEqual(r["plan_type"], plan_type(r["payer"], r["plan"]))
                self.assertEqual(r["plan_group"], drug_prices.plan_group(r["plan_type"]))
            else:
                self.assertIsNone(r["plan_type"])
                self.assertIsNone(r["plan_group"])

    def test_no_self_pay_medigap_or_tricare_line_is_commercial(self):
        words = r"self[- _]?pay|uninsured|charity|medigap|medicare supplement|tricare|champus|\bva ?ccn\b|us family health|not adjusted"
        import re
        files = set()
        for r in self.rows:
            files.add(r["file"])
            if r["kind"] == "negotiated" and re.search(words, f"{r['payer']} {r['plan']}", re.I):
                self.assertEqual(r["plan_group"], "self_pay_supplemental", (r["file"], r["payer"], r["plan"]))
        self.assertEqual(len(files), 61)  # price files with at least one ratio line

    def test_case_rate_and_per_diem_amounts_have_no_ratio(self):
        self.assertEqual(drug_prices.BUNDLED_METHODOLOGIES, ("case rate", "per diem"))
        self.assertGreater(self.summary["amounts_without_ratio_by_reason"]["bundled_amount_not_per_unit"], 10000)

    def test_regional_negotiated_median_leaves_the_group_out(self):
        from collections import defaultdict
        from statistics import median
        files = {f["id"]: f["publisher"] for f in json.loads((drug_prices.HERE / "drugs" / "price-files.json").read_text())["files"]}
        pubs = defaultdict(lambda: defaultdict(list))
        for r in self.rows:
            if r["kind"] == "negotiated" and r["plan_group"] != "self_pay_supplemental" and r["file"] not in drug_prices.OUTSIDE_REGION:
                pubs[r["drug"]][files[r["file"]]].append(D(r["median_ratio"]))
        groups = self.summary["plan_groups"]
        self.assertEqual(groups["excluded_from_negotiated"], ["self_pay_supplemental"])
        for name in set(groups["groups"].values()) - set(groups["excluded_from_negotiated"]):
            self.assertIn(name, groups["about"])
        self.assertIn("unknown", groups["groups"])
        for drug, by_pub in pubs.items():
            want = D(median([D(median(v)) for v in by_pub.values()])).quantize(drug_prices.RATIO_PLACES)
            got = self.summary["regional_by_drug"][drug]["negotiated"]
            # The build takes medians of unrounded ratios; the rows hold them rounded to 4 places.
            self.assertLessEqual(abs(D(got["median_ratio"]) - want), D("0.0002"), drug)
            self.assertEqual(got["publishers"], len(by_pub), drug)

    def test_kept_amounts_match_the_ratio_rows(self):
        """Each drug's compared count is its rows' amounts in the nine counties; every left-out amount has a reason."""
        kept = {}
        for r in self.rows:
            if r["file"] not in drug_prices.OUTSIDE_REGION:
                kept[r["drug"]] = kept.get(r["drug"], 0) + r["amounts"]
        counts = self.summary["amounts_by_drug"]
        self.assertEqual({d: c["compared"] for d, c in counts.items() if c.get("compared")}, kept)
        self.assertLessEqual({k for c in counts.values() for k in c} - {"compared"}, set(self.summary["amounts_without_ratio_by_reason"]))

    def test_bands_are_stated_per_kind(self):
        self.assertEqual(self.summary["band"], ["0.25", "40"])
        self.assertEqual(self.summary["bands"]["default"], ["0.25", "40"])
        self.assertEqual(self.summary["bands"]["gross"], ["0.8", "40"])


if __name__ == "__main__":
    unittest.main()
