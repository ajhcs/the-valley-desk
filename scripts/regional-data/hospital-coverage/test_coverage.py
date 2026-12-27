"""Regression checks for the public hospital coverage snapshot."""
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re
import unittest

import build
import gaps


class CoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.matrix = json.loads((build.HERE / 'matrix.json').read_text())
        cls.sites = {s['id']: s for s in cls.matrix['sites']}
        cls.sources = {s['source_id']: s for s in cls.matrix['sources']}

    def test_reviewed_facts_keep_numeric_scope_and_do_not_upgrade_file_access(self):
        for record in build.read_jsonl(build.WAVES / 'hospital-evidence' / 'records.jsonl'):
            domain = build.REVIEWED_EVIDENCE[record['record_type']]
            cell = self.sites[record['subject_id']]['domains'][domain]
            matches = [m for m in cell['matches'] if m['source_id'] == record['source_id']]
            self.assertEqual(len(matches), 1)
            match = matches[0]
            self.assertEqual(match['scope'], record['fields']['reporting_scope'])
            self.assertEqual(match['availability'], 'values')
            if domain == 'prices':
                self.assertEqual(match['coverage_basis'], 'selected_codes')

    def test_numeric_evidence_and_scope_guard(self):
        record = next(build.read_jsonl(build.WAVES / 'hospital-evidence' / 'records.jsonl'))
        domain = build.REVIEWED_EVIDENCE[record['record_type']]
        for value in (None, '0', False, float('nan')):
            other = dict(record, fields=dict(record['fields'], value=value))
            self.assertEqual(build.availability(other), 'unavailable')
        groups = {}
        build.add_wave_group(groups, domain, record)
        different = 'organization' if record['fields']['reporting_scope'] == 'site' else 'site'
        with self.assertRaisesRegex(ValueError, 'Conflicting reporting scopes'):
            build.add_wave_group(groups, domain, dict(record, fields=dict(record['fields'], reporting_scope=different)))

    def test_gap_queue_counts_holds_and_keeps_roster_changes_separate(self):
        base = dict.fromkeys(gaps.FIELDS, 'matched')
        row = dict(base, site_name='A', county='Bucks', price_coverage='selected_codes_only',
                   site_url='https://example.org/a', roster_url='https://example.org/b')
        summary, queue = gaps.audit({'a':dict(row, prices='held'),
            'b':dict(row, prices='lookup_only', quality='no_match'), 'c':row}, {'a':row, 'd':row})
        self.assertEqual((summary['complete'], summary['missing_one']), (1, 1))
        self.assertEqual(summary['removed_sites'], ['d'])
        self.assertEqual(summary['added_sites'], ['b','c'])
        self.assertEqual(summary['changes'], [dict(site_id='a', domain='prices', before='matched', after='held')])
        self.assertEqual([q['missing_count'] for q in queue], [1,2])

    def test_rebuild_matches_published_matrix(self):
        here = build.HERE
        rebuilt = build.build(here/'roster', here/'links', here/'price-corpus.json')
        raw = json.dumps(rebuilt, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n'
        self.assertTrue(raw == (here/'matrix.json').read_text(), 'Rebuild the hospital coverage matrix')

    def test_workplace_injuries_require_establishment_records(self):
        def domains(kind):
            return list(build.classifications('hospital-workforce', {'record_type': kind}))

        self.assertEqual(domains('occupational-injury-summary'), ['workforce'])
        self.assertEqual(domains('hospital-staffing-cost-report'), [])
        self.assertEqual(domains('unclassified'), [])
        injuries = {(row['source_id'], row['subject_id']) for path in
                    (build.WAVES/'hospital-workforce').glob('records*.jsonl') for row in build.read_jsonl(path)
                    if row['record_type'] == 'occupational-injury-summary'}
        matched = [m for site in self.sites.values() for m in site['domains']['workforce']['matches']]
        self.assertTrue(matched)
        for m in matched + [m for m in self.matrix['unmatched'] if m['domain'] == 'workforce']:
            self.assertIn((m['source_id'], m['subject_id']), injuries)
            self.assertEqual(m['scope'], 'establishment')

    def test_schedule_h_evidence_follows_the_cited_return_and_filer(self):
        filings = {f['return_id']: f for f in json.loads((build.HERE.parent/'irs-990'/'filings.json').read_text())}
        links = list(build.read_jsonl(build.HERE/'links'/'irs-990-filers.jsonl'))
        self.assertTrue(links)
        sites = {s['site_id']: s for s in build.read_jsonl(build.HERE/'roster/sites.jsonl')}
        identities, _ = build.roster_indices(sites, build.read_jsonl(build.HERE/'roster/identities.jsonl'))
        licenses = build.schedule_h_licenses(identities)
        for link in links:
            build.check_filer_link(link, filings, sites, licenses)
            number = re.search(r'\breturn (\d{18})\b', link['source_locator'])[1]
            citation = filings[number]
            matches = [m for m in self.sites[link['site_id']]['domains']['finance']['matches']
                       if (m['source_id'], m['subject_id']) == (link['source_id'], link['subject_id'])]
            self.assertEqual(len(matches), 1)
            m, = matches
            self.assertEqual((m['evidence_url'], m['evidence_locator']), (citation['archive'], link['source_locator']))
            if link['source_id'] == 'regional:irs-990-hospital-filings':
                self.assertEqual(m['record_url'], filings[m['record_locator']]['archive'])
        for change in ({'subject_id': 'filing-organization:000000000'}, {'scope': 'site'},
                       {'evidence_url': 'https://example.org/wrong.zip'}, {'source_locator': 'Schedule H'}):
            with self.assertRaisesRegex(ValueError, 'Schedule H'):
                build.check_filer_link(links[0] | change, filings, sites, licenses)

    def test_schedule_h_rejects_shared_campus_wrong_address_and_conflicting_scope(self):
        filings = {f['return_id']: f for f in json.loads((build.HERE.parent/'irs-990'/'filings.json').read_text())}
        sites = {s['site_id']: s for s in build.read_jsonl(build.HERE/'roster/sites.jsonl')}
        identities, _ = build.roster_indices(sites, build.read_jsonl(build.HERE/'roster/identities.jsonl'))
        licenses = build.schedule_h_licenses(identities)
        links = list(build.read_jsonl(build.HERE/'links'/'irs-990-filers.jsonl'))
        shared = next(r for r in links if r['site_id'] == 'pa:910401')
        address = next(r for r in links if r['site_id'] == 'pa:051001')
        loc = shared['source_locator']
        for bad in (dict(shared, site_id='pa:campus-suburban-behavioral'), dict(address, site_id='pa:21890101'),
                    dict(shared, source_locator=loc.replace('year ended ', 'year ended 1900-01-01 or ')),
                    dict(shared, source_locator=loc.replace('the filing organization.', 'this site.'))):
            with self.subTest(link=bad), self.assertRaisesRegex(ValueError, 'Schedule H'):
                build.check_filer_link(bad, filings, sites, licenses)

    def test_quality_citation_follows_first_reportable_measure(self):
        def row(label, status, value):
            return dict(source_id='series', subject_id='facility:1', record_type='inpatient-rehabilitation-quality',
                        fields={'value': value}, status=status, source_url='https://example.org/' + label,
                        source_locator=label)

        hidden, missing = row('hidden', 'suppressed', 7), row('missing', 'unavailable', None)
        zero, later = row('zero', 'reported', 0), row('later', 'reported', 9)
        for sequence in ((hidden, missing, zero, later), (zero, missing, later, hidden)):
            groups = {}
            for record in (*sequence, dict(hidden, subject_id='facility:2'), dict(hidden, source_id='other')):
                build.add_wave_group(groups, 'quality', record)
            current = groups.pop(('quality', 'series', 'facility:1'))
            self.assertEqual((current.scope, current.availability), ('provider', 'values'))
            self.assertEqual((current.evidence_url, current.source_locator), (zero['source_url'], 'zero'))
            self.assertEqual(len(groups), 2)
            self.assertTrue(all(g.availability == 'unavailable' for g in groups.values()))

    def test_quality_citations_resolve_to_value_records(self):
        matches = [m for site in self.sites.values() for m in site['domains']['quality']['matches']
                   if m['availability'] == 'values']
        expected = {(m['source_id'], m['subject_id'], m['record_url'], m['record_locator']) for m in matches}
        for track in {self.sources[m['source_id']]['track'] for m in matches}:
            for path in (build.WAVES / track).glob('records*.jsonl'):
                for r in build.read_jsonl(path):
                    if build.availability(r) == 'values':
                        expected.discard((r['source_id'], r['subject_id'], r['source_url'], r['source_locator']))
        self.assertEqual(expected, set())

    def test_long_term_care_quality_reporting_provider(self):
        for site in ("nj:NJ23471A", "pa:120101", "pa:22460101", "pa:campus-kindred-havertown"):
            matches = [m for m in self.sites[site]['domains']['quality']['matches']
                       if m['source_id'] == 'cms-ltch-quality-2026-09']
            self.assertTrue(matches, site)
            self.assertTrue(all(m['scope'] == 'provider' and m['availability'] == 'values' for m in matches))

    def test_rehabilitation_quality_provider_matches(self):
        for site in ("nj:NJ21126", "nj:NJ313032", "pa:540201", "pa:135301", "pa:23760101"):
            matches = [m for m in self.sites[site]['domains']['quality']['matches']
                       if m['source_id'] == 'cms-irf-quality-2026-09']
            self.assertTrue(matches, site)
            self.assertTrue(all(m['scope'] == 'provider' and m['availability'] == 'values' for m in matches))

    def test_major_injury_fall_rates_use_provider_counts(self):
        for program, size, measure in [('irf', 5, 'I_013_01'), ('ltch', 3, 'L_012_01')]:
            path = build.WAVES / ('hospital-quality-' + program) / 'records.jsonl'
            rows = {r['source_record_id']: r for r in build.read_jsonl(path)}
            rates = [r for key, r in rows.items() if key.endswith(measure + '_OBS_RATE')]
            self.assertEqual(len(rates), size)
            for row in rates:
                provider, fields = row['source_record_id'].split('|')[0], row['fields']
                numerator, denominator = (rows[f'{provider}|{measure}_{part}']['fields']['value']
                                          for part in ('NUMERATOR', 'DENOMINATOR'))
                self.assertAlmostEqual(fields['value'], 100 * numerator / denominator, delta=.005)
                self.assertEqual(build.availability(row), 'values')
                self.assertEqual(build.availability({**row, 'fields': {**fields, 'value': None}}), 'unavailable')

    def test_psychiatric_quality_provider_matches(self):
        expected = {"nj:NJ50311", "nj:NJ50310", "nj:NJ22265", "pa:26120101",
                    "pa:14160101", "pa:08460100", "pa:16340100", "pa:06270100",
                    "pa:58030100", "pa:23830101", "pa:24810101"}
        for site in expected:
            matches = [m for m in self.sites[site]['domains']['quality']['matches']
                       if m['source_id'] == 'cms-ipf-quality-2026-11']
            self.assertTrue(matches, site)
            self.assertTrue(all(m['scope'] == 'provider' and m['availability'] == 'values' for m in matches))
        self.assertFalse(any(m['source_id'] == 'cms-ipf-quality-2026-11'
                             for m in self.sites['pa:04830100']['domains']['quality']['matches']))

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

    def test_provider_with_an_outside_mailing_county_uses_its_roster_county(self):
        self.assertEqual((build.WAVES / 'hospital-quality-linked' / 'records.jsonl').read_text(), '')
        observations = [r for path in (build.WAVES / 'hospital-quality').glob('records*.jsonl')
                        for r in build.read_jsonl(path) if r['subject_id'] == 'facility:310069']
        self.assertEqual({(r['county_fips'], r['fields']['county_as_reported']) for r in observations}, {('34015', 'SALEM')})
        inspira = next(r for r in observations if r['record_type'] == 'hospital-overall-stars')
        self.assertEqual(inspira['fields']['value'], 3)
        links = self.sites['nj:NJ310069']['domains']['quality']['matches']
        result = next(m for m in links if m['source_id'] == inspira['source_id'])
        self.assertEqual((result['subject_id'], result['scope']), ('facility:310069', 'provider'))
        for site_id in ('nj:NJ10401','nj:NJ10403','nj:NJ10802-1'):
            self.assertTrue(any(m['subject_id'] == 'facility:310086' and m['scope'] == 'provider'
                                for m in self.sites[site_id]['domains']['quality']['matches']))

    def test_public_price_files_and_selected_codes(self):
        price = json.loads((build.HERE / 'price-corpus.json').read_text())
        self.assertIn('/api/data/v1/hospital-prices', price['url'])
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
        self.assertEqual(Counter(received.values()), Counter(values=75, lookup=13))
        for identifier, rows in [('552a7bcad5ca5330',8773), ('b38dd06063509a07',590)]:
            self.assertEqual(received[identifier],'values')
            self.assertEqual(files[identifier]['numeric_charge_rows'],rows)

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
        for source in ('regional:cms-hospital-cost-report-2024', 'cms-hospital-readmissions-2026-11'):
            entries = [m for site in self.sites.values() for cell in site['domains'].values() for m in cell['matches']
                       if m['source_id'] == source]
            self.assertTrue(entries)
            self.assertTrue(all(m['scope'] == 'provider' and m['subject_id'].startswith('facility:') for m in entries))


def cost_report(values, *, status='reported', shape='finance', suppressed=()):
    """A synthetic CMS cost report row with six USD amounts."""
    labels = ['net_patient_revenue', 'less_total_operating_expense', 'net_income_from_service_to_patients',
              'cost_of_charity_care', 'cost_of_uncompensated_care', 'total_assets']
    if shape == 'supplement':
        fields = {'amounts_usd': dict(zip(labels, values))}
    else:
        fields = {k: {'value': v, 'unit': 'USD', **({'status': 'suppressed'} if k in suppressed else {})} for k, v in zip(labels, values)}
    return {'record_type': 'hospital-provider-cost-report', 'status': status, 'source_id': 'cms-test', 'subject_id': 'facility:999999',
            'source_url': 'https://example.org/cms', 'source_locator': 'rpt_rec_num 1', 'county_fips': '42101', 'fields': fields}


class FinancialAvailability(unittest.TestCase):
    """A filing proves a report exists; only a reported amount is financial evidence."""

    def test_amounts_decide_availability(self):
        blank = [None] * 6
        cases = {
            'zero': ([0, None, None, None, None, None], 'values'),
            'negative': ([None, None, -176762784, None, None, None], 'values'),
            'partial': ([374060989, None, None, None, None, None], 'values'),
            'all blank': (blank, 'unavailable'),
            'float zero': ([0.0, None, None, None, None, None], 'values'),
        }
        for name, (values, expected) in cases.items():
            for shape in ('finance', 'supplement'):
                with self.subTest(name, shape=shape):
                    self.assertEqual(build.availability(cost_report(values, shape=shape)), expected)
        self.assertEqual(build.availability(cost_report([5, None, None, None, None, None], suppressed={'net_patient_revenue'})), 'unavailable')
        self.assertEqual(build.availability(cost_report([5] * 6, status='unavailable')), 'unavailable')
        for odd in (True, float('nan'), float('inf'), '0', 'Not Available'):
            self.assertFalse(build.is_amount(odd), odd)

    def test_several_reports_for_one_provider_aggregate_in_any_order(self):
        for rows, expected in (([None] * 6, [None] * 6), 'unavailable'), (([None] * 6, [0] + [None] * 5), 'values'):
            for order in (rows, rows[::-1]):
                groups = {}
                for values in order:
                    build.add_wave_group(groups, 'finance', cost_report(values))
                (group,) = groups.values()
                self.assertEqual(group.availability, expected)


class CostReportEditions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.matrix = json.loads((build.HERE / 'matrix.json').read_text())
        catalog = json.loads((build.HERE.parent / 'seed.json').read_text())
        cls.editions = sorted(m[1] for s in catalog if (m := re.fullmatch(r'regional:cms-hospital-cost-report-(\d{4})', s['id'])))
        cls.utilization = list(build.read_jsonl(build.WAVES / 'hospital-utilization' / 'records.jsonl'))
        cls.finance = list(build.read_jsonl(build.WAVES / 'healthcare-finance' / 'records.jsonl'))
        cls.numeric = list(build.read_jsonl(build.HERE / 'numeric-subjects.jsonl'))

    def reports(self, year):
        """Reviewed reports of one edition: the utilization series uses the Commons county rule."""
        rows = [r for r in self.utilization if r['source_id'] == f'cms-hospital-utilization-{year}']
        keys = Counter(r['source_record_id'] for r in rows)
        self.assertEqual([k for k, n in keys.items() if n > 1], [])
        return {r['source_record_id']: r for r in rows}

    def test_duplicate_finance_editions_require_complete_matching_reports(self):
        # One provider has two reports. Only the second has an amount, and zero counts.
        source = 'cms-hospital-cost-report-2024'
        fields = dict(cms_certification_number='000007', release_year=2024, amounts_usd={'assets': None})
        first = dict(source_id=source, subject_id='facility:000007', county_fips='42101',
                     source_url='https://example.org/2024.csv', source_record_id='1',
                     status='unavailable', record_type='hospital-provider-cost-report', fields=fields)
        second = dict(first, status='reported', source_record_id='2',
                      fields=dict(fields, amounts_usd={'assets': 0}))
        original = dict(source_id='regional:' + source, source_record_ids=['1', '2'], has_value=True,
                        subject_id=first['subject_id'], county_fips=first['county_fips'], source_url=first['source_url'])
        primary = {('2024', n): original for n in original['source_record_ids']}

        def covered(rows):
            return list(build.finance_rows(rows, {source}, primary))

        self.assertEqual(covered([second, first]), [])
        self.assertEqual(list(build.finance_rows([first, second], {source}, {})), [first, second])
        for rows in ([], [first], [first, first, second], [first, dict(second, source_record_id='3')]):
            with self.assertRaises(ValueError):
                covered(rows)
        for change in ({'subject_id': 'facility:000008'}, {'county_fips': '34007'},
                       {'source_url': 'https://example.org/other.csv'}, {'source_id': 'other'},
                       {'fields': dict(fields, release_year=2023)}, {'fields': dict(fields, cms_certification_number='7')},
                       {'record_type': 'other'}, {'fields': fields}, {'status': 'suppressed'}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                covered([first, second | change])
        original['has_value'] = False
        self.assertEqual(covered([first, dict(second, fields=fields, status='unavailable')]), [])
        with self.assertRaisesRegex(ValueError, 'amount availability'):
            covered([first, second])

    def test_every_catalog_edition_reaches_the_matrix_once(self):
        self.assertTrue(self.editions)
        finance_sources = {s['source_id'] for s in self.matrix['sources']}
        for year in self.editions:
            tracks = [sid for sid in (f'cms-hospital-cost-report-{year}', f'regional:cms-hospital-cost-report-{year}') if sid in finance_sources]
            self.assertEqual(len(tracks), 1, (year, tracks))
            self.assertTrue(self.reports(year), year)

    def test_primary_2024_input_has_the_reviewed_reports_and_counties(self):
        for year in self.editions:
            source = f'regional:cms-hospital-cost-report-{year}'
            rows = [r for r in self.numeric if r['source_id'] == source]
            if not rows:
                continue
            ids = [report for r in rows for report in r['source_record_ids']]
            self.assertEqual(len(ids), len(set(ids)))
            reviewed = self.reports(year)
            self.assertEqual(set(ids), set(reviewed))
            self.assertEqual({(r['subject_id'], r['county_fips']) for r in rows},
                             {(r['subject_id'], r['county_fips']) for r in reviewed.values()})
            self.assertNotIn('facility:390044', {r['subject_id'] for r in rows})

    def test_primary_inputs_rebuild_from_the_kept_source_lines(self):
        # has_value, reports, counties and names come from the kept CMS lines, not from the file under test.
        import project_inputs
        built = 0
        for year in self.editions:
            source = f'regional:cms-hospital-cost-report-{year}'
            rows = [r for r in self.numeric if r['source_id'] == source]
            if rows:
                self.assertEqual(rows, project_inputs.kept_cost_report_rows(year), year)
                built += 1
        self.assertTrue(built)

    @unittest.skipUnless(os.environ.get('TVD_CMS_COST_REPORTS'), 'set TVD_CMS_COST_REPORTS to the retained CMS files')
    def test_primary_inputs_rebuild_from_the_pinned_files(self):
        import project_inputs
        folder = Path(os.environ['TVD_CMS_COST_REPORTS'])
        for year in self.editions:
            source = f'regional:cms-hospital-cost-report-{year}'
            rows = [r for r in self.numeric if r['source_id'] == source]
            if rows:
                mapping = json.loads((build.HERE.parent / 'commons' / f'cms-hospital-cost-report-{year}.json').read_text())
                spec = project_inputs.cost_report_rows.releases()[year]
                # dataset_summary refuses a file whose sha256 differs from releases.json.
                self.assertEqual(rows, project_inputs.dataset_summary(project_inputs.cost_report_rows.raw_file(folder, year), spec, mapping))

    def test_supplement_reports_count_once_with_their_provenance(self):
        supplement = [r for r in self.utilization if r['source_id'] in build.SUPPLEMENTS]
        self.assertTrue(supplement)
        matches = [m for s in self.matrix['sites'] for m in s['domains']['finance']['matches']]
        unmatched = [u for u in self.matrix['unmatched'] if u['domain'] == 'finance']
        self.assertFalse([m for m in matches + unmatched if m['source_id'] in build.SUPPLEMENTS])
        for r in supplement:
            source = f"regional:cms-hospital-cost-report-{r['fields']['release_year']}"
            carriers = {(m['source_id'], m['subject_id'], m['record_locator']) for m in matches + unmatched if r['id'] in m['record_locator']}
            self.assertEqual(len(carriers), 1, r['id'])
            (sid, subject, locator), = carriers
            self.assertEqual((sid, subject), (source, r['subject_id']))
            self.assertIn('rpt_rec_num ' + r['source_record_id'], locator)

    def test_blank_filings_never_count_as_values_at_any_site(self):
        # Availability per (source, provider) from the records themselves, aggregated over every report.
        expected = defaultdict(lambda: 'unavailable')
        for r in self.finance + [r for r in self.utilization if r['record_type'] == 'hospital-provider-cost-report']:
            values = [v['value'] for v in r['fields'].values() if isinstance(v, dict) and 'value' in v] or list(r['fields'].get('amounts_usd', {}).values())
            key = (r['source_id'], r['subject_id'])
            expected[key] = 'values' if any(build.is_amount(v) for v in values) else expected[key]
        for r in self.numeric:
            if r['source_id'].startswith(build.COST_REPORT_PREFIX):
                key = (r['source_id'], r['subject_id'])
                expected[key] = 'values' if r['has_value'] else expected[key]
        blank = {k for k in list(expected) if expected[k] == 'unavailable'}
        self.assertTrue(blank)
        seen = defaultdict(set)
        for site in self.matrix['sites']:
            for m in site['domains']['finance']['matches']:
                key = (m['source_id'], m['subject_id'])
                if m['source_id'].startswith(('cms-hospital-cost-report-', build.COST_REPORT_PREFIX)):
                    self.assertEqual(m['availability'], expected[key], (site['id'], key))
                    seen[key].add(site['id'])
            cell = site['domains']['finance']
            if cell['status'] == 'matched':
                self.assertTrue(any(m['availability'] in build.GOOD and (m['source_id'], m['subject_id']) not in blank for m in cell['matches']))
        # A provider shared by several sites gives each of them the same availability.
        self.assertTrue(any(len(sites) > 1 for sites in seen.values()))


if __name__ == '__main__':
    unittest.main()
