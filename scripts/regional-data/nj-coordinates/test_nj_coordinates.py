"""Coordinate enrichment only applies to the reviewed source row."""

import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'ops'))

import nj_coordinates


class TestEnrolledNewJerseyCoordinates(unittest.TestCase):
    def test_both_maps_record_the_reviewed_coordinate_file_and_digest(self):
        root = Path(__file__).resolve().parents[3]
        file = nj_coordinates.VERIFIED
        expected = {'path': str(file.relative_to(root)), 'sha256': hashlib.sha256(file.read_bytes()).hexdigest(),
                    'role': 'reviewed place coordinates'}
        for identifier in sorted(nj_coordinates.DATASETS):
            with self.subTest(identifier=identifier):
                filename = identifier.removeprefix('regional:') + '.json'
                mapping = json.loads((root / 'scripts/regional-data/commons' / filename).read_text())
                self.assertIn(expected, mapping['source_files'])

    def test_enrolled_site_and_store_urls_do_not_authorize_neighboring_pages(self):
        clinic = ('https://clinicians.cooperhealth.org/location/'
                  'md-anderson-cancer-center-at-cooper-willingboro/loc0000256933')
        cancer_center = 'https://www.virtua.org/locations/samson-cancer-center-moorestown'
        all_points = nj_coordinates.reviewed_points()
        observed = {record['coordinate_attributes']['Coordinate source URL'] for record in all_points.values()}
        self.assertIn(clinic, observed)
        self.assertIn(cancer_center, observed)
        for url in (clinic + '/other', clinic.replace('256933', '256934'), cancer_center + '/other',
                    cancer_center.replace('https:', 'http:')):
            with self.subTest(url=url):
                self.assertFalse(nj_coordinates.source_allowed(url))

    def test_shared_cancer_building_and_distinct_surgical_site(self):
        points = {r['id']: r for r in nj_coordinates.reviewed_points().values()}
        cancer_center = points['NJ1507']
        infusion = points['NJ1550']
        surgery = points['NJ23311']
        self.assertEqual((cancer_center['lat'], cancer_center['lon']), (infusion['lat'], infusion['lon']))
        self.assertIn('shared building', infusion['coordinate_attributes']['Coordinate precision'])
        self.assertNotEqual((infusion['lat'], infusion['lon']), (surgery['lat'], surgery['lon']))


class TestNewJerseyCoordinates(unittest.TestCase):
    def setUp(self):
        self.place = {
            'dataset_id': 'regional:nj-acute-care-facilities', 'id': 'mock-license',
            'name': 'Mock Surgical Center', 'address': '556 EGG HARBOR ROAD, SUITE B',
            'city': 'SEWELL', 'county': '34015', 'zip': '08080',
            'lat': None, 'lon': None, 'attributes': {'Telephone': 'Existing value'},
        }
        self.entry = dict(self.place, lat=39.736026, lon=-75.063591, coordinate_attributes={
            'Coordinate source': 'NJ Office of Information Technology, Office of GIS; derived by The Valley Desk',
            'Coordinate source URL': 'https://geo.nj.gov/arcgis/rest/services/Tasks/NJ_Geocode/GeocodeServer',
            'Coordinate precision': 'Point address; building-level',
            'Coordinate checked': '2026-12-20',
        })
        entries = {nj_coordinates.row_key(self.entry): self.entry}
        patcher = patch.object(nj_coordinates, 'reviewed_points', return_value=entries)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_keeps_other_attributes_and_emits_attribution(self):
        self.place['address'] = '556 Egg Harbor Road, Suite B'
        self.assertTrue(nj_coordinates.enrich(self.place))
        self.assertEqual((39.736026, -75.063591), (self.place['lat'], self.place['lon']))
        self.assertEqual(dict(self.entry['coordinate_attributes'], Telephone='Existing value'),
                         self.place['attributes'])

    def test_rejects_changed_id_site_suite_city_zip_or_county(self):
        for field, changed in {'id': 'other', 'name': 'Other Surgery Center',
                               'address': '556 EGG HARBOR ROAD, SUITE A', 'city': 'Other City',
                               'zip': '08101', 'county': '34007'}.items():
            with self.subTest(field=field):
                place = dict(self.place, **{field: changed})
                self.assertFalse(nj_coordinates.enrich(place))
                self.assertIsNone(place['lat'])

    def test_does_not_overwrite_complete_points(self):
        place = dict(self.place, lat=39.9, lon=-75)
        before = copy.deepcopy(place)
        self.assertFalse(nj_coordinates.enrich(place))
        self.assertEqual(before, place)

    def test_replaces_an_incomplete_pair_atomically(self):
        place = dict(self.place, lat=39.9)
        self.assertTrue(nj_coordinates.enrich(place))
        self.assertEqual((39.736026, -75.063591), (place['lat'], place['lon']))


if __name__ == '__main__':
    unittest.main()
