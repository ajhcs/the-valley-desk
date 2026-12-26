"""Verify the current reviewed snapshots through the production row mapper."""
import re
import unittest

import regional_commons as commons


def read(name):
    key = 'regional:' + name
    mapping = commons.reviewed_table_mapping(commons.mappings()[key])
    source = commons.reviewed_table_rows(mapping)
    if mapping['kind'] == 'places':
        return commons.places(mapping, source, key)
    return commons.observations(mapping, source, key)[1]


class ReportingUnits(unittest.TestCase):
    def test_water(self):
        rows = read('sdwa-drinking-water-systems')
        by_id = {row['attributes']['Federal system ID (PWSID)']: row for row in rows}
        self.assertEqual((len(rows), len(by_id)), (1441, 1440))
        shared = [r for r in rows if r['id'].startswith('NJ0327001:')]
        self.assertEqual({r['county'] for r in shared}, {'34005', '34007'})
        self.assertEqual({r['attributes']['Population served'] for r in shared}, {'274291'})
        flag = 'Lead above 0.015 mg/L (benchmark only)'
        old = by_id['PA1090058']
        self.assertEqual(old['date'], '2026-08-26')
        self.assertEqual(old['attributes'][flag], 'yes · 1993-07-01 to 1993-12-31 · Community water system')
        school = by_id['NJ0321302']['attributes']
        self.assertEqual(school['School or daycare'], 'yes')
        self.assertIn('non-community', school[flag])
        missing = 0
        for row in rows:
            a = row['attributes']
            self.assertNotIn('home taps', str(a))
            if flag in a:
                self.assertIn(a['System type'], a[flag])
                self.assertIn(a[flag].split(' · ')[1], a['Lead, system tap 90th percentile (mg/L)'])
            else:
                self.assertIn('Unknown', a['Lead sampling'])
                missing += 1
        self.assertEqual(missing, 893)
        counts = read('sdwa-drinking-water-county')
        self.assertEqual(len(counts), 414)
        self.assertTrue(all('Do not sum counties' in r['marks'] for r in counts))
        population = sum(r['value'] for r in counts if r['measure_id'].endswith('/sdwa-community-population'))
        once = sum(int(r['attributes']['Population served']) for r in by_id.values() if r['category'] == 'Community water system')
        self.assertEqual((population, once), (5519891, 5245600))

    def test_area_week_measure(self):
        rows = read('nj-respiratory-ed-county-nssp')
        areas, values = {}, {}
        for r in rows:
            area = re.search(r'health service area (\d+)', r['marks'])[1]
            self.assertEqual(areas.setdefault(r['geo'][4], area), area)
            key = area, r['period'], r['measure_id']
            reading = r['value'], r['marks']
            self.assertEqual(values.setdefault(key, reading), reading)
        self.assertEqual(areas, {'34005': '23', '34007': '23', '34015': '23', '34021': '126'})
        self.assertEqual((len(rows), len(values)), (5304, 2652))
