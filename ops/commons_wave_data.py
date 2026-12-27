"""Stage reviewed source records for the regional Data Commons."""

import argparse
from collections import defaultdict
from datetime import date
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit

from daily_d1 import quote
from commons_bulk import COMMAND_BYTES, Staging

ROOT = Path(__file__).resolve().parents[1]
WAVES = ROOT / 'scripts/regional-data/waves'
CMS_HAI = 'cms-hospital-hai-2026-11'
SOURCE_FIELDS = ['source_id', 'publisher', 'title', 'url', 'reuse_evidence_url', 'attribution']
RECORD_FIELDS = [
    'id', 'source_id', 'subject_id', 'subject_type', 'record_type',
    'period_start', 'period_end', 'county_fips', 'status', 'source_record_id',
    'source_url', 'source_locator', 'fields',
]
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*\Z')
PERIOD = re.compile(r'\d{4}(?:-\d{2}(?:-\d{2})?)?\Z')
MAX_RECORDS = 20_000
MAX_BYTES = 12_000_000
MAX_FIELDS_BYTES = 12_000
MAX_INSERT_BYTES = 85_000
CONTROL_CHARACTERS = re.compile(r'[\x00-\x1f\x7f]')


def valid_text(value, limit=300):
    return isinstance(value, str) and 0 < len(value.strip()) <= limit and not CONTROL_CHARACTERS.search(value)


def valid_url(value):
    if not valid_text(value, 2048):
        return False
    parsed = urlsplit(value)
    return parsed.scheme == 'https' and parsed.hostname is not None and parsed.netloc == parsed.hostname


def valid_period(value):
    if value is None:
        return True
    if not isinstance(value, str) or not PERIOD.fullmatch(value):
        return False
    parts = value.split('-')
    try:
        date.fromisoformat('-'.join(parts + ['01'] * (3 - len(parts))))
    except ValueError:
        return False
    return True


def source_catalog(folder):
    entries = json.loads((folder / 'sources.json').read_text(encoding='utf-8'))
    if not isinstance(entries, list) or len(entries) > 100 or not SLUG.fullmatch(folder.name):
        raise ValueError(f'{folder.name}: invalid source catalog')
    sources = {}
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) - set(SOURCE_FIELDS):
            raise ValueError(f'{folder.name}: invalid source fields')
        identifier = entry.get('source_id')
        if not isinstance(identifier, str) or not SLUG.fullmatch(identifier) or identifier in sources:
            raise ValueError(f'{folder.name}: duplicate or invalid source id')
        if not all(valid_text(entry.get(field)) for field in ('publisher', 'title')):
            raise ValueError(f'{identifier}: invalid source title or publisher')
        if not all(valid_url(entry.get(field)) for field in ('url', 'reuse_evidence_url')):
            raise ValueError(f'{identifier}: source or reuse evidence URL is missing')
        if entry.get('attribution') is not None and not valid_text(entry['attribution'], 1000):
            raise ValueError(f'{identifier}: invalid attribution')
        sources[identifier] = entry
    return sources


def record_lines(files):
    for path in files:
        if path.stat().st_size > MAX_BYTES:
            raise ValueError(f'{path}: record input exceeds file limit')
        with path.open(encoding='utf-8') as stream:
            for number, line in enumerate(stream, start=1):
                yield f'{path.name} row {number}', line


def group_records(path, track, sources, *, partitions=()):
    grouped = defaultdict(list)
    seen = set()
    for number, (location, line) in enumerate(record_lines((path, *partitions)), start=1):
        if number > MAX_RECORDS:
            raise ValueError(f'{track}: too many records')
        row = json.loads(line)
        label = f'{track} {location}'
        if not isinstance(row, dict) or set(row) != set(RECORD_FIELDS):
            raise ValueError(f'{label}: invalid record fields')
        identity_fields = ('id', 'source_id', 'subject_id', 'subject_type', 'record_type', 'source_record_id')
        if not all(valid_text(row[field]) for field in identity_fields):
            raise ValueError(f'{label}: missing or invalid identifier')
        identifier, source = row['id'], row['source_id']
        if (identifier in seen or not identifier.startswith(track + ':') or source not in sources
                or not identifier.isascii() or ' ' in identifier):
            raise ValueError(f'{label}: duplicate id, wrong track, or unapproved source')
        seen.add(identifier)
        if not valid_url(row['source_url']) or not valid_text(row['source_locator'], 1500):
            raise ValueError(f'{label}: invalid source reference')
        county = row['county_fips']
        if county is not None and (not isinstance(county, str) or not re.fullmatch(r'\d{5}', county)):
            raise ValueError(f'{label}: invalid county FIPS')
        start, end = row['period_start'], row['period_end']
        if not valid_period(start) or not valid_period(end) or (start and end and not end.startswith(start) and start > end):
            raise ValueError(f'{label}: invalid period')
        if row['status'] not in ('reported', 'suppressed', 'unavailable') or not isinstance(row['fields'], dict):
            raise ValueError(f'{label}: invalid observation status or payload')
        fields = json.dumps(row['fields'], ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(',', ':'))
        if len(fields.encode()) > MAX_FIELDS_BYTES:
            raise ValueError(f'{label}: field payload exceeds row limit')
        grouped[source].append(row)
    if set(sources) != set(grouped):
        raise ValueError(f'{track}: sources and projected row groups differ')
    return grouped


def wave_partitions(folder, sources):
    partitions = sorted(folder.glob('records-*.jsonl'))
    if any(path.name.removeprefix('records-').removesuffix('.jsonl') not in sources for path in partitions):
        raise ValueError(f'{folder.name}: unapproved record partition')
    return partitions


def wave_records(folder, sources):
    return group_records(folder / 'records.jsonl', folder.name, sources, partitions=wave_partitions(folder, sources))


def snapshot_files(folder, source_id):
    """A source can live in the shared file, a separate partition, or both."""
    sources = source_catalog(folder)
    if source_id not in sources:
        raise ValueError(f'{folder.name}: unapproved snapshot source')
    paths = [folder / 'records.jsonl', *wave_partitions(folder, sources)]
    selected = [path for path in paths
                if any(json.loads(line)['source_id'] == source_id for _, line in record_lines([path]))]
    if not selected:
        raise ValueError(f'{folder.name}: no records for snapshot source {source_id}')
    return selected


def cms_hai_rows(waves=WAVES):
    """Project the reviewed CMS component rows to the usual Commons measure input."""
    folder = waves / 'health-measures'
    groups = wave_records(folder, source_catalog(folder))
    for record in groups[CMS_HAI]:
        fields = record['fields']
        values = fields['components']
        for key in ('sir', 'observed_cases', 'predicted_cases', 'exposure'):
            value = values[key]
            yield {
                'facility_id': fields['facility_id'], 'facility_name': fields['facility_name_as_reported'],
                'county_fips': record['county_fips'], 'period_start': record['period_start'],
                'period_end': record['period_end'], 'measure_code': value['measure_id'],
                'measure_label': value['measure_label'], 'unit': value['unit'], 'value': value['value'],
                'status': value['status'], 'footnotes': ', '.join(value['footnotes']),
                'confidence_lower': values['confidence_lower']['value'] if key == 'sir' else None,
                'confidence_upper': values['confidence_upper']['value'] if key == 'sir' else None,
            }


def count_note(count):
    """How many patients, discharges or surveys a figure rests on, in Medicare's own terms."""
    if not count or not isinstance(count.get('value'), (int, float)):
        return ''
    return f"{count['value']:,} {count['meaning'].split(' (CMS:')[0]}"


def cms_quality_rows(source_id, waves=WAVES):
    """Expose the reviewed facility scores and their CMS footnotes as observations."""
    folder = waves / 'hospital-quality'
    groups = wave_records(folder, source_catalog(folder))
    for record in groups[source_id]:
        fields = record['fields']
        yield {
            'facility_id': fields['facility_id'], 'facility_name': fields['facility_name_as_reported'],
            'county_fips': record['county_fips'], 'period_start': record['period_start'],
            'period_end': record['period_end'], 'measure_code': fields['measure_id'],
            'source_field': (fields['source_column'] if record['record_type'] == 'hospital-overall-stars'
                             else fields['measure_id']),
            'measure_label': fields['measure_label'], 'unit': fields['unit'],
            'value': fields['value'], 'status': record['status'],
            'footnotes': ', '.join(fields.get('footnotes', [])),
            'count_note': count_note(fields.get('count')),
        }


def revision(source, rows):
    digest = hashlib.sha256()
    for entry in [source, *rows]:
        digest.update(json.dumps(entry, ensure_ascii=False, sort_keys=True, allow_nan=False).encode())
        digest.update(b'\n')
    return digest.hexdigest()


def sql_value(value):
    return 'NULL' if value is None else str(value) if isinstance(value, int) else quote(value)


def sql_values(values):
    return '(' + ','.join(map(sql_value, values)) + ')'


def source_statements(track, source, today, digest, count):
    identifier = source['source_id']
    values = [track, *(source.get(field) for field in SOURCE_FIELDS), today, digest, count]
    source_columns = ['track', *SOURCE_FIELDS, 'loaded', 'revision', 'row_count']
    mutable = source_columns[2:]
    return [
        'INSERT INTO commons_sources (' + ','.join(source_columns) + ') VALUES ' + sql_values(values)
        + ' ON CONFLICT(track,source_id) DO UPDATE SET ' + ','.join(f'{f}=excluded.{f}' for f in mutable) + ';',
        f'DELETE FROM commons_records WHERE track={quote(track)} AND source_id={quote(identifier)};',
    ]


def stage_source(out, track, source, rows, today):
    identifier = source['source_id']
    rows = sorted(rows, key=lambda row: row['id'])
    digest = revision(source, rows)
    statements = source_statements(track, source, today, digest, len(rows))
    columns = ['track', *RECORD_FIELDS]
    insert = 'INSERT INTO commons_records (' + ','.join(columns) + ') VALUES '
    batch, size = [], len(insert) + 1
    for row in rows:
        fields = json.dumps(row['fields'], ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        values = sql_values([track, *(row[field] for field in RECORD_FIELDS[:-1]), fields])
        width = len(values.encode()) + 2
        if size + width > MAX_INSERT_BYTES or len(batch) == 50:
            statements.append(insert + ',\n'.join(batch) + ';')
            batch, size = [], len(insert) + 1
        batch.append(values)
        size += width
    if batch:
        statements.append(insert + ',\n'.join(batch) + ';')
    path = out / f'{track}--{identifier}.sql'
    path.write_text('\n'.join(statements) + '\n', encoding='utf-8')
    return path, digest


def stage(out, today, selected=(), *, waves=WAVES, d1=None):
    out.mkdir(parents=True, exist_ok=True)
    prepared = []
    for folder in sorted(waves.iterdir()):
        if not folder.is_dir() or not (folder / 'sources.json').is_file():
            continue
        sources = source_catalog(folder)
        grouped = wave_records(folder, sources)
        for identifier, source in sources.items():
            key = f'{folder.name}:{identifier}'
            if selected and key not in selected:
                continue
            rows = grouped[identifier]
            path, digest = stage_source(out, folder.name, source, rows, today)
            prepared.append((key, path, digest, len(rows)))
    keys = {key for key, *_ in prepared}
    if not keys or set(selected) - keys:
        raise ValueError(f'No reviewed source found for: {sorted(set(selected) - keys)}')
    current = {f"{r['track']}:{r['source_id']}": r['revision'] for r in d1.rows(
        'SELECT track,source_id,revision FROM commons_sources', 'reviewed Commons sources'
    )} if d1 is not None else {}
    result = {}
    for key, path, digest, count in prepared:
        status = 'staged'
        if d1 is not None:
            if current.get(key) == digest:
                status = 'current'
            else:
                d1.execute('--file', path, f'load {key}')
                status = 'loaded'
        result[key] = {'status': status, 'records': count, 'revision': digest, 'sql': path.name}
    if d1 is not None:
        from source_ledger import retire_staging
        verified = {f"{r['track']}:{r['source_id']}": r for r in d1.rows(
            'SELECT track,source_id,revision,row_count FROM commons_sources WHERE active=1',
            'verify reviewed Commons releases')}
        for key, path, digest, count in prepared:
            row = verified.get(key)
            if row and row['revision'] == digest and row['row_count'] == count:
                result[key]['sha256'] = retire_staging(out, [path], row)
                result[key].pop('sql')
            else:
                result[key]['verification'] = 'held'
    (out / 'records-receipt.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    return result


def field_paths(value, path=()):
    if isinstance(value, dict):
        return {path + (key,) for key in value} | {
            member for key, item in value.items() for member in field_paths(item, path + (key,))
        }
    if isinstance(value, list):
        return {member for item in value for member in field_paths(item, path + (None,))}
    return set()


def publish_collection(d1, track, source, rows, today, current, path, digest):
    """Publish a scheduled collection only if its reviewed base is still active."""
    identifier = source['source_id']
    key = f'track={quote(track)} AND source_id={quote(identifier)}'
    expected = quote(current[0]['revision']) if current else 'NULL'
    guard = (f'INSERT INTO commons_sources(track) SELECT NULL WHERE '
             f'(SELECT revision FROM commons_sources WHERE {key}) IS NOT {expected} '
             f'OR EXISTS (SELECT 1 FROM commons_sources WHERE {key} AND active=0);\n')
    sql = guard + path.read_text(encoding='utf-8')
    if len(sql.encode()) <= COMMAND_BYTES:
        d1.execute('--command', sql, f'update {track}:{identifier}')
        return
    from regional_commons import insert
    staging = Staging(insert)
    columns = ['track', *RECORD_FIELDS]
    records = [{**row, 'track': track,
                'fields': json.dumps(row['fields'], ensure_ascii=False, sort_keys=True, separators=(',', ':'))}
               for row in sorted(rows, key=lambda row: row['id'])]
    name = staging.stage('commons_records', columns, records)
    fields = ','.join(columns)
    statements = source_statements(track, source, today, digest, len(rows))
    statements.append(f'INSERT INTO commons_records({fields}) SELECT {fields} FROM {name};')
    staging.execute(d1, f'{track}:{identifier}', staging.commands(guard + '\n'.join(statements)), folder=path.parent)


def collect(out, today, policy, folder, *, d1=None):
    """Run a checked-in collector. Scope and field names stay inside the reviewed projection."""
    source_id = policy['source_id']
    catalog = source_catalog(folder)
    source = catalog[source_id]
    reviewed = wave_records(folder, catalog)[source_id]
    current = d1.rows(
        'SELECT revision,active FROM commons_sources '
        f'WHERE track={quote(folder.name)} AND source_id={quote(source_id)}',
        'reviewed Commons source baseline',
    ) if d1 is not None else []
    if current and current[0]['active'] == 0:
        return {'status': 'held'}
    script = (folder / policy['collector']).resolve()
    if script.parent != folder.resolve() or script.suffix != '.py' or not script.is_file():
        raise ValueError('Unreviewed collector path')
    out.mkdir(parents=True, exist_ok=True)
    buffer = out / f'{folder.name}--{source_id}.candidate.jsonl'
    with buffer.open('wb') as stream:
        status = subprocess.run(
            [sys.executable, '-B', str(script)], cwd=folder, stdout=stream,
            stderr=subprocess.DEVNULL, timeout=100, check=False,
            env={'PATH': os.defpath, 'PYTHONUTF8': '1', 'TMPDIR': str(out)},
        )
    if status.returncode:
        raise ValueError(f'{source_id}: collector exited {status.returncode}')
    rows = group_records(buffer, folder.name, {source_id: source})[source_id]
    identity = ('id', 'subject_id', 'subject_type', 'record_type', 'county_fips', 'period_start', 'period_end')
    reviewed_ids = {tuple(r[field] for field in identity) for r in reviewed}
    candidate_ids = {tuple(r[field] for field in identity) for r in rows}
    fields = set().union(*(field_paths(r['fields']) for r in reviewed))
    if candidate_ids != reviewed_ids or any(not field_paths(r['fields']) <= fields for r in rows):
        raise ValueError(f'{source_id}: collector changed the reviewed record scope or fields')
    path, digest = stage_source(out, folder.name, source, rows, today)
    if d1 is None:
        result = 'staged'
    elif current and current[0]['revision'] == digest:
        result = 'unchanged'
    else:
        try:
            publish_collection(d1, folder.name, source, rows, today, current, path, digest)
            result = 'loaded'
        except (OSError, RuntimeError, subprocess.TimeoutExpired, ValueError):
            # A response can be lost after commit. Trust only the exact active readback below.
            result = 'uncertain'
    receipt = {'status': result, 'records': len(rows), 'revision': digest}
    if d1 is not None:
        from source_ledger import retire_staging
        verified = d1.rows(
            'SELECT revision,row_count,active FROM commons_sources '
            f'WHERE track={quote(folder.name)} AND source_id={quote(source_id)}',
            'verify reviewed Commons source')
        if verified != [{'revision': digest, 'row_count': len(rows), 'active': 1}]:
            raise ValueError('Commons source readback mismatch')
        if result == 'uncertain':
            receipt.update(status='loaded', reconciled=True)
        receipt['sha256'] = retire_staging(out, [buffer, path], verified[0])
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('sources', nargs='*', help='Track-qualified source IDs to stage or load')
    parser.add_argument('--load', action='store_true', help='Load the reviewed snapshots into the Commons D1')
    args = parser.parse_args()
    d1 = None
    if args.load:
        from daily_d1 import D1
        d1 = D1(ROOT, 'VALLEY_DATA_DB', 'valley-desk-data')
    print(json.dumps(stage(args.out, date.today().isoformat(), args.sources, d1=d1), indent=2))
    if d1 is not None:
        import stored_answers
        print('stored answers', json.dumps(stored_answers.after_load(d1)), file=sys.stderr)


if __name__ == '__main__':
    main()
