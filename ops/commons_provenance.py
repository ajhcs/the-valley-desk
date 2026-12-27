"""Provenance for the values the Commons publishes: what the loader read and how it read them.

`ops/regional_commons.py` calls `describe()` after it maps a dataset. The result says, for the
release and for each measure:

- where the rows came from: the publisher's URL, any pinned file digest and snapshot files;
- which publisher fields identify a value's native row (the locator), so a reader can find the
  same row at the source;
- what the loader did to the publisher's value (parsing, intervals from margins of error, ranges,
  suppression rules, reviewed county assignments) and the limits it noted.

`release_sql()` turns that into statements for the same import that replaces the dataset's
values. A new release marks the previous one superseded and keeps it: values the new release
changes or removes are copied to `commons_value_versions` under the release that published them,
so the Commons can answer what it showed on an earlier date.

Which comparisons a value supports (its scope, unit class and period alignment) is reviewed data
in scripts/regional-data/provenance/, applied by the Worker, not by the loader.
"""
import hashlib
import json
import re
from pathlib import Path

from daily_d1 import quote

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / 'scripts/regional-data/provenance'
CENSUS_LEVELS = {'county': '0500000US', 'tract': '1400000US', 'block-group': '1500000US'}


def releases_register():
    path = REGISTRY / 'releases.json'
    return json.loads(path.read_text()) if path.is_file() else {'datasets': {}}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def file_digest(path):
    path = ROOT / path
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def source_location(config, mapping):
    """The publisher endpoint the loader read, and the files it pinned."""
    platform = config.get('platform', '')
    files = []
    if mapping.get('irs_filing_snapshot'):
        platform, source = 'snapshot', 'scripts/regional-data/irs-990/'
        files = [{'path': f'scripts/regional-data/irs-990/{name}', 'sha256': file_digest(f'scripts/regional-data/irs-990/{name}')}
                 for name in ('filings.json', 'roster.json')]
    elif mapping.get('cms_hai_snapshot') or mapping.get('cms_quality_snapshot'):
        from commons_wave_data import CMS_HAI, snapshot_files
        if mapping.get('cms_hai_snapshot'):
            track, identifier = 'health-measures', CMS_HAI
        else:
            track, identifier = 'hospital-quality', mapping['id'].removeprefix('regional:')
        folder = f'scripts/regional-data/waves/{track}/'
        for path in snapshot_files(ROOT / folder, identifier):
            files.append({'path': folder + path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
        # A single locator covers every facility. For a split source, point to
        # the directory and list the exact contributing files in the release.
        platform, source = 'snapshot', files[0]['path'] if len(files) == 1 else folder
    elif mapping.get('reviewed_table'):
        platform, source = 'snapshot', 'scripts/regional-data/tables/' + mapping['reviewed_table']
        files = [{'path': source, 'sha256': file_digest(source)}]
    elif platform == 'socrata':
        source = f"https://{config['domain']}/resource/{config['view']}.json"
    elif platform == 'arcgis':
        source = config['layer'].rstrip('/') + '/query'
    elif platform == 'carto':
        source = 'https://phl.carto.com/api/v2/sql?q=' + f"SELECT * FROM {config['table']}"
    elif platform == 'ckan':
        source = config['base'] + 'datastore_search?resource_id=' + config['resource']
    elif platform == 'census':
        vintage = config['dataset'].split('/')[0]
        source = (f"https://www2.census.gov/programs-surveys/acs/summary_file/{vintage}/table-based-SF/data/5YRData/"
                  f"acsdt5y{vintage}-{config['group'].lower()}.dat")
    elif platform == 'csv':
        source = config['url']
        files = [{'url': config['url'], 'sha256': config.get('sha256')}]
    else:
        source = config.get('url', '')
    county = (mapping.get('geography') or {}).get('county')
    if isinstance(county, dict) and county.get('reviewed_locations'):
        reviewed = county['reviewed_locations']['file']
        files.append({'path': reviewed, 'sha256': file_digest(reviewed), 'role': 'reviewed county locations'})
    if isinstance(mapping.get('reviewed_locations'), dict):
        files.append({'role': 'reviewed site locations', 'path': 'scripts/regional-data/commons/' + mapping['id'].removeprefix('regional:') + '.json'})
    files.extend(mapping.get('source_files', []))
    return platform, source, files


def period_fields(spec, column):
    """How the observation period maps back to publisher fields."""
    if not spec:
        return [], 'No period in the source rows.'
    if 'value' in spec:
        return [], f"Period fixed by the reviewed mapping: {spec['value']}."
    if 'from_column' in spec and column:
        return [], f"Period read from the column name {column}."
    note = f" Dates converted from {spec['input_format']}." if spec.get('input_format') else ''
    if 'start' in spec:
        return [{'field': spec['start'], 'from': 'period_start'}, {'field': spec['end'], 'from': 'period_end'}], \
            f"Period is {spec['start']} to {spec['end']}.{note}"
    return [{'field': spec['field'], 'from': 'period'}], f"Period is {spec['field']}.{note}"


def geography_fields(geo, kind_hint=None):
    if not geo:
        return []
    if geo.get('geoid_field'):
        return [{'field': geo['geoid_field'], 'from': 'geo_code', 'prefix_by_type': CENSUS_LEVELS}]
    if geo.get('code_by_type'):
        return [{'field': geo['type_field'], 'from': 'geo_type_label'},
                *({'field': field, 'from': 'geo_code', 'when_type': kind} for kind, field in geo['code_by_type'].items())]
    out = []
    if geo.get('code'):
        out.append({'field': geo['code'], 'from': 'geo_code'})
    elif geo.get('name'):
        out.append({'field': geo['name'], 'from': 'geo_name'})
    return out


def locator(mapping, platform, source, measure):
    """The publisher fields that identify one value's row, as a template the Worker fills in."""
    spec = mapping['measure']
    match = geography_fields(mapping.get('geography'))
    # This file uses the same bare county names as the Commons geography table.
    if platform == 'socrata' and source == 'https://data.pa.gov/resource/azzc-q64m.json':
        match = [{'field': 'county', 'from': 'geo_name'}]
    column = measure['_source'].get('column') or {}
    if 'field' in spec:
        names = [spec['field'], *spec.get('key_extra', [])]
        parts = measure['_source']['key'].split('/')
        match += [{'field': name, 'value': value} for name, value in zip(names, parts)]
        value_field = mapping.get('value')
    else:
        value_field = column.get('field')
    if column.get('period_field'):
        periods, _ = [{'field': column['period_field'], 'from': 'period'}], ''
    else:
        periods, _ = period_fields(mapping.get('period'), column.get('field'))
    match += periods
    strata = mapping.get('strata') or {}
    match += [{'field': strata[key], 'from': key} for key in ('sex', 'race', 'age') if strata.get(key)]
    match += [{'field': field, 'from': 'other', 'index': i} for i, field in enumerate(strata.get('other', []))]
    out = {'platform': platform, 'source': source, 'match': match, 'value_field': value_field}
    if mapping.get('missing_codes'):
        # Earlier releases may have published these codes as numbers; the Worker reads them as no value.
        out['missing_codes'] = list(mapping['missing_codes'])
    for part in ('low', 'high', 'moe'):
        name = column.get(part) or (mapping.get(part) if part != 'moe' and 'field' in spec else None)
        if name:
            out[part + '_field'] = name
    return out


def transformation(mapping, measure):
    """What the loader did to the publisher's value, in plain sentences."""
    spec = mapping['measure']
    column = measure['_source'].get('column') or {}
    steps = ['Value as published, read as a number (thousands separators removed; accounting negatives such as (1,234) read as -1234).']
    if not mapping.get('allow_large_negative_values'):
        steps.append('Publisher codes at or below -100,000,000 read as not available.')
    if column.get('moe'):
        steps.append(f"Interval is the estimate plus or minus the published margin of error ({column['moe']}).")
    elif column.get('low') or column.get('high') or ('field' in spec and (mapping.get('low') or mapping.get('high'))):
        steps.append('Interval as published.')
    if column.get('range'):
        steps.append('Published as a range: the bounds are kept as low and high and there is no point value.')
    if codes := mapping.get('missing_codes'):
        steps.append(f"The publisher codes {', '.join(map(str, codes))} mean no number; they are not published as values, intervals or bounds.")
    if rule := mapping.get('suppressed'):
        steps.append(f"Marked suppressed where {rule['field']} is {', '.join(map(str, rule['values']))}; any value is withheld.")
    if column.get('suppress_values'):
        steps.append(f"The publisher values {', '.join(map(str, column['suppress_values']))} mark suppression.")
    if mapping.get('keep_missing'):
        steps.append('Blank publisher cells are kept as values without a number.')
    for field, allowed in (mapping.get('keep') or {}).items():
        steps.append(f"Only rows where {field} is {', '.join(map(str, allowed))}.")
    county = (mapping.get('geography') or {}).get('county')
    if isinstance(county, dict) and county.get('reviewed_locations'):
        steps.append('County from the reviewed location record where the filed county is blank, "USA", "U.S.A." or contradicted by it.')
    if mapping.get('cdc_injury'):
        steps.append('CDC tract reporting areas kept only when every member tract lies in one regional county.')
    if mapping.get('irs_filing_snapshot'):
        steps.append('Amounts from the reviewed IRS Form 990 and Schedule H snapshot; repeated line groups keep their position in the form.')
    if rule := mapping.get('quality'):
        steps.append(f"The publisher's {rule['field']} is carried as a mark on the value.")
    if mapping.get('reviewed_table'):
        steps.append(f"Read from the publisher's files into a reviewed table by scripts/regional-data/tables/{mapping['reviewed_table'].removesuffix('.csv.gz')}.py.")
    if mapping.get('labels'):
        steps.append('Measure labels from the reviewed mapping.')
    _, period_note = period_fields(mapping.get('period'), column.get('field'))
    steps.append(period_note)
    steps.append('A repeated combination of measure, place, period and group keeps the publisher\'s first row.')
    return ' '.join(s for s in steps if s)


def loader_limitations(mapping, measure, records):
    out = list(mapping.get('limitations', []))
    out += mapping.get('measure_limitations', {}).get(measure.get('source_field'), [])
    if (measure['_source'].get('column') or {}).get('range'):
        out.append('Range only: no point value to compute with.')
    if mapping.get('preserve_geography_names'):
        out.append('Facility names keep the first assigned name shared across releases.')
    if measure.get('_duplicates'):
        out.append(f"The publisher repeated {measure['_duplicates']} keys; the first row of each was kept.")
    if coded := measure.get('_coded_missing'):
        codes = ', '.join(str(int(c)) if float(c).is_integer() else str(c) for c in mapping.get('missing_codes', []))
        out.append(f"{coded} values the publisher coded {codes} without suppressing them are published as missing: no number, not suppressed.")
    if conflicts := measure.get('_conflicts'):
        out.append(f"{conflicts} combinations appear in several publisher rows with different numbers; none of them is published.")
    return out


def location(entry):
    """Where a listed file is, compared the same whether it is listed by url or by repository path."""
    where = (entry.get('url') or entry.get('path') or '').strip()
    return where.removeprefix('./').rstrip('/') if '://' not in where else where


def source_files(platform, source, files):
    """The endpoint read, then each other file. A downloaded file or a repository snapshot that is the
    endpoint itself is listed once, with its pinned digest, whether the pin names it by url or path."""
    endpoint = {'url': source, 'platform': platform}
    rest = []
    for entry in files:
        if location(entry) == location({'url': source}) and set(entry) <= {'url', 'path', 'sha256'}:
            if entry.get('sha256'):
                endpoint['sha256'] = entry['sha256']
            continue
        rest.append(entry)
    return [endpoint, *rest]


def describe(identifier, mapping, source_config, dataset, measures, records, sites, today):
    """The release and per-measure provenance for one staged dataset."""
    platform, source, files = source_location(source_config, mapping)
    register = releases_register()['datasets'].get(identifier, {})
    spans = [match.groups() if (match := re.fullmatch(r'(\d{4}-\d{2}-\d{2})/(\d{4}-\d{2}-\d{2})', p)) else (p, p)
             for m in measures for p in m.get('periods', ())]
    starts, ends = [s for s, _ in spans], [e for _, e in spans]
    mapping_path = ROOT / 'scripts/regional-data/commons' / (identifier.removeprefix('regional:') + '.json')
    release = {
        'id': f"{identifier}@{dataset['revision']}", 'dataset_id': identifier, 'revision': dataset['revision'],
        'series': register.get('series', ''), 'edition': register.get('edition', ''),
        'source_url': dataset['source_url'], 'source_files': source_files(platform, source, files),
        'source_updated': dataset.get('source_updated'), 'loaded': today,
        'coverage_start': min(starts) if starts else None, 'coverage_end': max(ends) if ends else None,
        'row_count': len(records) + len(sites),
        'mapping_sha256': hashlib.sha256(mapping_path.read_bytes()).hexdigest() if mapping_path.is_file() else None,
    }
    rows = []
    for measure in measures:
        if '_source' not in measure:
            continue
        entry = {
            'measure_id': measure['id'], 'source_field': measure['source_field'], 'unit': measure['unit'],
            'locator': locator(mapping, platform, source, measure),
            'transformation': transformation(mapping, measure),
            'limitations': loader_limitations(mapping, measure, records),
        }
        entry['digest'] = digest(entry)[:32]
        rows.append(entry)
    return {'release': release, 'measures': rows, 'kind': mapping['kind']}


def json_literal(value):
    return quote(json.dumps(value, ensure_ascii=False, separators=(',', ':')))


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, int):
        return str(value)
    return quote(str(value))


KEY = ('measure_id', 'geo_id', 'period', 'sex', 'race', 'age', 'other')


def release_sql(provenance, today, *, replace_values=True, staging=None, incoming='observations_incoming'):
    """Statements that record a release, archive what it replaces and describe its measures.

    Returned as (before, after): `before` runs once the new values are staged in
    the incoming table and before the dataset's current rows are changed.
    """
    release = provenance['release']
    rid, dataset = quote(release['id']), quote(release['dataset_id'])
    same = ' AND '.join(f'n.{c}=o.{c}' for c in KEY)
    previous = f"r.dataset_id={dataset} AND r.status='current' AND r.id<>{rid}"
    columns = 'measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent,marks'
    before = [
        # A revision that was already loaded and has since been superseded or withdrawn cannot be
        # reloaded under the same ID: the release history would lose its order. This statement then
        # fails (NOT NULL), and the import changes nothing. refresh() gives such a load a new ID first.
        f"INSERT INTO commons_releases(id,seq,dataset_id,revision,source_url,loaded,row_count,status) SELECT {rid},NULL,NULL,NULL,NULL,NULL,NULL,NULL "
        f"WHERE EXISTS (SELECT 1 FROM commons_releases WHERE id={rid} AND status<>'current');",
        'INSERT INTO commons_releases(id,seq,dataset_id,revision,series,edition,source_url,source_files,source_updated,loaded,'
        'coverage_start,coverage_end,row_count,mapping_sha256,status,note) VALUES('
        + ','.join([rid, '(SELECT coalesce(max(seq),0)+1 FROM commons_releases)', dataset, literal(release['revision']),
                    literal(release['series']), literal(release['edition']), literal(release['source_url']),
                    json_literal(release['source_files']), literal(release['source_updated']), literal(today),
                    literal(release['coverage_start']), literal(release['coverage_end']), str(release['row_count']),
                    literal(release['mapping_sha256']), "'current'", literal(release.get('note', ''))])
        # A release backfilled by 0007 with this revision gains what the loader knows about it.
        + ') ON CONFLICT(id) DO UPDATE SET series=excluded.series,edition=excluded.edition,source_files=excluded.source_files,'
        'coverage_start=excluded.coverage_start,coverage_end=excluded.coverage_end,mapping_sha256=excluded.mapping_sha256,'
        f"note='Loaded before provenance was recorded; described by the loader on {today}.' "
        "WHERE commons_releases.recorded_by='backfill' AND commons_releases.mapping_sha256 IS NULL;",
    ]
    if replace_values and provenance['kind'] == 'observations':
        before += [
            # Values the new release changes or drops stay readable under the release that published them.
            f'INSERT OR IGNORE INTO commons_value_versions({columns}) '
            'SELECT o.measure_id,o.geo_id,o.period,o.sex,o.race,o.age,o.other,r.seq,r.id,o.value,o.low,o.high,o.suppressed,0,o.marks '
            f'FROM commons_releases r JOIN observations o ON o.measure_id IN (SELECT id FROM measures WHERE dataset_id={dataset}) '
            f'WHERE {previous} AND NOT EXISTS (SELECT 1 FROM {incoming} n WHERE {same} '
            'AND n.value IS o.value AND n.low IS o.low AND n.high IS o.high AND n.suppressed=o.suppressed AND n.marks=o.marks);',
            # Keys the new release adds did not exist in the previous one.
            f'INSERT OR IGNORE INTO commons_value_versions({columns}) '
            'SELECT n.measure_id,n.geo_id,n.period,n.sex,n.race,n.age,n.other,r.seq,r.id,NULL,NULL,NULL,0,1,\'\' '
            f'FROM commons_releases r JOIN {incoming} n WHERE {previous} AND NOT EXISTS (SELECT 1 FROM observations o WHERE {same});',
        ]
    before.append(f"UPDATE commons_releases SET status='superseded',superseded_by={rid},superseded_on={quote(today)} "
                  f"WHERE dataset_id={dataset} AND status='current' AND id<>{rid};")
    measures = provenance['measures']
    if staging and measures:
        fields = ('measure_id', 'digest', 'source_field', 'unit', 'locator', 'transformation', 'limitations')
        rows = [{**m, **{k: json.dumps(m[k], ensure_ascii=False, separators=(',', ':'))
                         for k in ('locator', 'limitations')}} for m in measures]
        table = staging.stage('commons_measure_provenance', fields, rows)
        before.append(
            f"INSERT INTO commons_measure_provenance(release_id,release_seq,{','.join(fields)}) "
            f"SELECT {rid},(SELECT seq FROM commons_releases WHERE id={rid}),{','.join(fields)} FROM {table} s "
            "WHERE coalesce((SELECT p.digest FROM commons_measure_provenance p WHERE p.measure_id=s.measure_id "
            "ORDER BY p.release_seq DESC LIMIT 1),'')<>s.digest ON CONFLICT DO NOTHING;")
        measures = []
    for m in measures:
        mid = quote(m['measure_id'])
        before.append(
            'INSERT INTO commons_measure_provenance(measure_id,release_id,release_seq,digest,source_field,unit,locator,transformation,limitations) '
            f"SELECT {mid},{rid},(SELECT seq FROM commons_releases WHERE id={rid}),{quote(m['digest'])},{literal(m['source_field'])},"
            f"{literal(m['unit'])},{json_literal(m['locator'])},{literal(m['transformation'])},{json_literal(m['limitations'])} "
            f"WHERE coalesce((SELECT digest FROM commons_measure_provenance WHERE measure_id={mid} ORDER BY release_seq DESC LIMIT 1),'')<>{quote(m['digest'])} "
            'ON CONFLICT DO NOTHING;')
    after = []
    if replace_values and provenance['kind'] == 'observations':
        mutable = ('value', 'low', 'high', 'suppressed', 'county_fips', 'marks')
        fields = ','.join(KEY + mutable)
        write = f'INSERT INTO observations({fields}) SELECT {fields} FROM {incoming}'
        if staging:
            # Compare against the indexed scratch rows while the old measure set is intact.
            before.append(f'DELETE FROM observations AS o WHERE measure_id IN (SELECT id FROM measures WHERE dataset_id={dataset}) '
                          f'AND NOT EXISTS (SELECT 1 FROM {incoming} n WHERE {same});')
            updates = ','.join(f'{k}=excluded.{k}' for k in mutable)
            changed = ' OR '.join(f'observations.{k} IS NOT excluded.{k}' for k in mutable)
            after = [f"INSERT INTO datasets(id) SELECT NULL WHERE EXISTS (SELECT 1 FROM {incoming} n LEFT JOIN measures m "
                     f"ON m.id=n.measure_id WHERE m.dataset_id IS NOT {dataset});",
                     f"{write} WHERE 1 ON CONFLICT({','.join(KEY)}) DO UPDATE SET {updates} WHERE {changed};"]
        else:
            after = [write + ';', 'DELETE FROM observations_incoming;']
    return before, after


def withdraw_sql(dataset_id, today, note):
    """Statements that withdraw a dataset from the Commons and keep what it published.

    Its current values move to commons_value_versions under its release, the release is marked
    withdrawn with the reason, and the dataset's rows leave every public surface. Run with
    `python3 -B ops/commons_provenance.py withdraw ID "reason" > withdraw.sql`, review, then apply
    to the data database like any staged load.
    """
    if not note.strip():
        raise ValueError('A withdrawal needs its reason.')
    dataset = quote(dataset_id)
    measures = f'(SELECT id FROM measures WHERE dataset_id={dataset})'
    release = f"(SELECT id FROM commons_releases WHERE dataset_id={dataset} AND status='current')"
    return '\n'.join([
        'INSERT OR IGNORE INTO commons_value_versions(measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent,marks) '
        'SELECT o.measure_id,o.geo_id,o.period,o.sex,o.race,o.age,o.other,r.seq,r.id,o.value,o.low,o.high,o.suppressed,0,o.marks '
        f"FROM observations o JOIN commons_releases r ON r.dataset_id={dataset} AND r.status='current' WHERE o.measure_id IN {measures};",
        f"UPDATE commons_releases SET status='withdrawn',superseded_on={quote(today)},note={quote(note.strip())} WHERE id={release};",
        f'DELETE FROM observations WHERE measure_id IN {measures};',
        f'DELETE FROM measures WHERE dataset_id={dataset};',
        f'DELETE FROM places WHERE dataset_id={dataset};',
        f'DELETE FROM datasets WHERE id={dataset};',
    ]) + '\n'


if __name__ == '__main__':
    import sys
    from datetime import date
    if len(sys.argv) != 4 or sys.argv[1] != 'withdraw':
        sys.exit('usage: commons_provenance.py withdraw DATASET_ID "reason"')
    sys.stdout.write(withdraw_sql(sys.argv[2], date.today().isoformat(), sys.argv[3]))
