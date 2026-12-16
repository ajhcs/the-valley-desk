"""Tests for the hospital status context: type, status and rating rules, and the checked-in output."""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import build_status as bs  # noqa: E402


def pos(ccn, sub, term='00', day=''):
    return {'PRVDR_NUM': ccn, 'PRVDR_CTGRY_SBTYP_CD': sub, 'PGM_TRMNTN_CD': term, 'TRMNTN_EXPRTN_DT': day}


class Rules(unittest.TestCase):
    def test_types(self):
        self.assertEqual(bs.pos_type(pos('390174', '01')), 'acute')
        self.assertEqual(bs.pos_type(pos('394038', '04')), 'psychiatric')
        self.assertEqual(bs.pos_type(pos('390111', '07')), 'psychiatric')
        self.assertEqual(bs.pos_type(pos('319800', '20')), 'transplant')
        self.assertEqual(bs.pos_type(pos('39009F', '')), 'federal')
        self.assertEqual(bs.pos_type(pos('39029E', '')), 'state_institution')
        self.assertEqual(bs.pos_type(pos('390999', '99')), 'other')

    def test_dates(self):
        self.assertEqual(bs.iso('20190906'), '2019-09-06')
        self.assertIsNone(bs.iso(''))
        self.assertIsNone(bs.iso('2019-09'))

    def test_every_type_has_a_label(self):
        types = set(bs.SUBTYPES.values()) | set(bs.HGI_TYPES.values()) | {'federal', 'state_institution', 'other'}
        self.assertEqual(types - set(bs.TYPE_LABELS), set())


class Output(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(HERE, 'out', bs.OUT_FILE), encoding='utf-8') as fh:
            cls.data = json.load(fh)
        cls.by = {h['ccn']: h for h in cls.data['hospitals']}

    def test_open_hospitals_match_the_audit(self):
        open_ = [h for h in self.data['hospitals'] if h['status'] == 'open' and h['type'] != 'transplant']
        self.assertEqual(len(open_), 77)
        self.assertEqual(sum(h['type'] in ('acute', 'cancer') for h in open_), 46)

    def test_known_hospitals(self):
        self.assertEqual(self.by['390290']['status'], 'closed')       # Hahnemann
        self.assertEqual(self.by['390180']['terminated_on'], '2025-06-21')  # Crozer-Chester
        self.assertEqual(self.by['39009F']['type'], 'veterans')
        self.assertEqual(self.by['39009F']['quality']['stars'], 5)
        self.assertEqual(self.by['390196']['type'], 'cancer')          # Fox Chase
        self.assertEqual(self.by['314005']['county_fips'], '34007')    # Ancora, reviewed county
        self.assertEqual(self.by['390115']['name'], 'JEFFERSON HEALTH- NORTHEAST')

    def test_no_contact_fields(self):
        text = json.dumps(self.data).lower()
        for field in ('phne', 'telephone', 'phone', 'st_adr', 'address'):
            self.assertNotIn(f'"{field}', text)


@unittest.skipUnless(os.path.isdir(bs.DEFAULT_RAW), 'pinned raw files not on this machine')
class Rebuild(unittest.TestCase):
    def test_output_matches_a_fresh_build(self):
        with open(os.path.join(HERE, 'out', bs.OUT_FILE), encoding='utf-8') as fh:
            self.assertEqual(fh.read(), bs.dumps(bs.build(bs.DEFAULT_RAW)))


if __name__ == '__main__':
    unittest.main()
