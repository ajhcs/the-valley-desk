"""Reproduce the reviewed comparison patterns without redistributing source rates."""

import copy
import unittest
from decimal import Decimal

from compare_rates import drg, measure, payer_identity, rank
from publish_schedule_evidence import OUTPUT, load, release, validate
from schedule_relationships import describe


PANEL = (190, 191, 192, 291, 292, 293, 392, 469, 470, 807, 871, 872)


def schedule(values):
    return {f"MS-DRG:{code}": {Decimal(value)} for code, value in values.items()}


class ScheduleRegressionTests(unittest.TestCase):
    def test_jefferson_includes_fee_schedule_and_preserves_per_diem_exception(self):
        # Synthetic amounts preserve the observed counts and payment labels.
        offset = Decimal(1400)
        hospital = schedule(dict.fromkeys(PANEL, 10000))
        deltas = dict.fromkeys(PANEL, "1399.95")
        del deltas[192]
        deltas.update({469: "1700.125", 470: 0, 807: "5000"})
        payer = schedule({code: 10000 + Decimal(delta) for code, delta in deltas.items()})
        h_methods = {code: {"fee schedule"} for code in hospital}
        h_methods.update({"MS-DRG:470": {"case rate"}, "MS-DRG:807": {"per diem"}})
        p_methods = {code: {"negotiated"} for code in payer}
        score = measure(hospital, payer, offset=offset)
        self.assertEqual((score["shared_codes"], score["offset_1400_codes"], score["exact_sets"]), (11, 8, 1))
        self.assertEqual(measure(hospital, payer, offset=Decimal(1500))["offset_1500_codes"], 0)
        evidence = describe(hospital, payer, h_methods, p_methods, offset=offset)
        self.assertEqual([g["count"] for g in evidence["relationships"]], [1, 8, 0, 2])
        self.assertEqual(evidence["exceptions"], {"other_difference": 1, "different_payment_units": 1})
        self.assertEqual(evidence["hospital_only_codes"], 1)

    def test_hup_posted_dollars_case_rate_and_flat_payer_level(self):
        # Synthetic amounts preserve the 12-code panel's overlap, distances and payment labels.
        hospital = schedule(dict.fromkeys(PANEL, 10000))
        gaps = {190: "-.50", 191: "-.40", 291: "-.60", 292: "-35", 293: "-1000", 392: "-.30",
                469: "25", 470: "16", 807: 0, 871: "-.90", 872: "-2600"}
        payer = schedule({code: 10000 + Decimal(gap) for code, gap in gaps.items()})
        h_methods = {code: {"percent of total billed charges"} for code in hospital}
        h_methods["MS-DRG:807"] = {"case rate"}
        p_methods = {code: {"negotiated"} for code in payer}
        self.assertEqual(measure(hospital, payer)["shared_codes"], 11)
        self.assertEqual(sum(abs(Decimal(gap)) <= 36 for gap in gaps.values()), 9)
        self.assertEqual(sum(abs(Decimal(gap)) <= 1 for gap in gaps.values()), 6)
        self.assertEqual(describe(hospital, payer, h_methods, p_methods)["relationships"][0]["codes"],
                         [{"code": "MS-DRG:807"}])
        flat_codes = dict.fromkeys(range(101, 122), 9900)
        flat_payer = schedule(flat_codes)
        variable_hospital = schedule({code: 10000 + code for code in flat_codes})
        evidence = describe(variable_hospital, flat_payer, {code: {"fee schedule"} for code in variable_hospital},
                            {code: {"negotiated"} for code in flat_payer}, flat=Decimal(9900))
        self.assertEqual(evidence["relationships"][2]["count"], 21)
        self.assertNotIn("9900", str(evidence))

    def test_distinct_drg_systems_and_multivalue_score(self):
        self.assertEqual(drg("001", "MS DRG"), "MS-DRG:1")
        self.assertNotEqual(drg("001", "APR DRG"), drg("001", "MS-DRG"))
        hospital = schedule({1: 100})
        payer = {"MS-DRG:1": {Decimal(100), Decimal(200)}}
        metrics = measure(hospital, payer)
        self.assertEqual(metrics["fit"], Decimal("91.666667"))
        self.assertEqual(metrics["exact_sets"], 0)
        self.assertEqual(metrics["payer_multivalue_codes"], 1)

    def test_common_code_margin_is_separate_from_overall_tie(self):
        hospital = schedule({1: 100, 2: 100, 3: 100})
        networks = {"A": schedule({1: 100, 2: 100}), "B": schedule({2: 100, 3: 100})}
        candidates = [{"channel": name, "supported": True, **measure(hospital, rates)}
                      for name, rates in networks.items()]
        best, runner, common, margin = rank(candidates, hospital, networks)
        self.assertEqual((best["channel"], runner["channel"], common, margin), ("A", "B", 1, 0))

    def test_payer_reader_joins_ein_and_npi_in_the_same_group(self):
        record = {"provider_references": [{
            "provider_group_id": 3, "network_name": ["Example"],
            "provider_groups": [{"tin": {"type": "ein", "value": "12-3456789"}, "npi": [1234567890]},
                                {"tin": {"type": "ein", "value": "98-7654321"}, "npi": [5555555555]}],
        }]}
        part = {"family": "highmark-pa", "file": "2026-12-01_000002130_source.json.gz"}
        groups, _ = payer_identity(part, {"123456789": {"1234567890", "5555555555"}}, record)
        channel, pointer = groups[3][0]
        self.assertEqual(channel[:2], ("123456789", "1234567890"))
        self.assertEqual(channel[-1], "000002130")
        self.assertEqual(pointer, "/provider_references/0/provider_groups/0")
        self.assertEqual(len(groups[3]), 1)

    def test_publication_is_rate_free_and_reconciles_all_codes(self):
        record, = load(OUTPUT)["schedules"]
        review = release()
        validate(record, review)
        self.assertEqual(sum(group["count"] for group in record["relationships"]), 239)
        self.assertEqual(record["exceptions"]["different_payment_units"], 10)
        tampered = copy.deepcopy(record)
        tampered["relationships"][1]["codes"][0]["hospital_amount"] = "12345"
        with self.assertRaises(ValueError):
            validate(tampered, review)
        tampered = copy.deepcopy(record)
        tampered["relationships"][1]["codes"][0]["code"] = tampered["relationships"][0]["codes"][0]["code"]
        with self.assertRaises(ValueError):
            validate(tampered, review)


if __name__ == "__main__":
    unittest.main()
