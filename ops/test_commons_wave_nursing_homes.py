import importlib.util
import json
import unittest
from collections import Counter

from commons_wave_data import WAVES

FOLDER = WAVES / 'nursing-homes'
spec = importlib.util.spec_from_file_location('nursing_homes_project', FOLDER / 'project.py')
project = importlib.util.module_from_spec(spec)
spec.loader.exec_module(project)


def provider(ccn='395001', **ratings):
    row = {'CMS Certification Number (CCN)': ccn, 'Processing Date': project.RATINGS_DATE}
    for name, column in project.RATINGS.items():
        row[column], row[column + ' Footnote'] = ratings.get(name, ('4', ''))
    return row


class NursingHomeRatings(unittest.TestCase):
    def test_ratings_join_on_the_certification_number(self):
        providers = {'395001': provider(overall=('2', '')), '395002': provider('395002', overall=('5', ''))}
        self.assertEqual(project.star_ratings('395002', providers)['overall'], {'stars': 5})
        absent = project.star_ratings('395003', providers)
        self.assertEqual([absent[name] for name in project.RATINGS], [{'stars': None}] * 4)
        self.assertIn('not in the CMS', absent['note'])
        with self.assertRaises(SystemExit):
            project.star_ratings('395001', {'395001': {**providers['395001'], 'Processing Date': '2026-12-01'}})

    def test_a_missing_rating_stays_null_with_the_cms_reason(self):
        self.assertEqual(project.rating(provider(overall=('', '18')), 'overall'),
                         {'stars': None, 'cms_footnote': '18', 'cms_reason': project.FOOTNOTES['18']})
        for value in (('', ''), ('0', ''), ('', '24'), ('', '99')):
            with self.assertRaises(SystemExit):
                project.rating(provider(staffing=value), 'staffing')

    def test_one_star_set_by_cms_is_marked_as_lowered(self):
        self.assertIs(project.rating(provider(staffing=('1', '24')), 'staffing')['lowered_by_cms'], True)
        self.assertEqual(project.rating(provider(staffing=('1', '')), 'staffing'), {'stars': 1})
        for name, value in (('staffing', ('3', '24')), ('overall', ('1', '20'))):
            with self.assertRaises(SystemExit):
                project.rating(provider(**{name: value}), name)

    def test_the_records_hold_the_counts_the_readme_states(self):
        path = FOLDER / 'records-cms-nursing-home-staffing-ownership.jsonl'
        ratings = {r['fields']['ccn']: r['fields']['star_ratings'] for r in map(json.loads, path.read_text().splitlines())}
        self.assertEqual(len(ratings), 241)
        self.assertFalse([ccn for ccn, r in ratings.items() if 'note' in r])
        unrated = {(ccn, name) for ccn, r in ratings.items() for name in project.RATINGS if r[name]['stars'] is None}
        self.assertEqual(unrated, {('315324', name) for name in project.RATINGS} | {('395782', 'quality_measures')})
        self.assertTrue(all(ratings[ccn][name]['cms_reason'] for ccn, name in unrated))
        self.assertEqual({(ccn, name) for ccn, r in ratings.items() for name in project.RATINGS if 'lowered_by_cms' in r[name]},
                         {('395277', 'quality_measures'), ('395282', 'quality_measures'), ('395753', 'staffing')})
        self.assertEqual(Counter(r['overall']['stars'] for r in ratings.values()), {5: 78, 4: 48, 3: 42, 2: 47, 1: 25, None: 1})


if __name__ == '__main__':
    unittest.main()
