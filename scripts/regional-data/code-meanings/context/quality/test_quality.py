"""Tests for the hospital quality context: parsing, mapping and arithmetic rules."""
import json
import os
import sys
import unittest
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import build_quality as bq  # noqa: E402


def op35_row(ccn, mid, score, compared, den='100', low='1', high='2', foot=''):
    return {
        'Facility ID': ccn, 'Measure ID': mid, 'Score': score, 'Compared to National': compared,
        'Denominator': den, 'Lower Estimate': low, 'Higher Estimate': high, 'Footnote': foot,
        'Start Date': '01/01/2024', 'End Date': '12/31/2024',
    }


class Parsing(unittest.TestCase):
    def test_values(self):
        self.assertEqual(bq.parse_value('13.2'), (Decimal('13.2'), 'reported'))
        self.assertEqual(bq.parse_value('-2.6'), (Decimal('-2.6'), 'reported'))
        self.assertEqual(bq.parse_value(' 4 '), (Decimal('4'), 'reported'))
        self.assertEqual(bq.parse_value('Not Available'), (None, 'not_available'))
        self.assertEqual(bq.parse_value('Not Applicable'), (None, 'not_applicable'))
        self.assertEqual(bq.parse_value(''), (None, 'blank'))
        for bad in ('1,234', 'N/A', '5 stars', '1e3'):
            with self.assertRaises(ValueError):
                bq.parse_value(bad)

    def test_number(self):
        self.assertEqual(bq.number(Decimal('4')), 4)
        self.assertIsInstance(bq.number(Decimal('4')), int)
        self.assertEqual(bq.number(Decimal('3.540')), 3.54)
        self.assertEqual(bq.number(Decimal('10.0')), 10)
        self.assertIsNone(bq.number(None))

    def test_footnotes(self):
        self.assertEqual(bq.parse_footnotes('1, 29'), ['1', '29'])
        self.assertEqual(bq.parse_footnotes('16, 23, 16'), ['16', '23'])
        self.assertEqual(bq.parse_footnotes(''), [])
        self.assertEqual(bq.parse_footnotes(None), [])

    def test_dates(self):
        self.assertEqual(bq.parse_date('07/01/2024'), '2024-07-01')
        self.assertIsNone(bq.parse_date(''))
        with self.assertRaises(ValueError):
            bq.parse_date('2024-07-01')

    def test_compared(self):
        self.assertEqual(bq.parse_compared('Worse Than the National Rate'), 'worse')
        self.assertEqual(bq.parse_compared('No Different than the National Rate'), 'no_different')
        self.assertEqual(bq.parse_compared('Number of Cases Too Small'), 'too_few_cases')
        with self.assertRaises(ValueError):
            bq.parse_compared('Average')

    def test_ccn(self):
        self.assertTrue(bq.is_ccn('390196'))
        for bad in ('39T111', '31S032A', '390115B', '39019', ''):
            self.assertFalse(bq.is_ccn(bad))


class Mapping(unittest.TestCase):
    def setUp(self):
        self.files = [{'id': 'aaa'}, {'id': 'bbb'}, {'id': 'ccc'}]
        self.matrix = {'sites': [
            {'id': 'pa:1', 'domains': {'prices': {'matches': [{'subject_id': 'price-file:aaa'}, {'subject_id': 'price-file:bbb'}]}}},
            {'id': 'pa:campus', 'domains': {'prices': {'matches': [{'subject_id': 'price-file:bbb'}]}}},
            {'id': 'pa:none', 'domains': {'prices': {'matches': [{'subject_id': 'price-file:ccc'}, {'subject_id': 'other:x'}]}}},
            {'id': 'pa:noprices', 'domains': {}},
        ]}
        self.identities = [
            json.dumps({'site_id': 'pa:1', 'namespace': 'cms-ccn', 'identifier': '390111', 'relationship': 'reporting-facility'}),
            json.dumps({'site_id': 'pa:1', 'namespace': 'ein', 'identifier': '231352160', 'relationship': 'billing-organization'}),
            json.dumps({'site_id': 'pa:campus', 'namespace': 'cms-ccn', 'identifier': '390111', 'relationship': 'shared-reporting-unit'}),
            json.dumps({'site_id': 'pa:campus', 'namespace': 'cms-ccn', 'identifier': '39T111', 'relationship': 'shared-reporting-unit'}),
            '',
        ]

    def test_price_file_ccns(self):
        m = bq.price_file_ccns(self.files, self.matrix, self.identities)
        self.assertEqual([s['site_id'] for s in m['bbb']], ['pa:1', 'pa:campus'])
        self.assertEqual(m['ccc'], [{'site_id': 'pa:none', 'identifiers': []}])
        ccns, other = bq.file_quality_ccns(m['bbb'])
        self.assertEqual(ccns, {'390111': ['reporting-facility', 'shared-reporting-unit']})
        self.assertEqual(other, ['39T111'])
        self.assertEqual(bq.file_quality_ccns(m['ccc']), ({}, []))

    def test_scope(self):
        self.assertEqual(bq.scope_of(['reporting-facility']), 'facility')
        self.assertEqual(bq.scope_of(['reporting-facility', 'shared-reporting-unit']), 'facility')
        self.assertEqual(bq.scope_of(['shared-reporting-unit']), 'provider')


class Measures(unittest.TestCase):
    def test_op35_filters_and_parses(self):
        rows = [
            op35_row('390111', 'OP_35_ADM', '10.4', 'No Different Than the National Rate', den='2803', low='9.3', high='11.7'),
            op35_row('390111', 'OP_35_ED', 'Not Available', 'Number of Cases Too Small', den='Not Available', low='Not Available', high='Not Available', foot='1'),
            op35_row('390111', 'OP_36', '5', 'No Different Than the National Rate'),
            op35_row('999999', 'OP_35_ADM', '9', 'No Different Than the National Rate'),
        ]
        out = bq.op35_hospital(rows, {'390111'})
        self.assertEqual(sorted(out), ['390111'])
        self.assertEqual(sorted(out['390111']), ['OP_35_ADM', 'OP_35_ED'])
        adm = out['390111']['OP_35_ADM']
        self.assertEqual((adm['rate_per_100'], adm['interval_low'], adm['interval_high'], adm['patients']), (10.4, 9.3, 11.7, 2803))
        self.assertEqual(adm['period_start'], '2024-01-01')
        ed = out['390111']['OP_35_ED']
        self.assertIsNone(ed['rate_per_100'])
        self.assertEqual((ed['status'], ed['compared_to_national'], ed['footnotes']), ('not_available', 'too_few_cases', ['1']))

    def test_general_info_unrated(self):
        rows = [{'Facility ID': '390196', 'Facility Name': 'X', 'State': 'PA', 'County/Parish': 'PHILADELPHIA',
                 'Hospital Type': 'Dedicated Cancer Care', 'Hospital Ownership': 'Voluntary non-profit - Private',
                 'Emergency Services': 'No', 'Hospital overall rating': 'Not Available', 'Hospital overall rating footnote': '5'}]
        g = bq.general_info(rows, {'390196'})['390196']
        self.assertEqual(g['overall_rating'], {'stars': None, 'status': 'not_available', 'footnotes': ['5']})

    def test_commons_reader(self):
        lines = [
            json.dumps({'fields': {'facility_id': '310014', 'measure_id': 'hospital-overall-rating', 'value': 2}}),
            json.dumps({'fields': {'facility_id': '390196', 'measure_id': 'hospital-overall-rating', 'value': None}}),
            json.dumps({'fields': {'facility_id': '310014', 'measure_id': 'PSI_90', 'value': 1.1}}),
        ]
        self.assertEqual(bq.commons_star_ratings(lines), {'310014': 2, '390196': None})


class Arithmetic(unittest.TestCase):
    def test_median(self):
        self.assertEqual(bq.median([Decimal('10.4'), Decimal('13.2'), None, Decimal('9.6')]), Decimal('10.4'))
        self.assertEqual(bq.median([Decimal('10.4'), Decimal('13.1')]), Decimal('11.75'))
        self.assertIsNone(bq.median([None]))

    def test_summary(self):
        hospitals = [
            {'ccn': '000001', 'in_care_compare': True, 'overall_rating': {'stars': 4, 'footnotes': []},
             'op_35': {'OP_35_ADM': {'rate_per_100': 10}}},
            {'ccn': '000002', 'in_care_compare': True, 'overall_rating': {'stars': 2, 'footnotes': []}, 'op_35': {}},
            {'ccn': '000003', 'in_care_compare': True, 'overall_rating': {'stars': None, 'footnotes': ['16']}, 'op_35': {}},
            {'ccn': '000004', 'in_care_compare': False, 'op_35': {}},
        ]
        files = [
            {'id': 'a', 'ccns': [{'ccn': '000001'}]},
            {'id': 'b', 'ccns': [{'ccn': '000002'}, {'ccn': '000003'}]},
            {'id': 'c', 'ccns': [{'ccn': '000003'}]},
            {'id': 'd', 'ccns': [{'ccn': '000004'}]},
            {'id': 'e', 'ccns': []},
        ]
        op35 = {'000001': {'OP_35_ADM': {'_score': Decimal('10'), 'compared_to_national': 'no_different'}},
                '000002': {'OP_35_ADM': {'_score': Decimal('13'), 'compared_to_national': 'worse'}},
                '000003': {'OP_35_ADM': {'_score': None, 'compared_to_national': 'too_few_cases'}}}
        s = bq.summarize(files, hospitals, op35)
        self.assertEqual(s['star_ratings'], {'2': 1, '4': 1})
        self.assertEqual(s['median_star_rating'], 3)
        self.assertEqual(s['not_rated'], {'footnote 16': 1, 'not_in_care_compare': 1})
        self.assertEqual(s['price_files_with_star_rating'], 2)
        self.assertEqual(s['price_files_with_ccn'], 4)
        self.assertEqual(s['price_files_without_ccn'], ['e'])
        self.assertEqual(s['price_files_with_op35_rate'], 1)
        adm = s['op_35']['OP_35_ADM']
        self.assertEqual((adm['hospitals_with_rate'], adm['median_rate_per_100'], adm['lowest_rate_per_100'], adm['highest_rate_per_100']),
                         (2, 11.5, 10, 13))
        self.assertEqual(adm['compared_to_national'], {'no_different': 1, 'too_few_cases': 1, 'worse': 1})
        self.assertEqual(s['op_35']['OP_35_ED']['hospitals_with_rate'], 0)


class PublishedOutput(unittest.TestCase):
    path = os.path.join(HERE, 'out', 'hospital-quality.json')

    @unittest.skipUnless(os.path.exists(os.path.join(HERE, 'out', 'hospital-quality.json')), 'not built')
    def test_shape_and_limits(self):
        size = sum(os.path.getsize(os.path.join(HERE, 'out', n)) for n in os.listdir(os.path.join(HERE, 'out')))
        self.assertLess(size, 5 * 1024 * 1024)
        with open(self.path, encoding='utf-8') as fh:
            d = json.load(fh)
        with open(bq.PRICE_FILES, encoding='utf-8') as fh:
            ids = sorted(f['id'] for f in json.load(fh)['files'])
        self.assertEqual([f['id'] for f in d['price_files']], ids)
        ccns = [h['ccn'] for h in d['hospitals']]
        self.assertEqual(ccns, sorted(set(ccns)))
        for h in d['hospitals']:
            for fid in h['price_file_ids']:
                self.assertIn(fid, ids)
            self.assertTrue(bq.is_ccn(h['ccn']))
        self.assertEqual(d['summary']['commons_star_rating_mismatches'], 0)


if __name__ == '__main__':
    unittest.main()
