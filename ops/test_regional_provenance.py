import csv
import gzip
import hashlib
import json
import re
import runpy
import sqlite3
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import commons_provenance as p
import regional_commons as c

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / 'scripts/regional-data/provenance'


def database(*, backfill=None):
    db = sqlite3.connect(':memory:')
    for name in sorted((ROOT / 'migrations-data').glob('000[1-5]_*.sql')):
        db.executescript(name.read_text())
    if backfill:
        db.executescript(backfill)
    db.executescript((ROOT / 'migrations-data/0007_value_provenance.sql').read_text())
    db.executescript((ROOT / 'migrations-data/0019_value_marks.sql').read_text())
    return db


DATASET = {'id': 'regional:x', 'title': 'X', 'publisher': 'P', 'source_url': 'https://example.org/x', 'license': None,
           'citation': 'Cite X', 'notice': 'Source: P.', 'kind': 'observations', 'source_updated': '2026-11-01'}
MAPPING = {'id': 'regional:x', 'kind': 'observations', 'geography': {'type': 'county', 'code': 'fips'}, 'period': {'field': 'year'},
           'measure': {'columns': [{'field': 'rate', 'label': 'Rate', 'unit': '%', 'moe': 'rate_moe'}]}}
SOURCE = {'platform': 'socrata', 'domain': 'data.example.org', 'view': 'abcd-1234'}


def load(db, rows, revision, today):
    measures, records = c.observations(MAPPING, rows, 'regional:x')
    dataset = {**DATASET, 'revision': revision}
    described = p.describe('regional:x', MAPPING, SOURCE, dataset, measures, records, [], today)
    db.executescript(c.dataset_sql(dataset, measures, records, [], today, provenance=described))
    return described


def row(fips, year, rate, moe='1'):
    return {'fips': fips, 'year': year, 'rate': rate, 'rate_moe': moe}


class Releases(unittest.TestCase):
    def test_first_load_records_release_and_measure_provenance(self):
        db = database()
        described = load(db, [row('42101', '2023', '10'), row('34007', '2023', '12')], 'r1', '2026-12-01')
        release = db.execute('SELECT id,seq,status,series,coverage_start,coverage_end,row_count,source_files FROM commons_releases').fetchone()
        self.assertEqual(release[:7], ('regional:x@r1', 1, 'current', '', '2023', '2023', 2))
        self.assertEqual(json.loads(release[7])[0], {'url': 'https://data.example.org/resource/abcd-1234.json', 'platform': 'socrata'})
        prov = db.execute('SELECT measure_id,release_seq,source_field,unit,locator,transformation FROM commons_measure_provenance').fetchone()
        self.assertEqual(prov[:4], ('x/rate', 1, 'rate', '%'))
        locator = json.loads(prov[4])
        self.assertEqual(locator['match'], [{'field': 'fips', 'from': 'geo_code'}, {'field': 'year', 'from': 'period'}])
        self.assertEqual((locator['value_field'], locator['moe_field']), ('rate', 'rate_moe'))
        self.assertIn('margin of error (rate_moe)', prov[5])
        self.assertEqual(described['measures'][0]['measure_id'], 'x/rate')
        self.assertEqual(db.execute('SELECT count(*) FROM observations').fetchone()[0], 2)
        self.assertEqual(db.execute('SELECT count(*) FROM observations_incoming').fetchone()[0], 0)
        self.assertEqual(db.execute('SELECT count(*) FROM commons_value_versions').fetchone()[0], 0)

    def test_a_new_release_supersedes_and_keeps_changed_removed_and_added_values(self):
        db = database()
        load(db, [row('42101', '2023', '10'), row('34007', '2023', '12'), row('42017', '2023', '9')], 'r1', '2026-12-01')
        # r2: Philadelphia corrected, Camden unchanged, Bucks withdrawn, Mercer added.
        load(db, [row('42101', '2023', '11'), row('34007', '2023', '12'), row('34021', '2023', '7')], 'r2', '2026-12-05')
        self.assertEqual(db.execute('SELECT id,status,superseded_by,superseded_on FROM commons_releases ORDER BY seq').fetchall(),
                         [('regional:x@r1', 'superseded', 'regional:x@r2', '2026-12-05'), ('regional:x@r2', 'current', None, None)])
        versions = db.execute('SELECT geo_id,release_seq,value,absent FROM commons_value_versions ORDER BY geo_id').fetchall()
        self.assertEqual(versions, [('county:34021', 1, None, 1), ('county:42017', 1, 9.0, 0), ('county:42101', 1, 10.0, 0)])
        # Unchanged description: no second measure provenance row.
        self.assertEqual(db.execute('SELECT count(*) FROM commons_measure_provenance').fetchone()[0], 1)
        self.assertEqual(dict(db.execute('SELECT geo_id,value FROM observations')), {'county:42101': 11.0, 'county:34007': 12.0, 'county:34021': 7.0})

    def test_reloading_the_same_revision_changes_nothing(self):
        db = database()
        rows = [row('42101', '2023', '10')]
        load(db, rows, 'r1', '2026-12-01')
        load(db, rows, 'r1', '2026-12-02')
        self.assertEqual(db.execute('SELECT count(*),max(status) FROM commons_releases').fetchone(), (1, 'current'))
        self.assertEqual(db.execute('SELECT count(*) FROM commons_value_versions').fetchone()[0], 0)
        self.assertEqual(db.execute('SELECT count(*) FROM commons_measure_provenance').fetchone()[0], 1)

    def test_a_changed_description_adds_a_measure_provenance_row(self):
        db = database()
        load(db, [row('42101', '2023', '10')], 'r1', '2026-12-01')
        MAPPING['measure']['columns'][0].pop('moe')
        try:
            load(db, [row('42101', '2023', '10')], 'r2', '2026-12-02')
        finally:
            MAPPING['measure']['columns'][0]['moe'] = 'rate_moe'
        self.assertEqual([r[0] for r in db.execute('SELECT release_seq FROM commons_measure_provenance ORDER BY 1')], [1, 2])

    def test_a_mark_that_changes_is_archived_with_the_value_it_described(self):
        db = database()
        marked = {**MAPPING, 'quality': {'field': 'flag', 'marks': {'P': 'preliminary'}}}
        for revision, flag in (('r1', 'P'), ('r2', '')):
            measures, records = c.observations(marked, [{**row('42101', '2025', '10'), 'flag': flag}], 'regional:x')
            dataset = {**DATASET, 'revision': revision}
            described = p.describe('regional:x', marked, SOURCE, dataset, measures, records, [], '2026-12-23')
            db.executescript(c.dataset_sql(dataset, measures, records, [], '2026-12-23', provenance=described))
        self.assertEqual(db.execute('SELECT value,marks FROM observations').fetchall(), [(10, '')])
        self.assertEqual(db.execute('SELECT value,marks,release_id FROM commons_value_versions').fetchall(), [(10, 'preliminary', 'regional:x@r1')])

    def test_backfilled_release_takes_the_values_it_published(self):
        # A database loaded before 0007: its datasets become backfilled releases.
        db = sqlite3.connect(':memory:')
        for name in sorted((ROOT / 'migrations-data').glob('000[1-5]_*.sql')):
            db.executescript(name.read_text())
        measures, records = c.observations(MAPPING, [row('42101', '2023', '10')], 'regional:x')
        db.executescript(c.dataset_sql({**DATASET, 'revision': 'r0'}, measures, records, [], '2026-11-20'))
        db.executescript((ROOT / 'migrations-data/0007_value_provenance.sql').read_text())
        db.executescript((ROOT / 'migrations-data/0019_value_marks.sql').read_text())
        self.assertEqual(db.execute('SELECT id,seq,recorded_by,status FROM commons_releases').fetchone(), ('regional:x@r0', 1, 'backfill', 'current'))
        # Reloading the same revision describes the backfilled release without adding one.
        load(db, [row('42101', '2023', '10')], 'r0', '2026-11-25')
        self.assertEqual(db.execute('SELECT count(*),max(source_files),max(note) FROM commons_releases').fetchone(),
                         (1, '[{"url":"https://data.example.org/resource/abcd-1234.json","platform":"socrata"}]',
                          'Loaded before provenance was recorded; described by the loader on 2026-11-25.'))
        self.assertEqual(db.execute('SELECT release_id FROM commons_measure_provenance').fetchone()[0], 'regional:x@r0')
        load(db, [row('42101', '2023', '12')], 'r1', '2026-12-01')
        self.assertEqual(db.execute('SELECT release_id,value FROM commons_value_versions').fetchall(), [('regional:x@r0', 10.0)])

    def test_site_datasets_record_releases_without_value_versions(self):
        db = database()
        site = {'dataset_id': 'regional:p', 'id': 's1', 'name': 'Site', 'category': '', 'address': '', 'city': '', 'zip': '', 'county': '42101',
                'lat': None, 'lon': None, 'date': '', 'attributes': {}}
        dataset = {**DATASET, 'id': 'regional:p', 'kind': 'places', 'revision': 'p1'}
        described = p.describe('regional:p', {'kind': 'places'}, {'platform': 'arcgis', 'layer': 'https://x/0'}, dataset, [], [], [site], '2026-12-01')
        db.executescript(c.dataset_sql(dataset, [], [], [site], '2026-12-01', provenance=described))
        self.assertEqual(db.execute('SELECT id,row_count,source_files FROM commons_releases').fetchone(),
                         ('regional:p@p1', 1, '[{"url":"https://x/0/query","platform":"arcgis"}]'))
        self.assertEqual(db.execute('SELECT count(*) FROM places').fetchone()[0], 1)

    def test_loads_without_0007_keep_the_earlier_statements(self):
        self.assertNotIn('commons_releases', c.dataset_sql({**DATASET, 'revision': 'r'}, [], [], [], '2026-12-01'))


    def test_withdrawal_keeps_what_the_dataset_published(self):
        db = database()
        load(db, [row('42101', '2023', '10')], 'r1', '2026-12-01')
        db.executescript(p.withdraw_sql('regional:x', '2026-12-09', 'Publisher retracted the file.'))
        self.assertEqual(db.execute('SELECT status,note,superseded_on FROM commons_releases').fetchone(), ('withdrawn', 'Publisher retracted the file.', '2026-12-09'))
        self.assertEqual(db.execute('SELECT value,release_id FROM commons_value_versions').fetchone(), (10.0, 'regional:x@r1'))
        for table in ('observations', 'measures', 'datasets'):
            self.assertEqual(db.execute(f'SELECT count(*) FROM {table}').fetchone()[0], 0, table)
        with self.assertRaises(ValueError):
            p.withdraw_sql('regional:x', '2026-12-09', ' ')


class Locators(unittest.TestCase):
    def test_pa_overdose_deaths_include_the_county_in_the_native_key(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/pa-estimated-drug-overdose-deaths.json').read_text())
        row = {'county': 'Philadelphia', 'estimate_description': 'Any Drug Overdose Deaths', 'year': '2024', 'count': '1058'}
        measures, _ = c.observations(mapping, [row], mapping['id'])
        locator = p.locator(mapping, 'socrata', 'https://data.pa.gov/resource/azzc-q64m.json', measures[0])
        self.assertEqual(locator['match'], [{'field': 'county', 'from': 'geo_name'},
                                            {'field': 'estimate_description', 'value': row['estimate_description']},
                                            {'field': 'year', 'from': 'period'}])
        self.assertEqual(locator['value_field'], 'count')

    def test_long_rows_name_their_key_fields_and_strata(self):
        mapping = {'geography': {'type': 'county', 'code': 'f'}, 'period': {'field': 'y'}, 'value': 'v', 'low': 'lo', 'high': 'hi',
                   'measure': {'field': 'm', 'key_extra': ['t'], 'label_field': 'label', 'unit': '%'}, 'strata': {'sex': 'sex'}}
        measures, _ = c.observations(mapping, [{'f': '42101', 'y': '2023', 'm': 'OBESITY', 't': 'AgeAdj', 'label': 'Obesity', 'v': '31.5', 'sex': 'F'}], 'regional:x')
        locator = p.locator(mapping, 'socrata', 'https://d/resource/v.json', measures[0])
        self.assertEqual(locator['match'], [{'field': 'f', 'from': 'geo_code'}, {'field': 'm', 'value': 'OBESITY'}, {'field': 't', 'value': 'AgeAdj'},
                                            {'field': 'y', 'from': 'period'}, {'field': 'sex', 'from': 'sex'}])
        self.assertEqual((locator['value_field'], locator['low_field'], locator['high_field']), ('v', 'lo', 'hi'))

    def test_census_geoids_and_fixed_periods(self):
        mapping = {'geography': {'geoid_field': 'GEO_ID'}, 'period': {'value': '2020-2024'},
                   'measure': {'patterns': [{'pattern': 'B17001_E(\\d{3})', 'key': 'B17001_{1}', 'label': 'B17001_{1}E', 'moe': 'B17001_M{1}'}]}}
        measures, _ = c.observations(mapping, [{'GEO_ID': '0500000US42101', 'B17001_E002': '5', 'B17001_M002': '1'}], 'regional:acs')
        locator = p.locator(mapping, 'census', 'https://www2.census.gov/x.dat', measures[0])
        self.assertEqual(locator['match'][0]['prefix_by_type']['tract'], '1400000US')
        self.assertEqual((locator['value_field'], locator['moe_field']), ('B17001_E002', 'B17001_M002'))
        self.assertIn('fixed by the reviewed mapping: 2020-2024', p.transformation(mapping, measures[0]))


class MissingCodes(unittest.TestCase):
    def test_philadelphia_missing_codes_are_suppressed_not_published(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/philadelphia-health-of-the-city.json').read_text())
        row = {'geography': 'County', 'geography_name': 'Philadelphia', 'year': '2017', 'sex': 'All sexes', 'race_ethnicity': 'All races/ethnicities',
               'age_category': 'All ages', 'metric_name': 'percent_below_poverty', 'category': 'Social', 'metric_value': '-99999',
               'lower_bound': '-99999', 'upper_bound': '-99999', 'quality_flag': 'Suppressed'}
        _, records = c.observations(mapping, [row], 'regional:philadelphia-health-of-the-city')
        self.assertEqual([(r['value'], r['low'], r['high'], r['suppressed']) for r in records], [(None, None, None, 1)])
        # An unflagged code is not a value either: the row is published as missing (no number, not suppressed),
        # so missingness and explicit suppression stay apart, and the measure counts it.
        measures, records = c.observations(mapping, [{**row, 'quality_flag': 'NA'}], 'regional:philadelphia-health-of-the-city')
        self.assertEqual([(r['value'], r['low'], r['high'], r['suppressed']) for r in records], [(None, None, None, 0)])
        self.assertIn('1 values the publisher coded -99999 without suppressing them are published as missing: no number, not suppressed.',
                      p.loader_limitations(mapping, measures[0], records))
        # A ZIP code area the City flags Non-residential is outside scope and is not loaded.
        _, records = c.observations(mapping, [{**row, 'geography': 'ZCTA', 'geography_name': '19112', 'quality_flag': 'Non-residential'}], 'regional:philadelphia-health-of-the-city')
        self.assertEqual(records, [])
        # A suppressed code is never counted as missing.
        measures, records = c.observations(mapping, [row], 'regional:philadelphia-health-of-the-city')
        self.assertFalse(any('values the publisher coded' in limit for limit in p.loader_limitations(mapping, measures[0], records)))
        _, records = c.observations(mapping, [{**row, 'metric_value': '22.8', 'lower_bound': '21', 'upper_bound': '24', 'quality_flag': ''}], 'regional:philadelphia-health-of-the-city')
        self.assertEqual([(r['value'], r['low'], r['high'], r['suppressed']) for r in records], [(22.8, 21.0, 24.0, 0)])
        for name in ('philadelphia-vital-mortality', 'philadelphia-vital-natality'):
            other = json.loads((ROOT / f'scripts/regional-data/commons/{name}.json').read_text())
            self.assertEqual((other['suppressed']['field'], other['missing_codes']), ('quality_flag', [-99999]))

    def test_philadelphia_codes_keep_estimates_zeros_and_explicit_suppression_apart(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/philadelphia-health-of-the-city.json').read_text())
        base = {'geography': 'County', 'geography_name': 'Philadelphia', 'year': '2017', 'sex': 'All sexes', 'race_ethnicity': 'All races/ethnicities',
                'age_category': 'All ages', 'metric_name': 'percent_below_poverty', 'category': 'Social', 'quality_flag': 'NA'}
        def one(**fields):
            _, records = c.observations(mapping, [{**base, **fields}], 'regional:philadelphia-health-of-the-city')
            return [(r['value'], r['low'], r['high'], r['suppressed']) for r in records]
        # The City combines flags; suppression is explicit whatever else the flag says.
        self.assertEqual(one(metric_value='-99999', lower_bound='-99999', upper_bound='-99999', quality_flag='Suppressed; Preliminary estimate'), [(None, None, None, 1)])
        # A valid estimate keeps its value when only its interval is coded, and a genuine zero stays zero.
        self.assertEqual(one(metric_value='28.078467', lower_bound='-99999', upper_bound='-99999'), [(28.078467, None, None, 0)])
        self.assertEqual(one(metric_value='0', lower_bound='-99999', upper_bound='-99999'), [(0.0, None, None, 0)])
        # A genuine negative bound is a bound, not a code.
        self.assertEqual(one(metric_value='0.4', lower_bound='-0.86462', upper_bound='1.7'), [(0.4, -0.86462, 1.7, 0)])
        # Unreliable and preliminary values are published, and the measure says the flag is not carried.
        self.assertEqual(one(metric_value='12.5', lower_bound='10', upper_bound='15', quality_flag='Unreliable; Preliminary estimate'), [(12.5, 10.0, 15.0, 0)])
        measures, records = c.observations(mapping, [{**base, 'metric_value': '1', 'lower_bound': '-99999', 'upper_bound': '-99999'}], 'regional:philadelphia-health-of-the-city')
        self.assertTrue(any('unreliable' in limit for limit in p.loader_limitations(mapping, measures[0], records)))
        self.assertEqual(p.locator(mapping, 'arcgis', 'https://x/query', measures[0])['missing_codes'], [-99999])
        for name in ('philadelphia-vital-mortality', 'philadelphia-vital-natality'):
            other = json.loads((ROOT / f'scripts/regional-data/commons/{name}.json').read_text())
            _, records = c.observations(other, [{'geography_name': 'Central', 'year': '2012', 'metric_name': 'count_births', 'metric_value': -99999,
                                                 'quality_flag': 'suppressed', 'sex': 'All sexes', 'race_ethnicity': 'All', 'age_category': 'All ages',
                                                 'leading_cause_death': 'All causes', 'estimate_type': 'Final'}], other['id'])
            self.assertEqual([(r['value'], r['suppressed']) for r in records], [(None, 1)], name)

    def test_health_of_the_city_keeps_each_subgroup_and_withholds_conflicting_rows(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/philadelphia-health-of-the-city.json').read_text())
        base = {'geography': 'County', 'geography_name': 'Philadelphia', 'year': '2022', 'sex': 'All sexes', 'race_ethnicity': 'All races/ethnicities',
                'age_category': 'All ages', 'metric_name': 'count_candida_auris_cases', 'category': 'Infectious Health Conditions', 'quality_flag': 'NA',
                'lower_bound': -99999, 'upper_bound': -99999, **{f: 'NA' for f in mapping['strata']['other']}}
        rows = [{**base, 'candida_auris_case_type': kind, 'metric_value': v} for kind, v in (('Infections', 12), ('Colonization', 37), ('Total', 49))]
        _, records = c.observations(mapping, rows, mapping['id'])
        self.assertEqual(sorted((r['other'], r['value']) for r in records), [('Colonization', 37.0), ('Infections', 12.0), ('Total', 49.0)])
        # "NA" is no group: an all-causes row keeps an empty other.
        _, records = c.observations(mapping, [{**base, 'metric_name': 'count_deaths', 'metric_value': 13000}], mapping['id'])
        self.assertEqual([(r['other'], r['value']) for r in records], [('', 13000.0)])
        # The same combination with two different numbers: neither is published, and the trace says so.
        measures, records = c.observations(mapping, [{**base, 'metric_value': 12}, {**base, 'metric_value': 49}, {**base, 'metric_name': 'count_deaths', 'metric_value': 5}], mapping['id'])
        self.assertEqual([(r['measure_id'], r['value']) for r in records], [('philadelphia-health-of-the-city/count-deaths', 5.0)])
        self.assertEqual([m['id'] for m in measures], ['philadelphia-health-of-the-city/count-deaths'])
        # An exact repeat is one row, as before.
        measures, records = c.observations(mapping, [{**base, 'metric_value': 12}, {**base, 'metric_value': 12}], mapping['id'])
        self.assertEqual([r['value'] for r in records], [12.0])
        self.assertIn('The publisher repeated 1 keys; the first row of each was kept.', p.loader_limitations(mapping, measures[0], records))
        mortality = json.loads((ROOT / 'scripts/regional-data/commons/philadelphia-vital-mortality.json').read_text())
        row = {'geography_name': 'Central', 'year': None, 'metric_name': 'count_of_perinatal_deaths', 'quality_flag': '', 'sex': 'All sexes',
               'race_ethnicity': 'All races/ethnicities', 'age_category': '<1', 'leading_cause_death': 'All causes', 'estimate_type': 'Final'}
        # Rows without a year repeat one combination with different counts; a dated row stays.
        measures, records = c.observations(mortality, [{**row, 'metric_value': 22}, {**row, 'metric_value': 28}, {**row, 'year': 2020, 'metric_value': 3}], mortality['id'])
        self.assertEqual([(r['period'], r['value']) for r in records], [('2020', 3.0)])
        self.assertEqual(measures[0]['periods'], {'2020'})
        self.assertIn('1 combinations appear in several publisher rows with different numbers; none of them is published.',
                      p.loader_limitations(mortality, measures[0], records))


class LocalD1:
    """Apply each query batch or import as one SQLite transaction."""
    def __init__(self, db):
        self.db, self.calls = db, []
    def rows(self, sql, label):
        cursor = self.db.execute(sql)
        names = [d[0] for d in cursor.description]
        return [dict(zip(names, r)) for r in cursor.fetchall()]
    def execute(self, flag, value, label):
        self.calls.append((flag, label))
        script = Path(value).read_text() if flag == '--file' else value
        self.db.execute('SAVEPOINT import_file')
        try:
            statement = ''
            for line in script.splitlines(keepends=True):
                statement += line
                if sqlite3.complete_statement(statement):
                    self.db.execute(statement)
                    statement = ''
        except Exception:
            self.db.execute('ROLLBACK TO import_file')
            self.db.execute('RELEASE import_file')
            raise
        self.db.execute('RELEASE import_file')


class RetiredMappings(unittest.TestCase):
    def test_only_known_bad_current_mappings_are_blocked(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for path in sorted((ROOT / 'migrations-data').glob('*.sql')):
            db.executescript(path.read_text())
        mappings = db.execute('SELECT dataset_id,mapping_sha256 FROM commons_retired_mappings').fetchall()
        self.assertEqual({m[0] for m in mappings}, {c.CMS_HISTORY, 'regional:nj-respiratory-ed-county-nssp',
                         'regional:sdwa-drinking-water-county', 'regional:sdwa-drinking-water-systems'})
        sql = """INSERT INTO commons_releases(id,seq,dataset_id,revision,source_url,loaded,row_count,mapping_sha256,status)
                 VALUES(?,?,?,'r','url','2026',1,?,?)"""
        for i, (ident, retired) in enumerate(mappings):
            with self.subTest(ident=ident):
                with self.assertRaisesRegex(sqlite3.IntegrityError, 'Retired Commons mapping'):
                    db.execute(sql, (ident, i, ident, retired, 'current'))
                db.execute(sql, (ident, i, ident, retired, 'superseded'))
                with self.assertRaisesRegex(sqlite3.IntegrityError, 'Retired Commons mapping'):
                    db.execute("UPDATE commons_releases SET status='current' WHERE id=?", (ident,))
                path = ROOT / 'scripts/regional-data/commons' / (ident.split(':')[1] + '.json')
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                db.execute("UPDATE commons_releases SET status='current',mapping_sha256=? WHERE id=?", (digest, ident))
                db.execute("UPDATE commons_releases SET status='withdrawn' WHERE id=?", (ident,))


class HospitalHistory(unittest.TestCase):
    def test_sign_loss_requires_review_of_the_exact_restatement(self):
        db = database()
        self.addCleanup(db.close)
        d1 = LocalD1(db)
        ident = c.CMS_HISTORY
        rows = c.reviewed_table_rows(c.mappings()[ident])
        target = next(r for r in rows if r['other'] == 'report 824835' and r['measure'] == 'patient-care-net-income')
        prior = int(target['value'])
        self.assertEqual(prior, -728084976)
        # Offset the lost sign elsewhere so the total count of negatives is unchanged.
        other = next(r for r in rows if r['measure'] == target['measure'] and int(r['value'] or 0) > 0)
        with tempfile.TemporaryDirectory() as tmp, patch.object(c, 'reviewed_table_rows', return_value=rows):
            out = Path(tmp)

            def refresh(token=None):
                result = c.refresh(d1, out, '2026-12-26', [ident], force=True, reviewed_change=token)[ident]
                report = json.loads((out / 'source-changes.json').read_text())['datasets'][ident]
                return result, report

            result, _ = refresh()
            self.assertEqual(result['status'], 'loaded', result)
            other['value'] = '-1'
            tokens = []
            for proposed in (-prior, 0, -prior):
                target['value'] = str(proposed)
                result, report = refresh()
                self.assertEqual((result['status'], report['status']), ('failed', 'held'), result)
                self.assertEqual(report['changes']['negative_values_delta'], 0)
                lost, = report['changes']['negative_values_lost']
                self.assertEqual((lost['other'], lost['geo_id'], lost['value'], lost['candidate_value']),
                                 ('report 824835', 'facility:390111', prior, proposed))
                tokens.append(report['review_token'])
            self.assertEqual(tokens[0], tokens[2])
            self.assertNotEqual(tokens[0], tokens[1])
            result, _ = refresh(tokens[1])
            self.assertIn('review token does not match', result['error'])
            # A still-negative revision and the newly negative report need no sign review.
            target['value'] = str(prior + 1)
            result, report = refresh()
            self.assertEqual(result['status'], 'loaded', result)
            self.assertNotIn('negative_values_lost', report['changes'])
            target['value'] = '0'
            result, report = refresh()
            self.assertEqual(report['status'], 'held')
            self.assertNotEqual(report['review_token'], tokens[1])
            result, report = refresh(report['review_token'])
            self.assertEqual((result['status'], report['status']), ('loaded', 'reviewed'), result)
            self.assertEqual(db.execute("SELECT value FROM observations WHERE other='report 824835' AND measure_id LIKE '%/patient-care-net-income'").fetchone(), (0,))


    def test_calculation_labels_follow_the_filed_inputs(self):
        builder = runpy.run_path(str(c.TABLES / 'cms-hospital-cost-report-history.py'))
        fields = {column: '' for *_, column in builder['MEASURES']}
        fields.update({'Provider CCN': '000001', 'Hospital Name': 'Example', 'County': 'Bucks',
                       'State Code': 'PA', 'City': 'Example', 'Street Address': '', 'Zip Code': '',
                       'Fiscal Year Begin Date': '07/01/2023', 'Fiscal Year End Date': '06/30/2024',
                       'rpt_rec_num': '1', 'Net Income from Service to Patients': '-5'})

        def calculate(other='', revenue='100', income='-5'):
            row = {**fields, 'Net Patient Revenue': revenue, 'Total Other Income': other, 'Net Income': income}
            with tempfile.TemporaryDirectory() as directory:
                with (Path(directory) / 'CostReport_2024_Final.csv').open('w', newline='') as f:
                    writer = csv.DictWriter(f, fieldnames=list(row))
                    writer.writeheader()
                    writer.writerow(row)
                result = [dict(zip(builder['COLS'], r)) for r in builder['build'](directory)]
            return {r['measure']: r for r in result}

        assumed = calculate()
        explicit = calculate('0')
        self.assertEqual(assumed['other-income']['value'], '')
        self.assertEqual(explicit['other-income']['value'], '0')
        self.assertEqual(assumed['total-margin']['value'], '-5')
        self.assertEqual(explicit['total-margin']['value'], '-5')
        self.assertIn('net patient revenue alone', assumed['total-margin']['other'])
        self.assertEqual(explicit['total-margin']['other'], 'report 1 · calculated')
        self.assertEqual(calculate('25')['total-margin']['value'], '-4')
        self.assertEqual(calculate('-100')['total-margin']['value'], '')
        self.assertEqual(calculate(income='0')['total-margin']['value'], '0')
        self.assertNotIn('net patient revenue alone', calculate(income='')['total-margin']['other'])
        missing = calculate(revenue='', income='')
        self.assertEqual(missing['patient-care-net-income']['value'], '')
        self.assertIn('excluded a filed amount', missing['patient-care-net-income']['other'])
        self.assertIn('left this income field blank', missing['net-income-all-sources']['other'])
        self.assertIn('excluded a filed amount', calculate(revenue='', income='0')['net-income-all-sources']['other'])
        self.assertEqual(calculate('1,000')['other-income']['value'], '1000')
        for invalid in ('unreadable', 'NaN', '12,3', '1e500'):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, 'Total Other Income'):
                calculate(invalid)
        with self.assertRaisesRegex(ValueError, 'Net Income'):
            builder['income_amount']({'rpt_rec_num': '2', 'Net Income': None}, 'Net Income')

    def test_only_reviewed_county_spellings_enter_the_region(self):
        builder = runpy.run_path(str(c.TABLES / 'cms-hospital-cost-report-history.py'))
        fields = {column: '' for *_, column in builder['MEASURES']}
        fields.update({'Hospital Name': 'Example', 'City': 'Example', 'Street Address': '', 'Zip Code': '',
                       'Fiscal Year Begin Date': '07/01/2023', 'Fiscal Year End Date': '06/30/2024',
                       'Net Patient Revenue': '100', 'Net Income': '5', 'Net Income from Service to Patients': '5'})
        cases = [  # CCN, filed county, state, expected county
            ('390001', 'DELAWARE COUNTY', 'PA', '42045'), ('390002', 'CHESTER COUNTY', 'PA', '42029'),
            ('390003', 'MONTGOMER', 'PA', '42091'), ('390004', 'PHILADELPHIA`', 'PA', '42101'),
            ('390005', 'PHILADELPIHA', 'PA', '42101'), ('390006', 'PHILDELPHIA', 'PA', '42101'),
            ('390302', 'BAY', 'PA', '42017'),
            # An unreviewed spelling, the same text in another state, and BAY at another provider all stay outside.
            ('390007', 'PHILADELFIA', 'PA', None), ('310001', 'DELAWARE COUNTY', 'NJ', None), ('390008', 'BAY', 'PA', None),
        ]
        with tempfile.TemporaryDirectory() as directory:
            with (Path(directory) / 'CostReport_2024_Final.csv').open('w', newline='') as f:
                rows = [{**fields, 'Provider CCN': ccn, 'County': county, 'State Code': state, 'City': 'City ' + ccn, 'rpt_rec_num': str(i)}
                        for i, (ccn, county, state, _) in enumerate(cases)]
                writer = csv.DictWriter(f, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(rows)
            built = [dict(zip(builder['COLS'], r)) for r in builder['build'](directory)]
        revenue = {r['geo_code']: r for r in built if r['measure'] == 'net-patient-revenue'}
        self.assertEqual({k: v['county_fips'] for k, v in revenue.items()}, {ccn: fips for ccn, _, _, fips in cases if fips})
        for ccn, county, _, fips in cases:
            if fips:
                self.assertIn('county filed as "%s"' % county, revenue[ccn]['other'])

    def test_historical_income_notes_change_no_amount_or_key(self):
        db = database()
        self.addCleanup(db.close)
        d1 = LocalD1(db)
        ident = c.CMS_HISTORY
        mapping = c.mappings()[ident]
        notes = {
            'CMS left other income blank. The Desk used net patient revenue alone as the denominator.': 41,
            'The Desk excluded a filed amount': 72,
            'CMS left this income field blank': 56,
        }
        # The release before this one lacked the notes, 37 reports with an unusual county name and one revenue flag.
        negative = 'review: negative net patient revenue as filed'
        found = c.reviewed_table_rows(mapping)
        # Three of the 37 left the county blank and follow the same hospital's other years.
        followed = {'report 613457', 'report 694392', 'report 784130'}
        previous = [row for row in found if 'county filed as' not in row['marks'] and row['other'] not in followed]
        self.assertEqual(len(found) - len(previous), 37 * 20)
        for row in previous:
            row['marks'] = ' · '.join(m for m in row['marks'].split(' · ') if m not in notes and m != negative)
        query = 'SELECT measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips FROM observations ORDER BY 1,2,3,4,5,6,7'
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            def load(day):
                return c.refresh(d1, out, day, [ident], monitor_state=out / 'state')[ident]['status']

            with patch.object(c, 'reviewed_table_rows', return_value=previous):
                self.assertEqual(load('2026-12-26'), 'loaded')
            prior = ident + '@2026-12-26-e45d861fbfc2b175'
            self.assertEqual(db.execute("SELECT id FROM commons_releases WHERE status='current'").fetchone(), (prior,))
            original = db.execute(query).fetchall()
            self.assertEqual(len(original), 22160)
            self.assertEqual(load('2026-12-27'), 'loaded')
            self.assertEqual(load('2026-12-27'), 'current')
            after = db.execute(query).fetchall()
            self.assertEqual(len(after), 22900)
            self.assertFalse(set(original) - set(after))
            # 740 added rows, then 166 income notes and 4 marks on one report with negative revenue.
            self.assertEqual(db.execute('SELECT release_id,absent,count(*) FROM commons_value_versions GROUP BY 1,2 ORDER BY 2').fetchall(),
                             [(prior, 0, 170), (prior, 1, 740)])
            self.assertEqual(db.execute("SELECT count(*),count(DISTINCT other) FROM observations WHERE instr(marks,?)>0", (negative,)).fetchone(), (4, 1))
            self.assertIn('No amount in the earlier 1,108 reports changed', db.execute(
                "SELECT note FROM commons_releases WHERE status='current'").fetchone()[0])
            for message, expected in notes.items():
                self.assertEqual(db.execute('SELECT count(*) FROM observations WHERE instr(marks,?)>0', (message,)).fetchone(), (expected,))
            self.assertEqual(db.execute(
                "SELECT count(*) FROM observations WHERE marks LIKE '%net patient revenue alone%' AND marks LIKE '%review:%'"
            ).fetchone(), (10,))
            self.assertEqual(db.execute(
                "SELECT count(*) FROM observations WHERE other='report 837329' AND marks LIKE '%excluded a filed amount%' AND value IS NULL"
            ).fetchone(), (2,))

    def test_signed_amounts_and_superseded_writer(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for path in sorted((ROOT / 'migrations-data').glob('*.sql')):
            if path.name < '0021':
                db.executescript(path.read_text())
        d1 = LocalD1(db)
        ident = c.CMS_HISTORY
        mapping = c.mappings()[ident]
        dataset = dict(DATASET, id=ident, source_updated=mapping['publisher_release_date'], revision='2026-12-25-9685ac58f6e8f7aa')
        source = {'platform': 'document', 'url': dataset['source_url']}
        # Replay the old projection of the same table. The lost values had
        # the same report keys and were still counted in the published total.
        measures, rows = c.observations(mapping, c.reviewed_table_rows(mapping), ident)
        old_rows = [{**r, 'value': None} if r['value'] is not None and r['value'] <= -100_000_000 else r for r in rows]
        old = p.describe(ident, mapping, source, dataset, measures, old_rows, [], '2026-12-25')
        old['release']['mapping_sha256'] = 'd606829c058ce99b25dacbebd7c006cb9b64a69a9ea461cece6a41cedf2cd6b4'
        db.executescript(c.dataset_sql(dataset, measures, old_rows, [], '2026-12-25', provenance=old))
        db.executescript((ROOT / 'migrations-data/0021_commons_corrections.sql').read_text())
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            for expected in ('loaded', 'current'):
                receipt = c.refresh(d1, out, '2026-12-26', [ident], monitor_state=out / 'state')
                self.assertEqual(receipt[ident]['status'], expected, receipt)
            report = json.loads((out / 'source-changes.json').read_text())['datasets'][ident]
            self.assertEqual(report['candidate']['reported'], 20453)
            self.assertEqual(report['candidate']['projection'], 'c831bacb6c22b80f')
            self.assertEqual(db.execute('SELECT count(*) FROM commons_value_versions WHERE value IS NULL').fetchone(), (87,))
            self.assertEqual(db.execute("SELECT value FROM observations WHERE other='report 824835' AND measure_id LIKE '%/patient-care-net-income'").fetchone(), (-728084976,))
            self.assertGreaterEqual(db.execute("SELECT count(*) FROM observations WHERE other='report 837329' AND value IS NULL AND marks LIKE '%patient revenue not reported%'").fetchone()[0], 2)
            # Even an obsolete writer that reads the latest version cannot
            # republish with a fresh ID. Its staging and the release roll back.
            obsolete = dict(dataset, revision='2026-12-26-9685ac58f6e8f7aa')
            old['release'].update(id=ident + '@' + obsolete['revision'], revision=obsolete['revision'])
            sql = c.source_changes.revision_guard(ident, report['baseline'])
            sql += c.dataset_sql(obsolete, measures, old_rows, [], '2026-12-26', provenance=old)
            with self.assertRaisesRegex(sqlite3.IntegrityError, 'Retired Commons mapping'):
                d1.execute('--command', sql, 'obsolete')
            self.assertEqual(db.execute("SELECT revision FROM commons_releases WHERE status='current'").fetchall(),
                             [('2026-12-26-c831bacb6c22b80f',)])
            with patch.object(c, 'build', return_value=(obsolete, measures, old_rows, [])):
                self.assertEqual(c.refresh(d1, out, '2026-12-26', [ident])[ident]['source_change'], 'held')
            held = json.loads((out / 'source-changes.json').read_text())['datasets'][ident]
            self.assertEqual(len(held['changes']['negative_values_lost']), 87)
            self.assertRegex(held['review_token'], r'^[a-f0-9]{64}$')


class SourceFiles(unittest.TestCase):
    def test_annual_cms_files_match_the_reviewed_october_release_hashes(self):
        sources = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
        releases = json.loads((REGISTRY / 'releases.json').read_text())['datasets']
        for year in (2022, 2023, 2024):
            slug = f'cms-hospital-cost-report-{year}'
            with self.subTest(year=year):
                profile = sources['regional:' + slug]
                digest = releases['regional:' + slug]['file_sha256']
                self.assertEqual(profile['sha256'], digest)
                mapping = json.loads((ROOT / 'scripts/regional-data/commons' / (slug + '.json')).read_text())
                files = p.source_files(*p.source_location(profile, mapping))
                self.assertEqual(files[0], {'url': profile['url'], 'platform': 'csv', 'sha256': digest})
                self.assertEqual(files[1]['role'], 'reviewed county locations')
                with self.assertRaisesRegex(c.profiles.ProfileError, 'reviewed CSV digest changed'):
                    c.fetch_rows(profile, mapping, lambda *a, **kw: b'changed annual file')

    def test_a_downloaded_file_is_listed_once_with_its_pinned_digest(self):
        url = 'https://data.cms.gov/x/OTP.csv'
        platform, source, files = p.source_location({'platform': 'csv', 'url': url, 'sha256': 'ab' * 32}, {'id': 'regional:x'})
        self.assertEqual(p.source_files(platform, source, files), [{'url': url, 'platform': 'csv', 'sha256': 'ab' * 32}])
        platform, source, files = p.source_location({'platform': 'csv', 'url': url}, {'id': 'regional:x'})
        self.assertEqual(p.source_files(platform, source, files), [{'url': url, 'platform': 'csv'}])
        # Other files (snapshots, reviewed locations) stay listed after the endpoint.
        platform, source, files = p.source_location({'platform': 'socrata', 'domain': 'data.cdc.gov', 'view': 'abcd-1234'}, {'id': 'regional:x'})
        self.assertEqual(p.source_files(platform, source, files), [{'url': 'https://data.cdc.gov/resource/abcd-1234.json', 'platform': 'socrata'}])
        # A repository snapshot pinned by path is the endpoint itself: one entry, keeping the digest.
        stars = {'id': 'regional:cms-hospital-overall-stars-2026-11', 'cms_quality_snapshot': True}
        platform, source, files = p.source_location({}, stars)
        listed = p.source_files(platform, source, files)
        self.assertEqual(listed, [{'url': source, 'platform': 'snapshot', 'sha256': files[0]['sha256']}])
        self.assertRegex(listed[0]['sha256'], r'^[0-9a-f]{64}$')
        # No file is listed twice, whether by url or by path, in any mapping's release.
        sources = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
        for identifier, mapping in c.mappings().items():
            listed = p.source_files(*p.source_location(sources.get(identifier, {}), mapping))
            where = [p.location(f) for f in listed if p.location(f)]
            self.assertEqual(len(where), len(set(where)), identifier)


class RepeatedRevisions(unittest.TestCase):
    ROWS = [{'county_fips_code': '42101', 'covid_death': '10', 'total_death': '100', 'start_week': '2020-01-01T00:00:00.000', 'end_week': '2023-06-24T00:00:00.000'}]

    def fetch(self, url, *, raw=False, limit=None, head=False):
        if '/api/views/' in url:
            return {'createdAt': 1587427200, 'rowsUpdatedAt': 1687910400, 'columns': [{'fieldName': 'covid_death', 'dataTypeName': 'number'}]}
        if 'count%28' in url:
            return [{'n': '1'}]
        return self.ROWS

    def test_a_revision_reloaded_after_withdrawal_is_a_new_current_release(self):
        d1 = LocalD1(database())
        ident = 'regional:cdc-kn79-hsxy'
        with tempfile.TemporaryDirectory() as out:
            self.assertEqual(c.refresh(d1, Path(out), '2026-12-14', [ident], fetch=self.fetch)[ident]['status'], 'loaded')
            first = Path(out, 'cdc-kn79-hsxy.sql').read_text()
            (rid,) = d1.db.execute('SELECT id FROM commons_releases').fetchone()
            d1.db.executescript(p.withdraw_sql(ident, '2026-12-14', 'Withdrawn in error.'))
            # The staged file for the withdrawn revision now fails as a whole and changes nothing.
            Path(out, 'old.sql').write_text(first)
            before = sorted(d1.db.execute('SELECT id,status FROM commons_releases'))
            with self.assertRaises(sqlite3.IntegrityError):
                d1.execute('--file', Path(out, 'old.sql'), 'old')
            self.assertEqual(sorted(d1.db.execute('SELECT id,status FROM commons_releases')), before)
            self.assertEqual(d1.db.execute('SELECT count(*) FROM datasets').fetchone()[0], 0)
            self.assertEqual(c.refresh(d1, Path(out), '2026-12-14', [ident], fetch=self.fetch)[ident]['status'], 'withdrawn')
            # refresh() gives the same content a new release ID, so the history keeps its order.
            self.assertEqual(c.refresh(d1, Path(out), '2026-12-14', [ident], force=True, fetch=self.fetch)[ident]['status'], 'loaded')
            self.assertEqual(d1.db.execute('SELECT id,status FROM commons_releases ORDER BY seq').fetchall(), [(rid, 'withdrawn'), (rid + '.2', 'current')])
            self.assertEqual(d1.db.execute('SELECT revision FROM datasets').fetchone()[0], rid.split('@')[1] + '.2')
            # A forced replacement must retire even a same-day cache key.
            c.refresh(d1, Path(out), '2026-12-14', [ident], force=True, fetch=self.fetch)
            self.assertEqual(d1.db.execute("SELECT id,status FROM commons_releases ORDER BY seq").fetchall(),
                             [(rid, 'withdrawn'), (rid + '.2', 'superseded'), (rid + '.3', 'current')])

    def test_unchanged_full_check_has_zero_writes_and_keeps_seven_day_cadence(self):
        d1 = LocalD1(database())
        ident = 'regional:cdc-kn79-hsxy'
        with tempfile.TemporaryDirectory() as directory:
            out, state = Path(directory, 'run'), Path(directory, 'state')
            initial = c.refresh(d1, out, '2026-12-14', [ident], fetch=self.fetch, monitor_state=state, verify_loads=True)
            self.assertEqual(initial[ident]['status'], 'loaded')
            before = d1.db.total_changes
            revision, loaded = d1.db.execute('SELECT revision,loaded FROM datasets').fetchone()
            d1.calls.clear()
            with patch.object(c, 'build', wraps=c.build) as build:
                for day in ('2026-12-21', '2026-12-22', '2026-12-28'):
                    current = c.refresh(d1, out, day, [ident], fetch=self.fetch, monitor_state=state, verify_loads=True)
                    self.assertEqual(current[ident], {'status': 'current', 'loaded_on': loaded})
                self.assertEqual(build.call_count, 2)
            self.assertEqual(d1.calls, [])
            self.assertEqual(d1.db.total_changes, before)
            self.assertEqual(d1.db.execute('SELECT revision,loaded FROM datasets').fetchone(), (revision, loaded))
            self.assertEqual(json.loads((state / 'cdc-kn79-hsxy.json').read_text())['checked_on'], '2026-12-28')

    def test_credit_correction_does_not_wait_seven_days_or_replace_unchanged_rows(self):
        d1 = LocalD1(database())
        ident = 'regional:cdc-kn79-hsxy'
        with tempfile.TemporaryDirectory() as directory:
            out, state = Path(directory, 'run'), Path(directory, 'state')

            def refresh(day):
                return c.refresh(d1, out, day, [ident], fetch=self.fetch, monitor_state=state, verify_loads=True)[ident]

            self.assertEqual(refresh('2026-12-14')['status'], 'loaded')
            previous, citation, updated = d1.db.execute('SELECT revision,citation,source_updated FROM datasets').fetchone()
            before = d1.db.execute('SELECT * FROM observations').fetchall()
            d1.db.execute("UPDATE datasets SET citation='Obsolete credit'")
            d1.db.commit()
            d1.db.executescript("CREATE TRIGGER keep_values BEFORE DELETE ON observations BEGIN SELECT RAISE(ABORT,'row rewrite'); END;")
            self.assertEqual(refresh('2026-12-15')['status'], 'loaded')
            current, credit, date = d1.db.execute('SELECT revision,citation,source_updated FROM datasets').fetchone()
            self.assertEqual((credit, date), (citation, updated))
            self.assertNotEqual(previous, current)
            self.assertEqual(d1.db.execute('SELECT status FROM commons_releases ORDER BY seq').fetchall(),
                             [('superseded',), ('current',)])
            self.assertEqual(d1.db.execute('SELECT * FROM observations').fetchall(), before)
            writes = d1.db.total_changes
            with patch.object(c, 'build', side_effect=AssertionError('unnecessary download')):
                self.assertEqual(refresh('2026-12-16')['status'], 'current')
            self.assertEqual(d1.db.total_changes, writes)

    def test_metadata_release_preserves_data_and_is_atomic(self):
        d1 = LocalD1(database())
        ident = 'regional:cdc-kn79-hsxy'
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            c.refresh(d1, out, '2026-12-14', [ident], fetch=self.fetch)
            before = d1.db.execute('SELECT * FROM observations').fetchall()
            base_revision = d1.db.execute('SELECT revision FROM datasets').fetchone()[0]
            d1.db.executescript("CREATE TRIGGER refuse_observation_update BEFORE DELETE ON observations BEGIN SELECT RAISE(ABORT,'observations touched'); END;")
            build = c.build

            def new_metadata(*args, **kwargs):
                dataset, measures, records, sites = build(*args, **kwargs)
                return {**dataset, 'notice': 'Updated credit'}, measures, records, sites

            execute = d1.execute

            def late_failure(flag, value, label):
                self.assertEqual(flag, '--command')
                execute(flag, value + 'INSERT INTO absent VALUES(1);\n', label)

            with patch.object(c, 'build', side_effect=new_metadata), patch.object(d1, 'execute', side_effect=late_failure):
                result = c.refresh(d1, out, '2026-12-21', [ident], fetch=self.fetch, verify_loads=True)[ident]
            self.assertEqual(result['status'], 'failed')
            self.assertEqual(d1.db.execute('SELECT revision FROM datasets').fetchone()[0], base_revision)
            self.assertEqual(d1.db.execute('SELECT count(*) FROM commons_releases').fetchone()[0], 1)

            with patch.object(c, 'build', side_effect=new_metadata):
                result = c.refresh(d1, out, '2026-12-21', [ident], fetch=self.fetch, verify_loads=True)[ident]
            self.assertEqual(result['status'], 'loaded')
            self.assertEqual(d1.db.execute('SELECT notice FROM datasets').fetchone()[0], 'Updated credit')
            self.assertEqual(d1.db.execute('SELECT * FROM observations').fetchall(), before)
            self.assertEqual(d1.db.execute('SELECT count(*) FROM commons_value_versions').fetchone()[0], 0)

    def test_timeout_receipts_never_store_command_arguments(self):
        d1 = LocalD1(database())
        ident = 'regional:cdc-kn79-hsxy'
        with tempfile.TemporaryDirectory() as directory, patch.object(
            d1, 'execute', side_effect=subprocess.TimeoutExpired(['--command', 'private-sql'], 600)
        ):
            result = c.refresh(d1, Path(directory), '2026-12-14', [ident], fetch=self.fetch, verify_loads=True)
            self.assertEqual(result[ident]['status'], 'uncertain')
            for filename in ('commons-receipt.json', 'source-changes.json'):
                self.assertNotIn('private-sql', Path(directory, filename).read_text())

    def test_lost_write_response_is_only_recovered_with_current_release_readback(self):
        ident = 'regional:cdc-kn79-hsxy'
        for release_intact in (True, False):
            with self.subTest(release_intact=release_intact), tempfile.TemporaryDirectory() as directory:
                d1 = LocalD1(database())
                execute = d1.execute

                def lost_response(flag, value, label):
                    execute(flag, value, label)
                    if not release_intact:
                        d1.db.execute('DELETE FROM commons_releases')
                    raise RuntimeError('response lost')

                with patch.object(d1, 'execute', side_effect=lost_response):
                    result = c.refresh(d1, Path(directory), '2026-12-14', [ident], fetch=self.fetch, verify_loads=True)[ident]
                self.assertEqual(len(d1.calls), 1)
                self.assertEqual(result['status'], 'loaded' if release_intact else 'uncertain')
                self.assertEqual(bool(result.get('reconciled')), release_intact)
                self.assertEqual((Path(directory) / 'cdc-kn79-hsxy.sql').exists(), not release_intact)


class StagedRelease(unittest.TestCase):
    def candidate(self, rows, prior, revision, date):
        dataset = dict(DATASET, revision=revision)
        measures, records = c.observations(MAPPING, rows, dataset['id'])
        described = p.describe(dataset['id'], MAPPING, SOURCE, dataset, measures, records, [], date)
        staging = c.Staging(c.insert)
        publish = c.dataset_sql(dataset, measures, records, [], date, provenance=described, staging=staging)
        guard = c.source_changes.revision_guard(dataset['id'], {'revision': prior})
        return staging, staging.commands(guard + publish)

    def test_large_release_is_invisible_until_atomic_publish_and_matches_full_history(self):
        expected = database()
        actual = LocalD1(database())
        old = [row('42101', '2010', '16'), row('42101', '2001', '12')]
        for db in (expected, actual.db):
            load(db, old, 'r1', '2026-12-14')
        new = [row('42101', str(year), '14') for year in range(2010, 4010)]
        load(expected, new, 'r2', '2026-12-21')
        staging, commands = self.candidate(new, 'r1', 'r2', '2026-12-21')
        self.assertGreater(len(commands), 3)
        for command in commands[:-1]:
            self.assertLessEqual(len(command.encode()), c.COMMAND_BYTES)
            actual.execute('--command', command, 'prepare')
            self.assertEqual(actual.db.execute('SELECT revision FROM datasets').fetchone(), ('r1',))
            self.assertEqual(actual.db.execute('SELECT count(*) FROM observations').fetchone(), (2,))
        actual.execute('--command', commands[-1], 'publish')
        for table in ('datasets', 'places', 'measures', 'observations', 'geographies', 'commons_releases',
                      'commons_measure_provenance', 'commons_value_versions', 'commons_meta', 'observations_incoming'):
            self.assertEqual(sorted(expected.execute(f'SELECT * FROM {table}')),
                             sorted(actual.db.execute(f'SELECT * FROM {table}')), table)
        self.assertEqual(actual.db.execute("SELECT name FROM sqlite_master WHERE name GLOB 'commons_stage_*'").fetchall(), [])

    def test_missing_batch_failed_publish_and_concurrent_withdrawal_leave_no_partial_release(self):
        for case in ('missing', 'late', 'withdrawn', 'transport', 'lost_create'):
            with self.subTest(case=case):
                d1 = LocalD1(database())
                load(d1.db, [row('42101','2010','16')], 'r1', '2026-12-14')
                staging, commands = self.candidate([row('42101', '2010', '14')], 'r1', 'r2', '2026-12-21')
                execute = d1.execute
                def intercept(flag, sql, label):
                    self.assertEqual(flag, '--command')
                    if label.startswith('commons stage'):
                        if case == 'missing':
                            return
                        if case == 'transport':
                            raise RuntimeError('interrupted')
                    if label.startswith('commons publish'):
                        if case == 'withdrawn':
                            d1.db.executescript(p.withdraw_sql(DATASET['id'], '2026-12-20', 'Hold'))
                        if case == 'late':
                            sql += '\nINSERT INTO absent VALUES(1);'
                    execute(flag, sql, label)
                    if case == 'lost_create' and label.startswith('commons prepare'):
                        raise RuntimeError('acknowledgement lost')

                with patch.object(d1, 'execute', side_effect=intercept), self.assertRaises((sqlite3.Error, RuntimeError)):
                    staging.execute(d1, DATASET['id'], commands)
                self.assertEqual(d1.db.execute('SELECT revision FROM datasets').fetchall(), [] if case == 'withdrawn' else [('r1',)])
                self.assertEqual(d1.db.execute('SELECT count(*) FROM commons_releases').fetchone(), (1,))
                self.assertEqual(d1.db.execute("SELECT name FROM sqlite_master WHERE name GLOB 'commons_stage_*'").fetchall(), [])

    def test_large_place_fields_preserve_newlines_punctuation_and_multibyte_values(self):
        dataset = dict(DATASET, kind='places', revision='r1')
        names = ["Clinic's; café\n東" * 200 + str(i) for i in range(80)]
        sites = [dict(dataset_id=dataset['id'], id=str(i), name=name, category='', address='', city='', zip='',
                      county='42101', lat=39.12345678, lon=-75.12, date='', attributes={'name': name})
                 for i, name in enumerate(names)]
        d1 = LocalD1(database())
        staging = c.Staging(c.insert)
        sql = c.dataset_sql(dataset, [], [], sites, '2026-12-21', staging=staging)
        commands = staging.commands(sql)
        self.assertTrue(all(len(q.encode()) <= c.COMMAND_BYTES for q in commands))
        staging.execute(d1, dataset['id'], commands)
        self.assertEqual(d1.db.execute('SELECT name FROM places ORDER BY cast(id AS INTEGER)').fetchall(), [(n,) for n in names])


class ScheduledCollections(unittest.TestCase):
    def test_small_and_large_automatic_sources_match_reviewed_sql_and_respect_late_holds(self):
        import commons_wave_data as waves
        for track, source_id in [('business-economy', 'bls-qcew-annual'), ('institutions', 'ror-registry')]:
            with self.subTest(track=track), tempfile.TemporaryDirectory() as directory:
                d1, oracle = LocalD1(database()), database()
                folder = waves.WAVES / track
                sources = waves.source_catalog(folder)
                source = sources[source_id]
                rows = waves.wave_records(folder, sources)[source_id]
                today = '2026-12-21'
                path, digest = waves.stage_source(Path(directory), track, source, rows, today)
                oracle.executescript(path.read_text())
                waves.publish_collection(d1, track, source, rows, today, [], path, digest)
                self.assertTrue(all(flag == '--command' for flag, _ in d1.calls))
                self.assertEqual(len(d1.calls) > 1, source_id == 'bls-qcew-annual')
                for table in ('commons_records', 'commons_sources'):
                    query = f'SELECT * FROM {table} ORDER BY 1'
                    self.assertEqual(list(d1.db.execute(query)), list(oracle.execute(query)))
                current = [{'revision': digest, 'active': 1}]
                d1.db.execute('UPDATE commons_sources SET active=0')
                with self.assertRaises(sqlite3.IntegrityError):
                    waves.publish_collection(d1, track, source, rows, today, current, path, digest)
                self.assertEqual(d1.db.execute('SELECT active FROM commons_sources').fetchone(), (0,))
                self.assertEqual(d1.db.execute("SELECT name FROM sqlite_master WHERE name GLOB 'commons_stage_*'").fetchall(), [])


class WaterSamples(unittest.TestCase):
    def test_place_delta_changes_only_removed_edited_and_added_rows(self):
        d1 = LocalD1(database())
        dataset = {**DATASET, 'kind': 'places', 'revision': 'r1'}
        identifier = dataset['id']

        def site(key, **changes):
            return {'dataset_id': identifier, 'id': key, 'name': key, 'category': '', 'address': '', 'city': '',
                    'zip': '', 'county': '42101', 'lat': 39.12345678, 'lon': -75.12, 'date': '', 'attributes': {}, **changes}

        initial = [site('keep'), site('drop'), site('edit')]
        next_sites = [site('keep'), site('edit', name='Edited'), site('add')]
        d1.execute('--command', c.dataset_sql(dataset, [], [], initial, '2026-12-14'), 'seed')
        with patch.object(c, 'PLACE_PAGE', 2):
            edits = c.place_changes(d1, identifier, next_sites, len(initial))
            delta = c.place_statements(identifier, *edits)
        guarded = c.source_changes.revision_guard(identifier, {'revision': 'r1'})
        sql = guarded + c.dataset_sql({**dataset, 'revision': 'r2'}, [], [], next_sites, '2026-12-21', places_delta=delta)
        with self.assertRaises(sqlite3.OperationalError):
            d1.execute('--command', sql + 'INSERT INTO absent VALUES(1);\n', 'late error')
        self.assertEqual(d1.db.execute('SELECT revision FROM datasets').fetchone()[0], 'r1')
        self.assertEqual(d1.db.execute('SELECT id FROM places ORDER BY id').fetchall(), [('drop',), ('edit',), ('keep',)])
        d1.db.executescript("CREATE TRIGGER keep_place BEFORE UPDATE ON places WHEN OLD.id='keep' BEGIN SELECT RAISE(ABORT,'same place'); END;")
        staging = c.Staging(c.insert)
        staged = c.place_statements(identifier, *edits, staging=staging)
        publish = guarded + c.dataset_sql({**dataset, 'revision': 'r2'}, [], [], next_sites, '2026-12-21', places_delta=staged)
        staging.execute(d1, identifier, staging.commands(publish))
        self.assertEqual(d1.db.execute('SELECT id,name FROM places ORDER BY id').fetchall(), [('add', 'add'), ('edit', 'Edited'), ('keep', 'keep')])
        with self.assertRaises(sqlite3.IntegrityError):
            d1.execute('--command', sql, 'stale base')
        self.assertEqual(d1.db.execute('SELECT revision,row_count FROM datasets').fetchone(), ('r2', 3))

    def test_samples_are_keyed_by_sample_sid_and_repeated_rows_load_once(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/pa-water-quality-samples.json').read_text())
        self.assertEqual(mapping['key'], 'SAMPLE_SID')
        self.assertIn('SAMPLE_SID', mapping['required_fields'])
        sample = {'SAMPLE_SID': '20200102-0940-XTESTER-00000000000000-LCHEM-UNKNOWN-255980', 'SIS_ID': 255980, 'COUNTY_NAME': 'Bucks', 'COLLECTION_DATE': '20200102',
                  'SAMPLE_TYPE': 'Lab Chem', 'LOCATION_DESCRIPTION': 'QUARRY SUMP', 'WATERBODY_NAME': 'QUARRY SUMP'}
        # The publisher repeats a sample under a new OBJECTID; it is one sample.
        sites = c.places(mapping, [{**sample, 'OBJECTID': 129011599}, {**sample, 'OBJECTID': 129011600}], mapping['id'])
        self.assertEqual([s['id'] for s in sites], ['20200102-0940-00000000000000-LCHEM-UNKNOWN-255980'])
        self.assertEqual(sites[0]['attributes']['Publisher object ID (reassigned between releases)'], '129011599')
        # The publisher's two rows differ in MONITORING_POINT_VALUE, which is not loaded; the lower OBJECTID is kept
        # whatever order they arrive in, and a different monitoring point never shows.
        first = {**sample, 'OBJECTID': 129011599, 'MONITORING_POINT_VALUE': '16891 - 257296 HAINES & KIBBLEHOUSE BLOOMING GLEN QUARRY'}
        second = {**sample, 'OBJECTID': 129011600, 'MONITORING_POINT_VALUE': '16891 - 702155 H & K GROUP BLOOMING GLEN QUARRY'}
        for order in ([first, second], [second, first]):
            kept = c.places(mapping, order, mapping['id'])
            self.assertEqual(len(kept), 1)
            self.assertEqual(kept[0]['attributes']['Publisher object ID (reassigned between releases)'], '129011599')
            self.assertNotIn('MONITORING_POINT_VALUE', json.dumps(kept))
        self.assertIn('MONITORING_POINT_VALUE', mapping['repeated_key']['reason'])
        # Without the rule, the first row read is kept (the loader's default for other datasets).
        plain = {k: v for k, v in mapping.items() if k != 'repeated_key'}
        self.assertEqual(c.places(plain, [second, first], mapping['id'])[0]['attributes']['Publisher object ID (reassigned between releases)'], '129011600')
        # A later release regenerates OBJECTID; the sample keeps its ID.
        again = c.places(mapping, [{**sample, 'OBJECTID': 140000001}], mapping['id'])
        self.assertEqual(again[0]['id'], sites[0]['id'])

    WATER, BLOCK, START = 'scripts/regional-data/commons/pa-water-quality-samples.json', '00000000000000', '20200102-0930'

    def water(self, paired=None):
        """The real settings; `paired` replaces the reviewed pairs with an invented one."""
        mapping = json.loads((ROOT / self.WATER).read_text())
        if paired:
            mapping['private_key_part']['reviewed_pairs']['members'] = {
                short: {c.pair_evidence(short, record): name for record, name in members.items()} for short, members in paired.items()}
        return mapping

    def sample(self, sid, n, record=None, **more):
        ending = re.search('-([0-9]{5,7})$', sid)
        return {'SAMPLE_SID': sid, 'OBJECTID': n, 'COLLECTION_ID': record, 'SIS_ID': ending and ending[1], 'COUNTY_NAME': 'Bucks', 'COLLECTION_DATE': '20200102',
                'WATERBODY_NAME': 'Test Creek', 'SAMPLE_TYPE': 'Lab Chem', 'COLLECTOR_FULL_NAME': 'Xavier Tester', **more}

    def refused(self, mapping, rows):
        with self.assertRaises(c.CommonsError) as stopped:
            c.places(mapping, rows, mapping['id'])
        self.assertNotRegex(str(stopped.exception).upper(), 'TESTER|20200102')

    def test_water_sample_ids_leave_out_the_collectors_login(self):
        mapping, start, block = self.water(), self.START, self.BLOCK
        forms = {
            f'{start}-XTESTER-{block}-LCHEM-UNKNOWN-1234567': f'{start}-{block}-LCHEM-UNKNOWN-1234567',
            f'{start}-XTESTER-0123-{block}-FCHEM-GRAB-1234567': f'{start}-{block}-FCHEM-GRAB-1234567',
            f'{start}-X-TESTER-{block}-BACT-LOCAL': f'{start}-{block}-BACT-LOCAL',
            f'{start}-X_TESTER-{block}-MI-REACH': f'{start}-{block}-MI-REACH',
            f'{start}-X TESTER-{block}-MSSL-MICRO': f'{start}-{block}-MSSL-MICRO',
            f'{start}-XTESTER2-{block}-SED': f'{start}-{block}-SED',
            f'{start}--{block}-HABT-GRAB-123456': f'{start}-{block}-HABT-GRAB-123456',
            f'{start}-XTESTER-MI-REACH': f'{start}-MI-REACH',
        }
        self.assertEqual(c.without_private_part(mapping, forms), forms)
        self.assertEqual(c.without_private_part(mapping, forms.values()), {v: v for v in forms.values()})
        sites = c.places(mapping, [self.sample(sid, n) for n, sid in enumerate(forms)], mapping['id'])
        self.assertEqual({s['id'] for s in sites}, set(forms.values()))
        self.assertTrue(all(s['attributes']['Sample ID'] == s['id'] for s in sites))
        self.assertNotIn('TESTER', json.dumps(sites).upper())
        # A form, kind or qualifier we have not reviewed stops the load, and the message does not repeat the ID.
        for odd in ('XTESTER-20200102-LCHEM', f'{start}-XTESTER-GRAB', f'{start}-ZZ-{block}-LCHEM-XTESTER', f'{start}-{block}-XTESTER-UNKNOWN',
                    f'{start}-{block}-LCHEM-GRAB-XTESTER-12', f'{start}-ZZ-{block}-lchem-UNKNOWN', f'{start}-MI-XTESTER',
                    f'{start}-ZZ-{block}-LCHEM-UNKNOWN-1', f'{start}-ZZ-{block}-LCHEM-UNKNOWN~10',
                    f'{start}-XTESTER-{block[1:]}-MI-UNKNOWN', f'{start}-XTESTER-0{block}-MI-UNKNOWN', f'{start}-{block}-ZZZ-MI-UNKNOWN',
                    f'{start}-{block}-LCHEM-MI-UNKNOWN', f'{start}-ZZ-LCHEM-{block}-MI-UNKNOWN', f'{start}-ZZ-' + '\u0661' * 14 + '-MI-UNKNOWN'):
            self.refused(mapping, [self.sample(odd, 1)])

    def test_a_water_sample_keeps_its_id_when_its_pair_changes(self):
        start, block = self.START, self.BLOCK
        short = f'{start}-{block}-LCHEM-UNKNOWN'
        mapping = self.water({short: {501: short, 502: short + '~2'}})
        first, second = (lambda n=1, r=501: self.sample(f'{start}-ATESTER-{block}-LCHEM-UNKNOWN', n, r, PROTOCOL='one')), \
                        (lambda n=2, r=502: self.sample(f'{start}-BTESTER-{block}-LCHEM-UNKNOWN', n, r, PROTOCOL='two'))
        def named(*rows):
            return {s['attributes']['Protocol']: s['id'] for s in c.places(mapping, rows, mapping['id'])}
        both = {'one': short, 'two': short + '~2'}
        self.assertEqual(named(first(), second()), both)
        self.assertEqual(named(second(), first()), both)
        self.assertEqual(named(second()), {'two': short + '~2'})  # The first is withdrawn.
        self.assertEqual(named(first()), {'one': short})  # The second is withdrawn.
        self.assertEqual(named(second(7001), first(7002)), both)  # Reinstated under new object IDs.
        self.assertEqual(named(first(9), first(3), second(), first(5)), both)  # Repeated rows of one sample.
        kept = c.places(mapping, [first(9), {**first(3), 'WATERBODY_NAME': 'Lowest Creek'}, second()], mapping['id'])
        self.assertEqual({s['name'] for s in kept}, {'Lowest Creek', 'Test Creek'})
        # The record number decides, not the login: a corrected login keeps the ID.
        self.assertEqual(named({**second(), 'SAMPLE_SID': f'{start}-0TESTER-{block}-LCHEM-UNKNOWN'}, first()), both)
        # What cannot be settled stops: a third or replaced member, a changed or missing number, two claims, one claim twice.
        third = self.sample(f'{start}-0TESTER-{block}-LCHEM-UNKNOWN', 3, 503)
        for rows in ([first(), second(), third], [third, second()], [third], [first(1, 599), second()], [first(1, None)], [first(1, 501.4)], [first(1, -1), second()],
                     [first(1, 502), second()], [first(1, 501), first(4, 502)], [first(), {**third, 'COLLECTION_ID': 501}],
                     [{**first(), 'SAMPLE_SID': short + '~2'}]):
            self.refused(mapping, rows)
        # The state may start to send IDs in our form; the evidence still decides, and one sample in both forms stops.
        self.assertEqual(named({**first(), 'SAMPLE_SID': short}, second()), both)
        self.refused(mapping, [first(), {**first(8), 'SAMPLE_SID': short}])
        # Outside the reviewed pairs, one sample has the ID to itself. A second one, in any form, stops the load.
        other = self.water({'none': {}})
        self.assertEqual(len(c.places(other, [second()], other['id'])), 1)
        for rows in ([second(), first()], [first(), {**second(), 'SAMPLE_SID': short}], [{**second(), 'SAMPLE_SID': short + '~2'}]):
            self.refused(other, rows)
        # IDs without their rows cannot show which member is missing.
        ids = [first()['SAMPLE_SID'], second()['SAMPLE_SID']]
        self.assertEqual(list(c.without_private_part(mapping, ids).values()), [short, short + '~2'])
        for part in (ids[:1], ids[1:], [ids[0], short]):
            with self.assertRaises(c.CommonsError):
                c.without_private_part(mapping, part)

    def test_another_sample_under_a_published_id_stops_the_load(self):
        start, short = self.START, f'{self.START}-{self.BLOCK}-LCHEM-UNKNOWN'
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'records.csv.gz'
            with gzip.open(path, 'wt') as file:
                file.write(f'sample_sid,record_check\n{short},{c.pair_evidence(short, 501)[:8]}\n')
            mapping = self.water()
            mapping['private_key_part']['records'] = str(path)
            row = lambda login, record: self.sample(f'{start}-{login}-{self.BLOCK}-LCHEM-UNKNOWN', 1, record)
            for same in (row('ATESTER', 501), row('BTESTER', 501.0), row('ATESTER', '501')):
                self.assertEqual([s['id'] for s in c.places(mapping, [same], mapping['id'])], [short])
            for other in (row('BTESTER', 502), row('ATESTER', 502), row('ATESTER', None)):
                self.refused(mapping, [other])
            # A damaged record file must not switch the check off.
            good = path.read_bytes()
            for bad in (b'', b'not gzip', good[:-12], gzip.compress(b'sample_sid,record_check\n'), gzip.compress(b'a,b\n1,2\n'),
                        gzip.compress(gzip.decompress(good) + gzip.decompress(good).split(b'\n')[1] + b'\n')):
                path.write_bytes(bad)
                self.refused(mapping, [row('ATESTER', 501)])
            path.unlink()
            self.refused(mapping, [row('ATESTER', 501)])
        # Where the ID ends in the state's sample number, that number must be the row's own.
        numbered = self.sample(f'{short}-1234567'.replace('-0000', '-ATESTER-0000', 1), 1, -1)
        self.assertEqual([s['id'] for s in c.places(self.water(), [numbered], 'x')], [f'{short}-1234567'])
        for number in ('7654321', '', None):
            self.refused(self.water(), [{**numbered, 'SIS_ID': number}])

    def test_text_that_only_repeats_the_login_is_left_out(self):
        mapping, start, block = self.water(), self.START, self.BLOCK
        def shown(login, place, field='LOCATION_DESCRIPTION'):
            site, = c.places(mapping, [self.sample(f'{start}-{login}-{block}-LCHEM-UNKNOWN', 1, **{field: place})], mapping['id'])
            return site['attributes'].get('Location') if field == 'LOCATION_DESCRIPTION' else site['name']
        for login, place in (('XTESTER', 'XTester'), ('XTESTER', f'{start}-XTESTER'), ('XTESTER', f'{start} x.tester'), ('XTESTER2', 'XTESTER2'),
                             ('XTESTER2', 'xtester'), ('X TESTER', 'X TESTER'), ('X_TESTER', 'X-Tester'), ('XTESTER', ' (X Tester) '), ('ABC-0123', 'ABC 0123'),
                             ('ABC-0123', 'abc'), ('XTÉSTER', 'xte\u0301ster'), ('XTÉSTER', 'XTESTER'), ('ZZ', 'Xavier Tester'), ('ZZ', 'TESTER, XAVIER'), ('ZZ', 'Tester Xavier')):
            self.assertIsNone(shown(login, place), (login, place))
        for login, place in (('XTESTER', 'XTESTER12'), ('XTESTER2', 'XTESTER12'), ('ABC-0123', 'ABC12'), ('TESTER', 'Tester Road bridge'),
                             ('TESTER', 'TESTER BRIDGE'), ('TESTER', f'{start}-Tester Road'), ('TESTER', 'North Tester'), ('', 'Test Creek'), ('XTESTER', start), ('ZZ', 'Xavier Tester Park')):
            self.assertEqual(shown(login, place), place)
        # An unnamed water shows our ID, and so does one named only by the login.
        for name in ('', 'X Tester'):
            self.assertEqual(shown('XTESTER', name, 'WATERBODY_NAME'), f'{start}-{block}-LCHEM-UNKNOWN')
        self.assertEqual(shown('TESTER', 'Tester Run', 'WATERBODY_NAME'), 'Tester Run')
        for field in ('PROTOCOL', 'LABEL1', 'LABEL2', 'LABEL3', 'LABEL4'):
            site, = c.places(mapping, [self.sample(f'{start}-XTESTER-{block}-SED', 1, **{field: 'x tester'})], mapping['id'])
            self.assertNotIn('tester', json.dumps(site))
        site, = c.places(mapping, [self.sample(f'{start}-ZZ-{block}-SED', 1, COLLECTOR_FULL_NAME='Xavier Q Tester', LOCATION_DESCRIPTION='Xavier Tester')], mapping['id'])
        self.assertNotIn('Location', site['attributes'])
        # A full ID quoted in any loaded text stops the load.
        for field in ('LOCATION_DESCRIPTION', 'WATERBODY_NAME', 'PROTOCOL', 'LABEL1', 'VALUE4', 'SAMPLE_TYPE'):
            self.refused(mapping, [self.sample(f'{start}-ZZ-{block}-SED', 1, **{field: f'see {start}-X TESTER-{block}-LCHEM-UNKNOWN'})])
            self.refused(mapping, [self.sample(f'{start}-ZZ-{block}-SED', 1, **{field: f'{start}-XTESTER-MI-REACH'})])
            self.refused(mapping, [self.sample(f'{start}-ZZ-{block}-SED', 1, **{field: f'{start}-{"X" * 90}TESTER-{block}'})])
        site, = c.places(mapping, [self.sample(f'{start}-ZZ-{block}-SED', 1, LOCATION_DESCRIPTION=f'{start}-{block}-SED')], mapping['id'])
        self.assertEqual(site['attributes']['Location'], f'{start}-{block}-SED')

    def test_the_reviewed_water_pairs_are_whole_and_hold_no_name(self):
        mapping = self.water()
        rule = mapping['private_key_part']
        self.assertIn(rule['reviewed_pairs']['field'], mapping['required_fields'])
        members = rule['reviewed_pairs']['members']
        self.assertEqual(len(members), 11)
        with gzip.open(ROOT / 'scripts/regional-data' / mapping['sidecar']['table'], 'rt', newline='') as file:
            flags = {r['sample_sid'] for r in csv.DictReader(file)}
        for short, digests in members.items():
            self.assertRegex(short, rule['published'])
            self.assertEqual(sorted(digests.values()), [short, short + '~2'])
            self.assertTrue(all(re.fullmatch('[0-9a-f]{16}', d) for d in digests))
            self.assertLessEqual(set(digests.values()), flags)
        # The record file was made from the state's rows, not from the settings, so each checks the other.
        with gzip.open(ROOT / 'scripts/regional-data' / rule['records'], 'rt', newline='') as file:
            records = {r['sample_sid']: r['record_check'] for r in csv.DictReader(file)}
        self.assertEqual(records.keys(), flags)
        # Every sample has one kind of evidence: its own number in the ID, or a record digest.
        self.assertTrue(all(bool(re.search('-[0-9]{5,7}$', name)) != bool(check) for name, check in records.items()))
        self.assertEqual(sum(map(bool, records.values())), 5307)
        self.assertLessEqual({rule['sample_number'], rule['person']}, set(mapping['required_fields']))
        self.assertEqual({name: digest[:8] for digests in members.values() for digest, name in digests.items()},
                         {name: records[name] for digests in members.values() for name in digests.values()})
        self.assertEqual({i for i in flags if '~' in i}, {short + '~2' for short in members})
        source = (ROOT / 'graphics/water-sampling/data.js').read_text()
        self.assertEqual(sorted(re.findall(r'"([^"]+)"', re.search(r'PAIRED = new Set\(\[(.*?)\]\)', source)[1])), sorted(members))

    def test_no_file_we_publish_holds_a_full_state_sample_id(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/pa-water-quality-samples.json').read_text())
        with gzip.open(ROOT / 'scripts/regional-data' / mapping['sidecar']['table'], 'rt', newline='') as file:
            flags = [r['sample_sid'] for r in csv.DictReader(file)]
        records = json.loads((ROOT / 'graphics/water-sampling/edition.json').read_text())['tables']['records']
        drawn = [r[records['columns'].index('id')] for r in records['rows']]
        with gzip.open(ROOT / 'scripts/regional-data' / mapping['private_key_part']['records'], 'rt', newline='') as file:
            records = [r['sample_sid'] for r in csv.DictReader(file)]
        for ids in (flags, drawn, records):
            self.assertEqual(len(set(ids)), len(ids))
            self.assertEqual(sum(not re.fullmatch(mapping['private_key_part']['published'], i) for i in ids), 0)
        self.assertLessEqual(set(drawn), set(flags))
        # An unnamed water takes its sample's ID as its name, so the whole file is read, not only the ID column.
        whole = (ROOT / 'graphics/water-sampling/edition.json').read_text()
        self.assertIsNone(re.search(r'\d{8}-\d{4}-(?!\d{14}-)[^"]*\d{14}-', whole))


def cleanup_sql():
    return (REGISTRY / 'geography-cleanup.sql').read_text()


class GeographyCleanup(unittest.TestCase):
    HEAT = {'id': 'regional:philadelphia-heat-vulnerability', 'kind': 'observations', 'geography': {'type': 'tract', 'code': 'geoid10', 'county': 'from_code'},
            'period': {'value': '2019'}, 'measure': {'columns': [{'field': 'hvi', 'label': 'Heat vulnerability index', 'unit': 'index'}]}}

    def load_heat(self, db, kind, revision, today, value='1.5'):
        mapping = {**self.HEAT, 'geography': {**self.HEAT['geography'], 'type': kind}}
        measures, records = c.observations(mapping, [{'geoid10': '42101000100', 'hvi': value}, {'geoid10': '42101000200', 'hvi': '2'}], mapping['id'])
        dataset = {**DATASET, 'id': mapping['id'], 'revision': revision}
        described = p.describe(mapping['id'], mapping, SOURCE, dataset, measures, records, [], today)
        db.executescript(c.dataset_sql(dataset, measures, records, [], today, provenance=described))

    def test_cleanup_moves_archived_2010_keys_and_keeps_2020_tracts(self):
        # Before 0007 the 2010 IDs loaded as tract; a 2020 tract from another dataset shares one code.
        db = sqlite3.connect(':memory:')
        for name in sorted((ROOT / 'migrations-data').glob('000[1-5]_*.sql')):
            db.executescript(name.read_text())
        mapping = {**self.HEAT, 'geography': {**self.HEAT['geography']}}
        measures, records = c.observations(mapping, [{'geoid10': '42101000100', 'hvi': '1.5'}, {'geoid10': '42101000200', 'hvi': '2'}], mapping['id'])
        db.executescript(c.dataset_sql({**DATASET, 'id': mapping['id'], 'revision': 'r0'}, measures, records, [], '2026-12-01'))
        acs = {'id': 'regional:acs', 'kind': 'observations', 'geography': {'type': 'tract', 'code': 'g', 'county': 'from_code'}, 'period': {'value': '2020-2024'},
               'measure': {'columns': [{'field': 'v', 'label': 'V', 'unit': 'people'}]}}
        measures, records = c.observations(acs, [{'g': '42101000200', 'v': '5'}], 'regional:acs')
        db.executescript(c.dataset_sql({**DATASET, 'id': 'regional:acs', 'revision': 'a0'}, measures, records, [], '2026-12-01'))
        db.executescript((ROOT / 'migrations-data/0007_value_provenance.sql').read_text())
        db.executescript((ROOT / 'migrations-data/0019_value_marks.sql').read_text())
        self.load_heat(db, 'tract-2010', 'r1', '2026-12-14', value='1.6')
        db.executescript(cleanup_sql())
        first = sorted(db.execute('SELECT * FROM commons_value_versions'))
        geos = sorted(db.execute('SELECT id,type FROM geographies'))
        db.executescript(cleanup_sql())
        self.assertEqual(sorted(db.execute('SELECT * FROM commons_value_versions')), first, 'rerun changes nothing')
        self.assertEqual(sorted(db.execute('SELECT id,type FROM geographies')), geos)
        # The 2020 tract another dataset uses stays; the 2010 IDs only the heat data used are gone.
        self.assertEqual([g for g in geos if g[1] == 'tract'], [('tract:42101000200', 'tract')])
        self.assertEqual({g[0] for g in geos if g[1] == 'tract-2010'}, {'tract-2010:42101000100', 'tract-2010:42101000200'})
        # The backfilled release's values now carry the 2010 key, with no stale absent markers.
        self.assertEqual([(r[1], r[8], r[9], r[13]) for r in first],
                         [('tract-2010:42101000100', 'regional:philadelphia-heat-vulnerability@r0', 1.5, 0),
                          ('tract-2010:42101000200', 'regional:philadelphia-heat-vulnerability@r0', 2.0, 0)])
        orphans = db.execute('SELECT count(*) FROM commons_value_versions WHERE geo_id NOT IN (SELECT id FROM geographies)').fetchone()[0]
        self.assertEqual(orphans, 0)


class SameDay(unittest.TestCase):
    def test_two_releases_on_one_day_stay_distinct_and_ordered(self):
        db = database()
        load(db, [row('42101', '2023', '10')], '2026-12-14-aaaa', '2026-12-14')
        load(db, [row('42101', '2023', '11')], '2026-12-14-bbbb', '2026-12-14')
        self.assertEqual(db.execute('SELECT id,seq,loaded,status FROM commons_releases ORDER BY seq').fetchall(),
                         [('regional:x@2026-12-14-aaaa', 1, '2026-12-14', 'superseded'), ('regional:x@2026-12-14-bbbb', 2, '2026-12-14', 'current')])
        self.assertEqual(db.execute('SELECT release_id,value FROM commons_value_versions').fetchall(), [('regional:x@2026-12-14-aaaa', 10.0)])

    def test_a_reload_after_withdrawal_starts_a_new_release_without_rewriting_the_withdrawn_one(self):
        db = database()
        load(db, [row('42101', '2023', '10')], 'r1', '2026-12-01')
        db.executescript(p.withdraw_sql('regional:x', '2026-12-09', 'Publisher retracted the file.'))
        load(db, [row('42101', '2023', '10'), row('34007', '2023', '3')], 'r2', '2026-12-12')
        self.assertEqual(db.execute('SELECT id,status FROM commons_releases ORDER BY seq').fetchall(), [('regional:x@r1', 'withdrawn'), ('regional:x@r2', 'current')])
        self.assertEqual(db.execute('SELECT geo_id,release_id,value,absent FROM commons_value_versions').fetchall(), [('county:42101', 'regional:x@r1', 10.0, 0)])


class Registry(unittest.TestCase):
    def test_every_included_dataset_has_a_release_entry_and_a_scope(self):
        included = set(c.mappings())
        releases = json.loads((REGISTRY / 'releases.json').read_text())['datasets']
        rules = json.loads((REGISTRY / 'comparability.json').read_text())
        self.assertEqual(set(releases), included)
        self.assertEqual(set(rules['datasets']), included)
        self.assertTrue(all(v['scope'] in rules['scopes'] for v in rules['datasets'].values()))

    def test_cost_report_decisions_admit_nothing(self):
        rules = json.loads((REGISTRY / 'comparability.json').read_text())['cost_report_comparisons']
        self.assertEqual((rules['total'], rules['admitted'], len(rules['decisions'])), (176, 0, 176))
        self.assertFalse(any(d['admitted'] for d in rules['decisions']))
        self.assertEqual(sum(d['tested'] for d in rules['decisions']), 75)

    def test_geography_registry_keeps_2010_ids_apart_and_subdivisions_reference_only(self):
        geo = json.loads((REGISTRY / 'geography.json').read_text())
        frame = json.loads((ROOT / geo['frame']['path']).read_text())
        self.assertEqual((len(frame['tracts']), len(frame['municipalities'])), (1449, 351))
        extra = geo['evidence']['tract_2010_ids_outside_frame']
        self.assertEqual(len(extra), 18)
        self.assertFalse(set(extra) & set(frame['tracts']))
        self.assertEqual(geo['types']['county-subdivision']['status'], 'reference only')
        for name, kind in (('philadelphia-heat-vulnerability', 'tract-2010'), ('philadelphia-neighborhood-food-retail', 'block-group-2010')):
            mapping = json.loads((ROOT / f'scripts/regional-data/commons/{name}.json').read_text())
            self.assertEqual((mapping['geography']['type'], mapping['geography']['code']), (kind, 'geoid10'))
        self.assertEqual(c.geography({'type': 'tract-2010', 'code': 'g'}, {'g': '42101000100'}),
                         ('tract-2010:42101000100', 'tract-2010', '42101000100', 'Census tract 1 (2010)', '42101'))
        self.assertEqual(c.geography({'type': 'block-group-2010', 'code': 'g'}, {'g': '421010001001'})[3], 'Block group 1, tract 000100 (2010)')


if __name__ == '__main__':
    unittest.main()
