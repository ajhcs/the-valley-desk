#!/usr/bin/env python3
"""Project the reviewed hospital-evidence ledger into an offline Commons source wave."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urldefrag

ROOT = Path(__file__).resolve().parents[4]
ROSTER = ROOT / 'scripts/regional-data/hospital-coverage/roster/sites.jsonl'
sys.path.insert(0, str(ROOT / 'ops'))

import commons_wave_data as wave  # noqa: E402
import commons_wave_refresh as refresh  # noqa: E402
from regional_commons import COUNTIES  # noqa: E402

TRACK = 'hospital-evidence'
RECORD_TYPES = {
    'capacity': 'hospital-capacity-evidence',
    'finance': 'hospital-finance-evidence',
    'quality': 'hospital-quality-evidence',
    'prices': 'hospital-price-evidence',
}
SCOPES = {'site', 'provider', 'organization'}
FACT_FIELDS = {
    'site_id', 'domain', 'publisher', 'source_url', 'source_locator', 'scope', 'period_start',
    'period_end', 'measure', 'value', 'unit', 'notes', 'sha256',
}
OPTIONAL_FACT_FIELDS = {'source_id', 'details', 'decision', 'decision_reason'}
OPTIONAL_SOURCE_FIELDS = {'evidence_urls', 'interval_days', 'probes', 'reuse_basis'}
REVIEW_DECISIONS = {'approved', 'hold', 'excluded'}
SHA256 = re.compile(r'[0-9a-f]{64}\Z')
MAX_SAFE_INT = 2 ** 53 - 1
MAX_INPUT_BYTES = 2 * wave.MAX_BYTES


def dump(value, *, pretty=False):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True,
                      indent=2 if pretty else None, separators=None if pretty else (',', ':'))


def digest(value):
    return hashlib.sha256(dump(value).encode()).hexdigest()


def no_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate JSON key {key!r}')
        result[key] = value
    return result


def parse(text):
    return json.loads(text, object_pairs_hook=no_duplicate_keys)


def read_bytes(path, limit=MAX_INPUT_BYTES):
    with path.open('rb') as stream:
        body = stream.read(limit + 1)
    if len(body) > limit:
        raise ValueError(f'{path.name}: exceeds input size limit')
    return body


def read_lines(body, label):
    if not body:
        return
    for index, line in enumerate(body.decode('utf-8').removesuffix('\n').split('\n'), start=1):
        try:
            value = parse(line)
            if not isinstance(value, dict):
                raise ValueError('expected a JSON object')
        except ValueError as error:
            raise ValueError(f'{label}:{index}: {error}') from None
        yield index, value


def output_source_id(value):
    if not isinstance(value, str) or not wave.SLUG.fullmatch(value):
        raise ValueError('invalid source ID')
    identifier = value if value.startswith(TRACK + '-') else f'{TRACK}-{value}'
    if not refresh.SOURCE_ID.fullmatch(identifier):
        raise ValueError('source ID is too long')
    return identifier


def source_catalog(entries):
    if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
        raise ValueError('sources must be a list of 1–100 reviewed sources')
    sources = {}
    for entry in entries:
        if (not isinstance(entry, dict) or not set(wave.SOURCE_FIELDS) <= entry.keys()
                or entry.keys() - set(wave.SOURCE_FIELDS) - OPTIONAL_SOURCE_FIELDS):
            raise ValueError('invalid reviewed source fields')
        identifier = output_source_id(entry['source_id'])
        if identifier in sources:
            raise ValueError(f'{identifier}: duplicate source')
        if not all(wave.valid_text(entry[key]) for key in ('publisher', 'title')):
            raise ValueError(f'{identifier}: invalid publisher or title')
        if not wave.valid_text(entry['attribution'], 1000):
            raise ValueError(f'{identifier}: reviewed attribution required')
        if 'reuse_basis' in entry and not wave.valid_text(entry['reuse_basis'], 1500):
            raise ValueError(f'{identifier}: invalid reviewed reuse basis')
        if not all(wave.valid_url(entry[key]) for key in ('url', 'reuse_evidence_url')):
            raise ValueError(f'{identifier}: reviewed source and reuse URLs required')
        evidence_urls = entry.get('evidence_urls', [])
        if (not isinstance(evidence_urls, list)
                or not all(wave.valid_url(url) for url in evidence_urls)
                or len(set(evidence_urls)) != len(evidence_urls)):
            raise ValueError(f'{identifier}: invalid or duplicate evidence URLs')
        # Keep the monitor at the publisher's reviewed entry point with manual admission.
        policy = {'source_id': identifier, 'mode': 'review', 'interval_days': entry.get('interval_days', 90),
                  'probes': entry.get('probes', [entry['url']])}
        try:
            refresh._validate_policy(policy, Path(TRACK))
        except ValueError as error:
            raise ValueError(f'{identifier}: {error}') from None
        sources[identifier] = {**entry, 'source_id': identifier, 'evidence_urls': evidence_urls,
                               'interval_days': policy['interval_days'], 'probes': policy['probes']}
    return sources


def facts_from_ledger(body):
    accepted = []
    counts = Counter()
    for index, row in read_lines(body, 'approved ledger'):
        if index > wave.MAX_RECORDS:
            raise ValueError('approved ledger exceeds row limit')
        decision = row.get('decision', 'approved')
        if not isinstance(decision, str) or decision not in REVIEW_DECISIONS:
            raise ValueError(f'approved ledger:{index}: unknown review decision')
        counts[decision] += 1
        if decision == 'approved':
            accepted.append((index, row))
        elif not wave.valid_text(row.get('decision_reason'), 1500):
            raise ValueError(f'approved ledger:{index}: held or excluded row needs a reason')
    return accepted, dict(sorted(counts.items()))


def roster_counties(body):
    locations = {}
    for index, item in read_lines(body, 'hospital roster'):
        identifier = item.get('site_id')
        county = item.get('county_fips')
        if (not wave.valid_text(identifier) or identifier in locations
                or not isinstance(county, str) or county not in COUNTIES):
            raise ValueError(f'hospital roster:{index}: invalid site or county')
        locations[identifier] = county
    return locations


def project_fact(fact, locations, by_url):
    if not isinstance(fact, dict) or not FACT_FIELDS <= fact.keys() or fact.keys() - FACT_FIELDS - OPTIONAL_FACT_FIELDS:
        raise ValueError('invalid approved fact fields')
    if fact.get('decision', 'approved') != 'approved':
        raise ValueError('only approved facts belong in the frozen input')
    if ('decision_reason' in fact and not wave.valid_text(fact['decision_reason'], 1500)):
        raise ValueError('invalid review reason')
    if (not wave.valid_text(fact['site_id']) or fact['site_id'] not in locations):
        raise ValueError('unknown hospital site')
    if not isinstance(fact['domain'], str) or fact['domain'] not in RECORD_TYPES:
        raise ValueError('invalid evidence domain')
    if not isinstance(fact['scope'], str) or fact['scope'] not in SCOPES:
        raise ValueError('invalid reporting scope')
    for key, limit in (('publisher', 300), ('source_locator', 1500), ('measure', 300), ('unit', 150), ('notes', 2000)):
        if not wave.valid_text(fact[key], limit):
            raise ValueError(f'invalid {key}')
    if not wave.valid_url(fact['source_url']):
        raise ValueError('invalid artifact URL')
    if not isinstance(fact['sha256'], str) or not SHA256.fullmatch(fact['sha256']):
        raise ValueError('expected the publisher artifact SHA-256')
    # The wave JSON boundary preserves safe numeric values without coercion.
    value = fact['value']
    if (type(value) not in (int, float) or not -MAX_SAFE_INT <= value <= MAX_SAFE_INT):
        raise ValueError('expected a finite, safely representable numeric value')
    start, end = fact['period_start'], fact['period_end']
    if (not wave.valid_period(start) or not wave.valid_period(end)
            or (start and end and not end.startswith(start) and start > end)):
        raise ValueError('invalid or reversed reporting period')
    if 'details' in fact and not isinstance(fact['details'], dict):
        raise ValueError('details must be an object')
    candidates = by_url.get((fact['publisher'], urldefrag(fact['source_url']).url), set())
    if 'source_id' in fact:
        candidates = candidates & {output_source_id(fact['source_id'])}
    if len(candidates) != 1:
        raise ValueError('expected one reviewed source for the exact publisher and artifact URL')
    source_id = next(iter(candidates))
    # A provider or organization fact keeps one publisher-side identity across reviewed site links.
    source_record_id = digest([source_id, fact['domain'], fact['source_url'], fact['source_locator'],
                               fact['scope'], start, end, fact['measure'], fact['unit']])
    site_id, domain, scope = fact['site_id'], fact['domain'], fact['scope']
    identifier = digest([source_record_id, site_id])
    payload = {
        'measure': fact['measure'], 'value': value, 'unit': fact['unit'], 'reporting_scope': scope,
        'notes': fact['notes'], 'evidence_sha256': fact['sha256'],
    }
    if 'details' in fact:
        payload['details'] = fact['details']
    record = {
        'id': f'{TRACK}:{domain}:{identifier}', 'source_id': source_id, 'subject_id': site_id,
        'subject_type': 'hospital-site', 'record_type': RECORD_TYPES[domain],
        'period_start': start, 'period_end': end, 'county_fips': locations[site_id] if scope == 'site' else None,
        'status': 'reported', 'source_record_id': source_record_id, 'source_url': fact['source_url'],
        'source_locator': fact['source_locator'], 'fields': payload,
    }
    frozen = {key: fact[key] for key in FACT_FIELDS | {'details'} if key in fact}
    return record, {**frozen, 'source_id': source_id}


def prepare(indexed_facts, source_entries, roster):
    locations = roster_counties(roster)
    sources = source_catalog(source_entries)
    by_url = {}
    for identifier, source in sources.items():
        for url in {source['url'], *source['evidence_urls']}:
            by_url.setdefault((source['publisher'], urldefrag(url).url), set()).add(identifier)

    records, facts, seen, published_values = [], [], set(), {}
    for index, fact in indexed_facts:
        try:
            record, frozen = project_fact(fact, locations, by_url)
            if record['id'] in seen:
                raise ValueError('duplicate reviewed fact for the same site')
            identity = record['source_record_id']
            field = record['fields']
            observed = (field['value'], field['evidence_sha256'])
            if identity in published_values:
                if field['reporting_scope'] == 'site':
                    raise ValueError('site-scoped fact has more than one reviewed site')
                if published_values[identity] != observed:
                    raise ValueError('different values or artifact digests for one published fact')
        except ValueError as error:
            raise ValueError(f'approved fact:{index}: {error}') from None
        published_values[identity] = observed
        seen.add(record['id'])
        records.append(record)
        facts.append(frozen)
    if not records:
        raise ValueError('no approved facts')
    order = sorted(range(len(records)), key=lambda index: records[index]['id'])
    records = [records[index] for index in order]
    facts = [facts[index] for index in order]
    used = sorted({record['source_id'] for record in records})
    return records, facts, [sources[identifier] for identifier in used]


def write_wave(out, records, facts, sources, roster_sha256, ledger_sha256, decisions):
    if out.name != TRACK or out.exists() or out.is_symlink():
        raise ValueError(f'output must be a new directory named {TRACK}')
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='hospital-evidence-', dir=out.parent) as folder:
        staged = Path(folder) / TRACK
        staged.mkdir()
        for filename, value in (
            ('inputs.json', {'version': 1, 'roster_sha256': roster_sha256, 'approved_ledger_sha256': ledger_sha256,
                             'decisions': decisions, 'sources': sources, 'facts': facts}),
            ('sources.json', [{key: row[key] for key in wave.SOURCE_FIELDS} for row in sources]),
            ('refresh.json', [{'source_id': row['source_id'], 'mode': 'review', 'interval_days': row['interval_days'],
                               'probes': row['probes']} for row in sources]),
        ):
            (staged / filename).write_text(dump(value, pretty=True) + '\n', encoding='utf-8')
        with (staged / 'records.jsonl').open('w', encoding='utf-8') as stream:
            for record in records:
                stream.write(dump(record) + '\n')
        if (staged / 'inputs.json').stat().st_size > MAX_INPUT_BYTES:
            raise ValueError('frozen inputs exceed size limit')
        catalog = wave.source_catalog(staged)
        wave.wave_records(staged, catalog)
        policies, errors = refresh.load_policies(staged.parent)
        if errors or policies.keys() != catalog.keys():
            raise ValueError(f'invalid hospital-evidence refresh policy: {errors}')
        staged.rename(out)


def project(approved, source_path, frozen, out, *, roster=ROSTER):
    roster_body = read_bytes(roster)
    roster_hash = hashlib.sha256(roster_body).hexdigest()
    if approved is not None:
        ledger = read_bytes(approved, wave.MAX_BYTES)
        ledger_hash = hashlib.sha256(ledger).hexdigest()
        facts, decisions = facts_from_ledger(ledger)
        sources = parse(read_bytes(source_path))
    else:
        inputs = parse(read_bytes(frozen))
        if (not isinstance(inputs, dict) or inputs.get('version') != 1
                or set(inputs) != {'version', 'roster_sha256', 'approved_ledger_sha256', 'decisions', 'sources', 'facts'}
                or inputs['roster_sha256'] != roster_hash or not isinstance(inputs['facts'], list)
                or len(inputs['facts']) > wave.MAX_RECORDS):
            raise ValueError('invalid frozen inputs or hospital roster changed')
        ledger_hash = inputs['approved_ledger_sha256']
        decisions = inputs['decisions']
        if (not isinstance(ledger_hash, str) or not SHA256.fullmatch(ledger_hash)
                or not isinstance(decisions, dict) or decisions.keys() - REVIEW_DECISIONS
                or not all(type(count) is int and count > 0 for count in decisions.values())
                or decisions.get('approved') != len(inputs['facts'])):
            raise ValueError('invalid frozen review receipt')
        facts, sources = enumerate(inputs['facts'], start=1), inputs['sources']
    records, facts, sources = prepare(facts, sources, roster_body)
    write_wave(out, records, facts, sources, roster_hash, ledger_hash, decisions)
    return len(records)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--approved', type=Path, help='Final reviewed approval ledger in JSONL format')
    mode.add_argument('--inputs', type=Path, help='Frozen inputs.json from a reviewed wave build')
    parser.add_argument('--sources', type=Path, help='Reviewed source catalog for --approved')
    parser.add_argument('--out', required=True, type=Path, help='New output directory named hospital-evidence')
    args = parser.parse_args(argv)
    if bool(args.approved) != bool(args.sources):
        parser.error('--sources is required with --approved and can only be used with --approved')
    try:
        count = project(args.approved, args.sources, args.inputs, args.out)
    except (ValueError, OSError) as error:
        parser.exit(1, f'{error}\n')
    print(f'Prepared {count} reviewed hospital evidence records in {args.out}')


if __name__ == '__main__':
    main()
