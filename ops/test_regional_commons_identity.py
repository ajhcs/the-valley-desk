import json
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
        # Shared price-file hosts: a hosting relationship, never an owner or health system.
        self.assertEqual(kinds['price_file_host'], 14)
        self.assertNotIn('organization', kinds)
        # 78 cost-report providers (three Reading reports included) and 58 IRS filers.
        self.assertEqual(kinds['financial_reporter'], 136)
        namespaces = dict(self.db.execute('SELECT namespace,group_concat(DISTINCT e.kind) FROM institution_identifiers i '
                                          'JOIN institution_entities e ON e.id=i.entity_id GROUP BY namespace'))
        self.assertEqual(namespaces['roster-site'], 'site')
        self.assertEqual(namespaces['cms-ccn'], 'medicare_provider')
        self.assertEqual(namespaces['cms-cost-report-provider'], 'financial_reporter')
        self.assertEqual(namespaces['price-index-host'], 'price_file_host')
        self.assertIn(namespaces['irs-ein'], {'financial_reporter,site', 'site,financial_reporter'})

    def test_osha_establishment_numbers_tie_to_hospitals_or_give_a_reason(self):
        import csv
        import json
        with identity.OSHA_TABLE.open(newline='') as handle:
            table = list(csv.DictReader(handle))
        records = [json.loads(line) for line in
                   (identity.ROOT / 'scripts/regional-data/waves/hospital-workforce/records.jsonl').read_text().splitlines()]
        numbers = {r['fields']['establishment_id'] for r in records}
        self.assertEqual(len(table), 313)
        self.assertEqual({row['establishment_id'] for row in table}, numbers)
        # A number has a hospital, or the reason it has none.
        for row in table:
            self.assertTrue(row['hospital_ccn'] or row['note'], row['establishment_id'])
        tied = [row for row in table if row['hospital_ccn']]
        stored = dict(self.db.execute("SELECT identifier,entity_id FROM institution_identifiers WHERE namespace='osha-establishment'"))
        self.assertEqual(len(stored), len(tied))
        self.assertEqual(stored['160294'], 'provider:310029')
        roles = dict(self.db.execute("SELECT identifier,role FROM institution_identifiers WHERE namespace='osha-establishment'"))
        self.assertEqual(roles['1452094'], 'whole company')
        # Every record says which hospital it belongs to, or none.
        by_number = {row['establishment_id']: row['hospital_ccn'] or None for row in table}
        self.assertTrue(all(r['fields']['hospital_ccn'] == by_number[r['fields']['establishment_id']] for r in records))

    def test_reports_match_the_loaded_datasets_and_count_once(self):
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_reports WHERE source LIKE 'regional:cms-%' AND in_commons=1")[0], 224)
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_reports WHERE source='regional:irs-990-hospital-filings'")[0], 845)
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
            # "U.S.A." is a placeholder that names no county, not a blank cell.
            self.assertEqual(self.county(cooper, 'as_filed', rid)[1:4], ('placeholder', 'resolved', 'U.S.A.'))
        reviewed = self.one("SELECT COUNT(*) FROM institution_counties WHERE use='located' AND method LIKE 'Reviewed location record%'")[0]
        self.assertEqual(reviewed, 17)

    def test_blank_and_placeholder_county_cells_stay_distinct(self):
        # Expectations from the identity input's own filed cells, not from the staged rows.
        import csv
        with (identity.IDENTITY / 'provider-file-counties.csv').open(newline='') as stream:
            filed = {'cms-cost-report:' + r['report']: r['filed_county'] for r in csv.DictReader(stream)}
        staged = dict(self.db.execute("SELECT report_id,decision FROM institution_counties WHERE use='as_filed'"))
        blank = {rid for rid, cell in filed.items() if not cell.strip()}
        placeholder = {rid for rid, cell in filed.items() if cell.strip().upper() in ('USA', 'U.S.A.')}
        self.assertTrue(blank and placeholder)
        self.assertEqual({rid for rid, d in staged.items() if d == 'missing'}, blank & staged.keys())
        self.assertEqual({rid for rid, d in staged.items() if d == 'placeholder'}, placeholder & staged.keys())
        notes = dict(self.db.execute("SELECT report_id,note FROM institution_counties WHERE use='located'"))
        for rid in placeholder & staged.keys():
            self.assertIn('a placeholder that names no county', notes[rid])
            self.assertNotIn('blank', notes[rid])
        for rid in blank & staged.keys():
            if 'reviewed location record places' in notes[rid]:
                self.assertIn('The county cell is blank', notes[rid])

    def test_inspira_keeps_mailing_and_facility_relationships(self):
        filer = 'reporter:irs-990:210634484'
        mailing = self.county(filer, 'mailing')
        self.assertEqual(mailing[:3], ('34011', 'retained', 'resolved'))
        note = self.one("SELECT note FROM institution_counties WHERE entity_id=? AND use='mailing' AND report_id=''", filer)[0]
        self.assertIn('Gloucester', note)
        links = {row[0]: row[1:] for row in self.db.execute(
            "SELECT to_id,valid_from,valid_to FROM institution_links WHERE from_id=? AND relationship='lists_facility_schedule_h'", (filer,))}
        self.assertEqual(links, {'site:nj:NJ310069': ('2019-01-01', '2025-12-31'),
                                 'site:nj:historical-inspira-woodbury': ('2019-01-01', '2024-12-31')})
        self.assertEqual(self.county('site:nj:NJ310069', 'located')[:3], ('34015', 'placed', 'resolved'))
        self.assertEqual(self.one("SELECT relationship FROM institution_links WHERE from_id='site:nj:NJ310069' AND to_id=?", filer)[0],
                         'billing-organization')

    def test_unconfirmed_counties_stay_unresolved(self):
        unresolved = {row[0] for row in self.db.execute("SELECT DISTINCT use FROM institution_counties WHERE status='unresolved'")}
        self.assertEqual(unresolved, {'mailing'})
        # The mailing county of a return with a blank county is filled from the mailing address on the return itself.
        self.assertEqual(self.county('reporter:irs-990:231352160', 'mailing', 'irs-990:201101339349303065')[1:3], ('retained', 'resolved'))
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

    def test_shared_price_file_hosting_supports_only_a_hosting_link(self):
        hosts = {row[0] for row in self.db.execute("SELECT id FROM institution_entities WHERE kind='price_file_host'")}
        self.assertTrue(hosts)
        relationships = {row[0] for row in self.db.execute(
            'SELECT DISTINCT relationship FROM institution_links WHERE to_id IN (%s) OR from_id IN (%s)'
            % (','.join('?' * len(hosts)), ','.join('?' * len(hosts))), [*hosts, *hosts])}
        self.assertEqual(relationships, {'price_file_hosted_by'})
        # Hosts link only to sites: never to providers, reporters or reports, so no amount follows them.
        self.assertEqual({row[0] for row in self.db.execute(
            "SELECT DISTINCT e.kind FROM institution_links l JOIN institution_entities e ON e.id=l.from_id WHERE l.relationship='price_file_hosted_by'")}, {'site'})
        self.assertFalse(self.one("SELECT COUNT(*) FROM institution_reports WHERE reporter_id LIKE 'price-file-host:%'")[0])
        for (locator,) in self.db.execute("SELECT evidence_locator FROM institution_links WHERE relationship='price_file_hosted_by'"):
            self.assertIn('Hosting only', locator)

    def test_unresolved_irs_mailing_counties_stay_visible(self):
        filings = json.loads((identity.IRS / 'filings.json').read_text())
        expected = {('reporter:irs-990:' + f['ein'], 'irs-990:' + f['return_id']) for f in filings if not f.get('county_fips')}
        found = set(self.db.execute("SELECT entity_id,report_id FROM institution_counties WHERE status='unresolved' AND report_id<>''"))
        self.assertEqual(found, expected)
        self.assertTrue(all(self.county(entity, 'mailing', report)[1] == 'unverified' for entity, report in expected))

    def test_loaded_reports_use_the_commons_county_rule(self):
        records = {r['source_record_id']: r for r in identity.lines(identity.UTILIZATION)
                   if r['source_id'].startswith('cms-hospital-utilization-')}
        for report_id, county, status in self.db.execute(
                "SELECT r.source_record_id,c.county_fips,c.status FROM institution_reports r JOIN institution_counties c "
                "ON c.report_id=r.id AND c.use='located' WHERE r.source LIKE 'regional:cms-%' AND r.in_commons=1"):
            if status == 'resolved':
                self.assertEqual(county, records[report_id]['county_fips'], report_id)

    def test_links_are_dated_where_the_evidence_has_dates(self):
        link = self.one("SELECT valid_from,valid_to FROM institution_links WHERE from_id='reporter:cms-cost-report:310014' "
                        "AND relationship='files_cost_report_for'")
        self.assertEqual(link, ('2022-01-01', '2024-12-31'))
        observed = self.one("SELECT observed FROM institution_links WHERE from_id='site:nj:NJ10301' AND to_id='provider:310057'")[0]
        self.assertRegex(observed, r'^\d{4}-\d{2}$')
        self.assertEqual(self.one("SELECT COUNT(*) FROM institution_links WHERE relationship='price_file_hosted_by' "
                                  "AND to_id='price-file-host:www.virtua.org'")[0], 5)
        self.assertEqual(self.one('SELECT COUNT(*) FROM institution_links WHERE evidence_url NOT LIKE ?', 'https://%')[0], 0)


if __name__ == '__main__':
    unittest.main()
