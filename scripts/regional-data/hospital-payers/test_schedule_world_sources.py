"""Exercise Draft 3 source normalization and occurrence accounting."""

from copy import deepcopy
from fractions import Fraction
import gzip
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest

from schedule_world_sources import read_hospital_schedule, read_payer_schedules


HOSPITAL_SHA = "a" * 64
PAYER_URL = "https://payer.example/rates.json.gz"
PAYER_GROUP = {"group_id": 1, "network": "Network", "provider_pointer": "/provider_references/0/provider_groups/0",
               "network_pointer": "/provider_references/0/network_name/0"}
SOURCE_DATE = "2026-01-02"


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def write_archive(folder, rows, *, fmt="csv", columns=None):
    (folder / "rows").mkdir()
    shard = gzip.compress(packed({"rows": rows}), mtime=0)
    (folder / "rows" / "000000.json.gz").write_bytes(shard)
    archive = {"sha256": HOSPITAL_SHA, "format": fmt, "shard_count": 1, "row_count": len(rows),
               "rows_sha256": sha256(b"".join(packed(row) + b"\n" for row in rows)).hexdigest()}
    date_header = json.dumps({"last_updated_on": SOURCE_DATE}) if fmt == "json" else {
        "columns": ["last_updated_on"], "values": [SOURCE_DATE]}
    meta = gzip.compress(packed({**archive, "columns": columns, "metadata": date_header}), mtime=0)
    (folder / "meta.json.gz").write_bytes(meta)
    return {"meta_sha256": sha256(meta).hexdigest(), "archive_receipt": {"summary": archive},
            "source_sha256": HOSPITAL_SHA, "posting_date": SOURCE_DATE, "payer_name": "Carrier", "plan_name": "Literal"}


def csv_row(number, code, amount, *, method="case rate", payer="Carrier", plan="Literal", billing="facility",
            setting="inpatient", modifiers=""):
    return {"n": number, "c": [[str(code), "MS-DRG"]], "v": [
        payer, plan, str(amount), method, setting, billing, modifiers]}


def payer_document(items):
    return {"last_updated_on": SOURCE_DATE, "provider_references": [
        {"provider_group_id": 1, "network_name": ["Network", "Second"],
         "provider_groups": [{"tin": {"type": "ein", "value": "001000002"}, "npi": [1000000001]}]},
    ], "in_network": items}


def payer_price(amount, *, method="case rate", billing="institutional", setting="inpatient", **extra):
    return {"billing_class": billing, "setting": setting, "negotiated_rate": amount,
            "negotiated_type": method, "expiration_date": "2026-12-31", **extra}


def payer_item(code, prices, *, technology="MS-DRG", version="43.0", group=1):
    return {"negotiated_rates": [{"negotiated_prices": prices, "provider_references": [group]}],
            "negotiation_arrangement": "ffs", "billing_code_type": technology,
            "billing_code": str(code), "billing_code_type_version": version}


class HospitalSourceTest(unittest.TestCase):
    def test_positive_singletons_require_literal_case_scope(self):
        rows = [
            csv_row(4, 10, "1000.0100"), csv_row(5, 10, "1000.01"),
            csv_row(6, 11, "1000"), csv_row(7, 11, "1000.01"),
            csv_row(8, 12, "1200"), csv_row(9, 12, ""),
            csv_row(10, 13, 1300, method="fee schedule"),
            csv_row(11, 14, 1400, billing=""), csv_row(12, 15, 1500, setting="outpatient"),
            csv_row(13, 16, 1600, modifiers="unilateral"), csv_row(14, 17, 1700, plan=" Literal"),
        ]
        with tempfile.TemporaryDirectory() as source:
            folder = Path(source)
            options = write_archive(folder, rows, columns=[
                "payer_name", "plan_name", "standard_charge|negotiated_dollar", "standard_charge|methodology",
                "setting", "billing_class", "modifiers",
            ])
            result = read_hospital_schedule(folder, **options)
            self.assertEqual(result.schedule.eligible, {"MS-DRG:10", "MS-DRG:11", "MS-DRG:12"})
            self.assertEqual(dict(result.schedule.amounts), {"MS-DRG:10": Fraction("1000.01")})
            self.assertEqual(result.receipt["code_dispositions"], {
                "MS-DRG:10": "emitted", "MS-DRG:11": "multiple_case_amounts",
                "MS-DRG:12": "missing_invalid_or_nonpositive_amount"})
            self.assertTrue(result.qualifiable)
            self.assertEqual(result.receipt["source_rows"], {
                "input": 11, "emitted": 10, "set_aside": {"other_hospital_label": 1}})
            self.assertEqual(result.receipt["scoped_occurrences"]["input"], 10)
            self.assertEqual(result.receipt["occurrences"][0]["pointer"], "row:4/column:3")
            self.assertNotIn("1000.01", json.dumps(result.receipt))
            with self.assertRaisesRegex(ValueError, "posting date"):
                read_hospital_schedule(folder, **(options | {"posting_date": "2026-01-03"}))
            with self.assertRaisesRegex(ValueError, "metadata fingerprint"):
                read_hospital_schedule(folder, **(options | {"meta_sha256": "f" * 64}))
            rows[0]["v"][2] = "different"
            (folder / "rows" / "000000.json.gz").write_bytes(gzip.compress(packed({"rows": rows})))
            with self.assertRaisesRegex(ValueError, "logical rows"):
                read_hospital_schedule(folder, **options)

    def test_combined_professional_and_facility_rows_are_outside_case_scope(self):
        rows = [csv_row(4, 20, "2000"), csv_row(5, 21, "2100", billing="both"),
                csv_row(6, 22, "2200", billing="Institutional"), csv_row(7, 20, "2050", billing="both")]
        with tempfile.TemporaryDirectory() as source:
            folder = Path(source)
            options = write_archive(folder, rows, columns=[
                "payer_name", "plan_name", "standard_charge|negotiated_dollar", "standard_charge|methodology",
                "setting", "billing_class", "modifiers",
            ])
            result = read_hospital_schedule(folder, **options)
        self.assertEqual(result.schedule.eligible, {"MS-DRG:20", "MS-DRG:22"})
        self.assertEqual(dict(result.schedule.amounts), {"MS-DRG:20": Fraction(2000), "MS-DRG:22": Fraction(2200)})
        by_pointer = {row["pointer"]: row for row in result.receipt["occurrences"]}
        self.assertEqual(by_pointer["row:5/column:3"]["disposition"], "combined_professional_and_facility_rate")
        self.assertEqual(by_pointer["row:7/column:3"]["disposition"], "combined_professional_and_facility_rate")
        self.assertEqual(by_pointer["row:5/column:3"]["literal_scope"],
                         {"setting": "inpatient", "billing_class": "both"})

    def test_wide_missing_amount_requires_an_explicit_observation(self):
        name = "standard_charge|Carrier|Literal"
        columns = [f"{name}|negotiated_dollar", f"{name}|methodology", "setting", "billing_class"]
        rows = [
            {"n": 4, "c": [["10", "MS-DRG"]], "v": ["", "case rate", "inpatient", "facility"]},
            {"n": 5, "c": [["11", "MS-DRG"]], "v": ["", "", "inpatient", "facility"]},
        ]
        with tempfile.TemporaryDirectory() as source:
            folder = Path(source)
            result = read_hospital_schedule(folder, **write_archive(folder, rows, columns=columns))
            self.assertEqual(result.schedule.eligible, {"MS-DRG:10"})
            self.assertEqual(dict(result.schedule.amounts), {})
            self.assertFalse(result.qualifiable)

    def test_json_pointer_preserves_price_occurrence(self):
        observation = {"setting": "both", "billing_class": "facility", "payers_information": [
            {"payer_name": "Carrier", "plan_name": "Literal", "methodology": "per case",
             "standard_charge_dollar": 101}]}
        rows = [{"n": 0, "c": [["10", "MS-DRG"]], "v": json.dumps({"standard_charges": [observation]})}]
        with tempfile.TemporaryDirectory() as source:
            folder = Path(source)
            result = read_hospital_schedule(folder, **write_archive(folder, rows, fmt="json"))
            self.assertEqual(dict(result.schedule.amounts), {"MS-DRG:10": Fraction(101)})
            self.assertEqual(result.receipt["occurrences"][0]["pointer"],
                             "/standard_charge_information/0/standard_charges/0/payers_information/0")


class PayerSourceTest(unittest.TestCase):
    def test_streaming_price_scope_and_exact_documentary_unit(self):
        items = [
            payer_item(10, [payer_price("101.00001")]),
            payer_item(11, [payer_price("200.1", method="negotiated"), payer_price("200.1", method="per diem")]),
            payer_item(12, [payer_price(103, method="negotiated")]),
            payer_item(13, [payer_price(104), payer_price(105)], version=""),
            payer_item(14, [payer_price(None)]),
            payer_item(15, [payer_price(106, billing="professional")]),
            payer_item(16, [payer_price(107, billing_code_modifier=["52"])]),
            payer_item(17, [payer_price(108)], technology="CPT"), payer_item(18, [payer_price(109)], group=2),
        ]
        with tempfile.TemporaryDirectory() as source:
            path = Path(source) / "payer.json.gz"
            archive = gzip.compress(packed(payer_document(items)), mtime=0)
            path.write_bytes(archive)
            digest = sha256(archive).hexdigest()
            document = {"file_sha256": digest, "group_id": 1, "network": "Network", "unit": "case",
                        "source_url": "https://payer.example/units", "source_sha256": "b" * 64,
                        "source_locator": "section 3", "price_pointer": "/in_network/1/negotiated_rates/0/negotiated_prices/0"}
            second = {**PAYER_GROUP, "network": "Second", "network_pointer": "/provider_references/0/network_name/1"}
            result = read_payer_schedules(path, file_url=PAYER_URL, file_sha256=digest,
                                          groups=[PAYER_GROUP, second], unit_evidence=[document], source_date=SOURCE_DATE)
            primary = result["1", "Network"]
            self.assertEqual(primary.schedule.eligible, {"MS-DRG:10", "MS-DRG:11", "MS-DRG:13", "MS-DRG:14"})
            self.assertEqual(dict(primary.schedule.amounts),
                             {"MS-DRG:10": Fraction("101.00001"), "MS-DRG:11": Fraction("200.1")})
            self.assertEqual(dict(result["1", "Second"].schedule.amounts), {"MS-DRG:10": Fraction("101.00001")})
            self.assertIsNone(primary.payer_version)
            self.assertEqual(primary.receipt["source_prices"], {"input": 11, "emitted": 9,
                             "set_aside": {"no_admitted_group": 1, "no_ms_drg": 1}})
            admitted = [row for row in primary.receipt["occurrences"] if "unit_document" in row]
            self.assertEqual(len(admitted), 1)
            self.assertEqual(admitted[0]["pointer"], document["price_pointer"])
            self.assertEqual(admitted[0]["expiration_date"], "2026-12-31")
            self.assertNotIn("101.00001", json.dumps(primary.receipt))
            stale = {**document, "price_pointer": "/in_network/0/negotiated_rates/0/negotiated_prices/0",
                     "network": "Absent"}
            with self.assertRaisesRegex(ValueError, "does not name"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256=digest,
                                     groups=[PAYER_GROUP], unit_evidence=[stale])
            per_diem = {**document, "price_pointer": "/in_network/1/negotiated_rates/0/negotiated_prices/1"}
            with self.assertRaisesRegex(ValueError, "does not bind"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256=digest,
                                     groups=[PAYER_GROUP], unit_evidence=[per_diem])
            with self.assertRaisesRegex(ValueError, "gzip fingerprint"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256="f" * 64, groups=[PAYER_GROUP])
            path.write_bytes(archive[:-8])
            with self.assertRaisesRegex(ValueError, "incomplete"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256=digest, groups=[PAYER_GROUP])

    def test_group_pointer_and_unique_file_local_group_id_are_required(self):
        doc = payer_document([payer_item(10, [payer_price(101)])])
        with tempfile.TemporaryDirectory() as source:
            path = Path(source) / "payer.json.gz"
            data = gzip.compress(packed(doc), mtime=0)
            path.write_bytes(data)
            failed = PAYER_GROUP | {"network_pointer": "/provider_references/0/network_name/1"}
            with self.assertRaisesRegex(ValueError, "provider reference"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256=sha256(data).hexdigest(), groups=[failed])
            duplicate = deepcopy(doc["provider_references"][0])
            doc["provider_references"].append(duplicate)
            data = gzip.compress(packed(doc), mtime=0)
            path.write_bytes(data)
            with self.assertRaisesRegex(ValueError, "provider reference"):
                read_payer_schedules(path, file_url=PAYER_URL, file_sha256=sha256(data).hexdigest(),
                                     groups=[PAYER_GROUP])

    def test_no_case_unit_yields_accounted_but_unqualified_schedule(self):
        items = [payer_item(10, [payer_price(100, method="negotiated")]),
                 payer_item(11, [payer_price(101, method="per diem")])]
        with tempfile.TemporaryDirectory() as source:
            path = Path(source) / "payer.json.gz"
            archive = gzip.compress(packed(payer_document(items)), mtime=0)
            path.write_bytes(archive)
            result = read_payer_schedules(path, file_url=PAYER_URL, file_sha256=sha256(archive).hexdigest(),
                                          groups=[PAYER_GROUP])["1", "Network"]
            self.assertFalse(result.qualifiable)
            self.assertEqual(result.receipt["scoped_occurrences"], {"input": 2, "emitted": 0,
                             "set_aside": {"different_or_undocumented_payment_unit": 2}})
            self.assertIsNone(result.payer_version)


if __name__ == "__main__":
    unittest.main()
