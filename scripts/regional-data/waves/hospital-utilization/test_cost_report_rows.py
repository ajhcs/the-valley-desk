"""The kept CMS cost-report lines reproduce every CMS-derived utilization record.

Expectations come from the pinned releases (releases.json) and the Commons county rule, not from the
records under test. Without the CMS files, each kept line must match its recorded hash and the
utilization and 2024 location-supplement records must rebuild from the kept lines exactly. With
TVD_CMS_COST_REPORTS set to a folder holding the retained CostReport_YYYY_Final.csv files, the kept
lines must be exactly the lines the selection keeps from each hash-pinned file, and the records must
rebuild from the whole files as well.
"""

from collections import Counter
import json
import os
from pathlib import Path
import unittest

import cost_report_rows

HERE = Path(__file__).resolve().parent
DERIVED = ('cms-hospital-utilization-', 'cms-hospital-finance-location-supplement-')


def dumped(rows):
    """Records as written to records.jsonl, keyed by ID after a uniqueness check."""
    ids = Counter(r['id'] for r in rows)
    repeated = sorted(i for i, n in ids.items() if n > 1)
    if repeated:
        raise AssertionError(f'repeated record IDs {repeated[:5]}')
    return {r['id']: json.dumps(r, ensure_ascii=False, sort_keys=True) for r in rows}


class KeptCostReportLines(unittest.TestCase):
    def setUp(self):
        self.data = cost_report_rows.load()
        self.pins = cost_report_rows.releases()
        with (HERE / 'records.jsonl').open(encoding='utf-8') as stream:
            self.records = [json.loads(line) for line in stream if line.strip()]

    def test_every_pinned_release_is_kept_once_per_report(self):
        self.assertEqual(set(self.data['releases']), set(self.pins))
        for year, release in self.data['releases'].items():
            reports = Counter(row['rpt_rec_num'] for row in release['rows'])
            self.assertEqual([r for r, n in reports.items() if n > 1], [], year)
            self.assertTrue(all(1 < row['line'] <= release['lines_in_file'] for row in release['rows']), year)

    def test_utilization_records_rebuild_from_the_kept_lines(self):
        rebuilt = [r for year in sorted(self.pins) for r in cost_report_rows.utilization_records(
            year, cost_report_rows.body(year, self.data).decode('utf-8-sig'), self.pins[year]['url'])]
        ours = [r for r in self.records if r['source_id'].startswith(DERIVED)]
        self.assertEqual(dumped(ours), dumped(rebuilt))
        self.assertEqual({r['fields']['release_year'] for r in ours if r['source_id'].startswith(DERIVED[0])},
                         {int(year) for year in self.pins})

    def test_a_kept_line_that_differs_from_its_hash_is_refused(self):
        release = self.data['releases'][sorted(self.pins)[0]]
        row = release['rows'][0]
        original = row['text']
        row['text'] = original.replace(',', ',0', 1)
        try:
            with self.assertRaises(ValueError):
                cost_report_rows.check(self.data)
        finally:
            row['text'] = original

    @unittest.skipUnless(os.environ.get('TVD_CMS_COST_REPORTS'), 'set TVD_CMS_COST_REPORTS to the retained CMS files')
    def test_kept_lines_are_the_pinned_files_own(self):
        folder = Path(os.environ['TVD_CMS_COST_REPORTS'])
        rebuilt = []
        for year in sorted(self.pins):
            raw = cost_report_rows.raw_file(folder, year).read_bytes()
            # extract() refuses a file whose sha256 differs from releases.json.
            self.assertEqual(cost_report_rows.extract(year, raw), self.data['releases'][year], year)
            rebuilt += cost_report_rows.utilization_records(year, raw.decode('utf-8-sig'), self.pins[year]['url'])
        self.assertEqual(dumped([r for r in self.records if r['source_id'].startswith(DERIVED)]), dumped(rebuilt))


if __name__ == '__main__':
    unittest.main()
