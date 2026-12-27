"""Opt-in integration tests with the locked Rust filter, Polars and base R."""
from collections import defaultdict
from functools import partial
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import common_services as services  # noqa: E402
from native import service_audit as audit  # noqa: E402


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False).replace('"470"', r'"\u003470"')
    path.write_bytes(gzip.compress(raw.encode()))


class ServiceAuditTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.binary = audit.build_filter()

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.entry = dict(id="one", sha256="a" * 64, name="example", publisher="hospital", updated="2026-01-01")
        self.folder = self.root / "hospital-prices/v1/files" / self.entry["sha256"]
        self.job = (self.entry, self.folder)
        rows = []
        buckets = defaultdict(dict)
        for i, (code, system, amount) in enumerate([
            (470, "DRG", "10.00"), ("470", "MS DRG", "10.01"), ("00470", "MS-DRG", "0"),
            ("　71250　", "CPT", "10.015"), ("71250", "OTHER", "77"), ("88888", "CPT", "5")
        ]):
            rows.append(dict(n=i, c=[[code, system]],
                             v=["inpatient", amount, "0.125", "Example", "Medicare", "1.014"]))
            text = str(code).strip()
            bucket = hashlib.sha256(text.encode()).hexdigest()[:2]
            buckets[bucket].setdefault(text, dict(count=0, shards=[[0, 0]]))["count"] += 1
        self.shard = self.folder / "rows/000000.json.gz"
        write(self.shard, {"rows": rows})
        for bucket, codes in buckets.items():
            write(self.folder / "codes" / (bucket + ".json.gz"), {"codes": codes})
        self.meta = dict(sha256=self.entry["sha256"], format="csv", projection="hospital-price-fields-v1",
                         columns=["setting", "standard_charge|gross", "standard_charge|discounted_cash",
                                  "payer_name", "plan_name", "standard_charge|negotiated_dollar"],
                         index_buckets=list(buckets), shard_count=1, row_count=len(rows))
        write(self.folder / "meta.json.gz", self.meta)

    def test_reviewed_manifest_requires_unique_ids_and_explicit_dispositions(self):
        services.verify_manifest([self.entry, {"id": "absent", "sha256": None}])
        for entries in ([], {}, [self.entry, self.entry], [{"id": "unpinned"}], [{}],
                        [self.entry | {"id": " "}], [self.entry | {"id": 1}],
                        [self.entry | {"sha256": ""}], [self.entry | {"sha256": "../elsewhere"}]):
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                services.verify_manifest(entries)

    def test_cli_matches_python_and_preserves_existing_output(self):
        manifest, out = self.root / "files.json", self.root / "out.json"
        manifest.write_text(json.dumps([self.entry, dict(id="absent", name="omitted", sha256=None)]))
        command = [sys.executable, "-B", str(HERE / "common_services.py"), str(out),
                   "--archive", str(self.root), "--files", str(manifest), "--jobs", "1", "--engine", "native-audit"]
        # Even a successful process with no check receipt must keep the output unpublished.
        result = subprocess.run(command, capture_output=True, env=dict(os.environ, RSCRIPT="/bin/true"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"R did not confirm", result.stderr)
        self.assertFalse(out.exists())
        subprocess.run(command, check=True, stdout=subprocess.PIPE)
        data = json.loads(out.read_bytes())
        self.assertEqual(data["files"], [services.scan(self.job)])
        self.assertEqual(data["files_without_archived_original"][0]["file"], "absent")
        drg, cpt = [row["settings"]["inpatient"] for row in data["files"][0]["codes"]]
        self.assertEqual((drg["gross"]["n"], drg["gross"]["median"]), (2, "10.00"))
        self.assertEqual(drg["negotiated"]["medicare"]["n"], 3)
        self.assertEqual(cpt["gross"]["median"], "10.02")
        self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
        self.assertEqual(data, json.loads(out.read_bytes()))

    def test_json_multiple_charges_and_duplicate_code(self):
        write(self.folder / "meta.json.gz", self.meta | {"format": "json", "row_count": 2})
        charges = [{"setting": "both", "gross_charge": n} for n in ("$1,001.05", 1001.06, "nan", "0")]
        data = {"standard_charges": charges}
        write(self.shard, {"rows": [
            {"n": 0, "c": [["470", "DRG"], ["470", "DRG"]], "v": data},
            {"n": 1, "c": [[470, "DRG"], ["00470", "MS-DRG"], [71250, "CPT"], ["71250", "CPT"]], "v": data}
        ]})
        # Each code counts once per row in the index, even when a service occurs twice.
        path = self.folder / "codes" / (hashlib.sha256(b"71250").hexdigest()[:2] + ".json.gz")
        codes = services.read(path)
        codes["codes"]["71250"]["count"] = 1
        write(path, codes)
        checked = audit.audited_files([services.scan(self.job, executable=self.binary)])
        self.assertEqual(checked, [services.scan(self.job)])
        self.assertEqual(checked[0]["codes"][0]["settings"]["both"]["gross"]["median"], "1001.06")

    def test_bad_archive_and_incomplete_index(self):
        with self.assertRaisesRegex(ValueError, "metadata"):
            services.scan((self.entry | {"sha256": "b" * 64}, self.folder), executable=self.binary)
        self.shard.write_bytes(self.shard.read_bytes()[:-5])
        with self.assertRaises(EOFError):
            services.scan(self.job, executable=self.binary)
        (self.folder / "codes" / (hashlib.sha256(b"470").hexdigest()[:2] + ".json.gz")).unlink()
        with self.assertRaisesRegex(ValueError, "code index"):
            services.scan(self.job, executable=self.binary)

    def test_filter_failure_and_corrupt_receipts(self):
        def run(binary):
            return list(audit.candidate_rows(binary, [self.shard], {"470"}, {"470": 3}))

        with self.assertRaises(subprocess.CalledProcessError):
            run("/bin/false")
        with self.assertRaisesRegex(ValueError, "archive code counts"):
            run(self.binary)
        end = len(gzip.decompress(self.shard.read_bytes()))
        for result in ([], [[end - 1, 6, 0, []]], [[end, 6, 1, []]], [[end, 1, 2, [{}, {}]]],
                       [[end, 5001, 0, []]], [[end, 0, 0, []]]):
            with patch.object(audit.subprocess, "run") as call, self.assertRaisesRegex(ValueError, "receipt"):
                call.return_value.stdout = json.dumps(result)
                run(self.binary)

    def test_both_checkers_reject_one_cent_error(self):
        for skip_polars in (False, True):
            file, cells = services.scan(self.job, executable=self.binary)
            file["codes"][0]["settings"]["inpatient"]["gross"]["median"] = "10.01"
            if skip_polars:
                capture = partial(subprocess.run, stderr=subprocess.PIPE)
                with patch.object(audit, "verify_polars"), patch.object(audit.subprocess, "run", capture):
                    with self.assertRaises(subprocess.CalledProcessError) as error:
                        audit.audited_files([(file, cells)])
                self.assertIn("check_cents", error.exception.stderr)
            else:
                with self.assertRaisesRegex(ValueError, "Polars"):
                    audit.audited_files([(file, cells)])

    def test_empty_table(self):
        self.assertEqual(audit.audited_files([]), [])


if __name__ == "__main__":
    unittest.main()
