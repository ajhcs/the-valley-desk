import csv
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest

import archive
import public_archive


class PublicPriceFieldTests(unittest.TestCase):
    def test_all_prices_qualifiers_and_uncoded_rows_match_publisher(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "hospital.csv"
            buf = io.StringIO(newline="")
            csv.writer(buf).writerows([
                ["hospital_name","last_updated_on","attester_name"],
                ["Test hospital","2026-01-01","Excluded Person"],
                ["description","code|1","code|1|type","code|2","code|2|type","setting","payer_name","plan_name",
                 "standard_charge|gross","standard_charge|negotiated_dollar","standard_charge|negotiated_algorithm",
                 "additional_generic_notes","standard_charge|methodology","median_amount"],
                ["Excluded description","001","Internal","991","HCPCS","both","Payer","Plan",
                 "100.00000","41.1234567890123456789","1.05 * schedule","Excluded note","case rate","18.75"],
                ["Second excluded descriptor","","","","","inpatient","Payer","Plan","0","1e-09","","","fee schedule","0.9"],
            ])
            raw.write_text(buf.getvalue())
            source = {"sha256":archive.sha_file(raw)}
            private = root / "native"
            archive.build_rows(source,raw,private/archive.PREFIX/"files"/source["sha256"])
            summary = public_archive.project(source,private,root/"public","test")
            folder = root/"public"/archive.PREFIX/"files"/source["sha256"]
            meta = archive.read_gz(folder/"meta.json.gz")
            rows = archive.read_gz(folder/"rows/000000.json.gz")["rows"]
            self.assertEqual((summary["numeric_charge_rows"],summary["uncoded_count"]),(2,1))
            self.assertEqual(meta["metadata"]["columns"],["hospital_name","last_updated_on"])
            self.assertNotIn("Excluded",json.dumps([meta,rows]))
            self.assertNotIn("excluded",json.dumps(rows))
            self.assertEqual(rows[0]["c"],[["001","Internal"],["991","HCPCS"]])
            self.assertEqual(rows[1]["c"],[])
            source_rows=list(csv.reader(io.StringIO(buf.getvalue())))[3:]
            indices=[1,2,3,4,5,6,7,8,9,10,12,13]
            self.assertEqual([r["v"] for r in rows],[[r[i] for i in indices] for r in source_rows])
            # Deliberately corrupt a fractional digit and exercise the post-serialization proof.
            rows[0]["v"][8]="41.1234567890123456788"
            archive.gz_json(folder/"rows/000000.json.gz",{"rows":rows})
            with self.assertRaisesRegex(ValueError,"Price fields changed"):
                public_archive.verify_prices(folder,summary["price_fields_sha256"],summary)

    def test_json_precision_and_remarks(self):
        obj=public_archive.strings('{"description":"Unlicensed prose","code_information":[],"standard_charges":[{"setting":"outpatient","gross_charge":41.000000000000000054,"payers_information":[{"standard_charge_dollar":1.4000e-8,"standard_charge_algorithm":"104% of fee schedule","additional_payer_notes":"excluded"}]}]}')
        out=public_archive.permitted_row(obj)
        self.assertNotIn("description",out)
        rate=out["standard_charges"][0]
        self.assertEqual(rate["gross_charge"],"41.000000000000000054")
        self.assertEqual(rate["payers_information"],[{"standard_charge_dollar":"1.4000e-8","standard_charge_algorithm":"104% of fee schedule"}])


if __name__=="__main__":
    unittest.main()
