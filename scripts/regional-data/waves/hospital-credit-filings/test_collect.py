"""Regression coverage for multi-issue, multi-era Schedule K forms."""

import unittest
from xml.etree import ElementTree as ET

from collect import NS, bond_rows

FILING = {
    'object_id': 'fixture', 'ein': '000000000', 'name': 'Fixture', 'sha256': '0' * 64,
    'period_start': '2015-01-01', 'period_end': '2015-12-31', 'amended_return_marked': False,
    'archive': 'https://example.org/return.xml', 'member': 'return.xml',
}


def schedule(children):
    return ET.fromstring(f'<IRS990ScheduleK xmlns="{NS[1:-1]}">{children}</IRS990ScheduleK>')


class ScheduleK(unittest.TestCase):
    def test_legacy_columns_without_references_are_ambiguous(self):
        root = schedule('<Form990ScheduleKPartI/><Form990ScheduleKPartI/>'
                        '<Form990ScheduleKPartII><TotalProceeds>0</TotalProceeds></Form990ScheduleKPartII>'
                        '<Form990ScheduleKPartII><TotalProceeds>300</TotalProceeds></Form990ScheduleKPartII>')
        self.assertEqual([r['fields']['part_ii_proceeds'] for r in bond_rows(FILING, root)], [None, None])

    def test_modern_proceeds_follow_references_and_preserve_zero_and_blanks(self):
        children = ''.join(f'<TaxExemptBondsIssuesGrp><BondReferenceCd>{ref}</BondReferenceCd>'
                           '</TaxExemptBondsIssuesGrp>' for ref in ('A', 'B'))
        for ref, amount in [('B', 120), ('A', 0)]:
            children += (f'<TaxExemptBondsProceedsGrp><BondReferenceCd>{ref}</BondReferenceCd>'
                         f'<TotalProceedsAmt>{amount}</TotalProceedsAmt></TaxExemptBondsProceedsGrp>')
        a, b = list(bond_rows(FILING, schedule(children)))
        self.assertEqual(a['fields']['part_ii_proceeds']['total_proceeds_usd'], 0)
        self.assertIsNone(a['fields']['part_ii_proceeds']['retired_usd'])
        self.assertEqual(b['fields']['part_ii_proceeds']['total_proceeds_usd'], 120)
        self.assertEqual(a['fields']['part_ii_locator'], 'TaxExemptBondsProceedsGrp[2]')


if __name__ == '__main__':
    unittest.main()
