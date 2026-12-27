"""The December edition must survive changes to the plan classifier."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from commons_wave_data import WAVES


class CommonServiceEdition(unittest.TestCase):
    def test_only_issued_records_can_rebuild_december(self):
        folder = WAVES / "hospital-common-services"
        spec = importlib.util.spec_from_file_location("project_services", folder / "project.py")
        project = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(project)

        name = f"records-{project.SOURCE}.jsonl"
        issued = (folder / name).read_bytes()
        # Recover the public projection inputs without a private filing archive.
        files, counties = {}, {}
        for line in issued.splitlines():
            record = json.loads(line)
            fields = record["fields"]
            key = fields["file_id"]
            counties[key] = record["county_fips"]
            item = files.setdefault(key, {"file": key, "codes": [], **fields["edition"]})
            item["codes"].append({k: fields[k] for k in ("code", "code_system", "source_rows", "settings")})

        # The archived service table predated the March filing date correction.
        # Rebuilding from its original blank must retain the corrected edition.
        corrected = files["c01b1e8d0979f48d"]
        self.assertEqual(corrected["file_updated"], "2026-03-31")
        corrected["file_updated"] = None
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            table, coverage, output = work / "table.json", work / "counties.json", work / name
            table.write_text(json.dumps({"files": list(files.values())}))
            coverage.write_text(json.dumps({"files": counties}))
            with patch.object(project, "HERE", work), patch.object(sys, "argv", ["project.py", str(table), str(coverage)]):
                project.main()
                self.assertEqual(output.read_bytes(), issued)
                item = next(iter(files.values()))
                # Neither a changed aggregate under the same filing hash nor a
                # withdrawn county may truncate or replace the prior release.
                item["codes"][0]["source_rows"] += 1
                table.write_text(json.dumps({"files": list(files.values())}))
                with self.assertRaisesRegex(ValueError, "differs from issued"):
                    project.main()
                self.assertEqual(output.read_bytes(), issued)
                item["codes"][0]["source_rows"] -= 1
                table.write_text(json.dumps({"files": list(files.values())}))
                counties[item["file"]] = None
                coverage.write_text(json.dumps({"files": counties}))
                with self.assertRaisesRegex(ValueError, "differs from issued"):
                    project.main()
                self.assertEqual(output.read_bytes(), issued)


if __name__ == "__main__":
    unittest.main()
