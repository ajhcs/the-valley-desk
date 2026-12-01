import unittest
from xml.etree import ElementTree as ET

from irs_990_finance import extract_amounts, repeated_groups


class HistoricalFinanceTests(unittest.TestCase):
    def test_historical_alias_and_exact_ratios(self):
        form = ET.fromstring("""
            <IRS990ScheduleH>
              <CharityCareAtCost><NetCommunityBenefitExpense>0</NetCommunityBenefitExpense>
                <PercentOfTotalExpense>0.000000100001</PercentOfTotalExpense>
              </CharityCareAtCost>
              <HospitalFacilitiesGrp><StateLicenseNum>10802</StateLicenseNum></HospitalFacilitiesGrp>
            </IRS990ScheduleH>
        """)
        label = {'financial-assistance': {'label': 'Financial assistance', 'unit': 'USD', 'topic': 'Hospital community benefits'}}
        values, catalogue = extract_amounts([form], set(), label)
        self.assertEqual(values['financial-assistance'], 0)
        ratio = next(code for code, measure in catalogue.items() if measure['unit'] == 'ratio')
        self.assertEqual(values[ratio], 0.000000100001)
        self.assertEqual(len(values), 2)

    def test_repeated_financial_lines_keep_their_source_position(self):
        many = ET.fromstring("""
            <IRS990><CompensationGrp><EmployeeName>Example</EmployeeName><CompensationAmt>123</CompensationAmt></CompensationGrp>
            <CompensationGrp><EmployeeName>Example Two</EmployeeName><CompensationAmt>0</CompensationAmt></CompensationGrp></IRS990>
        """)
        one = ET.fromstring("<IRS990><CompensationGrp><CompensationAmt>456</CompensationAmt></CompensationGrp></IRS990>")
        repeated = set(repeated_groups(many))
        values, catalogue = extract_amounts([many], repeated, {})
        singleton, _ = extract_amounts([one], repeated, {})
        first, second = values
        self.assertEqual(singleton, {first: 456})
        self.assertEqual(values[second], 0)
        self.assertEqual(catalogue[second]['paths'], ['IRS990/CompensationGrp[2]/CompensationAmt'])
