"""Regression checks for the public hospital coverage snapshot."""
from collections import Counter
import json
import unittest

import build


class CoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.matrix = json.loads((build.HERE / 'matrix.json').read_text())
        cls.sites = {s['id']: s for s in cls.matrix['sites']}
        cls.sources = {s['source_id']: s for s in cls.matrix['sources']}

    def test_shared_ein_links_returns_at_organization_scope(self):
        capital = ("nj:NJ11102", "nj:NJ11104")
        for site_id in capital:
            matches = [row for row in self.sites[site_id]["domains"]["finance"]["matches"]
                       if row["source_id"] in ("regional:irs-990-hospital-filings", "irs-form-990-compensation")]
            self.assertTrue(any(row["subject_id"] == "filing-organization:223548695" for row in matches))
            self.assertTrue(any(row["source_id"] == "regional:irs-990-hospital-filings" for row in matches))
            self.assertTrue(all(row["scope"] == "organization" for row in matches))
        self.assertFalse(any(r["subject_id"] == "filing-organization:223548695"
                             for r in self.sites["nj:NJ22345C"]["domains"]["finance"]["matches"]))


    def test_every_roster_entry_has_every_domain(self):
        sites = list(build.read_jsonl(build.HERE / 'roster' / 'sites.jsonl'))
        self.assertEqual(len(sites), len(self.sites))
        self.assertEqual({s['county_fips'] for s in sites if s['in_hospital_denominator']}, build.COUNTIES)
        for roster in sites:
            site = self.sites[roster['site_id']]
            self.assertEqual(site['in_hospital_denominator'], roster['in_hospital_denominator'])
            self.assertEqual(list(site['domains']), list(build.DOMAINS))
            self.assertEqual(site['county_fips'], roster['county_fips'])

    def test_scope_and_status_evidence(self):
        assigned = set()
        for site in self.sites.values():
            for domain, cell in site['domains'].items():
                status = cell['status']
                self.assertIn(status, {'matched', 'lookup_only', 'no_match', 'not_applicable'})
                if status != 'matched':
                    self.assertTrue(cell['note'])
                self.assertEqual(status == 'matched', any(m['availability'] in build.GOOD for m in cell['matches']))
                for m in cell['matches']:
                    self.assertIn(m['source_id'], self.sources)
                    self.assertIn(m['scope'], build.SCOPES)
                    self.assertTrue(m['evidence_url'].startswith('https://'))
                    self.assertTrue(m['record_url'].startswith('https://'))
                    self.assertTrue(m['evidence_locator'])
                    assigned.add((domain, m['source_id'], m['subject_id']))
        unresolved = [(u['domain'], u['source_id'], u['subject_id']) for u in self.matrix['unmatched']]
        self.assertEqual(len(unresolved), len(set(unresolved)))
        self.assertFalse(assigned.intersection(unresolved))

    def test_outside_county_provider_retains_source_geography(self):
        folder = build.WAVES / 'hospital-quality-linked'
        observations = list(build.read_jsonl(folder / 'records.jsonl'))
        self.assertTrue(all(r['county_fips'] is None and r['fields']['county_as_reported'] for r in observations))
        self.assertTrue(all(r['fields']['reporting_scope'] == 'CMS reporting provider' for r in observations))
        self.assertEqual(len(observations), len({r['id'] for r in observations}))
        overall = [r for r in observations if r['record_type'] == 'hospital-overall-stars']
        inspira = next(r for r in overall if r['subject_id'] == 'facility:310069')
        self.assertEqual((inspira['fields']['county_as_reported'], inspira['fields']['value']), ('SALEM', 3))
        links = self.sites['nj:NJ310069']['domains']['quality']['matches']
        result = next(m for m in links if m['source_id'] == inspira['source_id'])
        self.assertEqual((result['subject_id'], result['scope']), ('facility:310069', 'provider'))
        for site_id in ('nj:NJ10401','nj:NJ10403','nj:NJ10802-1'):
            self.assertTrue(any(m['subject_id'] == 'facility:310086' and m['scope'] == 'provider'
                                for m in self.sites[site_id]['domains']['quality']['matches']))

    def test_public_price_files_and_selected_codes(self):
        price = json.loads((build.HERE / 'price-corpus.json').read_text())
        self.assertIn('/releases/tag/', price['url'])
        files = {r['id']: r for r in price['files']}
        received = {}
        for site in self.sites.values():
            for m in site['domains']['prices']['matches']:
                if m['source_id'] != build.PRICE_CORPUS:
                    if m['availability'] == 'values' and m['source_id'].startswith('prices-'):
                        self.assertEqual(m['coverage_basis'], 'selected_codes')
                    continue
                file = files[m['subject_id'].removeprefix('price-file:')]
                indexed = file['full_price_status'] == 'indexed' and file['numeric_charge_rows'] > 0
                self.assertEqual(m['coverage_basis'], 'indexed_mrf' if indexed else 'file_lookup')
                self.assertTrue(m['visibility_source_ids'])
                self.assertTrue(all(self.sources[s]['track'] == 'hospital-prices' for s in m['visibility_source_ids']))
                received[file['id']] = m['availability']
        self.assertEqual(set(files), set(received))
        self.assertEqual(Counter(received.values()), Counter(values=35, lookup=53))

    def test_shared_ccn_documents_keep_their_reporting_scope(self):
        cases = [('pa:campus-temple-women-families','facility:390027'),
                 ('pa:campus-hup-cedar','facility:390111'),
                 ('pa:campus-quakertown','facility:390035')]
        for site, provider in cases:
            links = [m for m in self.sites[site]['domains']['chna']['matches'] if m['subject_id'] == provider]
            self.assertTrue(links)
            for link in links:
                self.assertNotEqual(link['scope'], 'site')

    def test_normalized_prices_respect_the_named_file_scope(self):
        seen = {}
        for site in self.sites.values():
            for row in site['domains']['prices']['matches']:
                if row['source_id'] == build.NORMALIZED_PRICES:
                    self.assertEqual(row['coverage_basis'], 'normalized_prices')
                    self.assertEqual(row['availability'], 'values')
                    seen.setdefault(row['subject_id'], set()).add(site['id'])
        self.assertEqual(len(seen), 56)
        self.assertEqual(seen['facility:390027'], {'pa:campus-temple-episcopal'})
        self.assertEqual(seen['facility:310022'], {'nj:NJ310022'})
        self.assertEqual(seen['facility:310086'], {'nj:NJ10403'})
        self.assertEqual(seen['facility:390035'], {'pa:170301'})
        self.assertEqual(seen['facility:392027'], {'pa:120101'})

    def test_direct_price_file_can_cover_two_named_campuses(self):
        locations = ['pa:51440101','pa:campus-christianacare-aston']
        files = [{m['subject_id'] for m in self.sites[site]['domains']['prices']['matches']
                  if m['source_id'] == build.PRICE_CORPUS and m['scope'] == 'reporting_unit'} for site in locations]
        self.assertEqual(len(files[0] & files[1]), 1)

    def test_va_stations_remain_provider_scoped(self):
        for site_id, station in [('pa:7404VA', '542'), ('pa:7401VA', '642')]:
            va = [r for r in self.sites[site_id]['domains']['quality']['matches']
                  if r['source_id'].startswith('va-vac3-')]
            self.assertEqual(len(va), 6)
            self.assertEqual({(r['subject_id'],r['scope']) for r in va}, {('va-station:'+station, 'provider')})

    def test_no_synthetic_leapfrog_scores(self):
        for site in self.sites.values():
            for m in site['domains']['leapfrog']['matches']:
                self.assertNotIn(m['availability'], build.GOOD)

    def test_grade_type_exclusions_and_survey_lookups_are_separate(self):
        cell = self.sites['pa:550401']['domains']['leapfrog']
        self.assertEqual(cell['status'], 'not_applicable')
        self.assertEqual({m['coverage_basis'] for m in cell['matches']},
                         {'grade_type_exclusion','survey_profile_lookup'})
        cells = [s['domains']['leapfrog'] for s in self.sites.values() if s['in_hospital_denominator']]
        self.assertEqual(sum(cell['status'] == 'not_applicable' for cell in cells), 45)

    def test_numeric_rows_preserve_site_and_provider_identities(self):
        for source in ('regional:cms-hospital-cost-report-2024', 'regional:cms-hospital-readmissions-2026-11'):
            entries = [m for site in self.sites.values() for cell in site['domains'].values() for m in cell['matches']
                       if m['source_id'] == source]
            self.assertTrue(entries)
            self.assertTrue(all(m['scope'] == 'provider' and m['subject_id'].startswith('facility:') for m in entries))


if __name__ == '__main__':
    unittest.main()
