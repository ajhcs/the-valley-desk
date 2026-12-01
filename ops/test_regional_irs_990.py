import json
import tempfile
import unittest
from pathlib import Path

from irs_990 import extract, rows_from_snapshot
from regional_commons import geography


SPEC = {
    'ein': '123456789',
    'name': 'Example Hospital',
    'county_fips': '42101',
    'mailing_city': 'Philadelphia',
    'mailing_state': 'PA',
    'tax_period': '202406',
    'object_id': '202511269349301781',
    'index_batch': '2025_TEOS_XML_05A',
    'archive_batch': '2025_TEOS_XML_05B',
    'regional_evidence': 'https://example.org/hospital',
}
XML = b"""<Return xmlns="http://www.irs.gov/efile" returnVersion="2023v5.0">
  <ReturnHeader>
    <ReturnTypeCd>990</ReturnTypeCd>
    <TaxPeriodBeginDt>2023-07-01</TaxPeriodBeginDt>
    <TaxPeriodEndDt>2024-06-30</TaxPeriodEndDt>
    <Filer><EIN>123456789</EIN><USAddress>
      <CityNm>PHILADELPHIA</CityNm><StateAbbreviationCd>PA</StateAbbreviationCd>
    </USAddress></Filer>
  </ReturnHeader>
  <ReturnData>
    <IRS990><CYTotalRevenueAmt>123</CYTotalRevenueAmt><AmendedReturnInd>X</AmendedReturnInd></IRS990>
    <IRS990ScheduleH>
      <FinancialAssistanceAtCostTyp><NetCommunityBenefitExpnsAmt>0</NetCommunityBenefitExpnsAmt></FinancialAssistanceAtCostTyp>
      <UnreimbursedMedicaidGrp><NetCommunityBenefitExpnsAmt>-178902123</NetCommunityBenefitExpnsAmt></UnreimbursedMedicaidGrp>
      <HospitalFacilitiesGrp>
        <BusinessName><BusinessNameLine1Txt>EXAMPLE HOSPITAL</BusinessNameLine1Txt></BusinessName>
        <USAddress><AddressLine1Txt>100 MAIN STREET</AddressLine1Txt><CityNm>WOODBURY</CityNm><StateAbbreviationCd>NJ</StateAbbreviationCd><ZIPCd>08096</ZIPCd></USAddress>
        <StateLicenseNum>12345</StateLicenseNum>
      </HospitalFacilitiesGrp>
    </IRS990ScheduleH>
  </ReturnData>
</Return>"""


class IrsFilingTests(unittest.TestCase):
    def extract(self, spec=SPEC):
        return extract(spec, XML, spec['object_id'] + '_public.xml')

    def test_extract_preserves_signed_zero_missing_and_source_identity(self):
        record = self.extract()
        self.assertEqual(record['period_start'], '2023-07-01')
        self.assertEqual(record['period_end'], '2024-06-30')
        self.assertTrue(record['amended_return_marked'])
        self.assertEqual(record['index_batch'], '2025_TEOS_XML_05A')
        self.assertTrue(record['archive'].endswith('2025_TEOS_XML_05B.zip'))
        self.assertEqual(record['values']['total-revenue'], 123)
        self.assertEqual(record['values']['financial-assistance'], 0)
        self.assertEqual(record['values']['unreimbursed-medicaid'], -178902123)
        self.assertIsNone(record['values']['research'])
        with self.assertRaisesRegex(ValueError, 'mailing location differs'):
            self.extract({**SPEC, 'mailing_city': 'Camden'})
        with self.assertRaisesRegex(ValueError, 'identity mismatch'):
            self.extract({**SPEC, 'tax_period': '202412'})

    def test_snapshot_keeps_distinct_object_ids_for_the_same_ein_and_period(self):
        first = self.extract()
        second = self.extract({**SPEC, 'object_id': '202511269349301782'})
        with tempfile.TemporaryDirectory() as directory:
            snapshot = Path(directory) / 'filings.json'
            snapshot.write_text(json.dumps([first, second]))
            rows = rows_from_snapshot(snapshot, {'42101'})
            self.assertEqual([row['object_id'] for row in rows], [first['object_id'], second['object_id']])
            self.assertEqual({(row['ein'], row['period_end']) for row in rows}, {('123456789', '2024-06-30')})
            snapshot.write_text(json.dumps([first, first]))
            with self.assertRaisesRegex(ValueError, 'duplicate reviewed IRS filing'):
                rows_from_snapshot(snapshot, {'42101'})

    def test_outside_mailing_county_requires_a_verified_regional_facility(self):
        facility = {
            'name': 'Example Hospital', 'filed_name': 'EXAMPLE HOSPITAL', 'city': 'WOODBURY',
            'state': 'NJ', 'zip': '08096', 'county_fips': '34015', 'section': 'A',
            'regional_evidence': 'https://example.org/woodbury',
        }
        record = self.extract({**SPEC, 'county_fips': '34011', 'facilities': [facility]})
        self.assertEqual(record['facilities'][0]['state_license'], '12345')
        with self.assertRaisesRegex(ValueError, 'Expected one Schedule H match'):
            self.extract({**SPEC, 'facilities': [{**facility, 'zip': '00000'}]})
        with tempfile.TemporaryDirectory() as directory:
            snapshot = Path(directory) / 'filings.json'
            snapshot.write_text(json.dumps([record]))
            row, = rows_from_snapshot(snapshot, {'34015'})
            spec = {'type': 'filing-organization', 'code': 'ein', 'name': 'name'}
            self.assertEqual(geography(spec, row), ('filing-organization:123456789', 'filing-organization', '123456789', 'Example Hospital', '34011'))
            snapshot.write_text(json.dumps([{**record, 'facilities': []}]))
            with self.assertRaisesRegex(ValueError, 'Missing regional facility'):
                rows_from_snapshot(snapshot, {'34015'})
