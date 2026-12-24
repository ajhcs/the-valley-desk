import importlib.util
import json
import unittest
from collections import Counter

import regional_commons as c

ID = 'regional:cms-dialysis-facilities'
spec = importlib.util.spec_from_file_location('dialysis_table', c.TABLES / 'cms-dialysis-facilities.py')
table = importlib.util.module_from_spec(spec)
spec.loader.exec_module(table)


class DialysisClinics(unittest.TestCase):
    def test_every_clinic_loads_with_its_phone_stations_and_ownership(self):
        mapping = c.mappings()[ID]
        record = next(r for r in json.loads((c.ROOT / 'scripts/regional-data/seed.json').read_text()) if r['id'] == ID)
        _, _, _, sites = c.build(ID, mapping, {'platform': 'document'}, record, None, None, '2026-12-24')
        self.assertEqual((len(sites), len({s['county'] for s in sites})), (130, 9))
        for site in sites:
            attributes = site['attributes']
            self.assertRegex(attributes['Phone'], r'^\(\d{3}\) \d{3}-\d{4}$')
            self.assertGreater(int(attributes['Dialysis stations']), 0)
            self.assertIn(attributes['Ownership'], ('For-profit', 'Nonprofit'))
            self.assertEqual(site['lat'] is None, 'Coordinate source' not in attributes)
        self.assertEqual([s['id'] for s in sites if s['lat'] is None], ['392743', '392826'])
        # The card and the mapping state these counts in words.
        basis = Counter(s['attributes'].get('Star rating basis', 'none').split(' ')[0] for s in sites)
        self.assertEqual(basis, {'CMS': 61, 'Clinical': 62, 'none': 7})

    def test_a_rating_says_what_it_rests_on_and_a_missing_one_says_why(self):
        row = {'CMS Certification Number (CCN)': '1', 'Five Star Date': '01Jan2022-31Dec2025'}
        rated = lambda stars, code: table.rating({**row, 'Five Star': stars, 'Five Star Data Availability Code': code})
        self.assertEqual(rated('4', '001'), {'Quality star rating': '4 of 5',
                                             'Star rating basis': 'CMS collection period January 2022 to December 2025'})
        self.assertIn('performance in 2024', rated('4', '281')['Star rating basis'])
        self.assertEqual(rated('', '260'), {'Quality star rating': 'Not rated: not enough quality measure data to calculate a rating'})
        self.assertNotIn('Star rating basis', rated('', '281'))
        for stars, code in (('0', '001'), ('4', '260')):
            with self.assertRaises(SystemExit):
                rated(stars, code)
        with self.assertRaises(KeyError):
            rated('', '001')


if __name__ == '__main__':
    unittest.main()
