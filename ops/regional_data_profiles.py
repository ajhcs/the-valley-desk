"""Profile reviewed regional datasets from their publishers' own metadata.

A profile holds the publisher's first-published and last-updated dates, the field
dictionary, total and in-region row counts, the period the data covers, and two tested
in-region queries: a five-row sample and the full regional extract. Each dataset's source
is configured in scripts/regional-data/profiles.json. Every URL is built from that reviewed
configuration and must pass the freshness checker's approved-URL rules.
"""
import csv
import io
import json
import re
from datetime import date, datetime, timezone
from urllib.parse import quote as urlquote, urlencode

import regional_data_freshness as freshness
from daily_d1 import quote

PLATFORMS = {'socrata', 'arcgis', 'carto', 'ckan', 'census', 'csv', 'document'}
CSV_LIMIT = 25_000_000
FIELD_LIMIT = 400
GEOMETRY = re.compile(r'^(?:shape(?:__area|__length|_area|_length)?|the_geom(?:_webmercator)?|cartodb_id)$', re.I)
COUNTY_FIPS = {'42': ['017', '029', '045', '091', '101'], '34': ['005', '007', '015', '021']}
TYPES = {
    'text': 'text', 'string': 'text', 'url': 'text', 'email': 'text', 'phone': 'text', 'guid': 'text',
    'globalid': 'text', 'number': 'number', 'double': 'number', 'single': 'number', 'numeric': 'number',
    'money': 'number', 'percent': 'number', 'float8': 'number', 'float4': 'number', 'integer': 'integer',
    'smallinteger': 'integer', 'biginteger': 'integer', 'oid': 'integer', 'int': 'integer', 'int4': 'integer',
    'int8': 'integer', 'calendar_date': 'date', 'floating_timestamp': 'date', 'date': 'date', 'dateonly': 'date',
    'timestamp': 'date', 'checkbox': 'boolean', 'boolean': 'boolean', 'bool': 'boolean', 'point': 'location',
    'location': 'location', 'geometry': 'location',
}


class ProfileError(ValueError):
    pass


def kind(value):
    name = str(value or '').lower().replace('esrifieldtype', '')
    return TYPES.get(name, 'text')


def clean(value, limit=300):
    if not isinstance(value, str):
        return None
    text = ' '.join(value.split())
    return text[:limit] or None


def field(name, label=None, type_=None, description=None):
    name = clean(name, 120)
    if not name:
        raise ProfileError('field without a name')
    label = clean(label, 200)
    entry = {'name': name, 'type': kind(type_)}
    # Many servers repeat the name in capitals as its alias; that adds nothing.
    if label and label.casefold() != name.casefold():
        entry['label'] = label
    description = clean(description)
    if description and description.casefold() not in (name.casefold(), (label or '').casefold()):
        entry['description'] = description
    return entry


def day(value, today):
    """A publisher date, from epoch seconds, epoch milliseconds, an ISO string or MM/DD/YYYY."""
    if value in (None, ''):
        return None
    if isinstance(value, str):
        us = re.fullmatch(r'(\d{1,2})/(\d{1,2})/(\d{4})(?:\s.*)?', value.strip())
        compact = re.fullmatch(r'(\d{4})(\d{2})(\d{2})', value.strip())
        if us:
            value = date(int(us[3]), int(us[1]), int(us[2])).isoformat()
        elif compact:
            value = date(int(compact[1]), int(compact[2]), int(compact[3])).isoformat()
    if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 10_000_000_000:
        value = value / 1000
    return freshness.publisher_date(value, today)


def period_value(value, kind_, today):
    if value in (None, ''):
        return None
    if kind_ == 'year':
        years = re.findall(r'(?<!\d)(1[89]\d\d|20\d\d)(?!\d)', str(int(value) if isinstance(value, float) else value))
        if not years:
            raise ProfileError('period value is not a year')
        return years
    return [day(value, today)]


def count(value):
    if isinstance(value, bool):
        raise ProfileError('invalid count')
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ProfileError('invalid count') from None
    if number < 0:
        raise ProfileError('invalid count')
    return number


def nonempty(rows):
    if not rows:
        raise ProfileError('sample query returned no rows')


# Each adapter returns the profile fields it can observe. `fetch(url, raw=False, limit=...)`
# performs one approved request.

def socrata(config, fetch, today):
    base = f"https://{config['domain']}/"
    view = config['view']
    if not re.fullmatch(r'[a-z0-9]{4}-[a-z0-9]{4}', view):
        raise ProfileError('invalid Socrata view')
    meta = fetch(f'{base}api/views/{view}.json')
    resource = f'{base}resource/{view}.json'
    region = config.get('region')
    where = {'$where': region} if region else {}
    fields = [field(c.get('fieldName'), c.get('name'), c.get('dataTypeName'), c.get('description'))
              for c in meta.get('columns', []) if not str(c.get('fieldName', '')).startswith(':')]
    total = count(fetch(resource + '?' + urlencode({'$select': 'count(*) AS n'}))[0]['n'])
    regional = count(fetch(resource + '?' + urlencode({'$select': 'count(*) AS n', **where}))[0]['n']) if region else total
    profile = {
        'publisher_created': day(meta.get('createdAt'), today),
        'publisher_updated': day(meta.get('rowsUpdatedAt'), today),
        'fields': fields, 'row_count': total, 'regional_row_count': regional,
        'sample': resource + '?' + urlencode({**where, '$limit': 5}),
        'query': resource + '?' + urlencode({**where, '$limit': 50000}),
    }
    period = config.get('period')
    if period:
        last = period.get('end_field', period['field'])
        stats = fetch(resource + '?' + urlencode({'$select': f"min({period['field']}) AS a, max({last}) AS b", **where}))[0]
        profile['period'] = (stats.get('a'), stats.get('b'), period['type'])
    return profile


def arcgis_query(layer, **params):
    return layer + '/query?' + urlencode({**params, 'f': 'json'})


def arcgis_layer(config, fetch):
    meta = fetch(config['layer'].rstrip('/') + '?f=json')
    if 'error' in meta:
        raise ProfileError('ArcGIS layer error')
    expected = config.get('layer_name')
    if expected and meta.get('name') != expected:
        raise ProfileError(f'ArcGIS layer changed from {expected!r} to {meta.get("name")!r}; review the new release')
    return meta


def arcgis(config, fetch, today):
    layer = config['layer'].rstrip('/')
    meta = arcgis_layer(config, fetch)
    where = config.get('region') or '1=1'
    fields = [field(f.get('name'), f.get('alias'), f.get('type'))
              for f in meta.get('fields', []) if not GEOMETRY.match(str(f.get('name', ''))) and f.get('type') != 'esriFieldTypeGeometry']
    total = count(fetch(arcgis_query(layer, where='1=1', returnCountOnly='true'))['count'])
    regional = count(fetch(arcgis_query(layer, where=where, returnCountOnly='true'))['count']) if config.get('region') else total
    created = None
    item = meta.get('serviceItemId')
    if config.get('item') and isinstance(item, str) and re.fullmatch(r'[0-9a-f]{32}', item):
        created = day(fetch(f'https://www.arcgis.com/sharing/rest/content/items/{item}?f=json').get('created'), today)
    updated = day((meta.get('editingInfo') or {}).get('dataLastEditDate'), today)
    catalog = config.get('catalog')
    if catalog:
        # The publisher's data catalog dates the layer when the server does not.
        package = fetch(catalog['base'] + 'package_show?' + urlencode({'id': catalog['package']}))['result']
        created = created or day(package.get('metadata_created'), today)
        updated = updated or day(package.get('metadata_modified'), today)
    profile = {
        'publisher_created': created,
        'publisher_updated': updated,
        'layer_name': meta.get('name'),
        'fields': fields, 'row_count': total, 'regional_row_count': regional,
        'sample': arcgis_query(layer, where=where, outFields='*', returnGeometry='false', resultRecordCount=5),
        'query': arcgis_query(layer, where=where, outFields='*', returnGeometry='false'),
    }
    period = config.get('period')
    if period:
        stats = json.dumps([{'statisticType': 'min', 'onStatisticField': period['field'], 'outStatisticFieldName': 'a'},
                            {'statisticType': 'max', 'onStatisticField': period.get('end_field', period['field']), 'outStatisticFieldName': 'b'}])
        features = fetch(arcgis_query(layer, where=where, outStatistics=stats)).get('features') or [{}]
        # Some servers return statistics under an uppercase alias.
        values = {str(k).lower(): v for k, v in (features[0].get('attributes') or {}).items()}
        profile['period'] = (values.get('a'), values.get('b'), period['type'])
    return profile


def carto(config, fetch, today):
    table = config['table']
    if not re.fullmatch(r'[a-z0-9_]+', table):
        raise ProfileError('invalid CARTO table')
    sql = 'https://phl.carto.com/api/v2/sql?'
    region = f" WHERE {config['region']}" if config.get('region') else ''
    meta = fetch(sql + urlencode({'q': f'SELECT * FROM {table} LIMIT 0'}))
    fields = [field(name, None, spec.get('type')) for name, spec in (meta.get('fields') or {}).items() if not GEOMETRY.match(name)]
    total = count(fetch(sql + urlencode({'q': f'SELECT count(*) AS n FROM {table}'}))['rows'][0]['n'])
    regional = count(fetch(sql + urlencode({'q': f'SELECT count(*) AS n FROM {table}{region}'}))['rows'][0]['n']) if region else total
    columns = ','.join(f['name'] for f in fields)
    updated = None
    if config.get('updated_field'):
        updated = day(fetch(sql + urlencode({'q': f"SELECT max({config['updated_field']}) AS d FROM {table}"}))['rows'][0]['d'], today)
    return {
        'publisher_created': None, 'publisher_updated': updated,
        'fields': fields, 'row_count': total, 'regional_row_count': regional,
        'sample': sql + urlencode({'q': f'SELECT {columns} FROM {table}{region} LIMIT 5'}),
        'query': sql + urlencode({'q': f'SELECT {columns} FROM {table}{region}'}),
    }


def ckan(config, fetch, today):
    base = config['base']
    package = fetch(base + 'package_show?' + urlencode({'id': config['package']}))['result']
    store = fetch(base + 'datastore_search?' + urlencode({'resource_id': config['resource'], 'limit': 0}))['result']
    fields = [field(f.get('id'), (f.get('info') or {}).get('label'), f.get('type'), (f.get('info') or {}).get('notes'))
              for f in store.get('fields', []) if f.get('id') != '_id']
    total = count(store.get('total'))
    return {
        'publisher_created': day(package.get('metadata_created'), today),
        'publisher_updated': day(package.get('metadata_modified'), today),
        'fields': fields, 'row_count': total, 'regional_row_count': total,
        'sample': base + 'datastore_search?' + urlencode({'resource_id': config['resource'], 'limit': 5}),
        'query': base + 'datastore_search?' + urlencode({'resource_id': config['resource'], 'limit': 32000}),
    }


def census_label(label):
    """'Estimate!!Total:!!Below poverty level:!!Female' -> 'Below poverty level, Female'."""
    parts = [part.strip().rstrip(':') for part in label.split('!!') if part.strip()]
    if parts and parts[0] == 'Estimate':
        parts = parts[1:]
    if len(parts) > 1 and parts[0] == 'Total':
        parts = parts[1:]
    return ', '.join(parts)


def census(config, fetch, today):
    dataset, group = config['dataset'], config['group']
    match = re.fullmatch(r'(\d{4})/acs/acs([15])', dataset)
    if not match or not re.fullmatch(r'[BCSD]\d{4,5}[A-Z]?', group):
        raise ProfileError('invalid Census table')
    variables = fetch(f'https://api.census.gov/data/{dataset}/groups/{group}.json', limit=4_000_000)['variables']
    estimates = sorted((name for name in variables if re.fullmatch(rf'{group}_\d{{3}}E', name)))
    fields = [field(name, census_label(variables[name].get('label', '')), variables[name].get('predicateType'))
              for name in estimates]
    # Data queries need a free Census API key, so they are listed for readers but not run here.
    queries = [f'https://api.census.gov/data/{dataset}?' + urlencode({'get': f'NAME,group({group})', 'for': 'county:' + ','.join(codes), 'in': f'state:{state}'}, safe='(),:')
               for state, codes in COUNTY_FIPS.items()]
    vintage, span = int(match[1]), 5 if match[2] == '5' else 1
    return {
        'publisher_created': None, 'publisher_updated': None,
        'fields': fields, 'row_count': None, 'regional_row_count': sum(len(codes) for codes in COUNTY_FIPS.values()),
        'period': (str(vintage - span + 1), str(vintage), 'year'),
        'sample': None, 'query': queries[0], 'queries': queries,
        'note': 'The Census Data API needs a free key from https://api.census.gov/data/key_signup.html. Add &key=YOUR_KEY to each query. '
                'Each estimate (E) has a margin of error column ending in M.',
    }


def csv_regional_rows(config, labels, rows):
    if 'region_columns' in config:
        columns = [labels.index(name) for name in config['region_columns']]
        last_column = max(columns)
        allowed = {tuple(values) for values in config['region_values']}
        return [row for row in rows if len(row) > last_column
                and tuple(row[column].strip().upper() for column in columns) in allowed]
    column = labels.index(config['fips_field'])
    allowed = set(config['fips'])
    return [row for row in rows if len(row) > column and row[column] in allowed]


def csv_body(config, fetch):
    body = fetch(config['url'], raw=True, limit=CSV_LIMIT)
    if expected := config.get('sha256'):
        from hashlib import sha256
        if sha256(body).hexdigest() != expected:
            raise ProfileError('reviewed CSV digest changed')
    return body.decode('utf-8-sig', errors='replace')


def csv_source(config, fetch, today):
    body = csv_body(config, fetch)
    rows = list(csv.reader(io.StringIO(body)))
    headers = rows[:config.get('header_rows', 1)]
    if not headers or not headers[0]:
        raise ProfileError('CSV without a header')
    labels, codes = headers[0], headers[1] if len(headers) > 1 else headers[0]
    # Some publisher exports end the header with an extra delimiter.
    if labels[-1] == '' and codes and codes[-1] == '':
        labels, codes = labels[:-1], codes[:-1]
    fields = [field(code or label, label) for label, code in zip(labels, codes)]
    data = rows[len(headers):]
    regional = len(csv_regional_rows(config, labels, data))
    skip = len(headers) - 1
    return {
        'publisher_created': None, 'publisher_updated': file_updated(config, fetch),
        'fields': fields, 'row_count': len(data), 'regional_row_count': regional,
        'sample': config['url'], 'query': config['url'], 'csv_skip': skip,
        'note': (f"Row 1 holds the column names and row 2 their short codes; data starts on row {skip + 2}. "
                 f"Filter the {config['fips_field']} column to the region's county FIPS codes.") if skip else None,
    }


def file_updated(config, fetch):
    if not config.get('last_modified'):
        return None
    from email.utils import parsedate_to_datetime
    headers = fetch(config['url'], head=True)
    value = next((v for k, v in headers.items() if k.lower() == 'last-modified'), None)
    return parsedate_to_datetime(value).date().isoformat() if value else None


def document(config, fetch, today):
    return {'publisher_created': None, 'publisher_updated': file_updated(config, fetch), 'fields': [], 'row_count': None,
            'regional_row_count': None, 'sample': None, 'query': config['url']}


ADAPTERS = {'socrata': socrata, 'arcgis': arcgis, 'carto': carto, 'ckan': ckan, 'census': census,
            'csv': csv_source, 'document': document}


def default_fetch(url, *, raw=False, limit=freshness.MAX_BYTES, head=False):
    if head:
        return freshness.request(url, metadata=False)
    return freshness.request(url, metadata=True, raw=raw, limit=limit)


def validate_config(profiles, ids):
    if not isinstance(profiles, dict) or set(profiles) != set(ids):
        raise ProfileError('profile configuration must cover exactly the loaded regional listings')
    for identifier, config in profiles.items():
        if not isinstance(config, dict) or config.get('platform') not in PLATFORMS:
            raise ProfileError(f'{identifier}: invalid platform')
        period = config.get('period')
        if period is not None and (not isinstance(period, dict) or period.get('type') not in ('year', 'date')
                                   or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', str(period.get('field', '')))):
            raise ProfileError(f'{identifier}: invalid period')


def harvest(identifier, config, today, fetch=default_fetch, *, check_sample=True):
    """Return one dataset's public profile. Raises on any source or validation failure."""
    adapter = ADAPTERS[config['platform']]
    profile = adapter(config, fetch, today)
    field_count = len(profile['fields'])
    if field_count > FIELD_LIMIT:
        profile['fields'] = profile['fields'][:FIELD_LIMIT]
    names = [f['name'] for f in profile['fields']]
    if len(names) != len(set(names)):
        raise ProfileError('duplicate field names')
    start = end = None
    if profile.get('period'):
        low, high, kind_ = profile.pop('period')
        try:
            lows, highs = period_value(low, kind_, today), period_value(high, kind_, today)
            start, end = (min(lows), max(highs)) if lows and highs else (None, None)
            if start and end and start > end:
                raise ProfileError('period ends before it starts')
        except ValueError:
            # The data's own dates are out of range; show no period rather than a wrong one.
            start = end = None
    if check_sample and profile.get('sample') and config['platform'] not in ('csv', 'document'):
        sample = fetch(profile['sample'])
        rows = (sample.get('features') if isinstance(sample, dict) and 'features' in sample
                else sample.get('rows') if isinstance(sample, dict) and 'rows' in sample
                else (sample.get('result') or {}).get('records') if isinstance(sample, dict)
                else sample[1:] if config['platform'] == 'census' else sample)
        nonempty(rows)
    queries = profile.pop('queries', None) or ([profile['query']] if profile.get('query') else [])
    return {
        'id': identifier, 'platform': config['platform'],
        'publisher_created': profile.get('publisher_created'),
        'publisher_updated': profile.get('publisher_updated'),
        'fields': profile['fields'], 'field_count': field_count, 'row_count': profile.get('row_count'),
        'regional_row_count': profile.get('regional_row_count'),
        'period_start': start, 'period_end': end,
        'sample': profile.get('sample'), 'queries': queries, 'note': profile.get('note'),
        **({'layer_name': profile['layer_name']} if profile.get('layer_name') else {}),
        **({'csv_skip': profile['csv_skip']} if profile.get('csv_skip') else {}),
    }


def due(prior, today, publisher_updated):
    """Profile when new, weekly, or as soon as the publisher's update date changes."""
    if not prior or not prior.get('checked'):
        return True
    if (prior.get('attempted') or '') >= today.isoformat():
        return False
    if publisher_updated and publisher_updated != prior.get('publisher_updated'):
        return True
    return (today - date.fromisoformat(prior['checked'])).days >= 7


def success_sql(profile, today):
    queries = {'sample': profile['sample'], 'queries': profile['queries'], 'note': profile['note'],
               'field_count': profile['field_count'], **({'csv_skip': profile['csv_skip']} if profile.get('csv_skip') else {})}
    values = [profile['id'], today.isoformat(), today.isoformat(), profile['platform'], profile['publisher_created'],
              profile['publisher_updated'], json.dumps(profile['fields'], separators=(',', ':'), ensure_ascii=False),
              profile['row_count'], profile['regional_row_count'], profile['period_start'], profile['period_end'],
              json.dumps(queries, separators=(',', ':'))]
    literals = ','.join('NULL' if v is None else str(v) if isinstance(v, int) else quote(v) for v in values)
    return ('INSERT INTO regional_data_profiles(id,attempted,checked,platform,publisher_created,publisher_updated,fields,'
            'row_count,regional_row_count,period_start,period_end,queries,review_reason) VALUES(' + literals + ',NULL) '
            'ON CONFLICT(id) DO UPDATE SET attempted=excluded.attempted,checked=excluded.checked,platform=excluded.platform,'
            'publisher_created=excluded.publisher_created,publisher_updated=excluded.publisher_updated,fields=excluded.fields,'
            'row_count=excluded.row_count,regional_row_count=excluded.regional_row_count,period_start=excluded.period_start,'
            'period_end=excluded.period_end,queries=excluded.queries,review_reason=NULL '
            'WHERE excluded.attempted >= regional_data_profiles.attempted;')


def failure_sql(identifier, today):
    """Keep the last good profile; record only the attempt and that it needs review."""
    values = ','.join(quote(v) for v in (identifier, today.isoformat(), 'profile check failed; review'))
    return ('INSERT INTO regional_data_profiles(id,attempted,review_reason) VALUES(' + values + ') '
            'ON CONFLICT(id) DO UPDATE SET attempted=excluded.attempted,review_reason=excluded.review_reason '
            'WHERE excluded.attempted >= regional_data_profiles.attempted;')


def main():
    """Print profiles for review without connecting to D1."""
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('ids', nargs='*', help='Regional ids to profile (default: all configured)')
    args = parser.parse_args()
    config = json.loads((Path(__file__).resolve().parents[1] / 'scripts/regional-data/profiles.json').read_text())
    today = datetime.now(timezone.utc).date()
    for identifier in args.ids or sorted(config):
        try:
            print(json.dumps(harvest(identifier, config[identifier], today), ensure_ascii=False))
        except Exception as error:  # A review run reports each dataset independently.
            print(json.dumps({'id': identifier, 'error': f'{type(error).__name__}: {error}'}))


if __name__ == '__main__':
    main()
