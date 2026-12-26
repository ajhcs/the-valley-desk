"""The healthcare finance track must select and place cost reports exactly as the Commons does.

The CMS editions this track must carry come from its cleared source catalog (`sources.json`), not from
the records under test, so a missing edition fails. Each (release year, CMS report number) is checked
for uniqueness before any dictionary is built. Every record is rebuilt from the kept CMS source lines
(hospital-utilization/cost-report-rows.json), so a changed amount, blank or county fails without the CMS
files. With TVD_CMS_COST_REPORTS set to a folder holding the retained CostReport_YYYY_Final.csv files,
every record is also rebuilt from the hash-checked files themselves (and test_cost_report_rows.py there
proves the kept lines are the files' own).
"""

from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parent
UTILIZATION = ROOT.parent / "hospital-utilization" / "records.jsonl"
RELEASES = ROOT.parent / "hospital-utilization" / "releases.json"
CMS = re.compile(r"cms-hospital-cost-report-(\d{4})")


def lines(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def catalog_editions():
    """Release years of the CMS cost-report editions in this track's cleared source catalog."""
    return {int(m[1]) for s in json.loads((ROOT / "sources.json").read_text()) if (m := CMS.fullmatch(s["source_id"]))}


def unique(rows, key, what):
    keys = Counter(key(r) for r in rows)
    repeated = sorted(k for k, n in keys.items() if n > 1)
    if repeated:
        raise AssertionError(f"{what} repeats {repeated[:5]}")
    return {key(r): r for r in rows}


def amounts(record):
    return [v["value"] for v in record["fields"].values() if isinstance(v, dict) and "value" in v]


class CostReportAgreement(unittest.TestCase):
    def setUp(self):
        self.editions = catalog_editions()
        rows = [r for r in lines(ROOT / "records.jsonl") if r["record_type"] == "hospital-provider-cost-report"]
        self.finance = unique(rows, lambda r: (r["fields"]["release_year"], r["source_record_id"]), "finance (year, CMS report)")
        commons = [r for r in lines(UTILIZATION) if r["source_id"].startswith("cms-hospital-utilization-")
                   and r["fields"]["release_year"] in self.editions]
        self.commons = unique(commons, lambda r: (r["fields"]["release_year"], r["source_record_id"]), "utilization (year, CMS report)")

    def test_every_catalog_edition_is_present_and_nothing_else(self):
        self.assertTrue(self.editions)
        self.assertEqual({year for year, _ in self.finance}, self.editions)
        self.assertEqual({year for year, _ in self.commons}, self.editions)
        for year in self.editions:
            self.assertTrue(all(r["source_id"] == f"cms-hospital-cost-report-{year}" for (y, _), r in self.finance.items() if y == year))

    def test_same_reports_providers_periods_and_counties_as_the_commons(self):
        place = lambda r: (r["subject_id"], r["period_start"], r["period_end"], r["county_fips"])
        self.assertEqual({key: place(r) for key, r in self.finance.items()}, {key: place(r) for key, r in self.commons.items()})

    def test_reading_is_outside_and_cooper_is_in_camden(self):
        ccns = {r["fields"]["cms_certification_number"]: r["county_fips"] for r in self.finance.values()}
        self.assertNotIn("390044", ccns)
        self.assertEqual(ccns["310014"], "34007")

    def test_one_record_per_report(self):
        rows = lines(ROOT / "records.jsonl")
        unique(rows, lambda r: r["id"], "record ID")
        for (year, report), r in self.finance.items():
            self.assertEqual(r["id"], f"healthcare-finance:cms-{year}:{report}")

    def test_status_says_whether_any_amount_was_reported(self):
        # Zero and negative amounts are values; a filing with six blanks is a record with no reportable value.
        for key, r in self.finance.items():
            values = amounts(r)
            self.assertEqual(len(values), 6, key)
            self.assertTrue(all(v is None or (isinstance(v, (int, float)) and not isinstance(v, bool)) for v in values), key)
            self.assertEqual(r["status"], "reported" if any(v is not None for v in values) else "unavailable", key)

    def test_every_record_rebuilds_from_the_kept_source_lines(self):
        import project
        for year in sorted(self.editions):
            rebuilt = unique(project.cms_records(str(year), project.kept_cost_report_rows(str(year))),
                             lambda r: r["source_record_id"], f"{year} rebuilt report")
            ours = {report: r for (y, report), r in self.finance.items() if y == year}
            self.assertEqual(ours, rebuilt)

    def test_altered_or_wrong_year_extract_cannot_replace_the_reviewed_file(self):
        import project
        pins = json.loads(RELEASES.read_text())
        for year in sorted(self.editions):
            with self.subTest(year=year):
                _, config = project.commons_cost_report(year)
                self.assertEqual(config["sha256"], pins[str(year)]["sha256"])
                kept = project.kept_cost_report_rows(str(year))
                other = project.kept_cost_report_rows("2023" if year == 2022 else "2022")
                for body in (kept[:-1], other):
                    with self.assertRaisesRegex(ValueError, "reviewed CSV digest changed"):
                        project.cms_records(str(year), body)
                _, original = project.commons_cost_report(year)
                self.assertEqual(original, config)

    @unittest.skipUnless(os.environ.get("TVD_CMS_COST_REPORTS"), "set TVD_CMS_COST_REPORTS to the retained CMS files")
    def test_every_amount_matches_the_pinned_source_rows(self):
        import project
        folder = Path(os.environ["TVD_CMS_COST_REPORTS"])
        pins = json.loads(RELEASES.read_text())
        for year in sorted(self.editions):
            path = folder / f"CostReport_{year}_Final.csv"
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), pins[str(year)]["sha256"])
            rebuilt = unique(project.cms_records(str(year), path), lambda r: r["source_record_id"], f"{year} rebuilt report")
            ours = {report: r for (y, report), r in self.finance.items() if y == year}
            self.assertEqual(ours, rebuilt)


if __name__ == "__main__":
    unittest.main()
