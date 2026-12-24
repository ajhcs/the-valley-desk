"""The reviewed returns keep their amounts after later returns were merged into the same files."""
import hashlib
import json
import unittest

import irs_990
import irs_990_history as history
from regional_commons import COUNTIES

SOURCE = irs_990.SOURCE_DIR


def load(name):
    return json.loads((SOURCE / name).read_text())


class MergedReturns(unittest.TestCase):
    def test_amounts_of_the_first_review_are_unchanged(self):
        digest, amounts = load('reviewed-amounts-digest.json'), dict(load('amounts.json'))
        self.assertEqual(len(digest), 361)
        for oid, expected in digest.items():
            actual = hashlib.sha256(json.dumps(amounts[oid], sort_keys=True, separators=(',', ':')).encode()).hexdigest()
            self.assertEqual(actual, expected, oid)

    def test_one_set_of_files_with_roles(self):
        self.assertFalse([p.name for p in SOURCE.glob('*-added.json')])
        roster, filings = load('roster.json'), load('filings.json')
        self.assertEqual((len(roster), len(filings), len(load('amounts.json'))), (58, 845, 845))
        roles = {s['ein']: s['role'] for s in roster}
        self.assertEqual(set(roles.values()), set(history.ROLES))
        self.assertTrue(all(f['ein'] in roles for f in filings))
        self.assertEqual(roles['231352685'], 'university')
        self.assertTrue(next(s for s in roster if s['ein'] == '351443425')['files_outside_region'])

    def test_blank_lines_are_null_with_marks_and_never_zero(self):
        rows = list(history.rows_from_history(SOURCE, COUNTIES))
        blank = [r for r in rows if 'not reported' in r['marks'] or 'nothing reported' in r['marks']]
        self.assertTrue(blank)
        self.assertTrue(all(r['value'] is None for r in blank))
        self.assertTrue(any(r['marks'].startswith('short year, 6 months') for r in rows))
        self.assertTrue(any('replaced by a later return' in r['marks'] for r in rows))
        # Only filers that mail from outside the nine counties keep an empty county; their hospital counties are separate.
        self.assertEqual({r['ein'] for r in rows if not r['county_fips']}, {'208065139', '231352203', '231352213', '232384282'})


if __name__ == '__main__':
    unittest.main()
