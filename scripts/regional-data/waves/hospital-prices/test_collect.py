import csv
import hashlib
import io
import json
import runpy
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import collect

from collect import csv_charges


class FilingDates(unittest.TestCase):
    prices = Path(collect.__file__).resolve().parent
    waves = prices.parent
    fid = "c01b1e8d0979f48d"
    digest = "336156079a7147beabf29c2ec75af109dc07396d2c81f2ee5fa5d00988343d5a"

    def setUp(self):
        fixes = json.loads((self.prices / "date-corrections.json").read_text())["dates"]
        self.url, = (url for url, fix in fixes.items() if fix["file"] == self.fid)
        self.base = {"record_type": "hospital-price-file", "fields": {"mrf_url": self.url, "sha256": self.digest},
                     "subject_id": "price-file:test", "source_url": self.url}

    def test_fill_only_matching_filing(self):
        fields = self.base["fields"]
        for digest, date in [(None, None), ("0" * 64, None), (self.digest, "2026-04-01")]:
            fields.update(sha256=digest, last_updated_on=date)
            with self.assertRaises(ValueError):
                collect.apply_date_corrections([self.base])
            self.assertEqual(fields["last_updated_on"], date)
        fields.update(sha256=self.digest, last_updated_on=None)
        collect.apply_date_corrections([self.base])
        self.assertEqual(fields["last_updated_on"], "2026-03-31")

    def test_projectors_reject_mismatched_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prices = root / "hospital-prices"
            prices.mkdir()
            shutil.copy(self.prices / "date-corrections.json", prices)
            collect.apply_date_corrections([self.base])
            (prices / "records.jsonl").write_text(json.dumps(self.base))
            (root / "counties.json").write_text(json.dumps({"files": {self.fid: "34021"}}))
            for name in ("d125-reasons.json", "d080-ledger-downloads.json"):
                (root / name).write_text("[]")
            for wave in ("hospital-price-review", "hospital-common-services"):
                script = root / wave / "project.py"
                script.parent.mkdir()
                shutil.copy(self.waves / wave / script.name, script)
                for digest, date in [(None, None), ("0" * 64, None), (self.digest, "2026-04-01"), (self.digest, None)]:
                    with self.subTest(wave=wave, digest=digest, date=date):
                        if wave == "hospital-price-review":
                            file = dict(id=self.fid, mrf_url=self.url, sha256=digest, name="Test",
                                        ccn="313027", publisher="Test", slug="test", status="indexed")
                            review = dict(file=self.fid, date=date, date_source="header", http_last_modified_today=None)
                            (root / "price-files-91.json").write_text(json.dumps([file]))
                            (root / "d143-dates.json").write_text(json.dumps([review]))
                            args = [root]
                        else:
                            code = dict(code="93306", code_system="CPT", source_rows=1, settings={})
                            service = dict(file=self.fid, sha256=digest, file_updated=date, codes=[code])
                            (root / "table.json").write_text(json.dumps({"files": [service]}))
                            args = [root / "table.json", root / "counties.json"]
                        with patch.object(sys, "argv", [str(script), *map(str, args)]), redirect_stdout(io.StringIO()):
                            if digest != self.digest or date:
                                with self.assertRaisesRegex(ValueError, self.fid):
                                    runpy.run_path(str(script), run_name="__main__")
                            elif wave == "hospital-common-services":
                                # The date correction applies to a single filing, but a
                                # single filing cannot replace the issued regional edition.
                                project = runpy.run_path(str(script))["project"]
                                row, = project(json.loads(args[0].read_text()), json.loads(args[1].read_text())["files"])
                                self.assertEqual(row["period_start"], "2026-03-31")
                                self.assertEqual(row["fields"]["edition"]["file_updated"], "2026-03-31")
                                with self.assertRaisesRegex(ValueError, "differs from issued"):
                                    runpy.run_path(str(script), run_name="__main__")
                                self.assertFalse(list(script.parent.glob("records-*.jsonl")))
                            else:
                                runpy.run_path(str(script), run_name="__main__")
                                result, = [p for p in script.parent.glob("records-*.jsonl") if p.stat().st_size]
                                self.assertEqual(json.loads(result.read_text())["period_start"], "2026-03-31")

    def test_published_filing_dates_and_editions(self):
        def records(path):
            with (self.waves / path).open() as stream:
                yield from map(json.loads, stream)

        inventory = {}
        for row in records("hospital-prices/records.jsonl"):
            if row["record_type"] == "hospital-price-file":
                f = row["fields"]
                fid = hashlib.sha256(f["mrf_url"].encode()).hexdigest()[:16]
                inventory[fid] = f
                self.assertEqual((row["period_start"], row["period_end"]), (f.get("last_updated_on"),) * 2, fid)
        fixes = json.loads((self.prices / "date-corrections.json").read_text())["dates"]
        for url, fix in fixes.items():
            base = inventory[fix["file"]]
            self.assertEqual((base["mrf_url"], base["sha256"], base["last_updated_on"]),
                             (url, fix["sha256"], fix["last_updated_on"]))
            if fix["sha256"] is None:
                self.assertEqual(base["full_price_status"], "lookup_only")
        self.assertEqual(inventory[self.fid]["last_updated_on"], "2026-03-31")
        self.assertEqual(inventory[self.fid]["sha256"], self.digest)
        self.assertEqual(inventory["8b96c29266a523e6"]["last_updated_on"], "2026-11")
        reviewed = []
        for row in records("hospital-price-review/records-price-file-review-2026-12.jsonl"):
            f = row["fields"]
            fid = f["file_id"]
            reviewed.append(fid)
            date = inventory[fid].get("last_updated_on")
            self.assertEqual((row["period_start"], row["period_end"], f["file_date"]), (date,) * 3, fid)
            if fid in ("f17bf6fb8fc255d2", "f34b08aa5869bdde"):
                self.assertIsNone(date)
                self.assertEqual(row["status"], "unavailable")
                self.assertIn("unverified", f["file_date_source"])
        self.assertCountEqual(reviewed, inventory.keys())
        services = set()
        for row in records("hospital-common-services/records-common-service-rates-2026-12.jsonl"):
            f = row["fields"]
            fid = f["file_id"]
            services.add(fid)
            edition = f["edition"]
            self.assertEqual(edition["sha256"], inventory[fid]["sha256"], fid)
            self.assertEqual((row["period_start"], row["period_end"], edition["file_updated"]),
                             (inventory[fid].get("last_updated_on"),) * 3, fid)
        self.assertIn(self.fid, services)
        indexed = {k for k, f in inventory.items() if f["full_price_status"] == "indexed"}
        for folder in ("drugs", "expansion"):
            path = self.waves.parent / "code-meanings" / folder / "price-files.json"
            listing = json.loads(path.read_text())["files"]
            self.assertCountEqual([f["id"] for f in listing], indexed)
            for f in listing:
                base = inventory[f["id"]]
                self.assertEqual((f["sha256"], f["updated"]), (base["sha256"], base["last_updated_on"]), f["id"])


class SourceHeaderTests(unittest.TestCase):
    def test_missing_plan_and_ambiguous_plan_boundaries(self):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerows([
            ["hospital_name", "last_updated_on"],
            ["Test Hospital", "2026-09-15"],
            ["description", "code|1", "code|1|type", "setting",
             "standard_charge|Tricare|negotiated_dollar", "standard_charge|Tricare|methodology",
             "standard_charge|Cigna|Commercial|Non|PPO|negotiated_dollar",
             "standard_charge |Cigna|Commercial|Non|PPO|negotiated_percentage",
             "standard_charge|Other payer|Plan 1|negotiated_dollar"],
            ["Service", "70450", "CPT", "outpatient", "97.9104", "Fee Schedule", "205.46", "41", "0"],
        ])
        stream.seek(0)
        _, entries = csv_charges(stream)
        _, _, pointer, _, _, plans = next(entries)
        self.assertEqual(pointer, "r4")
        self.assertEqual([(payer, plan) for payer, plan, terms in plans],
                         [("Tricare", None), (None, None), ("Other payer", "Plan 1")])
        self.assertEqual(plans[0][2]["negotiated_dollar"], "97.9104")
        self.assertEqual(plans[1][2], {"negotiated_dollar": "205.46", "negotiated_percentage": "41",
                                      "source_payer_plan_label": "Cigna|Commercial|Non|PPO"})
        self.assertEqual(plans[2][2]["negotiated_dollar"], "0")


if __name__ == "__main__":
    unittest.main()
