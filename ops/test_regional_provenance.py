import json
import sqlite3
import unittest
from pathlib import Path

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

    def test_backfilled_release_takes_the_values_it_published(self):
        # A database loaded before 0007: its datasets become backfilled releases.
        db = sqlite3.connect(':memory:')
        for name in sorted((ROOT / 'migrations-data').glob('000[1-5]_*.sql')):
            db.executescript(name.read_text())
        measures, records = c.observations(MAPPING, [row('42101', '2023', '10')], 'regional:x')
        db.executescript(c.dataset_sql({**DATASET, 'revision': 'r0'}, measures, records, [], '2026-11-20'))
        db.executescript((ROOT / 'migrations-data/0007_value_provenance.sql').read_text())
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
    """valley-desk-data as a local SQLite file, with D1's all-or-nothing file import."""
    def __init__(self, db):
        self.db, self.files = db, []
    def rows(self, sql, label):
        cursor = self.db.execute(sql)
        names = [d[0] for d in cursor.description]
        return [dict(zip(names, r)) for r in cursor.fetchall()]
    def execute(self, flag, value, label):
        self.files.append(Path(value).name)
        script = Path(value).read_text()
        self.db.execute('SAVEPOINT import_file')
        try:
            for statement in script.split(';\n'):
                if statement.strip():
                    self.db.execute(statement)
        except Exception:
            self.db.execute('ROLLBACK TO import_file')
            self.db.execute('RELEASE import_file')
            raise
        self.db.execute('RELEASE import_file')


class SourceFiles(unittest.TestCase):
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
        platform, source, files = p.source_location({}, {'id': 'regional:x', 'cms_hai_snapshot': True})
        listed = p.source_files(platform, source, files)
        self.assertEqual(listed, [{'url': source, 'platform': 'snapshot', 'sha256': files[0]['sha256']}])
        self.assertRegex(listed[0]['sha256'], r'^[0-9a-f]{64}$')
        # No file is listed twice, whether by url or by path, in any mapping's release.
        sources = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
        for identifier, mapping in c.mappings().items():
            listed = p.source_files(*p.source_location(sources[identifier], mapping))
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
        import tempfile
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
            # refresh() gives the same content a new release ID, so the history keeps its order.
            self.assertEqual(c.refresh(d1, Path(out), '2026-12-14', [ident], force=True, fetch=self.fetch)[ident]['status'], 'loaded')
            self.assertEqual(d1.db.execute('SELECT id,status FROM commons_releases ORDER BY seq').fetchall(), [(rid, 'withdrawn'), (rid + '.2', 'current')])
            self.assertEqual(d1.db.execute('SELECT revision FROM datasets').fetchone()[0], rid.split('@')[1] + '.2')
            # Rerunning the same load is idempotent.
            c.refresh(d1, Path(out), '2026-12-14', [ident], force=True, fetch=self.fetch)
            self.assertEqual(d1.db.execute('SELECT count(*),sum(status=\'current\') FROM commons_releases').fetchone(), (2, 1))


class WaterSamples(unittest.TestCase):
    def test_samples_are_keyed_by_sample_sid_and_repeated_rows_load_once(self):
        mapping = json.loads((ROOT / 'scripts/regional-data/commons/pa-water-quality-samples.json').read_text())
        self.assertEqual(mapping['key'], 'SAMPLE_SID')
        self.assertIn('SAMPLE_SID', mapping['required_fields'])
        sample = {'SAMPLE_SID': '19990119-0940-CKUBA-00000000000000-LCHEM-UNKNOWN-255980', 'COUNTY_NAME': 'Bucks', 'COLLECTION_DATE': '19990119',
                  'SAMPLE_TYPE': 'Lab Chem', 'LOCATION_DESCRIPTION': 'QUARRY SUMP', 'WATERBODY_NAME': 'QUARRY SUMP'}
        # The publisher repeats a sample under a new OBJECTID; it is one sample.
        sites = c.places(mapping, [{**sample, 'OBJECTID': 129011599}, {**sample, 'OBJECTID': 129011600}], mapping['id'])
        self.assertEqual([s['id'] for s in sites], [sample['SAMPLE_SID']])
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
