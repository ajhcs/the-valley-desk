import csv
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

import archive


class CompleteDisclosures(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.root = Path(self.dir.name)

    def build(self, raw, ext="csv", encoding=None):
        path = self.root / ("source." + ext)
        path.write_bytes(raw)
        source = {"sha256": hashlib.sha256(raw).hexdigest()}
        if encoding:
            source["encoding"] = encoding
        folder = self.root / "verified"
        archive.build_rows(source, path, folder)
        summary = archive.verify(folder, source["sha256"])
        rows = []
        for part in sorted((folder / "rows").iterdir()):
            rows.extend(archive.read_gz(part)["rows"])
        return folder, summary, rows

    def test_secondary_codes_duplicate_same_item_and_uncoded_rows(self):
        text = io.StringIO(newline="")
        writer = csv.writer(text)
        writer.writerows([
            ["hospital_name", "last_updated_on"], ["Example", "2025-01-01"],
            ["description", "code|1", "code|1|type", "code|2", "code|2|type", "setting", "standard_charge|gross"],
            ["multiline\ntext", "001", "Internal", "001", "CPT", "both", "0007.0100"],
            ["second", "p", "R", "001", "E", "inpatient", "5e-3"],
            ["uncoded", "", "", "", "", "", ""], [],
        ])
        wrapped = io.BytesIO()
        with zipfile.ZipFile(wrapped, "w") as z:
            z.writestr("source.csv", text.getvalue().encode())
        folder, summary, rows = self.build(wrapped.getvalue(), "zip")
        self.assertEqual([r["n"] for r in rows], [4, 5, 6, 7])
        self.assertEqual(rows[0]["v"][0], "multiline\ntext")
        self.assertEqual(rows[0]["v"][-1], "0007.0100")
        self.assertEqual(summary["numeric_charge_rows"], 2)
        self.assertEqual(summary["uncoded_count"], 2)
        code = archive.read_gz(folder / "codes" / (archive.hex_digest(b"001")[:2] + ".json.gz"))
        self.assertEqual(code["codes"]["001"]["count"], 2)

    def test_json_decimal_and_metadata_after_items(self):
        template = ('{"hospital_name":"Example","standard_charge_information":[{"code_information":'
                    '[{"type":"HCPCS","code":"001"}],"standard_charges":[{"gross_charge":12.00010,'
                    '"payers_information":[{"plan_name":"commas, {} and quotes \\"","standard_charge_dollar":1e-7}]}]},'
                    '{"custom_field":true}],"post":{"number":8.700e1}}')
        folder, summary, rows = self.build(template.encode(), "json")
        self.assertEqual([r["n"] for r in rows], [0, 1])
        self.assertEqual(summary["numeric_charge_rows"], 1)
        self.assertEqual(summary["uncoded_count"], 1)
        self.assertIn("12.00010", rows[0]["v"])
        self.assertIn("1e-7", rows[0]["v"])
        self.assertIn("8.700e1", archive.read_gz(folder / "meta.json.gz")["metadata"])

    def test_source_row_spanning_read_boundary(self):
        blob = '{"standard_charge_information":[{"x":"' + "a" * 600_000 + '","n":12.00000}]}'
        _, _, rows = self.build(blob.encode(), "json")
        self.assertEqual(len(rows), 1)
        self.assertIn("12.00000", rows[0]["v"])


if __name__ == "__main__":
    unittest.main()
