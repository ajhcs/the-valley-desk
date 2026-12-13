import sqlite3
import unittest

import commons_identity as identity

MIGRATIONS = ['0001_valley_data_commons', '0003_reviewed_records', '0005_hospital_site_coverage', '0006_institution_identity']


class InstitutionIdentity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = identity.build_identity()
        cls.sql = identity.stage(cls.build)
        cls.db = sqlite3.connect(':memory:')
        for name in MIGRATIONS:
            cls.db.executescript((identity.ROOT / f'migrations-data/{name}.sql').read_text())
        cls.db.executescript(cls.sql)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def one(self, sql, *args):
        return self.db.execute(sql, args).fetchone()

    def county(self, entity, use, report=''):
        row = self.db.execute('SELECT county_fips,decision,status,published_value,method FROM institution_counties '
                              'WHERE entity_id=? AND use=? AND report_id=?', (entity, use, report)).fetchone()
        self.assertIsNotNone(row, f'{entity} {use} {report}')
        return row

    def test_staging_is_deterministic_and_reloads_in_place(self):
        self.assertEqual(identity.stage(identity.build_identity()), self.sql)
        before = {t: self.one(f'SELECT COUNT(*) FROM {t}')[0] for t in identity.TABLES}
        self.db.executescript(self.sql)
        self.assertEqual({t: self.one(f'SELECT COUNT(*) FROM {t}')[0] for t in identity.TABLES}, before)
        self.assertEqual(before, identity.receipt(self.build)['rows'])

    def test_identifier_kinds_stay_separate(self):
        kinds = dict(self.db.execute('SELECT kind,COUNT(*) FROM institution_entities GROUP BY kind'))
        self.assertEqual(kinds['site'], 134)
        self.assertEqual(kinds['organization'], 14)
        # 78 cost-report providers (three Reading reports included) and 23 IRS filers.
        self.assertEqual(kinds['financial_reporter'], 101)
        namespaces = dict(self.db.execute('SELECT namespace,group_concat(DISTINCT e.kind) FROM institution_identifiers i '
                                          'JOIN institution_entities e ON e.id=i.entity_id GROUP BY namespace'))
        self.assertEqual(namespaces['roster-site'], 'site')
        self.assertEqual(namespaces['cms-ccn'], 'medicare_provider')
        self.assertEqual(namespaces['cms-cost-report-provider'], 'financial_reporter')
        self.assertEqual(namespaces['price-index-host'], 'organization')
        self.assertIn(namespaces['irs-ein'], {'financial_reporter,site', 'site,financial_reporter'})

    def test_reports_match_the_loaded_datasets_and_count_once(self):
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_reports WHERE source LIKE 'regional:cms-%' AND in_commons=1")[0], 224)
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_reports WHERE source='regional:irs-990-hospital-filings'")[0], 361)
        # 310022 reports for a Burlington and a Camden site. A join through the sites repeats each
        # report; counting distinct reports does not.
        joined = self.one("""SELECT COUNT(*),COUNT(DISTINCT r.id) FROM institution_links s
            JOIN institution_links f ON f.to_id=s.to_id AND f.relationship='files_cost_report_for'
            JOIN institution_reports r ON r.reporter_id=f.from_id WHERE s.to_id='provider:310022' AND s.from_id LIKE 'site:%'""")
        self.assertEqual(joined[1], 3)
        self.assertEqual(joined[0], 6)
        counties = {row[0] for row in self.db.execute(
            "SELECT c.county_fips FROM institution_links l JOIN institution_counties c ON c.entity_id=l.from_id AND c.use='located' "
            "WHERE l.to_id='provider:310022'")}
        self.assertEqual(counties, {'34005', '34007'})
        per_report = self.one("SELECT COUNT(*),COUNT(DISTINCT report_id) FROM institution_counties "
                              "WHERE use='located' AND report_id LIKE 'cms-cost-report:%'")
        self.assertEqual(per_report, (227, 227))

    def test_adjudicated_counties_follow_the_address_not_one_agency(self):
        reading = 'reporter:cms-cost-report:390044'
        for report in ('795115', '827293', '827726'):
            rid = 'cms-cost-report:' + report
            self.assertEqual(self.county(reading, 'located', rid)[:3], ('42011', 'outside_region', 'resolved'))
            self.assertEqual(self.county(reading, 'as_filed', rid)[:4], ('42091', 'conflicts', 'resolved', 'MONTGOMERY'))
            self.assertEqual(self.county(reading, 'provider_file', rid)[:2], ('42011', 'confirmed'))
            self.assertEqual(self.one('SELECT in_commons FROM institution_reports WHERE id=?', rid)[0], 0)
        ancora = self.county('reporter:cms-cost-report:314005', 'located', 'cms-cost-report:825601')
        self.assertEqual(ancora[:3], ('34007', 'placed', 'resolved'))
        self.assertTrue(ancora[4].startswith('Census geocoder'))
        self.assertEqual(self.county('reporter:cms-cost-report:314005', 'provider_file', 'cms-cost-report:825601')[:2], ('34001', 'conflicts'))
        self.assertEqual(self.county('reporter:cms-cost-report:314005', 'as_filed', 'cms-cost-report:825601')[:2], ('34007', 'confirmed'))
        self.assertEqual(self.county('provider:390139', 'provider_file')[:2], ('42045', 'conflicts'))
        self.assertEqual(self.county('reporter:cms-cost-report:390139', 'located', 'cms-cost-report:826550')[:3], ('42091', 'placed', 'resolved'))

    def test_reviewed_location_fallbacks_keep_the_published_cell(self):
        cooper = 'reporter:cms-cost-report:310014'
        for report in ('794420', '827623', '825412'):
            rid = 'cms-cost-report:' + report
            located = self.county(cooper, 'located', rid)
            self.assertEqual(located[:3], ('34007', 'placed', 'resolved'))
            self.assertIn('Reviewed location record', located[4])
            self.assertEqual(self.county(cooper, 'as_filed', rid)[1:4], ('missing', 'resolved', 'U.S.A.'))
        reviewed = self.one("SELECT COUNT(*) FROM institution_counties WHERE use='located' AND method LIKE 'Reviewed location record%'")[0]
        self.assertEqual(reviewed, 17)

    def test_inspira_keeps_mailing_and_facility_relationships(self):
        filer = 'reporter:irs-990:210634484'
        mailing = self.county(filer, 'mailing')
        self.assertEqual(mailing[:3], ('34011', 'retained', 'resolved'))
        note = self.one("SELECT note FROM institution_counties WHERE entity_id=? AND use='mailing' AND report_id=''", filer)[0]
        self.assertIn('Gloucester', note)
        links = {row[0]: row[1:] for row in self.db.execute(
            "SELECT to_id,valid_from,valid_to FROM institution_links WHERE from_id=? AND relationship='lists_facility_schedule_h'", (filer,))}
        self.assertEqual(links, {'site:nj:NJ310069': ('2019-01-01', '2024-12-31'),
                                 'site:nj:historical-inspira-woodbury': ('2019-01-01', '2024-12-31')})
        self.assertEqual(self.county('site:nj:NJ310069', 'located')[:3], ('34015', 'placed', 'resolved'))
        self.assertEqual(self.one("SELECT relationship FROM institution_links WHERE from_id='site:nj:NJ310069' AND to_id=?", filer)[0],
                         'billing-organization')

    def test_unconfirmed_counties_stay_unresolved(self):
        unresolved = {row[0] for row in self.db.execute("SELECT DISTINCT use FROM institution_counties WHERE status='unresolved'")}
        self.assertEqual(unresolved, {'mailing'})
        self.assertEqual(self.county('reporter:irs-990:231352160', 'mailing', 'irs-990:201101339349303065')[1:3], ('unverified', 'unresolved'))
        # A filed county that the Provider of Services file contradicts, with no address review, is not decided.
        build = identity.Build()
        report = {'id': 'cms-cost-report:1', 'state': 'PA', 'source_url': 'https://example.org/cms', 'in_commons': 1}
        row = {'ccn': '399999', 'report': '1', 'filed_county': 'BUCKS', 'pos_county_fips': '42091', 'cms_row': '2',
               'pos_quarter': '2024-Q2', 'pos_row': '9', 'pos_city': 'X', 'pos_url': 'https://example.org/pos'}
        identity.located_county(build, 'reporter:x', report, row, None, '2026-12-13', None)
        located = build.counties[('reporter:x', 'cms-cost-report:1', 'located')]
        self.assertEqual((located['county_fips'], located['decision'], located['status']), ('42017', 'placed', 'unresolved'))
        self.assertEqual(build.counties[('reporter:x', 'cms-cost-report:1', 'provider_file')]['status'], 'unresolved')
        row['filed_county'] = 'MONTGOMERY'
        identity.located_county(build, 'reporter:x', report, row, None, '2026-12-13', None)
        self.assertEqual(build.counties[('reporter:x', 'cms-cost-report:1', 'located')]['status'], 'resolved')

    def test_links_are_dated_where_the_evidence_has_dates(self):
        link = self.one("SELECT valid_from,valid_to FROM institution_links WHERE from_id='reporter:cms-cost-report:310014' "
                        "AND relationship='files_cost_report_for'")
        self.assertEqual(link, ('2022-01-01', '2024-12-31'))
        observed = self.one("SELECT observed FROM institution_links WHERE from_id='site:nj:NJ10301' AND to_id='provider:310057'")[0]
        self.assertRegex(observed, r'^\d{4}-\d{2}$')
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_links WHERE relationship='price_index_publisher' "
                                  "AND to_id='organization:virtua-health'")[0], 5)
        self.assertEqual(self.one('SELECT COUNT(*) FROM institution_links WHERE evidence_url NOT LIKE ?', 'https://%')[0], 0)


if __name__ == '__main__':
    unittest.main()
