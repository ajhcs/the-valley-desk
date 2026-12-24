from copy import deepcopy
import unittest

from institutions import load_reference, validate


class InstitutionReferenceTest(unittest.TestCase):
    def test_shipped_reference(self):
        records = load_reference()
        counties = {site['county'] for row in records for site in row['sites']}
        self.assertEqual(len(counties), 9)

    def test_wrong_state_rejected(self):
        records = load_reference()
        site = records[0]['sites'][0]
        site['state'] = 'NJ' if site['state'] == 'PA' else 'PA'
        with self.assertRaisesRegex(ValueError, 'invalid site geography'):
            validate(records)

    def test_duplicate_slug_rejected(self):
        records = load_reference()
        records.insert(0, deepcopy(records[0]))
        with self.assertRaisesRegex(ValueError, 'duplicate institution id'):
            validate(records)

    def test_cycle_rejected(self):
        records = load_reference()
        records[0]['parent'] = records[0]['id']
        with self.assertRaisesRegex(ValueError, 'cyclic parent'):
            validate(records)

    def test_every_institution_has_a_kind_and_the_dated_links_resolve(self):
        records = {row['id']: row for row in load_reference()}
        self.assertEqual(len(records), 75)
        self.assertTrue(all('level' in row for row in records.values()))
        # A health system is its own publisher: none of the three has the university as its parent.
        for system in ('penn-medicine', 'jefferson-health', 'temple-health'):
            self.assertIsNone(records[system]['parent'])
            self.assertEqual(records[system]['level'], 'health system')
        self.assertEqual(records['university-of-the-sciences']['joined'],
                         {'to': 'saint-josephs-university', 'date': '2022-06-01'})
        self.assertEqual(records['perelman-school-of-medicine']['level'], 'school')

    def test_unknown_level_and_dangling_join_rejected(self):
        records = load_reference()
        records[0]['level'] = 'campus-ish'
        with self.assertRaisesRegex(ValueError, 'invalid level'):
            validate(records)
        records = load_reference()
        next(row for row in records if row['id'] == 'university-of-the-sciences')['joined']['to'] = 'nowhere'
        with self.assertRaisesRegex(ValueError, 'not in the reference'):
            validate(records)
