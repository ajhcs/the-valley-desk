"""Check the 340B OPAIS projection loads through the reviewed-records staging SQL."""

import csv
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from commons_wave_data import ROOT, WAVES, stage
from commons_wave_refresh import load_policies
from regional_commons import COUNTIES

TRACK = 'drug-pricing-340b'
FOLDER = WAVES / TRACK
HOSPITAL_TYPES = {'CAH', 'CAN', 'DSH', 'PED', 'RRC', 'SCH'}
SUPPLEMENTAL_SOURCES = {
    'drug-pricing-340b-dsh:cms-hcris-hospital-dsh',
    'drug-pricing-340b-remedy:cms-340b-opps-remedy-2018-2022',
    'drug-pricing-340b-integrity:hrsa-340b-medicaid-exclusion',
    'drug-pricing-340b-integrity:hrsa-340b-covered-entity-audits',
    'drug-pricing-340b-disclosures:irs-340b-hospital-disclosures',
    'drug-pricing-340b-disclosures:hospital-publisher-340b-disclosures',
    'drug-pricing-340b-policy:federal-340b-contract-pharmacy',
    'drug-pricing-340b-policy:manufacturer-340b-contract-pharmacy-policies',
    'drug-pricing-340b-policy:340b-esp-manufacturer-notice-index',
    'drug-pricing-340b-policy:pa-340b-contract-pharmacy-policy',
    'drug-pricing-340b-policy:nj-340b-contract-pharmacy-policy',
}
EXPORT_SOURCES = {'hrsa-340b-hospitals', 'hrsa-340b-other-entities', 'hrsa-340b-outside-entities', 'hrsa-340b-outside-hospitals'}
CONTACT_KEYS = {'authorizing_official', 'primary_contact', 'phone', 'phone_number', 'comments', 'authorizingOfficial',
                'primaryContact', 'phoneNumber', 'phoneNumberExtension'}


def records():
    rows = []
    for path in [FOLDER / 'records.jsonl', *sorted(FOLDER.glob('records-*.jsonl'))]:
        with path.open(encoding='utf-8') as stream:
            rows.extend(json.loads(line) for line in stream)
    return [row for row in rows if row['source_id'] in EXPORT_SOURCES]


class Program340B(unittest.TestCase):
    def test_archive_keeps_revisions_without_replacing_the_first_receipt(self):
        module = spec_from_file_location('opais_archive_test', FOLDER / 'collect.py')
        collector = module_from_spec(module)
        module.loader.exec_module(collector)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / '340B_CoveredEntityJson_Daily_20261210_190648.zip'
            source.write_bytes(b'first export')
            spec = {'filename': source.name, 'retrieved': '2026-12-10',
                    'sha256': sha256(source.read_bytes()).hexdigest()}
            first = collector.archive_export(source, root / 'snapshots', spec, 50_000, 'reviewed-cache')
            receipt = first.with_name('receipt.json').read_bytes()
            self.assertEqual(collector.archive_export(source, root / 'snapshots', spec, 50_000, 'daily-export'), first)
            self.assertEqual(first.with_name('receipt.json').read_bytes(), receipt)
            first.unlink()
            collector.archive_export(source, root / 'snapshots', spec, 50_000, 'daily-export')
            self.assertEqual(first.with_name('receipt.json').read_bytes(), receipt)
            source.write_bytes(b'revised export')
            revised = {**spec, 'sha256': sha256(source.read_bytes()).hexdigest()}
            second = collector.archive_export(source, root / 'snapshots', revised, 50_001, 'daily-export')
            self.assertNotEqual(first, second)
            self.assertEqual(first.read_bytes(), b'first export')
            self.assertEqual(second.read_bytes(), b'revised export')

    def test_records_dropped_from_the_export_are_carried_forward(self):
        module = spec_from_file_location('opais_carry_test', FOLDER / 'collect.py')
        collector = module_from_spec(module)
        module.loader.exec_module(collector)
        locator = 'OPAIS daily export of 2026-12-10, 340B ID '

        def registration(id340b):
            return {'id': f'{TRACK}:registration:{id340b}', 'record_type': '340b-registration',
                    'source_locator': locator + id340b, 'fields': {'id_340b': id340b}}

        def contract(id340b, contract_id):
            return {'id': f'{TRACK}:contract-pharmacy:{contract_id}', 'record_type': '340b-contract-pharmacy',
                    'source_locator': f'{locator}{id340b}, contract {contract_id}',
                    'fields': {'id_340b': id340b, 'contract_id': contract_id}}

        previous = [registration('DSH1'), registration('DSH2'), registration('DSH3'),
                    contract('DSH1', '10'), contract('DSH1', '11'), contract('DSH2', '20')]
        # DSH1 keeps contract 10 and loses 11; DSH2 leaves the export; DSH3 stays in the
        # export but no longer projects (for example, after its county evidence changed).
        export = [{'id340B': 'DSH1', 'contractPharmacies': [{'contractId': 10}]},
                  {'id340B': 'DSH3', 'contractPharmacies': []}]
        current = [registration('DSH1'), contract('DSH1', '10')]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'records.jsonl'
            path.write_text(''.join(json.dumps(row) + '\n' for row in previous), encoding='utf-8')
            carried = collector.carry_forward(current, export, [path], '2026-12-11')
            self.assertEqual(sorted(row['id'] for row in carried), [
                f'{TRACK}:contract-pharmacy:11', f'{TRACK}:contract-pharmacy:20', f'{TRACK}:registration:DSH2'])
            for row in carried:
                self.assertEqual(row['fields']['opais_last_seen_export'], '2026-12-10')
                self.assertEqual(row['fields']['opais_absent_since_export'], '2026-12-11')
            # A later projection keeps the first absence date rather than moving it forward.
            path.write_text(''.join(json.dumps(row) + '\n' for row in carried), encoding='utf-8')
            again = collector.carry_forward([], [], [path], '2026-12-12')
            self.assertEqual({row['fields']['opais_absent_since_export'] for row in again}, {'2026-12-11'})

    def test_medicaid_listings_flag_registrations_ended_by_quarter_start(self):
        with (WAVES / 'drug-pricing-340b-integrity' / 'records.jsonl').open(encoding='utf-8') as stream:
            listings = [row for row in map(json.loads, stream) if row['record_type'] == '340b-medicaid-carve-in']
        ended = []
        for row in listings:
            fields = row['fields']
            start, terminated = fields['participating_start_date_as_reported'], fields['termination_date_as_reported']
            expected = bool(terminated and terminated <= row['period_start'] and (not start or start <= terminated))
            self.assertIs(fields['registration_ended_by_quarter_start'], expected, row['id'])
            if expected:
                ended.append(fields['ccn'])
        # Q1 2025 lists Kennedy's 64 IDs and 10 Einstein Montgomery IDs with a January 1 termination.
        self.assertEqual(len(ended), 115)
        self.assertEqual(ended.count('310086'), 64)
        self.assertEqual(ended.count('390329'), 10)

    def test_sources_stage_and_load_with_refresh_policies(self):
        policies, errors = load_policies(WAVES)
        self.assertFalse(errors)
        keys = {f"{TRACK}:{s['source_id']}" for s in json.loads((FOLDER / 'sources.json').read_text())}
        self.assertEqual(keys, {f'{TRACK}:{source}' for source in EXPORT_SOURCES | {
            'hrsa-340b-export-history', 'hrsa-340b-prior-participation', 'hrsa-340b-pharmacy-parents',
            'hrsa-340b-pharmacy-status'}})
        keys.update(SUPPLEMENTAL_SOURCES)
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(':memory:') as db:
            out = Path(directory)
            db.executescript((ROOT / 'migrations-data/0003_reviewed_records.sql').read_text())
            staged = stage(out, '2026-12-11', sorted(keys))
            self.assertEqual(set(staged), keys)
            for key, receipt in staged.items():
                track, source = key.split(':', 1)
                self.assertEqual(policies[source][1].name, track)
                db.executescript((out / receipt['sql']).read_text())
                loaded = db.execute('SELECT count(*) FROM commons_records WHERE track=? AND source_id=?',
                                    (track, source)).fetchone()[0]
                self.assertEqual(loaded, receipt['records'])
                self.assertGreater(loaded, 0)
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            outside = db.execute("""SELECT count(*), count(DISTINCT subject_id),
                    count(json_extract(fields, '$.dsh_adjustment_percentage'))
                FROM commons_records
                WHERE source_id='cms-hcris-hospital-dsh' AND county_fips IS NULL
                  AND json_extract(fields, '$.opais_parent_340b_id') IS NOT NULL
                  AND json_extract(fields, '$.provider_control_type_code')='2'""").fetchone()
            self.assertEqual(outside, (21, 6, 13))
            notice_count, effective_count = db.execute("""SELECT count(*),
                    count(CASE WHEN json_extract(fields, '$.date_basis')='Effective date' THEN 1 END)
                FROM commons_records WHERE source_id='340b-esp-manufacturer-notice-index'
                  AND county_fips IS NULL""").fetchone()
            self.assertEqual((notice_count, effective_count), (36, 0))

    def test_records_stay_regional_and_omit_contact_details(self):
        rows = records()
        self.assertTrue(rows)
        self.assertLessEqual({r['county_fips'] for r in rows if r['source_id'] != 'hrsa-340b-outside-hospitals'}, set(COUNTIES))
        for row in rows:
            fields = row['fields']
            self.assertFalse(CONTACT_KEYS & set(fields), row['id'])
            hospital = fields['entity_type'] in HOSPITAL_TYPES
            if row['source_id'] == 'hrsa-340b-outside-entities':
                # Outside entities appear only through contracts with pharmacies placed in the region.
                self.assertEqual(row['record_type'], '340b-contract-pharmacy')
                self.assertEqual(fields['pharmacy_county_fips'], row['county_fips'])
                self.assertTrue(fields['entity_state'])
            elif row['source_id'] == 'hrsa-340b-outside-hospitals':
                # All contracts of a hospital registered elsewhere; a county only where the pharmacy is in the region.
                self.assertTrue(hospital and fields['registered_outside'])
                pharmacy = fields.get('pharmacy_county_fips')
                self.assertEqual(row['county_fips'], pharmacy if pharmacy in COUNTIES else None)
            else:
                self.assertEqual(row['source_id'], 'hrsa-340b-hospitals' if hospital else 'hrsa-340b-other-entities')
                self.assertNotIn('entity_state', fields)
            if hospital and fields['ccn']:
                self.assertEqual(row['subject_id'], 'facility:' + fields['ccn'])
            else:
                self.assertTrue(row['subject_id'].startswith('hrsa-340b:'))
            if row['period_start'] and row['period_end']:
                self.assertLessEqual(row['period_start'], row['period_end'])
            if row['record_type'] == '340b-registration' and not fields.get('registered_outside'):
                self.assertEqual(fields['county_fips'], row['county_fips'])

    def test_counts_and_county_evidence_agree(self):
        rows = records()
        registrations = {r['source_record_id']: r for r in rows if r['record_type'] == '340b-registration'}
        contracts = [r for r in rows if r['record_type'] == '340b-contract-pharmacy'
                     and r['source_id'] != 'hrsa-340b-outside-entities']
        per_entity = {}
        for row in contracts:
            per_entity.setdefault(row['fields']['id_340b'], []).append(row['fields']['contract_status'])
        for id340b, statuses in per_entity.items():
            fields = registrations[id340b]['fields']
            self.assertEqual(statuses.count('active'), fields['contract_pharmacies_active'])
            self.assertEqual(statuses.count('ended'), fields['contract_pharmacies_ended'])
        with (FOLDER / 'county-evidence.csv').open(newline='', encoding='utf-8') as stream:
            evidence = list(csv.DictReader(stream))
        # Every Pennsylvania and New Jersey address is placed, so counties outside the region appear too.
        self.assertTrue(all(row['county_fips'][:2] == {'PA': '42', 'NJ': '34'}[row['state']] for row in evidence if row['county_fips']))
        self.assertFalse([row for row in evidence if '\\' in row['source_locator']])
        located = {(r['street'], r['city'], r['state'], r['zip']) for r in evidence if r['county_fips']}
        for row in registrations.values():
            f = row['fields']
            if f['state'] not in ('PA', 'NJ'):
                continue
            self.assertIn((f['street_as_reported'], f['city_as_reported'], f['state'], f['zip'] or ''), located)
        for row in contracts + [r for r in rows if r['source_id'] == 'hrsa-340b-outside-entities']:
            f = row['fields']
            pharmacy = (f['pharmacy_street_as_reported'], f['pharmacy_city_as_reported'], f['pharmacy_state'],
                        f['pharmacy_zip'] or '')
            self.assertEqual(bool(f['pharmacy_county_fips']), pharmacy in located, row['id'])

    def test_opais_billing_identifiers_are_registration_scoped(self):
        counties = set()
        has_leading_zero = False
        has_unspecified_state = False
        for row in records():
            fields = row['fields']
            if row['record_type'] != '340b-registration':
                self.assertNotIn('npi_numbers', fields)
                self.assertNotIn('medicaid_numbers', fields)
                continue
            for key in ('npi_numbers', 'medicaid_numbers'):
                values = fields[key]
                self.assertIsInstance(values, list)
                for value in values:
                    self.assertEqual(set(value), {'number', 'state'})
                    self.assertIsInstance(value['number'], str)
                    self.assertTrue(value['number'])
                    self.assertIn(type(value['state']), (str, type(None)))
                    has_unspecified_state |= key == 'npi_numbers' and value['state'] is None
                    has_leading_zero |= key == 'medicaid_numbers' and value['number'].startswith('0')
                if values:
                    counties.add(row['county_fips'])
        self.assertEqual(counties - {None}, set(COUNTIES))
        self.assertTrue(has_leading_zero)
        self.assertTrue(has_unspecified_state)


if __name__ == '__main__':
    unittest.main()
