"""Load reviewed regional datasets into the Valley Data Commons, one query layer over them all.

Each included dataset has a reviewed mapping in scripts/regional-data/commons/<slug>.json. The
mapping says how the publisher's rows become harmonized records:

- observations: one value for a measure, a geography, a period and optional strata (sex, race or
  ethnicity, age, other), with an optional confidence interval and a suppression flag;
- places: one site or feature with a name, category, address, county, coordinates and a reviewed
  set of public attributes.

Rows are fetched with the dataset's reviewed source configuration from profiles.json and the
freshness checker's approved-URL rules. A dataset loads atomically: its old rows are replaced in
one D1 transaction. Loads stop before writing when a dataset's row count falls by more than a quarter
or the publisher's fields no longer match the mapping.
"""
import argparse
import csv
import gzip
import hashlib
import io
import ipaddress
import json
import re
import socket
import subprocess
import sys
import unicodedata
import zlib
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

import regional_data_freshness as freshness
import regional_data_profiles as profiles
import commons_source_changes as source_changes
from commons_bulk import COMMAND_BYTES, Staging
import irs_990
import irs_990_history
from daily_d1 import quote

ROOT = Path(__file__).resolve().parents[1]
COMMONS = ROOT / 'scripts/regional-data/commons'
TABLES = ROOT / 'scripts/regional-data/tables'
COUNTIES = {
    '42017': ('Bucks', 'PA'), '42029': ('Chester', 'PA'), '42045': ('Delaware', 'PA'),
    '42091': ('Montgomery', 'PA'), '42101': ('Philadelphia', 'PA'), '34005': ('Burlington', 'NJ'),
    '34007': ('Camden', 'NJ'), '34015': ('Gloucester', 'NJ'), '34021': ('Mercer', 'NJ'),
}
BY_NAME = {(name.casefold(), state): fips for fips, (name, state) in COUNTIES.items()}
# tract-2010 and block-group-2010 hold publisher IDs on 2010 Census boundaries (geoid10), kept apart from
# the 2020 tracts and block groups that the 2024 Census frame lists.
GEO_TYPES = {'county', 'tract', 'tract-2010', 'tract-group', 'block-group', 'block-group-2010', 'zcta', 'place',
             'planning-district', 'city', 'facility', 'filing-organization', 'municipality', 'state', 'nation'}
# Comparison figures for the two states and the country sit outside the counties, so their county is ''.
BENCHMARKS = {'state:42': 'Pennsylvania', 'state:34': 'New Jersey', 'nation:US': 'United States'}
SMALL_AREAS = {'tract': '', 'tract-2010': ' (2010)', 'block-group': '', 'block-group-2010': ' (2010)'}
KINDS = {'observations', 'places'}
DROP_LIMIT = 0.25
STREAM_LIMIT = 400_000_000
MAX_ROWS = 400_000


class CommonsError(ValueError):
    pass


# Fetching ---------------------------------------------------------------------------------

def stream_lines(url):
    """Yield the lines of a large approved text file without holding it in memory."""
    if not freshness.valid_url(url):
        raise CommonsError('unapproved URL')
    host = urlsplit(url).hostname
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise CommonsError('nonpublic endpoint')
    opener = build_opener(freshness.NoRedirect())
    response = opener.open(Request(url, headers={'User-Agent': 'valley-desk-research/1.0'}), timeout=60)
    read = 0
    with response:
        if response.status != 200:
            raise CommonsError('HTTP failure')
        for raw in response:
            read += len(raw)
            if read > STREAM_LIMIT:
                raise CommonsError('oversize')
            yield raw.decode('utf-8', errors='replace').rstrip('\r\n')


def socrata_rows(config, fetch, fields=None):
    resource = f"https://{config['domain']}/resource/{config['view']}.json"
    rows, offset = [], 0
    while True:
        params = {'$limit': 50000, '$offset': offset, '$order': ':id'}
        if config.get('region'):
            params['$where'] = config['region']
        if fields:
            params['$select'] = ','.join(fields)
        page = fetch(resource + '?' + urlencode(params), limit=60_000_000)
        rows += page
        if len(page) < 50000:
            return rows
        offset += 50000


def arcgis_rows(config, fetch, fields=None, geometry=False):
    layer = config['layer'].rstrip('/')
    meta = profiles.arcgis_layer(config, fetch)
    size = int(meta.get('maxRecordCount') or 1000)
    order = next((f['name'] for f in meta.get('fields', []) if f.get('type') == 'esriFieldTypeOID'), None)
    rows, offset = [], 0
    while True:
        params = {'where': config.get('region') or '1=1', 'outFields': ','.join(fields) if fields else '*',
                  'returnGeometry': 'true' if geometry else 'false', 'resultOffset': offset,
                  'resultRecordCount': size, 'f': 'json'}
        if geometry:
            params['outSR'] = 4326
        if order:
            params['orderByFields'] = order
        page = fetch(layer + '/query?' + urlencode(params), limit=60_000_000)
        if 'error' in page:
            raise CommonsError('ArcGIS query error')
        for feature in page.get('features', []):
            row = dict(feature.get('attributes') or {})
            point = feature.get('geometry') or {}
            if geometry and isinstance(point.get('x'), (int, float)) and isinstance(point.get('y'), (int, float)):
                row['__lon'], row['__lat'] = point['x'], point['y']
            rows.append(row)
        if len(page.get('features', [])) < size and not page.get('exceededTransferLimit'):
            return rows
        offset += len(page.get('features', []))
        if not page.get('features'):
            return rows


def carto_rows(config, fetch, fields=None):
    columns = ','.join(fields) if fields else '*'
    where = f" WHERE {config['region']}" if config.get('region') else ''
    return fetch('https://phl.carto.com/api/v2/sql?' + urlencode({'q': f"SELECT {columns} FROM {config['table']}{where}"}),
                 limit=60_000_000)['rows']


def ckan_rows(config, fetch, fields=None):
    rows, offset = [], 0
    while True:
        page = fetch(config['base'] + 'datastore_search?' + urlencode({'resource_id': config['resource'], 'limit': 32000, 'offset': offset}),
                     limit=60_000_000)['result']['records']
        rows += page
        if len(page) < 32000:
            return rows
        offset += 32000


def census_rows(config, mapping):
    """Stream the table's summary file and keep the region's counties and tracts."""
    dataset = config['dataset']
    vintage = re.fullmatch(r'(\d{4})/acs/acs5', dataset)
    if not vintage:
        raise CommonsError('Census summary files are configured for ACS 5-year tables only')
    url = (f"https://www2.census.gov/programs-surveys/acs/summary_file/{vintage[1]}/table-based-SF/data/5YRData/"
           f"acsdt5y{vintage[1]}-{config['group'].lower()}.dat")
    prefixes = tuple(f'{level}US{fips}' for fips in COUNTIES for level in mapping.get('census_levels', ['0500000', '1400000']))
    lines = stream_lines(url)
    header = next(lines).split('|')
    rows = []
    for line in lines:
        if line.startswith(prefixes):
            rows.append(dict(zip(header, line.split('|'))))
    return rows


def csv_rows(config, fetch, mapping=None):
    """Rows in the region, and the first header row as labels for the second's codes.

    A mapping whose county rule has reviewed locations also keeps the rows those locations place
    in the region, such as a cost report whose county cell reads "U.S.A.".
    """
    body = profiles.csv_body(config, fetch)
    reader = list(csv.reader(io.StringIO(body)))
    skip = config.get('header_rows', 1)
    names = reader[skip - 1] if skip > 1 else reader[0]
    labels = reader[0]
    data = reader[skip:]
    regional = {id(row) for row in profiles.csv_regional_rows(config, labels, data)}
    county = ((mapping or {}).get('geography') or {}).get('county')
    reviewed = county.get('reviewed_locations') if isinstance(county, dict) else None
    rows = []
    for row in data:
        record = dict(zip(names, row))
        if id(row) in regional or (reviewed and reviewed_location(reviewed, record, text(record.get(county['field']))) in COUNTIES):
            rows.append(record)
    return rows, dict(zip(names, labels))


TABLE_VALUES = ('geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period',
                'sex', 'race', 'age', 'other', 'value', 'low', 'high', 'status')
TABLE_SITES = ('id', 'name', 'category', 'address', 'city', 'zip', 'county_fips', 'lat', 'lon', 'date', 'attributes')


# Words that describe a value rather than split a measure. A table may add its own by naming, in
# `other_dimensions`, the pattern of the parts that do split it; every other part is then a mark.
MARKS = re.compile(r'modeled|preliminary|provisional|unreliable|calculated', re.I)


def split_marks(mapping, row):
    """Move a reviewed table row's marks out of `other`, so a marked year stays in its series."""
    if row['other'] == '':
        return {**row, 'marks': ''}
    splits = mapping.get('other_dimensions')
    kept, marks = [], []
    for part in filter(None, row['other'].split(' · ')):
        is_mark = not re.fullmatch(splits, part) if splits is not None else MARKS.fullmatch(part)
        if part not in mapping.get('drop_other', []):
            (marks if is_mark else kept).append(part.lower() if MARKS.fullmatch(part) else part)
    return {**row, 'other': ' · '.join(kept), 'marks': ' · '.join(marks)}


def reviewed_table_mapping(mapping):
    """The full mapping for a reviewed table, whose columns are the same for every source.

    A publisher that offers only ZIP, Excel, PDF or one file per year is projected once into
    scripts/regional-data/tables/<slug>.csv.gz by the builder beside it. Everything after that
    (suppression, provenance, release history) is the ordinary long-form path.
    """
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*\.csv\.gz', mapping['reviewed_table']):
        raise CommonsError('invalid reviewed table name')
    if mapping['kind'] == 'places':
        return {**mapping, 'key': 'id', 'name': 'name', 'category': 'category', 'address': 'address', 'city': 'city',
                'zip': 'zip', 'lat': 'lat', 'lon': 'lon', 'date': 'date', 'county': {'field': 'county_fips', 'fips': True}}
    return {**mapping, 'keep_missing': True,
            'geography': {'type_field': 'geo_type', 'type_map': {kind: kind for kind in GEO_TYPES}, 'code': 'geo_code',
                          'name': 'geo_name', 'county': {'field': 'county_fips', 'fips': True}},
            'period': {'field': 'period'}, 'strata': {'sex': 'sex', 'race': 'race', 'age': 'age', 'other': ['other']},
            'measure': {'field': 'measure', 'label_field': 'measure_label', 'unit_field': 'unit', 'topic_field': 'topic'},
            'value': 'value', 'low': 'low', 'high': 'high', 'marks': 'marks', 'suppressed': {'field': 'status', 'values': ['suppressed']}}


def reviewed_table_rows(mapping):
    """Read a reviewed table, refusing anything its contract does not allow."""
    columns = TABLE_SITES if mapping['kind'] == 'places' else TABLE_VALUES
    with gzip.open(TABLES / mapping['reviewed_table'], 'rt', encoding='utf-8', newline='') as stream:
        reader = csv.DictReader(stream)
        if tuple(reader.fieldnames or ()) != columns:
            raise CommonsError('reviewed table columns differ from the contract')
        rows = list(reader)
    seen = set()
    # Most bounds and estimates recur thousands of times within one release.
    # Parse once per distinct string. The large-negative rule is checked below.
    @lru_cache(maxsize=32_768)
    def numeric(cell):
        return number(cell, allow_large_negative=True)

    for number_, row in enumerate(rows, start=2):
        if None in row or None in row.values():
            raise CommonsError(f'reviewed table row {number_}: wrong number of cells')
        if mapping['kind'] == 'places':
            key = row['id']
            attributes = json.loads(row['attributes'] or '{}')
            if not isinstance(attributes, dict) or not all(isinstance(v, str) for v in attributes.values()):
                raise CommonsError(f'reviewed table row {number_}: attributes must map labels to text')
        else:
            key = tuple(row[c] for c in ('measure', 'geo_type', 'geo_code', 'period', 'sex', 'race', 'age', 'other'))
            if row['status'] not in ('reported', 'suppressed', 'missing'):
                raise CommonsError(f'reviewed table row {number_}: unknown status')
            value, low, high = numeric(row['value']), numeric(row['low']), numeric(row['high'])
            has_number = value is not None or low is not None
            if not mapping.get('allow_large_negative_values') and any(
                    v is not None and v <= -100_000_000 for v in (value, low, high)):
                raise CommonsError(f'reviewed table row {number_}: an amount at or below -100,000,000 needs allow_large_negative_values')
            if has_number != (row['status'] == 'reported') or (row['status'] != 'reported' and any(row[c] for c in ('value', 'low', 'high'))):
                raise CommonsError(f'reviewed table row {number_}: status and value disagree')
            if not row['unit'] or not row['measure_label']:
                raise CommonsError(f'reviewed table row {number_}: a measure needs a label and a unit')
        if key in seen:
            raise CommonsError(f'reviewed table row {number_}: repeated key')
        seen.add(key)
    if mapping['kind'] != 'places':
        described = {}
        for row in rows:  # The Commons keeps one label and one unit for a measure.
            if described.setdefault(row['measure'], (row['measure_label'], row['unit'])) != (row['measure_label'], row['unit']):
                raise CommonsError(f"reviewed table measure {row['measure']} has more than one label or unit")
    return rows if mapping['kind'] == 'places' else [split_marks(mapping, row) for row in rows]


def fetch_rows(config, mapping, fetch):
    """The source's in-region rows, and any labels the source itself gives its columns."""
    if mapping.get('reviewed_table'):
        return reviewed_table_rows(mapping), {}
    if mapping.get('irs_filing_snapshot'):
        return list(irs_990_history.rows_from_history(irs_990.SOURCE_DIR, COUNTIES)), {}
    if mapping.get('cms_hai_snapshot'):
        from commons_wave_data import cms_hai_rows
        return list(cms_hai_rows()), {}
    if mapping.get('cms_quality_snapshot'):
        from commons_wave_data import cms_quality_rows
        return list(cms_quality_rows(mapping['id'].removeprefix('regional:'))), {}
    platform = config['platform']
    if platform == 'csv':
        return csv_rows(config, fetch, mapping)
    return fetch_platform_rows(config, mapping, fetch), {}


def fetch_platform_rows(config, mapping, fetch):
    platform = config['platform']
    fields = mapping.get('fields')
    if platform == 'socrata':
        return socrata_rows(config, fetch, fields)
    if platform == 'arcgis':
        return arcgis_rows(config, fetch, fields, geometry=bool(mapping.get('coordinates') == 'geometry'))
    if platform == 'carto':
        return carto_rows(config, fetch, fields)
    if platform == 'ckan':
        return ckan_rows(config, fetch, fields)
    if platform == 'census':
        return census_rows(config, mapping)
    if platform == 'csv':
        return csv_rows(config, fetch)
    raise CommonsError(f'{platform} sources are not loaded')


# Mapping ----------------------------------------------------------------------------------

def text(value):
    if value is None:
        return ''
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    value = ' '.join(str(value).split())
    return '' if value.casefold() in ('none', 'null', 'nan', '(blank)') else value


def number(value, *, allow_large_negative=False):
    value = text(value).replace(',', '')
    if not value:
        return None
    if re.fullmatch(r'\(\d[\d.]*\)', value):
        value = '-' + value[1:-1]  # Accounting notation: (1,234) is -1234.
    try:
        result = float(value)
    except ValueError:
        return None
    if not allow_large_negative and result <= -100_000_000:
        return None  # ACS and other publishers code "not available" as large negative sentinels.
    return result if result == result and abs(result) != float('inf') else None


def humanize(value):
    """snake_case publisher codes as words: percent_diagnosed_depression -> Percent diagnosed depression."""
    words = re.sub(r'[_]+', ' ', text(value)).strip()
    return words[:1].upper() + words[1:]


def slug(value):
    return re.sub(r'[^a-z0-9]+', '-', text(value).casefold()).strip('-')[:80]


def county_fips(spec, row, code=''):
    """The row's county: a constant, the code's prefix, or a named county in a stated state."""
    if spec is None:
        return None
    if isinstance(spec, str):
        if spec == 'from_code':
            return code[:5] if code[:5] in COUNTIES else None
        return spec if spec in COUNTIES else None
    value = text(row.get(spec['field']))
    if spec.get('fips'):
        value = value.zfill(spec.get('width', 5))
        if spec.get('prefix'):
            value = spec['prefix'] + value[-3:]
        return value if value in COUNTIES else None
    name = re.sub(r'\s+county(,\s*\w\w)?$', '', value, flags=re.I).casefold()
    state = spec.get('state') or text(row.get(spec.get('state_field', ''))).upper()[:2]
    state = {'PENNSYLVANIA': 'PA', 'NEW JERSEY': 'NJ'}.get(state.upper(), state.upper())
    if state:
        reviewed = reviewed_location(spec.get('reviewed_locations'), row, value)
        if reviewed:
            return reviewed if reviewed in COUNTIES else None
        return BY_NAME.get((name, state))
    found = [fips for (n, s), fips in BY_NAME.items() if n == name]
    return found[0] if len(found) == 1 else None


def reviewed_location(spec, row, value):
    """The reviewed county FIPS for a row whose county cell is missing or contradicted, else None.

    Only an exact match of the reviewed key fields applies. It applies when the cell is listed in
    `when` (such as blank or "U.S.A."), or when the entry's `filed_county` names the county the
    publisher filed against the location record. The county may lie outside the region, which
    removes the row. Each reviewed entry carries the evidence URL for its county.
    """
    if not spec:
        return None
    if spec['file'] not in REVIEWED_LOCATIONS:
        REVIEWED_LOCATIONS[spec['file']] = json.loads((ROOT / spec['file']).read_text())
    widths = spec.get('widths', {})
    key = '|'.join(text(row.get(f))[:widths[f]] if f in widths else text(row.get(f)) for f in spec['key'])
    match = REVIEWED_LOCATIONS[spec['file']].get(key)
    if not match:
        return None
    filed = match.get('filed_county')
    if value in spec['when'] or (filed and value.casefold() == filed.casefold()):
        return match['county_fips']
    return None


REVIEWED_LOCATIONS = {}


def geography(spec, row):
    """Return identity and county for a row eligible for regional coverage."""
    kind = spec.get('type')
    if spec.get('geoid_field'):
        # Census GEO_IDs: 0500000US42101 is a county, 1400000US42101000100 a tract.
        level, _, code = text(row.get(spec['geoid_field'])).partition('US')
        kind = {'0500000': 'county', '1400000': 'tract', '1500000': 'block-group'}.get(level)
        if kind is None or code[:5] not in COUNTIES:
            return None
        return (f'{kind}:{code}', kind, code, COUNTIES[code][0] if kind == 'county' else
                f'Census tract {code[5:9].lstrip("0") or "0"}{("." + code[9:11]) if code[9:11] != "00" else ""}', code[:5])
    if spec.get('type_field'):
        kind = spec['type_map'].get(text(row.get(spec['type_field'])))
        if kind is None:
            return None
    if kind not in GEO_TYPES:
        raise CommonsError(f'unknown geography type {kind}')
    code_field = (spec.get('code_by_type') or {}).get(kind) or spec.get('code')
    code = text(row.get(code_field)) if code_field else ''
    name = text(row.get(spec['name'])) if spec.get('name') else spec.get('name_value', '')
    if spec.get('code_width') and code:
        code = code.split('.')[0].zfill(spec['code_width'])
    if spec.get('code_prefix') and code:
        code = re.sub(spec['code_prefix'], '', code)
    county = None if kind == 'place' and spec.get('places') else county_fips(spec.get('county', 'from_code'), row, code)
    if kind == 'filing-organization':
        # The reviewed IRS snapshot has already checked regional eligibility by mailing address or facility.
        county = text(row.get('county_fips'))
    if kind == 'place' and spec.get('places'):
        county = spec['places'].get(name.casefold() + '|' + text(row.get(spec.get('state_field', ''))).upper())
    if kind == 'county':
        code = code if code in COUNTIES else county or ''
        county = code or None
        name = COUNTIES[code][0] if code in COUNTIES else name
    if kind in ('state', 'nation'):
        benchmark = f'{kind}:{code}'
        return (benchmark, kind, code, BENCHMARKS[benchmark], '') if benchmark in BENCHMARKS else None
    if not county and kind != 'filing-organization':
        return None
    if kind in ('planning-district', 'city', 'place') and not code:
        code = slug(name)
    if kind in SMALL_AREAS and not code.startswith(county):
        return None
    if not code:
        return None
    if kind in ('planning-district', 'city') and not code.startswith(county + '-'):
        code = county + '-' + code
    if kind in ('tract', 'tract-2010') and not name:
        name = f'Census tract {code[5:9].lstrip("0") or "0"}{("." + code[9:]) if code[9:] != "00" else ""}{SMALL_AREAS[kind]}'
    if kind in ('block-group', 'block-group-2010') and not name:
        name = f'Block group {code[-1]}, tract {code[5:11]}{SMALL_AREAS[kind]}'
    if kind == 'zcta' and not name:
        name = f'ZIP {code}'
    return (f'{kind}:{code}', kind, code, name or code, county)


def period(spec, row, column=None):
    if spec is None:
        return ''
    if 'value' in spec:
        return spec['value']
    if 'from_column' in spec and column:
        match = re.search(spec['from_column'], column)
        return match.group(1) if match else ''
    def one(field):
        value = row.get(field)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 10_000_000_000:
            return datetime.fromtimestamp(value / 1000, timezone.utc).date().isoformat()
        value = text(value)
        if spec.get('as_date'):
            return date.fromisoformat(value[:10]).isoformat()
        if 'input_format' in spec:
            return datetime.strptime(value, spec['input_format']).date().isoformat()
        if re.fullmatch(r'\d{4}-\d{2}-\d{2}/\d{4}-\d{2}-\d{2}', value):
            return value
        return value[:10] if re.match(r'\d{4}-\d{2}-\d{2}', value) else value
    if 'start' in spec:
        start, end = one(spec['start']), one(spec['end'])
        if 'input_format' in spec and start > end:
            raise CommonsError('publisher period ends before it starts')
        return start if start == end else f'{start}/{end}'
    return one(spec['field'])


def strata(spec, row):
    # `blank` lists publisher placeholders, such as "NA", that mean a row has no such other group.
    blank = set((spec or {}).get('blank', []))
    values = {key: text(row.get(field)) for key, field in (spec or {}).items() if key in ('sex', 'race', 'age')}
    other = [text(row.get(field)) for field in (spec or {}).get('other', [])]
    return values.get('sex', ''), values.get('race', ''), values.get('age', ''), ' · '.join(v for v in other if v and v not in blank)


def value_marks(mapping, row):
    """What the publisher says about this row's value: a marks column, or a quality flag's wording."""
    rule = mapping.get('quality')
    if rule:
        return rule['marks'].get(text(row.get(rule['field'])), '')
    return text(row.get(mapping['marks'])) if mapping.get('marks') else ''


def expand(template, match):
    return re.sub(r'\{(\d)\}', lambda m: match.group(int(m.group(1))), template) if template else template


def measure_columns(mapping, keys, labels):
    """Wide sources: the listed columns, plus every source column matching a pattern.

    A pattern's templates use {1}, {2}... for its groups: `key` names the measure (so several
    columns can be one measure over periods), `label` looks a label up, and `low`, `high`, `moe`
    and `period` name the matching interval or period.
    """
    spec = mapping['measure']
    columns = [dict(c) for c in spec.get('columns', [])]
    listed = {c['field'] for c in columns}
    for rule in spec.get('patterns', []):
        for name in keys:
            match = re.fullmatch(rule['pattern'], name)
            if not match or name in listed:
                continue
            label = labels.get(expand(rule.get('label', name), match)) or labels.get(name) or name
            for old, new in rule.get('label_replace', []):
                label = re.sub(old, new, label)
            column = {'field': name, 'key': expand(rule.get('key', name), match), 'label': rule.get('label_text', label).strip(),
                      'unit': rule.get('unit', spec.get('unit', '')), 'topic': rule.get('topic', spec.get('topic', ''))}
            for part in ('low', 'high', 'moe', 'period'):
                if rule.get(part):
                    column[part] = expand(rule[part], match)
            columns.append(column)
            listed.add(name)
    return columns


def observations(mapping, rows, dataset_id, profile_fields=(), source_labels=None):
    measures, records = {}, {}
    spec = mapping['measure']
    long = 'field' in spec
    names = {f['name']: f.get('label') or f.get('description') for f in profile_fields}
    names.update(source_labels or {})
    columns = [] if long else measure_columns(mapping, list(rows[0]) if rows else [], {k: v for k, v in names.items() if v})
    labels = mapping.get('labels', {})
    # With "conflicting_rows": "withhold", a combination the publisher repeats with different numbers
    # is not loaded: no row can stand for it. The measure's provenance counts them.
    withhold_conflicts, conflicts, repeats, coded_keys = mapping.get('conflicting_rows') == 'withhold', set(), {}, set()
    for row in rows:
        if any(text(row.get(f)) not in allowed for f, allowed in mapping.get('keep', {}).items()):
            continue
        geo = geography(mapping['geography'], row)
        if geo is None:
            continue
        sex, race, age, other = strata(mapping.get('strata'), row)
        marks = value_marks(mapping, row)
        items = []
        if long:
            key = '/'.join(text(row.get(f)) for f in [spec['field'], *spec.get('key_extra', [])])
            if not text(row.get(spec['field'])):
                continue
            label = text(row.get(spec.get('label_field', spec['field']))) or key
            if spec.get('humanize'):
                label = humanize(label)
            if spec.get('label_extra'):
                label += ' (' + ', '.join(text(row.get(f)) for f in spec['label_extra']) + ')'
            items.append((key, labels.get(key, label), text(row.get(spec['unit_field'])) if spec.get('unit_field') else spec.get('unit', ''),
                          text(row.get(spec['topic_field'])) if spec.get('topic_field') else spec.get('topic', ''),
                          row.get(mapping['value']), row.get(mapping.get('low', '')), row.get(mapping.get('high', '')), {}))
        else:
            for column in columns:
                key = column.get('key', column['field'])
                items.append((key, labels.get(key) or labels.get(column['field']) or column.get('label', column['field']),
                              column.get('unit', spec.get('unit', '')), column.get('topic', spec.get('topic', '')),
                              row.get(column['field']), row.get(column.get('low', '')), row.get(column.get('high', '')), column))
        for key, label, unit, topic, raw, low, high, column in items:
            unit = mapping.get('units', {}).get(key, unit)
            measure_id = f"{dataset_id.removeprefix('regional:')}/{slug(key)}"
            large = mapping.get('allow_large_negative_values', False)
            value, low, high = (number(v, allow_large_negative=large) for v in (raw, low, high))
            # Publisher codes for a missing number, such as Philadelphia's -99999, are not values.
            coded = False
            if codes := mapping.get('missing_codes'):
                coded = value in codes
                value, low, high = (None if v in codes else v for v in (value, low, high))
            if column.get('range'):
                # A published range such as "6-7.9" or "30+": its bounds, and no point value.
                bounds = re.findall(r'\d+(?:\.\d+)?', text(raw))
                low = float(bounds[0]) if bounds else None
                high = float(bounds[1]) if len(bounds) > 1 else None
                value = None
                if low is None:
                    continue
            if column.get('moe') and value is not None:
                moe = number(row.get(column['moe']))
                if moe is not None and moe >= 0:
                    low, high = value - moe, value + moe
            suppressed = 0
            rule = mapping.get('suppressed')
            if rule and (text(row.get(rule['field'])).casefold() in [str(v).casefold() for v in rule['values']]):
                suppressed, value = 1, None
            if column.get('suppress_values') and value is not None and value in column['suppress_values']:
                suppressed, value = 1, None
            # A value the publisher codes as missing, without suppressing it, is published as missing (no number,
            # not suppressed) when the mapping says so, except for rows its rule names as outside scope.
            keep_coded = False
            if coded and not suppressed and (rule := mapping.get('load_missing_codes')) is not None:
                outside = rule.get('except')
                keep_coded = not (outside and text(row.get(outside['field'])) in outside['values'])
            if value is None and low is None and not suppressed and not mapping.get('keep_missing') and not keep_coded:
                continue
            if column.get('period'):
                the_period = column['period']
            elif column.get('period_field'):
                the_period = text(row.get(column['period_field']))
            else:
                the_period = period(mapping.get('period'), row, column.get('field'))
            measure = measures.setdefault(measure_id, {'id': measure_id, 'dataset_id': dataset_id, 'label': label,
                                                       'unit': unit, 'topic': topic, 'source_field': text(row[spec['source_field']]) if 'source_field' in spec else key,
                                                       'geo_types': set(), 'periods': set(), 'n': 0,
                                                       # For provenance only: the source key and column this measure reads.
                                                       '_source': {'key': key, 'column': {k: v for k, v in column.items() if k not in ('label', 'topic', 'unit')}},
                                                       '_duplicates': 0})
            measure['geo_types'].add(geo[1])
            if the_period:
                measure['periods'].add(the_period)
            record_key = (measure_id, geo[0], the_period, sex, race, age, other)
            if record_key in records:
                # The source repeats a combination; keep the first and count none twice.
                measure['_duplicates'] += 1
                repeats[record_key] = repeats.get(record_key, 0) + 1
                first = records[record_key]
                if withhold_conflicts and (first['value'], first['low'], first['high'], first['suppressed']) != (value, low, high, suppressed):
                    conflicts.add(record_key)
                continue
            measure['n'] += 1
            if keep_coded and value is None:
                measure['_coded_missing'] = measure.get('_coded_missing', 0) + 1
                coded_keys.add(record_key)
            records[record_key] = {'measure_id': measure_id, 'geo': geo, 'period': the_period, 'sex': sex, 'race': race,
                                   'age': age, 'other': other, 'value': value, 'low': low, 'high': high,
                                   'suppressed': suppressed}
            if marks:  # Absent when empty, so a dataset without marks keeps its revision.
                records[record_key]['marks'] = marks
    if conflicts:
        for key in conflicts:
            del records[key]
            measures[key[0]]['_conflicts'] = measures[key[0]].get('_conflicts', 0) + 1
            if key in coded_keys:
                measures[key[0]]['_coded_missing'] -= 1
            measures[key[0]]['_duplicates'] -= repeats[key]
            measures[key[0]]['n'] -= 1
        for measure in measures.values():
            if measure.get('_conflicts'):
                measure['periods'] = {r['period'] for r in records.values() if r['measure_id'] == measure['id'] and r['period']}
                measure['geo_types'] = {r['geo'][1] for r in records.values() if r['measure_id'] == measure['id']}
        measures = {k: m for k, m in measures.items() if m['n'] > 0}
    return list(measures.values()), list(records.values())


WEEK = (('mon', 'Mon'), ('tues', 'Tue'), ('wed', 'Wed'), ('thurs', 'Thu'), ('fri', 'Fri'), ('sat', 'Sat'), ('sun', 'Sun'))


def weekly_hours(row, prefix):
    """The City of Philadelphia's hours columns (hours_mon_start1, hours_mon_end1 ...) as one line."""
    def clock(value):
        found = re.fullmatch(r'(\d{1,2}):(\d{2})', text(value))
        return f"{int(found[1]) % 12 or 12}:{found[2]} {'a.m.' if int(found[1]) < 12 else 'p.m.'}" if found else ''
    days = []
    for key, name in WEEK:
        spans = [(clock(row.get(f'{prefix}_{key}_start{n}')), clock(row.get(f'{prefix}_{key}_end{n}'))) for n in (1, 2, 3)]
        note = text(row.get(f'{prefix}_{key}_exceptions'))
        parts = ', '.join(f'{start} to {end}' for start, end in spans if start and end)
        if parts or note:
            days.append(' '.join(filter(None, [name, parts, f'({note})' if note else ''])))
    return '; '.join(days)


def join_sidecar(mapping, rows):
    """Add columns worked out from the publisher's own files, such as the middle of a stream line.

    A row takes them only when every `on` field matches, so a republished layer that reuses object
    numbers leaves its rows without the columns instead of with another row's. `values` turns codes
    into words. Rows that match `unplace` keep their note and lose their map position.
    """
    spec = mapping.get('sidecar')
    if not spec:
        return rows
    with gzip.open(ROOT / 'scripts/regional-data' / spec['table'], 'rt', encoding='utf-8', newline='') as file:
        table = {tuple(entry[column] for column in spec['on'].values()): entry for entry in csv.DictReader(file)
                 if all(entry[column] == value for column, value in spec.get('where', {}).items())}
    joined = []
    for row in rows:
        entry = table.get(tuple(text(row.get(field)) for field in spec['on']))
        if entry:
            row = dict(row)
            for field, column in spec['set'].items():
                value = entry[column]
                row[field] = spec['values'][field].get(value, '') if field in spec.get('values', {}) else value
            if any(entry[column] in values for column, values in spec.get('unplace', {}).items()):
                row['__lat'] = row['__lon'] = None
        joined.append(row)
    return joined


def published_date(value, formats):
    """A text date in the first format it fits, or as the publisher wrote it."""
    for each in formats:
        try:
            return datetime.strptime(text(value), each).date().isoformat()
        except ValueError:
            pass
    return value


def place_key(mapping, value):
    """A publisher's row key as the published ID.

    With `whole_number_key`, an identifier the publisher sometimes serves as a decimal number
    (105502.00000000) and sometimes as text (105502) keeps one ID in both formats.
    """
    key = text(value)
    if mapping.get('whole_number_key') and (whole := re.fullmatch(r'(\d+)\.0+', key)):
        return whole[1]
    return key


def split_private_id(mapping, value):
    """A publisher ID as (the ID without its private part, the private part), or None for a form nobody has reviewed."""
    rule = mapping['private_key_part']
    if re.fullmatch(rule['published'], value):
        return value, ''
    for form in rule['source']:
        if found := re.fullmatch(form, value):
            return '-'.join(found.groups()), value[found.end(1):found.start(2)].strip('-')
    return None


def pair_evidence(short, value):
    """The digest that stands for one sample. Made from a whole record number, never from a name.

    The state writes -1 where it has no record number, so only a positive one is evidence.
    """
    found = number(value)
    if found is None or found != int(found) or found <= 0:
        return ''
    return hashlib.sha256(f'{short}|{found:.0f}'.encode()).hexdigest()[:16]


def record_checks(rule):
    """The digest kept for each sample already published; blank where its ID ends in the state's own sample number."""
    try:
        with gzip.open(ROOT / 'scripts/regional-data' / rule['records'], 'rt', encoding='utf-8', newline='') as file:
            entries = [(entry['sample_sid'], entry['record_check']) for entry in csv.DictReader(file)]
    except (OSError, EOFError, KeyError, ValueError, zlib.error) as error:
        raise CommonsError(f'the sample record file cannot be read ({type(error).__name__})') from None
    if not entries or len(dict(entries)) != len(entries):
        raise CommonsError('the sample record file is empty or lists a sample twice')
    return dict(entries)


def published_ids(mapping, rows, *, check_records=True):
    """Each publisher ID in the batch as the one we publish, without the part that names a person.

    Some samples differ only in that part. `reviewed_pairs` ties each of them to its own published ID by
    a publisher record number that does not name anyone, so an ID never depends on which other samples
    are present. Anything else that would share an ID stops the load: the last release stays up, and no
    raw ID is published in its place. Errors give counts and never the IDs, which may hold a name.
    """
    rule = mapping['private_key_part']
    field, pairs = rule['reviewed_pairs']['field'], rule['reviewed_pairs']['members']
    groups, unread = {}, 0
    seen, numbers = {}, {}
    for row in rows:
        if value := text(row.get(mapping['key'])):
            seen.setdefault(value, []).append(row.get(field))
            numbers.setdefault(value, set()).add(text(row.get(rule['sample_number'])))
    for value, marks in seen.items():
        split = split_private_id(mapping, value)
        if split is None:
            unread += 1
            continue
        groups.setdefault(split[0].split('~')[0], {})[value] = (split[0], marks)
    if unread:
        raise CommonsError(f'{unread} publisher IDs are in a form private_key_part does not know; review them before loading')
    kept, unsettled = {}, 0
    for short, members in groups.items():
        if short not in pairs:
            if len(members) == 1 and '~' not in next(iter(members.values()))[0]:
                kept[next(iter(members))] = short
            else:
                unsettled += 1
            continue
        named = {}
        for value, (own, marks) in members.items():
            found = {pairs[short].get(pair_evidence(short, mark)) for mark in marks}
            named[value] = next(iter(found)) if len(found) == 1 else None
            if '~' in own and own != named[value]:
                named[value] = None
        if None in named.values() or len(set(named.values())) != len(named):
            unsettled += 1
        else:
            kept.update(named)
    # Under an ID we already published, another number is another sample. Most IDs end in the state's own
    # sample number, which must be the row's. The others have a record number, kept as a short digest.
    known, replaced = record_checks(rule) if check_records else {}, 0
    for value, name in kept.items():
        short = name.split('~')[0]
        if ending := re.search('-([0-9]{5,7})$', short):
            replaced += numbers[value] != {ending[1]}
        elif known.get(name):
            replaced += any(pair_evidence(short, mark)[:8] != known[name] for mark in seen[value])
    if replaced:
        raise CommonsError(f'{replaced} published IDs now have another record number at the publisher, so they may be other samples; '
                           'compare the rows before loading, and rebuild the record file only if they are the same samples')
    if unsettled:
        raise CommonsError(f'{unsettled} published IDs could belong to more than one sample; compare the publisher\'s rows '
                           'with reviewed_pairs in the mapping before loading')
    return kept


def without_private_part(mapping, values):
    """Published IDs for a saved list that has only IDs, such as an earlier edition.

    IDs alone cannot show which member of a pair is missing, so a pair must be complete. The loader does
    not use this: it reads the evidence in each row (published_ids).
    """
    pairs = mapping['private_key_part']['reviewed_pairs']['members']
    groups, unread = {}, 0
    for value in {text(v) for v in values} - {''}:
        split = split_private_id(mapping, value)
        if split is None:
            unread += 1
        else:
            groups.setdefault(split[0].split('~')[0], {})[value] = split
    kept, unsettled = {}, 0
    for short, members in groups.items():
        own = {value: split[0] for value, split in members.items()}
        if short in pairs and len(members) == len(pairs[short]) and all(split[1] for split in members.values()):
            kept.update(zip(sorted(members), sorted(pairs[short].values())))
        elif len(set(own.values())) == len(own) and all(not split[1] for split in members.values()):
            kept.update(own)  # Already in our form.
        elif len(members) == 1 and short not in pairs:
            kept.update(own)
        else:
            unsettled += 1
    if unread or unsettled:
        raise CommonsError(f'{unread} publisher IDs are in an unknown form and {unsettled} could belong to more than one sample')
    return kept


def plain_text(value):
    """Letters and digits only, without case or accents."""
    return re.sub(r'[\W_]', '', ''.join(ch for ch in unicodedata.normalize('NFKD', text(value)) if not unicodedata.combining(ch))).casefold()


def is_persons_name(person, words):
    """Whether a text field says nothing but this person's name, in either order."""
    parts = [plain_text(part) for part in re.split(r'[\s,]+', text(person)) if plain_text(part)]
    return len(parts) > 1 and plain_text(words) in {''.join(parts), ''.join(parts[1:] + parts[:1]), ''.join(parts[-1:] + parts[:-1]),
                                                       parts[0] + parts[-1], parts[-1] + parts[0]}


def is_private_part(mapping, value, words):
    """Whether a text field says nothing but the private part of this row's ID.

    Case, spaces, punctuation and a leading date and time do not matter. A site code with its own number
    is a real place label, so it stays even when it starts with the same letters.
    """
    split = split_private_id(mapping, text(value))
    words = re.sub(r'^\d{8}-\d{4}(?!\d)', '', text(words))
    plain = plain_text
    if not split or not plain(split[1]) or not plain(words):
        return False
    letters = lambda s: re.sub(r'\d', '', plain(s))
    return plain(words) == plain(split[1]) or (letters(words) == plain(words) and letters(words) == letters(split[1]))


def without_private_text(mapping, rows):
    """The rows with published IDs, and without a text field that only repeats the private part."""
    rule, key, rows = mapping['private_key_part'], mapping['key'], list(rows)
    kept = published_ids(mapping, rows)
    loaded = [a if isinstance(a, str) else a.get('field') for a in mapping.get('attributes', [])]
    loaded = {field for field in [*loaded, *(mapping.get(k) for k in ('name', 'category', 'address', 'city'))] if field} - {key}
    result, repeated = [], 0
    for row in rows:
        clean = {**row, key: kept.get(text(row.get(key)), '')}
        for field in rule['blank_when_only_that']:
            if is_private_part(mapping, row.get(key), row.get(field)) or is_persons_name(row.get(rule['person']), row.get(field)):
                clean[field] = ''
        # A full publisher ID inside a sentence would carry the name with it.
        repeated += any(re.search(rule['inside_text'], text(clean.get(field))) for field in loaded)
        result.append(clean)
    if repeated:
        raise CommonsError(f'{repeated} rows repeat a full publisher ID in a text field; review them before loading')
    return result


def places(mapping, rows, dataset_id):
    result, rank = {}, {}
    if mapping.get('private_key_part'):
        rows = without_private_text(mapping, rows)
    # A key the publisher repeats keeps one row: by default the first read; with repeated_key.keep_lowest,
    # the row with the lowest value of that field, whatever order the rows arrive in.
    lowest = (mapping.get('repeated_key') or {}).get('keep_lowest')
    object_id_fallback = mapping.get('object_id_fallback')
    for row in join_sidecar(mapping, rows):
        if any(text(row.get(field)) not in allowed for field, allowed in mapping.get('keep', {}).items()):
            continue
        if any(not text(row.get(field)) for field in mapping.get('nonempty', [])):
            continue
        county = county_fips(mapping['county'], row)
        if not county:
            continue
        key = place_key(mapping, row.get(mapping['key'])) if mapping.get('key') else hashlib.sha256(json.dumps(row, sort_keys=True, default=str).encode()).hexdigest()[:16]
        if not key and object_id_fallback:
            object_id = row.get(object_id_fallback['field'])
            if type(object_id) is not int or object_id < 0:
                raise CommonsError('blank facility key without a valid ArcGIS object ID')
            key = object_id_fallback['prefix'] + str(object_id)
        if not key:
            continue
        if key in result:
            if not lowest or not (number(row.get(lowest)) is not None and (rank[key] is None or number(row.get(lowest)) < rank[key])):
                continue
        if lowest:
            rank[key] = number(row.get(lowest))
        lat = number(row.get(mapping.get('lat', '__lat')))
        lon = number(row.get(mapping.get('lon', '__lon')))
        if lat is not None and lon is not None and not (38.5 <= lat <= 41 and -76.5 <= lon <= -74):
            lat = lon = None  # Outside the region's bounding box: keep the record without a point.
        def field(name):
            return text(row.get(mapping[name])) if mapping.get(name) else ''
        zip_code = field('zip')
        if re.fullmatch(r'\d+\.0+', zip_code):
            zip_code = zip_code.split('.')[0]
        if zip_code.isdigit() and len(zip_code) < 5:
            zip_code = zip_code.zfill(5)
        elif re.fullmatch(r'\d{5}-\d{4}', zip_code):
            zip_code = zip_code[:5]  # ZIP+4: the field holds the five-digit ZIP code.
        elif zip_code.isdigit() and len(zip_code) in (8, 9):
            zip_code = zip_code.zfill(9)[:5]  # ZIP+4 without its hyphen; a number loses a leading zero.
        attributes = {}
        for attribute in mapping.get('attributes', []):
            if 'weekly_hours' in attribute and not isinstance(attribute, str):
                if hours := weekly_hours(row, attribute['weekly_hours']):
                    attributes[attribute['label']] = hours
                continue
            name, label = (attribute, attribute) if isinstance(attribute, str) else (attribute['field'], attribute['label'])
            value = row.get(name)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and name in mapping.get('date_fields', []):
                value = datetime.fromtimestamp(value / 1000, timezone.utc).date().isoformat()
            if not isinstance(attribute, str) and 'decimals' in attribute and number(value) is not None:
                value = round(number(value), attribute['decimals'])
            value = text(value)
            if value:
                attributes[label] = value
        if mapping.get('reviewed_table'):
            attributes = {label: value for label, value in json.loads(row['attributes'] or '{}').items() if value}
        full = mapping.get('reviewed_names', {}).get(key)
        shown_name = field('name') or key
        if full and shown_name == full['when'] and full.get('note'):
            # The publisher names an operating company; Medicare names the site. The note keeps the publisher's wording.
            attributes['Name note'] = full['note']
            attributes['Name source'] = full['source']
        elif full and shown_name == full['when']:
            # The publisher's file cuts long names at 35 characters; the registry's full name replaces the cut one.
            attributes['Name as cut in the CMS file'] = shown_name
            attributes['Full name source'] = full['source']
        review = mapping.get('address_reviews', {}).get(key)
        if review and all(text(row.get(k)) == v for k, v in review['when'].items()):
            attributes['Address review'] = review['note']
            attributes['Address review source'] = review['source']
        when = row.get(mapping['date']) if mapping.get('date') else None
        if mapping.get('date_formats'):
            when = published_date(when, mapping['date_formats'])
        if isinstance(when, (int, float)) and not isinstance(when, bool):
            when = datetime.fromtimestamp(when / 1000, timezone.utc).date().isoformat()
        result[key] = {'dataset_id': dataset_id, 'id': key, 'name': full['name'] if full and shown_name == full['when'] else shown_name, 'category': field('category') or mapping.get('category_value', ''),
                       'address': field('address'), 'city': field('city') or mapping.get('city_constant', ''), 'zip': zip_code, 'county': county,
                       'lat': lat, 'lon': lon, 'date': text(when)[:10], 'attributes': attributes}
    for key, point in mapping.get('reviewed_points', {}).items():
        # A publisher may reassign an object ID to another program between editions.
        site = result.get(key)
        if site is None or site['lat'] is not None or site['lon'] is not None:
            continue
        if any(site[k] != point[k] for k in ('name', 'address', 'city', 'zip', 'county', 'category')):
            continue
        if any(site['attributes'].get(k) != v for k, v in point.get('when', {}).items()):
            continue
        if not (38.5 <= point['lat'] <= 41 and -76.5 <= point['lon'] <= -74
                and point['url'].startswith('https://') and point['evidence'].startswith('https://')):
            raise CommonsError(f'{dataset_id}: invalid reviewed point for {key}')
        site.update(lat=point['lat'], lon=point['lon'])
        site['attributes'].update({
            'Coordinate source': point['source'], 'Coordinate source URL': point['url'],
            'Coordinate source ID': point['source_id'], 'Coordinate precision': point['precision'],
            'Coordinate checked': point['checked'], 'Address evidence': point['evidence'],
        })
    if dataset_id in ('regional:nj-acute-care-facilities', 'regional:nj-naloxone365'):
        # The reviewed coordinates are keyed to the final publisher identity and address.
        # Apply them before computing the revision so a changed point invalidates caches.
        from nj_coordinates import enrich
        for place in result.values():
            enrich(place)
    return list(result.values())


# Loading ----------------------------------------------------------------------------------

def literal(value, *, exact_float=False):
    if value is None:
        return 'NULL'
    if isinstance(value, bool):
        return str(int(value))
    if isinstance(value, (int, float)):
        return repr(value if exact_float else round(value, 6)) if isinstance(value, float) else str(value)
    return quote(str(value))


def insert(table, columns, rows, batch=200, *, exact_float=False, suffix=';', max_bytes=100_000):
    # A row limit alone can exceed D1's statement limit with source and location details.
    prefix = f"INSERT INTO {table}({','.join(columns)}) VALUES "
    overhead = len((prefix + suffix).encode('utf-8'))
    statements = []
    values = []
    size = overhead
    for row in rows:
        value = '(' + ','.join(literal(row[c], exact_float=exact_float) for c in columns) + ')'
        length = len(value.encode('utf-8'))
        if overhead + length > max_bytes:
            raise CommonsError(f'{table}: one row exceeds the D1 statement size limit')
        if values and (len(values) >= batch or size + 1 + length > max_bytes):
            statements.append(prefix + ','.join(values) + suffix)
            values = []
            size = overhead
        size += length + int(bool(values))
        values.append(value)
    if values:
        statements.append(prefix + ','.join(values) + suffix)
    return statements


def period_span(periods):
    """The earliest start and latest end of a measure's periods. A dated interval is start/end."""
    spans = [match.groups() if (match := re.fullmatch(r'(\d{4}-\d{2}-\d{2})/(\d{4}-\d{2}-\d{2})', p)) else (p, p) for p in periods]
    return min((s for s, _ in spans), default=None), max((e for _, e in spans), default=None)


DATASET_METADATA = ('title', 'publisher', 'source_url', 'license', 'citation', 'notice', 'kind', 'source_updated')
PLACE_COLUMNS = ('dataset_id', 'id', 'name', 'category', 'address', 'city', 'zip', 'county_fips', 'lat', 'lon', 'date', 'attributes')


def place_rows(sites):
    return [{**site, 'county_fips': site['county'],
             'attributes': json.dumps(site['attributes'], ensure_ascii=False, separators=(',', ':'))} for site in sites]


def dataset_sql(dataset, measures, records, sites, today, *, preserve_geography_names=False, provenance=None,
                metadata_only=False, places_delta=None, staging=None):
    """Replace one dataset's rows in a single import.

    With `provenance` (from ops/commons_provenance.py, schema 0007), the import also records the
    release, keeps the values it changes or removes under the release they came from, and
    describes how each measure was read.
    """
    def write(table, columns, rows, *, exact_float=False, suffix=';'):
        if not staging or not rows:
            return insert(table, columns, rows, exact_float=exact_float, suffix=suffix)
        scratch = staging.stage(table, columns, rows, exact_float=exact_float)
        fields = ','.join(columns)
        return [f'INSERT INTO {table}({fields}) SELECT {fields} FROM {scratch} WHERE 1{suffix}']

    identifier = dataset['id']
    observation_columns = ['measure_id', 'geo_id', 'period', 'sex', 'race', 'age', 'other', 'value', 'low', 'high', 'suppressed', 'county_fips']
    if provenance:  # Databases with release history also have migration 0019.
        observation_columns.append('marks')
    exact = identifier == 'regional:irs-990-hospital-filings'
    statements, after = [], []
    replace_rows = not metadata_only and places_delta is None
    observation_rows = [{**r, 'geo_id': r['geo'][0], 'county_fips': r['geo'][4], 'marks': r.get('marks', '')} for r in records] if replace_rows else []
    staged_values = staging and replace_rows and provenance and provenance['kind'] == 'observations'
    if provenance:
        import commons_provenance
        incoming = 'observations_incoming'
        if staged_values:
            incoming = staging.stage(incoming, observation_columns, observation_rows, key=commons_provenance.KEY,
                                     exact_float=exact)
        elif replace_rows and provenance['kind'] == 'observations':
            statements += ['DELETE FROM observations_incoming;',
                           *write('observations_incoming', observation_columns, observation_rows, exact_float=exact)]
        before, after = commons_provenance.release_sql(provenance, today, replace_values=replace_rows,
                                                      staging=staging, incoming=incoming)
        statements += before
    if replace_rows:
        if not staged_values:
            statements.append(f'DELETE FROM observations WHERE measure_id IN (SELECT id FROM measures WHERE dataset_id={quote(identifier)});')
        statements += [
            f'DELETE FROM measures WHERE dataset_id={quote(identifier)};',
            f'DELETE FROM places WHERE dataset_id={quote(identifier)};',
        ]
        geographies = {record['geo'][0]: record['geo'] for record in records}
        geography_conflict = 'DO NOTHING' if preserve_geography_names else (
            'DO UPDATE SET name=excluded.name WHERE excluded.name<>excluded.code AND geographies.name<>excluded.name'
        )
        geo_fields = ('id', 'type', 'code', 'name', 'county_fips')
        statements += write('geographies', geo_fields, [dict(zip(geo_fields, geo)) for geo in geographies.values()],
                            suffix=f' ON CONFLICT(id) {geography_conflict};')
    statements.append(
        'INSERT INTO datasets(id,title,publisher,source_url,license,citation,notice,kind,loaded,source_updated,row_count,revision) VALUES('
        + ','.join(literal(dataset[c]) for c in ('id', 'title', 'publisher', 'source_url', 'license', 'citation', 'notice', 'kind'))
        + f",{quote(today)},{literal(dataset.get('source_updated'))},{len(records) + len(sites)},{quote(dataset['revision'])}) "
        'ON CONFLICT(id) DO UPDATE SET title=excluded.title,publisher=excluded.publisher,source_url=excluded.source_url,'
        'license=excluded.license,citation=excluded.citation,notice=excluded.notice,kind=excluded.kind,loaded=excluded.loaded,'
        'source_updated=excluded.source_updated,row_count=excluded.row_count,revision=excluded.revision;')
    if replace_rows:
        measure_rows = [{**m, 'geo_types': json.dumps(sorted(m['geo_types'])),
                         **dict(zip(('period_start', 'period_end'), period_span(m['periods'])))} for m in measures]
        statements += write('measures', ['id', 'dataset_id', 'label', 'unit', 'topic', 'source_field', 'geo_types', 'period_start', 'period_end', 'n'], measure_rows)
        statements += after if provenance else write('observations', observation_columns, observation_rows, exact_float=exact)
        statements += write('places', PLACE_COLUMNS, place_rows(sites))
    if places_delta is not None:
        statements += places_delta
    statements.append(f"UPDATE commons_meta SET version={quote(dataset['revision'])},updated={quote(today)} WHERE id=1;")
    return '\n'.join(statements) + '\n'


def validate_mapping(mapping, identifier, allow_pending=False):
    if mapping.get('id') != identifier or mapping.get('kind') not in KINDS:
        raise CommonsError(f'{identifier}: invalid mapping')
    if not isinstance(mapping.get('include'), bool):
        raise CommonsError(f'{identifier}: include must be true or false')
    if mapping['include'] and not isinstance(mapping.get('notice'), str):
        raise CommonsError(f'{identifier}: an included dataset needs its publisher notice')
    basis = mapping.get('license_basis')
    if not isinstance(basis, str) or len(basis) < 20 or (basis.startswith('PENDING') and not allow_pending):
        raise CommonsError(f'{identifier}: a reviewed license basis is required to republish values')
    if mapping['kind'] == 'observations' and ('geography' not in mapping or 'measure' not in mapping):
        raise CommonsError(f'{identifier}: observations need geography and measure')
    if mapping['kind'] == 'places' and 'county' not in mapping:
        raise CommonsError(f'{identifier}: places need a county rule')


def mappings(allow_pending=False):
    found = {}
    for path in sorted(COMMONS.glob('*.json')):
        mapping = json.loads(path.read_text())
        if mapping.get('reviewed_table'):
            mapping = reviewed_table_mapping(mapping)
        validate_mapping(mapping, mapping.get('id'), allow_pending)
        if mapping['include'] or allow_pending:
            found[mapping['id']] = mapping
    return found


def dataset_metadata(mapping, record, profile):
    """The same reviewed credit and publisher date govern both the freshness check and the release."""
    return {'title': record['title'], 'publisher': record['publisher'], 'source_url': record['url'],
            'license': record.get('license'), 'citation': record['how_to_use']['citation'], 'notice': mapping.get('notice') or '',
            'kind': mapping['kind'], 'source_updated': mapping.get('publisher_release_date') or (profile or {}).get('publisher_updated')}


def map_rows(identifier, mapping, source_config, profile, fetch):
    rows, source_labels = fetch_rows(source_config, mapping, fetch)
    if len(rows) > MAX_ROWS:
        raise CommonsError('more rows than the commons accepts for one dataset')
    require_complete = mapping.get('require_complete')
    schema_rows = rows if require_complete else rows[:1]
    missing = [f for f in mapping.get('required_fields', []) if any(f not in row for row in schema_rows)]
    if missing:
        raise CommonsError('publisher fields changed: ' + ', '.join(missing))
    if mapping.get('cdc_injury'):
        from commons_cdc_injury import series
        rows = series(rows, tract_groups=mapping['geography']['type'] == 'tract-group', counties=COUNTIES.keys())
    if locations := mapping.get('reviewed_locations'):
        rows = [{**row, **locations[row[mapping['key']]]} for row in rows]
    measures, records, sites = [], [], []
    if mapping['kind'] == 'observations':
        measures, records = observations(mapping, rows, identifier, (profile or {}).get('fields', []), source_labels)
    else:
        sites = places(mapping, rows, identifier)
        if require_complete and len(sites) != len(rows):
            raise CommonsError(f'place projection lost rows: received {len(rows)}, mapped {len(sites)}')
        expected = (profile or {}).get('regional_row_count')
        if require_complete and expected is not None and len(rows) != expected:
            raise CommonsError(f'place query count changed: expected {expected}, received {len(rows)}')
    if mapping.get('reviewed_table') and len(records) + len(sites) != len(rows):
        raise CommonsError(f'reviewed table lost rows: read {len(rows)}, mapped {len(records) + len(sites)}')
    return measures, records, sites


def build(identifier, mapping, source_config, record, profile, fetch, today, *, table_engine='python'):
    """Fetch and map one dataset. Returns (dataset, measures, observations, places)."""
    if table_engine == 'python':
        measures, records, sites = map_rows(identifier, mapping, source_config, profile, fetch)
    else:
        # An unfamiliar mapping option may introduce a row rule. Use the
        # general loader until the fast path can prove it handles the option.
        supported = {'id', 'include', 'kind', 'license_basis', 'notice', 'limitations', 'universe',
                     'publisher_release_date', 'reviewed_table', 'keep_missing', 'geography', 'period',
                     'strata', 'measure', 'value', 'low', 'high', 'marks', 'suppressed', 'other_dimensions',
                     'drop_other', 'measure_limitations', 'allow_large_negative_values', 'expected_rows',
                     'expected_counties', 'preserve_geography_names'}
        if (table_engine not in ('native', 'native-audit') or mapping.get('kind') != 'observations'
                or not mapping.get('reviewed_table') or reviewed_table_mapping(mapping) != mapping
                or not mapping.keys() <= supported):
            raise CommonsError('native staging requires the standard reviewed observation mapping')
        import native_observations
        measures, records = native_observations.project(TABLES / mapping['reviewed_table'], mapping, identifier,
                                                       check_r=table_engine == 'native-audit')
        sites = []
    if expected := mapping.get('expected_counties'):
        absent = set(expected) - {r['geo'][4] for r in records} - {s['county'] for s in sites}
        if absent:
            raise CommonsError('expected counties are missing: ' + ', '.join(sorted(absent)))
    if (expected := mapping.get('expected_rows')) and len(records) + len(sites) < expected:
        raise CommonsError(f'expected at least {expected} rows, mapped {len(records) + len(sites)}')
    # The revision digest covers the published rows, not the loader's provenance notes.
    public = [{k: v for k, v in m.items() if not k.startswith('_')} for m in measures]
    digest = hashlib.sha256(json.dumps([public, records, sites], sort_keys=True, default=lambda v: sorted(v) if isinstance(v, set) else str(v)).encode()).hexdigest()[:16]
    dataset = {'id': identifier, **dataset_metadata(mapping, record, profile), 'revision': f'{today}-{digest}'}
    return dataset, measures, records, sites


def row_change_note(identifier, previous_count, count, mapping_changed, register, mapping_sha256=None):
    """The note a release carries when its row count moved, or None when it did not.

    A live source that changed while our loader settings did not never blocks a load: the note
    is written automatically. When our own settings (the reviewed mapping or a reviewed table)
    changed and the count moved, a person made the change and must give the reason in the
    reviewed release register: row_change_notes with either the previous and new counts, or the
    sha256 of the new mapping file, which stays right when a live source moves before the load.
    """
    if not previous_count or count == previous_count:
        return None
    if mapping_changed:
        for entry in (register.get('datasets', {}).get(identifier) or {}).get('row_change_notes', []):
            matches = (entry['mapping_sha256'] == mapping_sha256 if 'mapping_sha256' in entry
                       else entry.get('from') == previous_count and entry.get('to') == count)
            if matches and str(entry.get('note', '')).strip():
                return entry['note'].strip()
        raise CommonsError(f'{identifier}: row count moved from {previous_count} to {count} with changed loader settings'
                           '; add its reason to row_change_notes in scripts/regional-data/provenance/releases.json before loading')
    return f"Publisher's file went from {previous_count:,} to {count:,} rows."


def gate(previous, count, identifier):
    if previous and count < previous * (1 - DROP_LIMIT):
        raise CommonsError(f'{identifier}: row count fell from {previous} to {count}; review before loading')
    if count == 0:
        raise CommonsError(f'{identifier}: no rows mapped')


DATA_BINDING, DATA_DATABASE = 'VALLEY_DATA_DB', 'valley-desk-data'
PLACE_PAGE = 500


def place_changes(d1, identifier, sites, previous_count):
    """Read the published rows by their primary key to stage only changed place rows."""
    candidate = {}
    for site in place_rows(sites):
        row = {column: site[column] for column in PLACE_COLUMNS}
        for column in ('lat', 'lon'):
            if row[column] is not None:
                row[column] = round(row[column], 6)
        candidate[row['id']] = row
    if len(candidate) != len(sites):
        raise CommonsError('duplicate published place identifiers')
    removed, changed = [], []
    after, seen = '', 0
    key = quote(identifier)
    while True:
        page = d1.rows(f"SELECT {','.join(PLACE_COLUMNS)} FROM places WHERE dataset_id={key} {after} "
                       f'ORDER BY id LIMIT {PLACE_PAGE}', f'commons place projection {identifier}')
        for row in page:
            next_row = candidate.pop(row['id'], None)
            if next_row is None:
                removed.append(row['id'])
            elif next_row != row:
                changed.append(next_row)
        seen += len(page)
        if len(page) < PLACE_PAGE:
            break
        after = f"AND id>{quote(page[-1]['id'])}"
    if seen != previous_count:
        raise CommonsError('published place count changed during refresh')
    changed.extend(candidate.values())
    return removed, changed


def place_statements(identifier, removed, changed, staging=None):
    key = quote(identifier)
    updates = ','.join(f'{col}=excluded.{col}' for col in PLACE_COLUMNS[2:])
    if staging:
        statements = []
        if removed:
            table = staging.stage('places', ['id'], [{'id': v} for v in removed])
            statements.append(f'DELETE FROM places WHERE dataset_id={key} AND id IN (SELECT id FROM {table});')
        if changed:
            fields = ','.join(PLACE_COLUMNS)
            table = staging.stage('places', PLACE_COLUMNS, changed)
            statements.append(f'INSERT INTO places({fields}) SELECT {fields} FROM {table} WHERE 1 '
                              f'ON CONFLICT(dataset_id,id) DO UPDATE SET {updates};')
        return statements
    statements = [f"DELETE FROM places WHERE dataset_id={key} AND id IN ({','.join(map(quote, removed[i:i + 200]))});"
                  for i in range(0, len(removed), 200)]
    statements += insert('places', PLACE_COLUMNS, changed, suffix=f' ON CONFLICT(dataset_id,id) DO UPDATE SET {updates};')
    return statements


def projection_digest(revision):
    match = re.fullmatch(r'\d{4}-\d{2}-\d{2}-([0-9a-f]{16})(?:\.\d+)?', revision or '')
    return match[1] if match else None


def compare_provenance(d1, identifier, revision, described):
    release = described['release']
    keys = ('series', 'edition', 'source_url', 'source_files', 'source_updated', 'coverage_start',
            'coverage_end', 'row_count', 'mapping_sha256')
    # Resolve each measure's description as of this release through the existing indexes.
    rows = d1.rows(
        f"SELECT {','.join('r.' + key for key in keys)},(SELECT json_group_object(m.id, "
        "(SELECT p.digest FROM commons_measure_provenance p WHERE p.measure_id=m.id AND p.release_seq<=r.seq "
        'ORDER BY p.release_seq DESC LIMIT 1)) FROM measures m WHERE m.dataset_id=r.dataset_id) AS digests '
        f"FROM commons_releases r WHERE r.id={quote(identifier + '@' + revision)} AND r.status='current'",
        f'commons current provenance {identifier}',
    )
    if len(rows) != 1:
        return False, described['measures']
    found = {**rows[0]}
    digests = {key: value for key, value in json.loads(found.pop('digests')).items() if value is not None}
    found['source_files'] = json.loads(found['source_files'])
    changed = [measure for measure in described['measures'] if digests.get(measure['measure_id']) != measure['digest']]
    return found == {key: release[key] for key in keys} and not changed, changed


def release_ids_sql(rid):
    # D1 caps LIKE patterns. A literal prefix range also avoids treating underscores
    # as wildcards. Slash immediately follows the suffix separator in binary order.
    return (f"SELECT id,status FROM commons_releases WHERE id={quote(rid)} "
            f"OR (id >= {quote(rid + '.')} AND id < {quote(rid + '/')}) ORDER BY seq")


CMS_HISTORY = 'regional:cms-hospital-cost-report-history'


def check_hospital_history(d1, mapping, dataset, records, report):
    """Tie the comparison and any review to this writer, input, release and exact report keys."""
    from commons_provenance import KEY

    def fingerprint(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    name = CMS_HISTORY.removeprefix('regional:')
    previous = report['baseline']
    candidate = report['candidate']
    candidate['writer_sha256'] = fingerprint(Path(__file__))
    candidate['mapping_sha256'] = fingerprint(COMMONS / (name + '.json'))
    candidate['table_sha256'] = fingerprint(TABLES / mapping['reviewed_table'])
    candidate['projection'] = projection_digest(dataset['revision'])
    reported = {tuple(row['geo'][0] if k == 'geo_id' else row[k] for k in KEY): row['value']
                for row in records if row['value'] is not None and not row['suppressed']}
    candidate['reported'] = len(reported)
    candidate['negative_values'] = sum(value < 0 for value in reported.values())
    if not previous:
        return
    # This series has one row per report and measure. Do not conflate two
    # reports at the same hospital, or treat genuine source blanks as zero.
    negative = d1.rows(
        f"SELECT {','.join(KEY)},value FROM observations WHERE measure_id IN "
        f"(SELECT id FROM measures WHERE dataset_id={quote(CMS_HISTORY)}) AND value<0 AND suppressed=0 "
        f"ORDER BY {','.join(KEY)}", 'CMS signed amounts')
    previous['negative_values'] = len(negative)
    previous['negative_sha256'] = source_changes.digest(negative)
    report['changes']['negative_values_delta'] = candidate['negative_values'] - len(negative)
    if report['status'] == 'unchanged' and (report['changes']['negative_values_delta']
                                            or candidate['projection'] != projection_digest(previous['revision'])):
        report['status'] = 'changed'
    lost = []
    for row in negative:
        value = reported.get(tuple(row[k] for k in KEY))
        if value is None or value >= 0:
            lost.append({**row, 'candidate_value': value})
    if lost:
        report['changes']['negative_values_lost'] = lost
        report['reasons'].append(f'{len(lost)} negative CMS values would become missing, zero or positive. Review each report before replacement.')
        report['status'] = 'held'
    if report['status'] == 'held':
        report['review_token'] = source_changes.digest([CMS_HISTORY, previous, candidate, report['changes']])


class SelectionError(CommonsError):
    """The requested set of datasets cannot be determined safely."""


def _checked_ids(ids, available):
    if not isinstance(ids, (list, tuple, set, frozenset)) or not all(isinstance(key, str) for key in ids):
        raise SelectionError('Expected a collection of regional dataset IDs')
    selected = set(ids)
    if len(selected) != len(ids):
        raise SelectionError('Repeated regional dataset ID')
    unknown = selected.difference(available)
    if unknown:
        raise SelectionError('Unknown or excluded regional dataset ID: ' + ', '.join(sorted(unknown)))
    return selected


def refresh(d1, out, today, ids=None, *, plan=False, force=False, fetch=None, verify_loads=False,
            monitor_state=None, reviewed_change=None, allow_pending=False, table_engine='python'):
    """Stage and, unless planning, load each included dataset that is due.

    Omit ids for every included dataset. An explicit empty collection does no work.
    A dataset is due when new, when reviewed metadata or the publisher date changes,
    when the last full check was seven or more days ago, or when `force` is set.
    """
    if allow_pending and (not plan or d1 is not None):
        raise SelectionError('Pending datasets may only be staged offline')
    available = mappings(allow_pending=allow_pending)
    # Only omission means every included dataset. Validate the whole selection before
    # consulting D1, preparing output or processing the first valid ID in a mixed list.
    selected = set(available) if ids is None else _checked_ids(ids, available)
    if table_engine != 'python' and (table_engine not in ('native', 'native-audit') or not plan or d1 is not None
            or any(not available[k].get('reviewed_table') or available[k]['kind'] != 'observations' for k in selected)):
        raise SelectionError('native staging is offline and requires reviewed observation table IDs')
    if table_engine != 'python' and out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise SelectionError('native staging needs a new or empty output directory')
    if not selected:
        return {}
    seed = {r['id']: r for r in json.loads((ROOT / 'scripts/regional-data/seed.json').read_text())}
    sources = json.loads((ROOT / 'scripts/regional-data/profiles.json').read_text())
    catalogue = f"SELECT id,row_count,loaded,revision,{','.join(DATASET_METADATA)} FROM datasets"
    live = {r['id']: r for r in d1.rows(catalogue, 'commons datasets')} if d1 else {}
    # Provenance needs migration 0007. Until a database has it, loads keep the earlier statements.
    recorded = d1 is None or bool(d1.rows("SELECT name FROM sqlite_master WHERE type='table' AND name='commons_releases'", 'commons provenance'))
    out.mkdir(parents=True, exist_ok=True)
    receipt = {}
    explicit_reload = force and ids is not None and len(selected) == 1
    staged, reports, uncertain = {}, {}, {}
    for identifier, mapping in available.items():
        if identifier not in selected:
            continue
        if mapping.get('reviewed_table'):  # Read from this repository; its publisher files are named in its builder.
            sources.setdefault(identifier, {'platform': 'document', 'url': seed.get(identifier, {}).get('url', '')})
        prior = live.get(identifier)
        detailed_ids = source_changes.detailed(mapping)
        slug = identifier.removeprefix('regional:')
        baseline_path = monitor_state / f'{slug}.json' if monitor_state is not None else None
        previous, metadata = None, {}
        try:
            protect_withdrawal = recorded and d1 is not None and prior is None and not explicit_reload
            latest_status = (f'SELECT status FROM commons_releases WHERE dataset_id={quote(identifier)} '
                             'ORDER BY seq DESC LIMIT 1')
            if protect_withdrawal and d1.rows(latest_status, 'commons withdrawal status') == [{'status': 'withdrawn'}]:
                receipt[identifier] = {'status': 'withdrawn'}
                continue
            saved = json.loads(baseline_path.read_text()) if baseline_path and baseline_path.is_file() else {}
            profile_config = sources[identifier]
            reviewed_layer = identifier in source_changes.LEGACY_FIELDS
            if reviewed_layer:
                # Keep a receipt of the publisher's observed schema even if the loader
                # refuses the layer because the publisher replaced its reviewed edition.
                profile_config = {key: value for key, value in profile_config.items() if key != 'layer_name'}
            if mapping.get('reviewed_table'):  # The reviewed file is the source; the publisher is not read again.
                columns = TABLE_SITES if mapping['kind'] == 'places' else TABLE_VALUES
                profile = {'fields': [{'name': name, 'type': 'text'} for name in columns]}
            else:
                profile = profiles.harvest(identifier, profile_config, date.fromisoformat(today),
                                           fetch=fetch or profiles.default_fetch, check_sample=not reviewed_layer)
            expected = dataset_metadata(mapping, seed[identifier], profile)
            metadata = source_changes.source_metadata(identifier, profile, expected['source_updated'])
            saved_current = prior and saved.get('revision') == prior.get('revision')
            checked_on = (saved.get('checked_on') if saved_current else None) or (prior or {}).get('loaded')
            # A corrected table has no new publisher date, so it is always rebuilt and compared by content.
            fresh = (prior and not mapping.get('reviewed_table') and
                     all(prior.get(key) == value for key, value in expected.items()) and
                     0 <= (date.fromisoformat(today) - date.fromisoformat(checked_on)).days < 7)
            previous_schema = saved.get('fields') if prior and saved.get('revision') == prior.get('revision') else None
            legacy_fields = source_changes.LEGACY_FIELDS.get(identifier, []) if previous_schema is None and prior and not prior.get('source_updated') else []
            schema_changed = (previous_schema is not None and previous_schema != metadata['fields']
                              or not set(legacy_fields).issubset(metadata['fields']))
            expected_layer = sources[identifier].get('layer_name')
            layer_changed = detailed_ids and expected_layer and profile.get('layer_name') != expected_layer
            if fresh and not force and not schema_changed and not layer_changed:
                receipt[identifier] = {'status': 'current'}
                continue
            previous = source_changes.baseline(d1, identifier, prior, saved, detailed_ids=detailed_ids,
                                               site_key=lambda value: place_key(mapping, value))
            options = {'table_engine': table_engine} if table_engine != 'python' else {}
            dataset, measures, records, sites = build(identifier, mapping, sources[identifier], seed[identifier], profile,
                                                      fetch or profiles.default_fetch, today, **options)
            projected = source_changes.projection(sites, records, measures, detailed_ids=detailed_ids)
            report = reports[identifier] = source_changes.compare(identifier, previous, metadata, projected,
                                                                   revision=dataset['revision'].removeprefix(today + '-'), drop_limit=DROP_LIMIT)
            if identifier == CMS_HISTORY:
                check_hospital_history(d1, mapping, dataset, records, report)
            gate(None, projected['row_count'], identifier)
            if reviewed_change and reviewed_change != report.get('review_token'):
                raise CommonsError('The review token does not match this source and candidate')
            if report['status'] == 'held':
                if not reviewed_change:
                    raise CommonsError('Source change requires review: ' + ' '.join(report['reasons']))
                report['status'] = 'reviewed'
            path = out / f'{slug}.sql'
            described = None
            digest = projection_digest(dataset['revision'])
            metadata_only = (not plan and not force and prior and digest and digest == projection_digest(prior.get('revision'))
                             and prior['row_count'] == projected['row_count'])
            if metadata_only:
                same_provenance = True
                if recorded:
                    import commons_provenance
                    described = commons_provenance.describe(identifier, mapping, sources[identifier], dataset, measures, records, sites, today)
                    same_provenance, changed = compare_provenance(d1, identifier, prior['revision'], described)
                    described['measures'] = changed
                if same_provenance and all(prior.get(key) == dataset.get(key) for key in DATASET_METADATA):
                    receipt[identifier] = {'status': 'current'}
                    if monitor_state is not None:
                        staged[identifier] = (None, prior['revision'], projected['row_count'])
                    continue
            if recorded and d1 is not None:
                # The same content again on the same day after a later release or a withdrawal is a new release.
                rid = identifier + '@' + dataset['revision']
                taken = d1.rows(release_ids_sql(rid), 'commons release ids')
                # Every replacement gets its own release, including a same-day
                # --force after a correction with unchanged content metadata.
                if taken:
                    dataset['revision'] += f'.{len(taken) + 1}'
            if described is not None:
                described['release'].update(id=identifier + '@' + dataset['revision'], revision=dataset['revision'])
            elif recorded:
                import commons_provenance
                described = commons_provenance.describe(identifier, mapping, sources[identifier], dataset, measures, records, sites, today)
            if recorded and described is not None and prior and not metadata_only and prior.get('row_count'):
                import commons_provenance
                old_mapping = d1.rows(f"SELECT mapping_sha256 FROM commons_releases WHERE id={quote(identifier + '@' + prior['revision'])}",
                                      'commons previous mapping') if d1 is not None else []
                changed_mapping = bool(mapping.get('reviewed_table')
                                       or (old_mapping and old_mapping[0]['mapping_sha256']
                                           and old_mapping[0]['mapping_sha256'] != described['release']['mapping_sha256']))
                note = row_change_note(identifier, prior['row_count'], projected['row_count'], changed_mapping,
                                       commons_provenance.releases_register(), described['release']['mapping_sha256'])
                if note:
                    described['release']['note'] = note
            sql = dataset_sql(dataset, measures, records, sites, today,
                              preserve_geography_names=mapping.get('preserve_geography_names', False),
                              provenance=described, metadata_only=metadata_only)
            edits = None
            if (not plan and not force and not metadata_only and prior and prior.get('kind') == dataset['kind'] == 'places'
                    and prior.get('revision') and len(sql.encode('utf-8')) > COMMAND_BYTES):
                changes = place_changes(d1, identifier, sites, prior['row_count'])
                delta = place_statements(identifier, *changes)
                smaller = dataset_sql(dataset, measures, records, sites, today, provenance=described, places_delta=delta)
                if len(smaller.encode('utf-8')) < len(sql.encode('utf-8')):
                    sql = smaller
                    edits = changes
            guard = ''
            if d1 is not None and (prior is None or previous['revision']):
                guard = source_changes.revision_guard(identifier, previous)
            if protect_withdrawal:
                guard = f"INSERT INTO datasets(id) SELECT {quote(identifier)} WHERE ({latest_status})='withdrawn';\n" + guard
            sql = guard + sql
            path.write_text(sql, encoding='utf-8')
            result = {'status': 'staged' if plan else 'loaded', 'measures': len(measures),
                      'observations': len(records), 'places': len(sites)}
            if not plan:
                target = (path, dataset['revision'], projected['row_count'])
                try:
                    if not recorded:
                        # Older, pre-provenance databases use the original file loader.
                        d1.execute('--file', path, f'commons load {identifier}')
                    elif len(sql.encode('utf-8')) <= COMMAND_BYTES:
                        d1.execute('--command', sql, f'commons query {identifier}')
                    else:
                        staging = Staging(insert)
                        staged_delta = place_statements(identifier, *edits, staging=staging) if edits else None
                        publish = dataset_sql(dataset, measures, records, sites, today,
                                              preserve_geography_names=mapping.get('preserve_geography_names', False),
                                              provenance=described, metadata_only=metadata_only, staging=staging,
                                              places_delta=staged_delta)
                        commands = staging.commands(guard + publish)
                        result['staging_batches'] = len(commands) - 2
                        staging.execute(d1, identifier, commands, folder=out)
                except (OSError, RuntimeError, subprocess.TimeoutExpired, ValueError):
                    # Read back a distinctly new revision before treating a lost response as failure.
                    if dataset['revision'] != (prior or {}).get('revision'):
                        staged[identifier], uncertain[identifier] = target, result
                    raise
                staged[identifier] = target
            receipt[identifier] = result
        except Exception as error:  # Each dataset loads on its own; one failure keeps the others.
            detail = 'D1 command timeout' if isinstance(error, subprocess.TimeoutExpired) else str(error)
            receipt[identifier] = {'status': 'failed', 'error': f'{type(error).__name__}: {detail}'[:300]}
            if getattr(error, '__notes__', None) and error.__notes__[-1].startswith('Check scratch prefix commons_stage_'):
                receipt[identifier]['cleanup'] = error.__notes__[-1]
            if identifier not in reports:
                previous = previous or source_changes.baseline(None, identifier, prior, {}, detailed_ids=False)
                reports[identifier] = source_changes.compare(identifier, previous, metadata, None, drop_limit=DROP_LIMIT)
    if verify_loads:
        for key, row in receipt.items():
            row['loaded_on'] = today if key in staged and staged[key][0] is not None else live.get(key, {}).get('loaded')
    if staged and (verify_loads or monitor_state is not None or uncertain):
        from source_ledger import retire_staging
        from commons_wave_refresh import _write_json
        # One indexed read for the entire changed batch. Never scan observations.
        keys = ','.join(quote(key) for key in staged)
        release_check = (",(SELECT count(*) FROM commons_releases r WHERE r.dataset_id=d.id AND r.status='current') AS current_releases,"
                         "(SELECT row_count FROM commons_releases r WHERE r.id=d.id||'@'||d.revision AND r.status='current' "
                         'AND r.dataset_id=d.id AND r.revision=d.revision) AS release_count') if recorded else ''
        try:
            checked = {r['id']: r for r in d1.rows(
                f'SELECT d.id,d.revision,d.row_count{release_check} FROM datasets d WHERE d.id IN ({keys})', 'verify Commons loads')}
        except (OSError, RuntimeError, ValueError):
            checked = None
        for key, (path, revision, count) in staged.items():
            expected = {'id': key, 'revision': revision, 'row_count': count}
            if recorded:
                expected.update(current_releases=1, release_count=count)
            if checked is None or checked.get(key) != expected:
                if key in uncertain:
                    receipt[key]['status'] = 'uncertain'
                    receipt[key]['verification'] = 'unavailable' if checked is None else 'expected release not verified'
                else:
                    receipt[key] = {'status': 'failed', 'error': 'Commons load readback mismatch'}
                if verify_loads:
                    receipt[key]['loaded_on'] = live.get(key, {}).get('loaded')
                continue
            if key in uncertain:
                receipt[key] = {**uncertain[key], 'reconciled': True}
                if verify_loads:
                    receipt[key]['loaded_on'] = today
            if monitor_state is not None:
                try:
                    _write_json(monitor_state / f"{key.removeprefix('regional:')}.json",
                                {**reports[key]['candidate'], 'revision': revision, 'checked_on': today})
                except OSError as error:
                    receipt[key]['baseline_error'] = type(error).__name__
            if verify_loads and path is not None:
                receipt[key]['sha256'] = retire_staging(out, [path], checked[key])
    for key, report in reports.items():
        report['refresh_status'] = receipt[key]['status']
        if 'error' in receipt[key]:
            report['error'] = receipt[key]['error']
        if 'baseline_error' in receipt[key]:
            report['baseline_error'] = receipt[key]['baseline_error']
        if report['status'] in {'held', 'reviewed', 'changed', 'failed'}:
            receipt[key]['source_change'] = report['status']
    source_changes.write_reports(out, today, reports)
    (out / 'commons-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    return receipt


def _config_object(pairs):
    settings = dict(pairs)
    if len(settings) != len(pairs):
        raise SelectionError('Repeated Commons configuration key')
    return settings


def nightly(state, run_dir, today, receipt):
    """The daily job's opt-in step: `commons-config.json` with {"enabled": true} in its state.

    `"hold": ["regional:..."]` there leaves those datasets as they are, for one that waits on a site release.
    """
    config = state / 'commons-config.json'
    try:
        settings = json.loads(config.read_text(), object_pairs_hook=_config_object) if config.is_file() else {}
        if not isinstance(settings, dict):
            raise SelectionError('Expected a Commons configuration object')
        if settings.get('enabled') is not True:
            return
        if set(settings) - {'enabled', 'hold', 'waves_enabled', 'waves_auto_sources'}:
            raise SelectionError('Unknown Commons configuration key')
        available = mappings()
        held = _checked_ids(settings.get('hold', []), available)
        due = sorted(set(available) - held)
        if not due:
            receipt['regional_commons'] = {'status': 'held', 'loaded': 0, 'failed': [], 'source_reviews': [],
                                          'held': sorted(held)}
            return
    except (OSError, ValueError) as error:
        receipt['regional_commons'] = {'status': 'failed', 'error': type(error).__name__}
        receipt.setdefault('attempt_errors', []).append('Regional data commons selection failed')
        return

    from daily_d1 import D1
    data = None
    try:
        data = D1(ROOT, DATA_BINDING, DATA_DATABASE)
        data.read_events = receipt.setdefault('read_events', [])
        result = refresh(data, run_dir / 'commons', today, due, verify_loads=True,
                         monitor_state=state / 'commons-source-baselines')
        failed = sorted(k for k, v in result.items() if v['status'] in {'failed', 'uncertain'})
        receipt['regional_commons'] = {'loaded': sum(v['status'] == 'loaded' for v in result.values()), 'failed': failed,
                                      'source_reviews': sorted(k for k, v in result.items() if v.get('source_change') == 'held')}
        if held:
            receipt['regional_commons']['held'] = sorted(held)
        if failed:
            receipt.setdefault('attempt_errors', []).append('Regional data commons: ' + ', '.join(failed))
    except Exception as error:
        receipt['regional_commons'] = {'status': 'failed', 'error': type(error).__name__}
        receipt.setdefault('attempt_errors', []).append('Regional data commons failed')
        if isinstance(error, SelectionError):
            return
    if settings.get('waves_enabled') is True:
        import commons_wave_run
        commons_wave_run.nightly(state, run_dir / 'commons-waves', today, settings, receipt, data)
    if data is not None:
        # Runs even without a load tonight: one made by hand during the day leaves pages reading live.
        import stored_answers
        receipt['stored_answers'] = stored_answers.after_load(data)
        if receipt['stored_answers']['status'] in {'failed', 'partial'}:
            receipt.setdefault('attempt_errors', []).append('Stored Data Commons answers ' + receipt['stored_answers']['status'])


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('out', type=Path, help='Directory for staged SQL and the receipt')
    parser.add_argument('ids', nargs='*', help='Regional ids (default: every included dataset)')
    parser.add_argument('--load', action='store_true', help='Load into the valley-desk-data D1 database (default: stage only)')
    parser.add_argument('--force', action='store_true', help='Reload datasets even when current')
    parser.add_argument('--table-engine', choices=('python', 'native', 'native-audit'), default='python',
                        help='Stage selected reviewed observation tables offline with Polars and Rust, optionally checked in R')
    parser.add_argument('--allow-pending', action='store_true', help='Also stage datasets not yet cleared to load (local review only)')
    parser.add_argument('--monitor-state', type=Path, help='Directory holding last verified source baselines')
    parser.add_argument('--reviewed-change', help='Exact review token from source-changes.json for the single selected dataset')
    args = parser.parse_intermixed_args()
    if args.table_engine != 'python' and (args.load or not args.ids):
        parser.error('native staging requires explicit reviewed observation table IDs and cannot load D1')
    if args.reviewed_change is not None and (len(args.ids) != 1 or not args.load or not re.fullmatch('[a-f0-9]{64}', args.reviewed_change)):
        parser.error('--reviewed-change requires --load, one dataset ID and its source change token')
    if args.allow_pending and args.load:
        parser.error('--allow-pending is only available for local staging')
    today = date.today().isoformat()
    ids = args.ids or None  # argparse returns [] when the optional positional IDs were omitted.
    try:
        if args.load:
            from daily_d1 import D1
            d1 = D1(ROOT, DATA_BINDING, DATA_DATABASE)
            result = refresh(d1, args.out, today, ids, force=args.force or bool(args.reviewed_change),
                             monitor_state=args.monitor_state or args.out / 'source-baselines',
                             reviewed_change=args.reviewed_change)
        else:
            result = refresh(None, args.out, today, ids, plan=True, force=True, allow_pending=args.allow_pending,
                             table_engine=args.table_engine)
    except SelectionError as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2))
    if args.table_engine != 'python' and any(r['status'] != 'staged' for r in result.values()):
        raise SystemExit('native staging did not complete for every requested table')
    if args.load and result:
        import stored_answers
        print('stored answers', json.dumps(stored_answers.after_load(d1)), file=sys.stderr)


if __name__ == '__main__':
    main()
