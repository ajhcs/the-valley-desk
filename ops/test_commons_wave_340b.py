"""Check the 340B OPAIS projection loads through the reviewed-records staging SQL."""

import csv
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
}
CONTACT_KEYS = {'authorizing_official', 'primary_contact', 'phone', 'phone_number', 'comments', 'authorizingOfficial',
                'primaryContact', 'phoneNumber', 'phoneNumberExtension'}


def records():
    rows = []
    for path in [FOLDER / 'records.jsonl', *sorted(FOLDER.glob('records-*.jsonl'))]:
        with path.open(encoding='utf-8') as stream:
            rows.extend(json.loads(line) for line in stream)
    return rows


class Program340B(unittest.TestCase):
    def test_sources_stage_and_load_with_refresh_policies(self):
        policies, errors = load_policies(WAVES)
        self.assertFalse(errors)
        keys = {f"{TRACK}:{s['source_id']}" for s in json.loads((FOLDER / 'sources.json').read_text())}
        self.assertEqual(keys, {f'{TRACK}:hrsa-340b-hospitals', f'{TRACK}:hrsa-340b-other-entities',
                                f'{TRACK}:hrsa-340b-outside-entities'})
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

    def test_records_stay_regional_and_omit_contact_details(self):
        rows = records()
        self.assertTrue(rows)
        self.assertLessEqual({r['county_fips'] for r in rows}, set(COUNTIES))
        for row in rows:
            fields = row['fields']
            self.assertFalse(CONTACT_KEYS & set(fields), row['id'])
            hospital = fields['entity_type'] in HOSPITAL_TYPES
            if row['source_id'] == 'hrsa-340b-outside-entities':
                # Outside entities appear only through contracts with pharmacies placed in the region.
                self.assertEqual(row['record_type'], '340b-contract-pharmacy')
                self.assertEqual(fields['pharmacy_county_fips'], row['county_fips'])
                self.assertTrue(fields['entity_state'])
            else:
                self.assertEqual(row['source_id'], 'hrsa-340b-hospitals' if hospital else 'hrsa-340b-other-entities')
                self.assertNotIn('entity_state', fields)
            if hospital and fields['ccn']:
                self.assertEqual(row['subject_id'], 'facility:' + fields['ccn'])
            else:
                self.assertTrue(row['subject_id'].startswith('hrsa-340b:'))
            if row['period_start'] and row['period_end']:
                self.assertLessEqual(row['period_start'], row['period_end'])
            if row['record_type'] == '340b-registration':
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
        self.assertTrue(all(not row['county_fips'] or row['county_fips'] in COUNTIES for row in evidence))
        located = {(r['street'], r['city'], r['state'], r['zip']) for r in evidence if r['county_fips']}
        for row in registrations.values():
            f = row['fields']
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
        self.assertEqual(counties, set(COUNTIES))
        self.assertTrue(has_leading_zero)
        self.assertTrue(has_unspecified_state)


if __name__ == '__main__':
    unittest.main()
