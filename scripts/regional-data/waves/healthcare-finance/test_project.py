"""The healthcare finance track must select and place cost reports exactly as the Commons does."""

import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parent
UTILIZATION = ROOT.parent / "hospital-utilization" / "records.jsonl"


def lines(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


class CostReportAgreement(unittest.TestCase):
    def setUp(self):
        self.finance = {(r["fields"]["release_year"], r["source_record_id"]): r for r in lines(ROOT / "records.jsonl")
                        if r["record_type"] == "hospital-provider-cost-report"}
        years = {year for year, _ in self.finance}
        self.commons = {(r["fields"]["release_year"], r["source_record_id"]): r["county_fips"] for r in lines(UTILIZATION)
                        if r["source_id"].startswith("cms-hospital-utilization-") and r["fields"]["release_year"] in years}

    def test_same_reports_and_counties_as_the_commons(self):
        self.assertEqual({key: r["county_fips"] for key, r in self.finance.items()}, self.commons)

    def test_reading_is_outside_and_cooper_is_in_camden(self):
        ccns = {r["fields"]["cms_certification_number"]: r["county_fips"] for r in self.finance.values()}
        self.assertNotIn("390044", ccns)
        self.assertEqual(ccns["310014"], "34007")

    def test_one_record_per_report(self):
        ids = [r["id"] for r in lines(ROOT / "records.jsonl")]
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
