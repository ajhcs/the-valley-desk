"""Apply reviewed New Jersey address points to exact facility and pharmacy records."""

import json
from functools import cache
from pathlib import Path
from urllib.parse import urlsplit


VERIFIED = Path(__file__).resolve().parents[1] / 'scripts/regional-data/nj-coordinates' / 'verified.json'
DATASETS = frozenset(('regional:nj-acute-care-facilities', 'regional:nj-naloxone365'))
COUNTIES = frozenset(('34005', '34007', '34015', '34021'))
KEY_FIELDS = ('dataset_id', 'id', 'name', 'address', 'city', 'zip', 'county')
SOURCE_FIELDS = ('Coordinate source', 'Coordinate source URL', 'Coordinate precision', 'Coordinate checked')
SOURCE_URLS = {
    'https://data.nj.gov/Health/Acute-Care-Facilities/mrzk-zrvp',
    'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Hospitals/FeatureServer/1',
    'https://geo.nj.gov/arcgis/rest/services/Tasks/NJ_Geocode/GeocodeServer',
    'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/AddressPoints/FeatureServer/0',
    'https://clinicians.cooperhealth.org/location/cooper-norcross-university-health-care-moorestown-campus/loc0000258077',
    'https://clinicians.cooperhealth.org/location/md-anderson-cancer-center-at-cooper-willingboro/loc0000256933',
    'https://www.inspirahealthnetwork.org/locations/inspira-medical-center-mullica-hill',
    'https://www.nemours.org/locations/new-jersey-pediatric-specialty-care-deptford.html',
    'https://www.virtua.org/locations/samson-cancer-center-moorestown',
    'https://www.virtua.org/locations/vantage-surgery-center',
}
RETAILER_PATHS = {'local.pharmacy.acmemarkets.com': '/nj/',
                  'www.walmart.com': '/store/', 'www.samsclub.com': '/club/'}


def row_key(row):
    return tuple(' '.join(row.get(field, '').split()).casefold() for field in KEY_FIELDS)


def source_allowed(url):
    if url in SOURCE_URLS:
        return True
    address = urlsplit(url)
    prefix = RETAILER_PATHS.get(address.netloc)
    return bool(prefix and address.scheme == 'https' and address.path.startswith(prefix))


@cache
def reviewed_points(path=VERIFIED):
    """Index the reviewed data once for an ingest process. Missing data leave points unset."""
    if not path.is_file():
        return {}
    by_key = {}
    for entry in json.loads(path.read_text(encoding='utf-8')):
        key = row_key(entry)
        attributes = entry['coordinate_attributes']
        lat, lon = entry['lat'], entry['lon']
        if (key in by_key or entry['dataset_id'] not in DATASETS or entry['county'] not in COUNTIES
                or not all(key) or not (38.5 <= lat <= 41 and -76.5 <= lon <= -74)
                or attributes.keys() != set(SOURCE_FIELDS)
                or not all(isinstance(value, str) and value for value in attributes.values())
                or not source_allowed(attributes['Coordinate source URL'])):
            raise ValueError(f"Invalid reviewed NJ coordinate entry {entry['dataset_id']}/{entry['id']}")
        by_key[key] = entry
    return by_key


def enrich(place):
    """Attach a reviewed point only if the current row still describes the checked address."""
    if place.get('dataset_id') not in DATASETS or (place['lat'] is not None and place['lon'] is not None):
        return False
    entry = reviewed_points().get(row_key(place))
    if entry is None:
        return False
    place['lat'], place['lon'] = entry['lat'], entry['lon']
    place['attributes'].update(entry['coordinate_attributes'])
    return True
