import collections
import importlib.util
import json
import unittest
from pathlib import Path

WAVE = Path(__file__).resolve().parents[1] / 'scripts/regional-data/waves/hospital-workforce'
spec = importlib.util.spec_from_file_location('mark_reports', WAVE / 'mark_reports.py')
marks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(marks)


class InjuryReportMarks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = [json.loads(line) for line in (WAVE / 'records.jsonl').read_text().splitlines()]

    def test_marks_are_what_the_rules_give(self):
        again = json.loads(json.dumps(self.rows))
        unusable, repeats = marks.mark(again)
        self.assertEqual((unusable, repeats), (26, 12))
        self.assertEqual(again, self.rows)

    def test_filed_values_stay_visible(self):
        by = {(r['fields']['establishment_id'], r['period_start'][:4]): r['fields'] for r in self.rows}
        cooper = by[('1452094', '2025')]
        self.assertEqual(cooper['annual_average_employees'], 115888)
        self.assertFalse(cooper['usable_for_rates'])
        self.assertIn('Not usable for rates', cooper['rate_note'])
        self.assertEqual(by[('661095', '2024')]['total_hours_worked'], 622110)
        self.assertFalse(by[('661095', '2024')]['usable_for_rates'])

    def test_repeats_keep_the_longer_history(self):
        by = {(r['fields']['establishment_id'], r['period_start'][:4]): r['fields'] for r in self.rows}
        for number, year, kept in [('1560562', '2025', '268130'), ('76920', '2021', '76837'),
                                   ('1184212', '2023', '135342'), ('1466654', '2025', None)]:
            fields = by[(number, year)]
            if kept:
                self.assertFalse(fields['counts_in_totals'])
                self.assertEqual(fields['repeat_of_establishment_id'], kept)
        self.assertTrue(by[('268130', '2025')]['counts_in_totals'])

    def test_no_total_uses_a_marked_report(self):
        total = collections.Counter()
        for r in self.rows:
            f = r['fields']
            if f['usable_for_rates'] and f['counts_in_totals']:
                total[r['period_start'][:4]] += f['annual_average_employees']
        self.assertEqual(total['2024'], 124657)
        self.assertEqual(total['2025'], 138402)
        usable_only = sum(r['fields']['annual_average_employees'] for r in self.rows
                          if r['period_start'][:4] == '2025' and r['fields']['usable_for_rates'])
        self.assertEqual(usable_only, 163047)

    def test_edition_and_records_agree_after_review(self):
        table = json.loads((WAVE.parents[3] / 'graphics/workplace-injuries/edition.json').read_text())['tables']['reports']
        edition = {row[0]: dict(zip(table['columns'], row)) for row in table['rows']}
        self.assertEqual(len(edition), len(self.rows))
        changed = {}
        for row in self.rows:
            f = row['fields']
            item = edition[row['source_record_id']]
            screen = bool(item['staff'] and item['hours'] and 200 <= item['hours'] / item['staff'] <= 4000)
            # The dated table preserves the original screen. Its reader and CSV
            # apply the two reviewed exceptions, as do the current records.
            self.assertEqual(item['usable'], screen)
            self.assertEqual(item['counted'], f['counts_in_totals'])
            if screen != f['usable_for_rates']:
                self.assertEqual(f['passes_hours_screen'], screen)
                self.assertEqual(f['rate_review_date'], '2026-12-26')
                self.assertEqual(str(item['year']) in f['site_years_reported'], f['usable_for_rates'])
                self.assertTrue(f['rate_note'])
                changed[item['id']] = (f['usable_for_rates'], item['staff'], item['hours'])
            else:
                self.assertNotIn('rate_review_date', f)
                self.assertNotIn('passes_hours_screen', f)
        self.assertEqual(changed, {'2630805': (True, 5902, 28883994), '3019252': (False, 15125, 27884385)})

    def test_changed_filings_cannot_inherit_a_review(self):
        for summary in ('2489213', '2630805', '2701819', '3019252'):
            rows = json.loads(json.dumps(self.rows))
            next(r for r in rows if r['source_record_id'] == summary)['fields']['total_hours_worked'] += 1
            with self.assertRaisesRegex(ValueError, 'changed filing'):
                marks.mark(rows)

    def test_every_number_has_a_hospital_or_a_reason(self):
        for r in self.rows:
            f = r['fields']
            self.assertTrue(f['hospital_ccn'] or f['hospital_link_note'])
            self.assertIn(f['hospital_link_kind'], {'hospital', 'department', 'whole company', 'none'})


if __name__ == '__main__':
    unittest.main()
