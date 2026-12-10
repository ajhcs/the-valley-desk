"""Reproduce the reviewed comparison patterns without redistributing source rates."""

import copy
import gzip
import hashlib
import json
import tempfile
import unittest
from collections import Counter
from decimal import Decimal
from pathlib import Path

from compare_rates import (
    drg, evaluate_prospective, measure, partition, payer_identity, rank, read_jsonl, scan_hospital, scan_payer,
)
from pilot_coverage import PilotCoverage
from publish_schedule_evidence import OUTPUT, load, release, validate
from replay_checks import affiliate_numbers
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

    def test_accounting_partition_rejects_unassigned_record(self):
        self.assertEqual(partition(4, Counter({"emitted": 1, "outside_scope": 3})),
                         {"input": 4, "emitted": 1, "set_aside": {"outside_scope": 3}})
        with self.assertRaisesRegex(ValueError, "reconcile"):
            partition(4, Counter({"emitted": 1, "outside_scope": 2}))

    def test_hospital_reader_accounts_rows_before_expansion_and_keeps_fee_schedule(self):
        def hospital_row(number, codes, plan, setting, amount, method):
            return {"n": number, "c": codes, "v": [setting, "facility", "Example", plan, amount, method]}

        panel = [
            hospital_row(1, [["190", "MS-DRG"], ["19", "APR-DRG"]], "Main PPO", "inpatient", "110", "fee schedule"),
            hospital_row(2, [["470", "MS-DRG"]], "Main PPO", "inpatient", "100", "case rate"),
            hospital_row(3, [["807", "MS-DRG"]], "Main PPO", "inpatient", "100", "per diem"),
            hospital_row(4, [["190", "MS-DRG"]], "Affiliate", "inpatient", "95", "case rate"),
            hospital_row(5, [["191", "MS-DRG"]], "Main PPO", "outpatient", "110", "fee schedule"),
            hospital_row(6, [["192", "MS-DRG"]], "Main PPO", "inpatient", "NaN", "fee schedule"),
            hospital_row(7, [["12345", "CPT"]], "Main PPO", "inpatient", "100", "fee schedule"),
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder = root / "archive" / "files" / "synthetic"
            (folder / "rows").mkdir(parents=True)
            receipt = {"row_count": len(panel), "rows_sha256": "pinned-for-test"}
            columns = ["setting", "billing_class", "payer_name", "plan_name",
                       "standard_charge|negotiated_dollar", "standard_charge|methodology"]
            (folder / "meta.json.gz").write_bytes(gzip.compress(json.dumps({
                **receipt, "sha256": "synthetic", "columns": columns, "format": "csv",
                "shard_count": 1, "metadata": "{}",
            }).encode()))
            (folder / "rows" / "000000.json.gz").write_bytes(gzip.compress(json.dumps({"rows": panel}).encode()))
            (root / "synthetic.json").write_text(json.dumps({"summary": receipt}), encoding="utf-8")
            first, second = (root / name for name in ("first", "second"))
            for output in (first, second):
                (output / "hospital-rates").mkdir(parents=True)
                _, _, accounting = scan_hospital("synthetic", archive=root / "archive", receipts=root, output=output)
                self.assertEqual(accounting["source_rows"],
                                 {"input": 7, "emitted": 4, "set_aside": {"no_drg_code": 1, "no_eligible_dollar": 2}})
                self.assertEqual(accounting["rate_rows"], 5)
            first_rates, second_rates = (output / "hospital-rates" / "synthetic.jsonl.gz" for output in (first, second))
            self.assertEqual(first_rates.read_bytes(), second_rates.read_bytes())
            self.assertEqual(first_rates.read_bytes()[4:8], b"\0" * 4)
            self.assertEqual(first_rates.read_bytes()[3] & 8, 0)
            extracted = list(read_jsonl(first_rates, gzip.open))
            self.assertEqual(len(extracted), 5)
            main = {row["code"]: row["method"] for row in extracted if row["plan"] == "Main PPO"}
            self.assertEqual(main, {"MS-DRG:190": "fee schedule", "APR-DRG:19": "fee schedule",
                                    "MS-DRG:470": "case rate", "MS-DRG:807": "per diem"})
            self.assertEqual({row["code"] for row in extracted
                              if row["plan"] == "Main PPO" and row["method"] == "case rate"}, {"MS-DRG:470"})

    def test_payer_reader_accounts_for_non_drg_census_and_unsorted_parts(self):
        pair = ("123456789", "1234567890")
        group = {"tin": {"type": "ein", "value": "12-3456789"}, "npi": [1234567890]}
        price = {"setting": "inpatient", "negotiated_type": "negotiated",
                 "billing_class": "institutional", "negotiated_rate": 100}
        payload = json.dumps({
            "last_updated_on": "2026-10-31",
            "provider_references": [{"provider_group_id": 1, "network_name": ["Example"], "provider_groups": [
                group,
                {"tin": {"type": "ein", "value": "98-7654321"}, "npi": [5555555555]},
            ]}],
            "in_network": [
                {"billing_code": "12345", "billing_code_type": "CPT", "negotiation_arrangement": "ffs",
                 "negotiated_rates": [{"provider_references": [1], "negotiated_prices": [price]}]},
                {"billing_code": "12346", "billing_code_type": "CPT", "negotiation_arrangement": "ffs",
                 "negotiated_rates": [{"provider_groups": [group], "negotiated_prices": [price]}]},
                {"billing_code": "", "billing_code_type": "MS-DRG"},
                {"billing_code": "190", "billing_code_type": "MS-DRG", "negotiation_arrangement": "bundle",
                 "negotiated_rates": [{"provider_references": [1], "negotiated_prices": [
                     price, price | {"setting": "outpatient"},
                 ]}, {"provider_references": [3], "negotiated_prices": [price]}]},
            ],
        }).encode()
        compressed = gzip.compress(payload)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "raw").mkdir()
            manifest = []
            for name, duplicate in (("a.json.gz", None), ("b.json.gz", "a.json.gz")):
                (root / "raw" / name).write_bytes(compressed)
                manifest.append({"file": name, "family": "independence", "identical_json_to": duplicate,
                                 "compressed_sha256": hashlib.sha256(compressed).hexdigest(),
                                 "json_sha256": hashlib.sha256(payload).hexdigest()})
            outs = []
            for name, parts in (("forward", manifest), ("reverse", manifest[::-1])):
                (root / "files.json").write_text(json.dumps(parts), encoding="utf-8")
                out = root / name
                out.mkdir()
                files = {"input": {"identifiers": [{"ein": pair[0], "npi": pair[1]}]}}
                *_, accounting, pairs = scan_payer(files, root, out, Decimal(100), {pair})
                self.assertEqual(accounting["parts"], {"input": 2, "emitted": 1, "set_aside": {"duplicate_json": 1}})
                stages = accounting["files"]["a.json.gz"]
                self.assertEqual(stages["provider_groups"], {"input": 2, "emitted": 1, "set_aside": {"unmatched_pair": 1}})
                self.assertEqual(stages["items"], {"input": 4, "emitted": 1, "set_aside": {"non_drg": 3}})
                self.assertEqual(stages["blocks"], {"input": 4, "emitted": 1, "set_aside": {"non_drg": 2,
                                                                                           "no_linked_group": 1}})
                self.assertEqual(stages["prices"], {"input": 5, "emitted": 1, "set_aside": {"non_drg": 2,
                                                                                           "no_linked_group": 1,
                                                                                           "outside_inpatient": 1}})
                rates = list(read_jsonl(out / "payer-rates.jsonl.gz", gzip.open))
                self.assertEqual([(row["code"], row["amount"]) for row in rates], [("MS-DRG:190", "100")])
                self.assertEqual(pairs[0]["institutional_blocks"], 2)
                self.assertEqual(pairs[0]["rate_blocks"], 2)
                self.assertEqual(pairs[0]["provider_pointer"], "/provider_references/0/provider_groups/0")
                outs.append(((out / "payer-rates.jsonl.gz").read_bytes(), accounting, pairs))
            self.assertEqual(*outs)

    def test_prospective_comparison_respects_explicit_source_payment_units(self):
        sha = "a" * 64
        terms = {"start": "2026-01-01", "end": "2026-12-31", "source": "reviewed terms", "unit": "case"}
        side = {"version": "test-v1", "version_source": "reviewed version", "terms": terms}
        hospital_scope = side | {"sha256": sha, "payer_name": "Example Payer", "plan_name": "Example Plan"}
        payer_scope = side | {"file": "example.json.gz", "group_id": 5, "network": "Example Network",
                              "ein": "123456789", "npi": "1234567893"}
        scope = {"id": "synthetic", "reference_day": "2026-12-01", "code_system": "MS-DRG",
                 "setting": "inpatient", "billing_class": "facility", "contract_evidence": "reviewed scope",
                 "hospital": hospital_scope, "payer": payer_scope}
        hospital_rows, payer_rows = [], []
        for code in range(1, 11):
            charge = {"code": f"MS-DRG:{code}", "setting": "inpatient", "amount": str(100 + code)}
            hospital_rows.append(charge | {"payer": "Example Payer", "plan": "Example Plan",
                                           "classes": ["facility"], "method": "per diem"})
            payer_rows.append(charge | {"file": "example.json.gz", "group_id": 5, "network": "Example Network",
                                        "ein": "123456789", "npi": "1234567893",
                                        "billing_class": "institutional", "version": "test-v1", "method": "negotiated"})
        specific_case = hospital_scope | {"units_by_code": {"MS-DRG:1": {"unit": "case", "source": "reviewed code"}}}
        unknown = payer_scope | {"terms": terms | {"unit": ""}}
        daily = payer_scope | {"terms": terms | {"unit": "per day"}}
        cases = (
            ("hospital per diem", hospital_rows, payer_rows, scope, {"different_payment_unit": 10}),
            ("payer per diem", [row | {"method": "case rate"} for row in hospital_rows],
             [row | {"method": "per diem"} for row in payer_rows], scope, {"different_payment_unit": 10}),
            ("mixed source methods", hospital_rows + [hospital_rows[0] | {"method": "case rate"}], payer_rows,
             scope, {"different_payment_unit": 9, "unknown_payment_unit": 1}),
            ("specific documented conflict", hospital_rows, payer_rows, scope | {"hospital": specific_case},
             {"different_payment_unit": 9, "unknown_payment_unit": 1}),
            ("generic method without unit evidence", hospital_rows, payer_rows, scope | {"payer": unknown},
             {"unknown_payment_unit": 10}),
            ("compatible documented per-day unit", hospital_rows, payer_rows, scope | {"payer": daily},
             {"evaluable": 10}),
        )
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            (output / "hospital-rates").mkdir()
            hospital_path = output / "hospital-rates" / f"{sha}.jsonl.gz"
            payer_path = output / "payer-rates.jsonl.gz"
            for name, hospital, payer, selected, expected in cases:
                with self.subTest(name=name):
                    for path, rows in ((hospital_path, hospital), (payer_path, payer)):
                        with gzip.open(path, "wt", encoding="utf-8") as stream:
                            stream.writelines(json.dumps(row) + "\n" for row in rows)
                    result, = evaluate_prospective(output, {"comparisons": [selected]})
                    self.assertEqual(result["shared_codes"], 10)
                    self.assertEqual(result["shared_dispositions"], expected)
                    self.assertEqual(result["paired_amount_agreement"]["evaluable_codes"], expected.get("evaluable", 0))
                    for side_name, rows in (("hospital", hospital), ("payer", payer)):
                        self.assertEqual(result["diagnostics"]["source_pricing_methods"][side_name]["MS-DRG:1"],
                                         sorted({row["method"] for row in rows if row["code"] == "MS-DRG:1"}))

    def test_posted_case_comparison_separates_daily_and_exact_provider_scopes(self):
        sha = "b" * 64
        payer_scope = {"file": "selected.gz", "group_id": 42, "network": "Network A",
                       "ein": "123456789", "npi": "1234567893"}
        scope = {"id": "posted", "basis": "posted_case_assumption", "code_system": "MS-DRG",
                 "setting": "inpatient", "billing_class": "facility",
                 "hospital": {"sha256": sha, "payer_name": "ABC", "plan_name": "Regional"},
                 "payer": payer_scope}
        common = {"setting": "inpatient", "code": "MS-DRG:1"}
        h = common | {"payer": "ABC", "plan": "Regional", "amount": "100", "billing_class": "facility",
                      "classes": ["facility"], "method": "case rate"}
        p = common | payer_scope | {"amount": "106.6", "billing_class": "institutional", "version": "test-v1",
                                   "method": "negotiated", "arrangement": "ffs",
                                   "provider_pointer": "/provider_references/0/provider_groups/0"}
        hospital = [h, h | {"method": "per diem", "amount": "25"}, h | {"code": "MS-DRG:2"},
                    h | {"code": "MS-DRG:3"}, h | {"code": "MS-DRG:4"},
                    h | {"code": "MS-DRG:5", "billing_class": ""}, h | {"code": "MS-DRG:6", "method": "fee schedule"},
                    h | {"code": "MS-DRG:4", "modifier": "LT"}, h | {"plan": "Other"},
                    h | {"code": "MS-DRG:9", "method": "percentage of billed charges", "amount": "", "percentage": "5"}]
        payer = [p, p | {"method": "per diem", "amount": "26"}, p | {"code": "MS-DRG:2", "method": "per diem"},
                 p | {"code": "MS-DRG:3"}, p | {"code": "MS-DRG:3", "version": "test-v2"},
                 p | {"code": "MS-DRG:4", "amount": "107.6"}, p | {"code": "MS-DRG:4", "amount": "108.6"},
                 p | {"code": "MS-DRG:7", "modifiers": ["LT"]},
                 p | {"code": "MS-DRG:6", "arrangement": "bundle"}, p | {"code": "MS-DRG:8", "method": "derived"},
                 p | {"arrangement": "capitation", "amount": "36"},
                 p | {"file": "other.gz", "amount": "10"}, p | {"group_id": 43, "amount": "20"},
                 p | {"ein": "000000000", "amount": "30"}, p | {"npi": "1111111111", "amount": "40"}]

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            (output / "hospital-rates").mkdir()
            for path, rows in ((output / "hospital-rates" / f"{sha}.jsonl.gz", hospital),
                               (output / "payer-rates.jsonl.gz", payer)):
                with gzip.open(path, "wt", encoding="utf-8") as stream:
                    stream.writelines(json.dumps(row) + "\n" for row in rows)
            result, = evaluate_prospective(output, {"comparisons": [scope]})
            self.assertEqual(result["basis"], "posted_case_assumption")
            self.assertEqual(result["contract_status"], "unverified")
            self.assertEqual(result["source_references"]["payer_file"], payer_scope["file"])
            self.assertEqual(result["source_references"]["payer_group_id"], payer_scope["group_id"])
            self.assertTrue(result["source_references"]["payer_scope_observed_in_extract"])
            self.assertEqual(result["source_references"]["payer_provider_pointers"], [p["provider_pointer"]])
            self.assertEqual(result["unit_accounting"]["case"], {"input": 5, "emitted": 2, "set_aside": {
                "different_payment_unit": 1, "payer_version_unresolved": 1, "multiple_posted_amounts": 1,
            }})
            self.assertEqual(result["unit_accounting"]["daily"], {"input": 1, "emitted": 1, "set_aside": {}})
            self.assertEqual(result["mixed_method_codes"], {"hospital": 1, "payer": 1})
            self.assertEqual(result["payer_arrangements"], {"case": {"bundle": 1, "ffs": 5}, "daily": {"ffs": 2}})
            self.assertEqual(result["row_accounting"]["hospital"], {"input": 10, "emitted": 6, "set_aside": {
                "absent_or_other_billing_class": 1, "different_hospital_alias": 1, "modifier": 1, "payment_method": 1,
            }})
            self.assertEqual(result["row_accounting"]["payer"], {"input": 15, "emitted": 8, "set_aside": {
                "different_payer_source_group": 4, "modifier": 1, "payment_method": 1, "negotiation_arrangement": 1,
            }})
            for private_amount in ('"106.6"', '"107.6"', '"108.6"'):
                self.assertNotIn(private_amount, json.dumps(result))
            self.assertEqual(result["payer_level_repeats"]["levels"], [{"supporting_codes": 2, "qualifies": False}])

            changed_scope = scope | {"payer": payer_scope | {"group_id": 99}}
            unobserved, = evaluate_prospective(output, {"comparisons": [changed_scope]})
            self.assertFalse(unobserved["source_references"]["payer_scope_observed_in_extract"])
            self.assertEqual(unobserved["source_references"]["payer_provider_pointers"], [])
            self.assertEqual(unobserved["unit_accounting"]["case"], {"input": 5, "emitted": 0,
                                                                   "set_aside": {"no_eligible_payer_posting": 5}})

    def test_pilot_npi_hits_without_inventing_same_group_pairs(self):
        sites = [{"site_id": identifier, "name": identifier, "in_hospital_denominator": True}
                 for identifier in ("alpha", "beta", "gamma")]
        verified = [
            {"site_id": "alpha", "namespace": "npi", "identifier": "1111111111"},
            {"site_id": "alpha", "namespace": "ein", "identifier": "123456789"},
            {"site_id": "beta", "namespace": "npi", "identifier": "2222222222"},
        ]
        pilot = PilotCoverage(sites, verified, [])
        pilot.observe("payer", {"type": "ein", "value": "98-7654321"}, {"1111111111"})
        pilot.observe("payer", {"type": "ein", "value": "12-3456789"}, {"2222222222"})
        evidence = pilot.site_rows()
        self.assertEqual(len(evidence), 3)
        self.assertEqual([row["seen_roster_npis"] for row in evidence], ["1111111111", "2222222222", ""])
        self.assertEqual([row["same_group_roster_pairs"] for row in evidence], ["", "", ""])
        self.assertEqual([row["seen_roster_eins"] for row in evidence], ["123456789", "", ""])
        self.assertEqual(pilot.family_pair_counts(), {"payer": 2})

    def test_affiliate_panel_comparison_keeps_original_thresholds(self):
        result = affiliate_numbers(Decimal(100), {Decimal(90), Decimal(104)}, {Decimal(110)}, set())
        self.assertEqual(result, {"jefferson_commercial_case_rate": "100", "independence_ppo_case_rates": "90|104",
                                  "ppo_min_pct_delta": "-10.0000", "ppo_max_pct_delta": "4.0000",
                                  "any_ppo_exact": "False", "any_ppo_within_5pct": "True",
                                  "any_ppo_within_10pct": "True", "all_observed_network_case_rates": "110",
                                  "plain_ibc_ppo_case_rate": ""})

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
