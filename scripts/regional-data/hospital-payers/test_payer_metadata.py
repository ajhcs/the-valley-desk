"""Test the structural provider and billing-class projection with synthetic sources."""

import io
import json
import unittest

from payer_metadata import scan


EIN, NPI = "123456789", "1234567893"


def group(ein=EIN, npis=(NPI,)):
    return {"npi": [int(npi) for npi in npis], "tin": {"value": ein, "type": "ein"}}


def reference(group_id, groups, labels=("Example Network",)):
    return {"provider_group_id": group_id, "network_name": list(labels), "provider_groups": groups}


def rate(group_ids, *classes):
    return {"negotiated_prices": [{"billing_class": value, "negotiated_rate": 987654321} for value in classes],
            "provider_references": group_ids}


def stream(document):
    return io.BytesIO(json.dumps(document, ensure_ascii=False).encode())


def validate_counts(test, result):
    for stage, ledger in result["accounting"].items():
        with test.subTest(stage=stage):
            test.assertEqual(ledger["input"], ledger["emitted"] + sum(ledger["set_aside"].values()))


class PayerMetadataTests(unittest.TestCase):
    def test_structural_pair_and_literal_institutional_witness(self):
        result = scan(stream({
            "last_updated_on": "2026-11-02",
            "provider_references": [
                reference(7, [group(), group("246810123", ("2468101234",))]),
                reference(9, [group(npis=()), group("999999999")]),
            ],
            "in_network": [{"negotiated_rates": [rate([9], "institutional"), rate([7], "professional", "institutional")]}],
        }), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertTrue(result["read_complete"])
        self.assertTrue(result["provider_references_complete"])
        self.assertEqual(result["payload_updated_on"], "2026-11-02")
        self.assertEqual(result["network_status"], "single_label")
        self.assertEqual(result["network_labels"], {"Example Network": "/provider_references/0/network_name/0"})
        self.assertEqual(result["ein_hits"], [EIN])
        self.assertEqual(result["matched_groups"], [{
            "ein": EIN, "npi": NPI, "group_id": "7", "provider_pointer": "/provider_references/0/provider_groups/0",
            "institutional_status": "confirmed",
            "institutional_pointer": "/in_network/0/negotiated_rates/1/negotiated_prices/1",
        }])
        self.assertEqual(result["accounting"]["provider_references"], {"input": 2, "emitted": 2, "set_aside": {}})
        self.assertEqual(result["accounting"]["provider_groups"], {"input": 4, "emitted": 1,
            "set_aside": {"ein_without_admitted_pair": 1, "outside_admitted_eins": 2}})
        self.assertEqual(result["accounting"]["blocks"], {"input": 2, "emitted": 1,
            "set_aside": {"no_target_group_reference": 1}})
        self.assertEqual(result["accounting"]["prices"], {"input": 3, "emitted": 2,
            "set_aside": {"literal_professional": 1}})
        self.assertNotIn("987654321", json.dumps(result))
        validate_counts(self, result)

    def test_provider_only_closes_label_without_negative_institutional_inference(self):
        result = scan(stream({
            "provider_references": [reference(3, [group()], ("Network Å",))],
            "in_network": [{"negotiated_rates": [rate([3], "institutional")]}],
        }), {EIN}, {(EIN, NPI)}, institution_mode="providers")
        self.assertTrue(result["provider_references_complete"])
        self.assertFalse(result["read_complete"])
        self.assertEqual(result["network_status"], "single_label")
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        self.assertEqual(result["accounting"]["prices"]["input"], 0)
        validate_counts(self, result)

    def test_eof_negative_requires_known_relevant_class(self):
        for billing_class, expected in (("both", "not_observed"), ("professional", "not_observed"),
                                        (None, "unverified"), ("other", "unverified")):
            with self.subTest(billing_class=billing_class):
                result = scan(stream({"provider_references": [reference(1, [group()])],
                                      "in_network": [{"negotiated_rates": [rate([1], billing_class)]}]}),
                              {EIN}, {(EIN, NPI)}, institution_mode="full")
                self.assertEqual(result["matched_groups"][0]["institutional_status"], expected)
                validate_counts(self, result)

    def test_in_network_before_providers_keeps_valid_positive_and_no_cross_pair(self):
        result = scan(stream({
            "in_network": [{"negotiated_rates": [rate([4], "institutional")]}],
            "provider_references": [
                reference(4, [group()], ("Network A", "Network B")),
                reference(5, [group(npis=()), group("876543210")], ("Network A",)),
            ],
        }), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(len(result["matched_groups"]), 1)
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "confirmed")
        self.assertEqual(result["network_status"], "multiple_labels")
        validate_counts(self, result)

    def test_truncated_provider_section_does_not_qualify_network_or_absence(self):
        source = stream({"provider_references": [reference(1, [group()]), reference(2, [group()])]})
        data = source.getvalue()
        result = scan(io.BytesIO(data), {EIN}, {(EIN, NPI)}, institution_mode="full", byte_limit=len(data) - 4)
        self.assertFalse(result["provider_references_complete"])
        self.assertEqual(result["stop_reason"], "byte_limit")
        self.assertEqual(result["network_status"], "unknown")
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        validate_counts(self, result)

    def test_duplicate_group_ids_and_external_resolution_fail_closed(self):
        result = scan(stream({
            "provider_references": [reference(2, [group()]), reference(2, [group("987650123")]),
                                    {"provider_group_id": 8, "location": "https://example.org/provider.json"}],
            "in_network": [{"negotiated_rates": [rate([2], "institutional")]}],
        }), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(result["unresolved_external_provider_references"], 1)
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        validate_counts(self, result)

    def test_equivalent_integral_provider_ids_share_institutional_witness(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}).getvalue()
        expected = scan(io.BytesIO(body), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(expected["matched_groups"][0]["institutional_status"], "confirmed")
        for value in (b"1.0", b"10e-1", b"100.00e-2"):
            for prefix in (b'"provider_group_id": ', b'"provider_references": ['):
                with self.subTest(value=value, prefix=prefix):
                    changed = body.replace(prefix + b"1", prefix + value)
                    actual = scan(io.BytesIO(changed), {EIN}, {(EIN, NPI)}, institution_mode="full")
                    validate_counts(self, actual)
                    self.assertTrue(actual["read_complete"])
                    self.assertEqual(actual["matched_groups"], expected["matched_groups"])

    def test_provider_id_matching_preserves_integer_precision(self):
        reference_id = 9007199254740993
        body = stream({"provider_references": [reference(reference_id, [group()])],
                       "in_network": [{"negotiated_rates": [rate([reference_id], "institutional")]}]}).getvalue()
        value = str(reference_id).encode()
        changed = body.replace(b'"provider_references": [' + value, b'"provider_references": [' + value + b".0")
        result = scan(io.BytesIO(changed), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["matched_groups"][0]["group_id"], value.decode())
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "confirmed")

    def test_unresolvable_provider_id_does_not_prove_institutional_absence(self):
        document = {"provider_references": [reference(1, [group()])],
                    "in_network": [{"negotiated_rates": [rate([1.5], "institutional")]}]}
        result = scan(stream(document), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        self.assertIsNone(result["matched_groups"][0]["institutional_pointer"])

    def test_provider_id_exponents_do_not_expand_and_npi_checks_remain_lexical(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}).getvalue()
        encoded = body.replace(b'"provider_group_id": 1', b'"provider_group_id": 1e1000000')
        encoded = encoded.replace(b'"provider_references": [1]', b'"provider_references": [10e999999]')
        result = scan(io.BytesIO(encoded), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["matched_groups"][0]["group_id"], "1e1000000")
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "confirmed")
        unadmitted = encoded.replace(b'"npi": [1234567893]', b'"npi": [1234567893.0]')
        result = scan(io.BytesIO(unadmitted), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(result["matched_groups"], [])

    def test_duplicate_provider_members_do_not_emit_ambiguous_pointers(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}).getvalue()
        original_group = json.dumps(group()).encode()
        for original, replacement in (
            (b'"provider_groups": [' + original_group + b"]",
             b'"provider_groups": [' + original_group + b'], "provider_groups": [' + json.dumps(group("876543210")).encode() + b"]"),
            (b'"network_name": ["Example Network"]',
             b'"network_name": ["Example Network"], "network_name": ["Other Network"]'),
            (b'"npi": [1234567893]', b'"npi": [1234567893], "npi": [5555555555]'),
            (b'"value": "123456789"', b'"value": "123456789", "value": "876543210"'),
        ):
            with self.subTest(member=original.split(b":", 1)[0]):
                result = scan(io.BytesIO(body.replace(original, replacement)), {EIN}, {(EIN, NPI)}, institution_mode="full")
                validate_counts(self, result)
                self.assertFalse(result["read_complete"])
                self.assertEqual(result["stop_reason"], "malformed_json")
                self.assertFalse(result["provider_references_complete"])
                self.assertEqual(result["network_status"], "unknown")
                self.assertEqual(result["network_labels"], {})
                self.assertEqual(result["matched_groups"], [])
                self.assertEqual(result["ein_hits"], [])
                self.assertEqual(result["accounting"]["provider_references"]["emitted"], 0)

    def test_observed_duplicate_root_provider_member_withholds_preceding_evidence(self):
        body = stream({"provider_references": [reference(1, [group()])]}).getvalue()
        duplicate = body[:-1] + b', "provider_references": []}'
        result = scan(io.BytesIO(duplicate), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["stop_reason"], "malformed_json")
        self.assertFalse(result["provider_references_complete"])
        self.assertEqual(result["network_labels"], {})
        self.assertEqual(result["matched_groups"], [])
        self.assertEqual(result["ein_hits"], [])
        self.assertEqual(result["accounting"]["provider_references"]["emitted"], 0)
        self.assertEqual(result["accounting"]["provider_groups"]["emitted"], 0)

    def test_later_malformed_provider_reference_preserves_only_prior_valid_pointers(self):
        first = json.dumps(reference(1, [group()])).encode()
        bad = json.dumps(reference(2, [group()])).encode()[:-1] + b', "network_name": ["Other Network"]}'
        result = scan(io.BytesIO(b'{"provider_references": [' + first + b", " + bad + b"]}"),
                      {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["stop_reason"], "malformed_json")
        self.assertFalse(result["provider_references_complete"])
        self.assertEqual(result["network_labels"], {"Example Network": "/provider_references/0/network_name/0"})
        self.assertEqual([row["provider_pointer"] for row in result["matched_groups"]],
                         ["/provider_references/0/provider_groups/0"])
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        for stage in ("provider_references", "provider_groups"):
            self.assertEqual(result["accounting"][stage],
                             {"input": 2, "emitted": 1, "set_aside": {"scan_stopped_before_disposition": 1}})

    def test_witness_mode_stops_only_after_all_target_groups(self):
        result = scan(stream({
            "provider_references": [reference(1, [group()]), reference(2, [group()])],
            "in_network": [
                {"negotiated_rates": [rate([1], "institutional")]},
                {"negotiated_rates": [rate([2], "both"), rate([2], "institutional")]},
                {"negotiated_rates": [rate([1], "professional")]},
            ],
        }), {EIN}, {(EIN, NPI)}, institution_mode="witness")
        self.assertEqual(result["stop_reason"], "all_institutional_witnesses")
        self.assertFalse(result["read_complete"])
        self.assertEqual([row["institutional_status"] for row in result["matched_groups"]], ["confirmed", "confirmed"])
        self.assertEqual(result["accounting"]["blocks"]["input"], 3)
        validate_counts(self, result)

    def test_duplicate_negotiated_rates_cannot_supply_an_institutional_pointer(self):
        document = {"provider_references": [reference(1, [group()])],
                    "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}
        item = json.dumps(document["in_network"][0]).encode()
        duplicate_item = item[:-1] + b', "negotiated_rates": []}'
        body = stream(document).getvalue().replace(item, duplicate_item)
        for mode in ("full", "witness"):
            with self.subTest(mode=mode):
                result = scan(io.BytesIO(body), {EIN}, {(EIN, NPI)}, institution_mode=mode)
                validate_counts(self, result)
                self.assertEqual(result["stop_reason"], "malformed_json")
                self.assertTrue(result["provider_references_complete"])
                self.assertFalse(result["institutional_section_complete"])
                self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
                self.assertIsNone(result["matched_groups"][0]["institutional_pointer"])
                for stage in ("items", "blocks", "prices"):
                    self.assertEqual(result["accounting"][stage]["emitted"], 0)

    def test_duplicate_observed_block_or_price_member_withholds_witness(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}).getvalue()
        originals = (
            (b'"provider_references": [1]', b'"provider_references": [1], "provider_references": [2]'),
            (b'"negotiated_prices": [', b'"negotiated_prices": [], "negotiated_prices": ['),
            (b'"billing_class": "institutional"', b'"billing_class": "institutional", "billing_class": "professional"'),
        )
        for original, duplicate in originals:
            with self.subTest(member=original.split(b":", 1)[0]):
                result = scan(io.BytesIO(body.replace(original, duplicate)), {EIN}, {(EIN, NPI)}, institution_mode="full")
                validate_counts(self, result)
                self.assertEqual(result["stop_reason"], "malformed_json")
                self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
                self.assertIsNone(result["matched_groups"][0]["institutional_pointer"])

    def test_observed_duplicate_root_in_network_retracts_prior_institutional_witnesses(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")]}]}).getvalue()
        result = scan(io.BytesIO(body[:-1] + b', "in_network": []}'), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["stop_reason"], "malformed_json")
        self.assertTrue(result["provider_references_complete"])
        self.assertFalse(result["institutional_section_complete"])
        self.assertEqual(result["network_status"], "single_label")
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        self.assertIsNone(result["matched_groups"][0]["institutional_pointer"])
        for stage in ("items", "blocks", "prices"):
            self.assertEqual(result["accounting"][stage]["emitted"], 0)

    def test_later_ambiguous_item_does_not_retract_prior_unambiguous_witness(self):
        first = {"negotiated_rates": [rate([1], "institutional")]}
        second = {"negotiated_rates": [rate([2], "institutional")]}
        body = stream({"provider_references": [reference(1, [group()]), reference(2, [group()])],
                       "in_network": [first, second]}).getvalue()
        item = json.dumps(second).encode()
        body = body.replace(item, item[:-1] + b', "negotiated_rates": []}')
        result = scan(io.BytesIO(body), {EIN}, {(EIN, NPI)}, institution_mode="full")
        validate_counts(self, result)
        self.assertEqual(result["stop_reason"], "malformed_json")
        one, two = result["matched_groups"]
        self.assertEqual(one["institutional_status"], "confirmed")
        self.assertEqual(one["institutional_pointer"], "/in_network/0/negotiated_rates/0/negotiated_prices/0")
        self.assertEqual(two["institutional_status"], "unverified")
        self.assertIsNone(two["institutional_pointer"])
        for stage in ("items", "blocks", "prices"):
            self.assertEqual(result["accounting"][stage]["input"], 2)
            self.assertEqual(result["accounting"][stage]["emitted"], 1)

    def test_truncated_item_cannot_commit_staged_witness(self):
        body = stream({"provider_references": [reference(1, [group()])],
                       "in_network": [{"negotiated_rates": [rate([1], "institutional")], "description": "unread"}]}).getvalue()
        limit = body.index(b"unread") + 1
        result = scan(io.BytesIO(body), {EIN}, {(EIN, NPI)}, institution_mode="witness", byte_limit=limit)
        validate_counts(self, result)
        self.assertEqual(result["stop_reason"], "byte_limit")
        self.assertEqual(result["matched_groups"][0]["institutional_status"], "unverified")
        self.assertIsNone(result["matched_groups"][0]["institutional_pointer"])

    def test_malformed_payload_returns_no_raw_token_text(self):
        data = b'{"in_network":[{"negotiated_rates":[{"negotiated_prices":[{"negotiated_rate":120X789}]}]}]}'
        result = scan(io.BytesIO(data), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(result["stop_reason"], "malformed_json")
        self.assertNotIn("120X789", json.dumps(result))
        validate_counts(self, result)

    def test_structural_tokens_span_short_binary_reads(self):
        class ShortReads(io.BytesIO):
            def read(self, count):
                return super().read(min(count, 3))

        document = {"provider_references": [reference(3, [group()], ("Network Å / Ψ \u2022",))],
                    "in_network": [{"negotiated_rates": [rate([3], "institutional")]}]}
        expected = scan(stream(document), {EIN}, {(EIN, NPI)}, institution_mode="full")
        actual = scan(ShortReads(stream(document).getvalue()), {EIN}, {(EIN, NPI)}, institution_mode="full")
        self.assertEqual(actual, expected)
        validate_counts(self, actual)


if __name__ == "__main__":
    unittest.main()
