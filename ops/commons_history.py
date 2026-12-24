"""Stage reviewed institutional history events for the Data Commons.

Reads one JSON record per line (the reviewed-event format written by the history review), checks
every record against that format, and writes one SQL file that replaces the history tables of
migrations-data/0008_institutional_history.sql in a single D1 import. Only records whose decision
is "publish" are written; held and rejected records are counted and never staged. The private input file
carries only publishable content, the decision and the review date: the register identifier, the reasoning
behind each decision and the reviewer's name and method are kept privately outside the repository, and
the loader refuses them as unknown fields. No record's text may name a private register identifier or
describe the private review.

Dates are kept apart: each stage's own dates are when it happened (a point known within its bounds, or
an interval it was ongoing for); `planned` holds an intended effective date announced in advance; and
`knowable_from` is when evidence that the stage happened became public. A source published before a
stage could have happened can only support a plan, so it is cited under `planned`, never as evidence
that the stage happened.

    python3 -B ops/commons_history.py RUN_DIR/history.sql --input PATH

Supply a private input explicitly. A missing or empty file cannot replace a release.
"""
import argparse
import calendar
import hashlib
import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path

from commons_wave_data import valid_url
from daily_d1 import quote
from regional_commons import COUNTIES

ROOT = Path(__file__).resolve().parents[1]
MATRIX = ROOT / 'scripts/regional-data/hospital-coverage/matrix.json'
PUBLISHERS = ROOT / 'scripts/regional-data/history/publishers.json'

CATEGORIES = {'closure', 'emergency', 'maternity', 'inpatient', 'ownership', 'network', 'capacity', 'name',
              'finance-components', 'other'}
DECISIONS = {'publish', 'hold', 'reject'}
SITE_ROLES = {'affected', 'receiving', 'predecessor', 'successor', 'context'}
ORG_ROLES = {'owner', 'operator', 'acquirer', 'seller', 'payer', 'regulator'}
STAGES = {'announcement', 'service_change', 'last_patient', 'provider_termination', 'property_sale',
          'contract_succession', 'reinstatement', 'name_change', 'other'}
SERVICES = {'emergency', 'inpatient', 'maternity', 'outpatient', 'all', 'other'}
PRECISIONS = {'day': 3, 'month': 2, 'year': 1}
STATUSES = {'confirmed', 'reported', 'disputed'}
DATE_KINDS = {'point', 'interval'}
ACCESS = {'open', 'link-only'}
RESEARCH = {'site_relationship', 'finding'}

KEYS = {'event_id', 'category', 'change', 'summary', 'county_fips', 'decision',
        'sites', 'organizations', 'stages', 'competing_evidence', 'sources', 'related_research', 'reviewed'}
SITE_KEYS = {'site_id', 'name', 'role', 'roster_match'}
ORG_KEYS = {'name', 'role', 'ein', 'ccn'}
STAGE_KEYS = {'stage', 'service', 'site_id', 'date_kind', 'date_start', 'date_end', 'precision', 'knowable_from',
              'status', 'source_ids', 'note', 'evidence_reports_occurrence', 'planned'}
PLAN_KEYS = {'date_start', 'date_end', 'precision', 'knowable_from', 'source_ids', 'note'}
EVIDENCE_KEYS = {'claim', 'source_ids', 'resolution'}
SOURCE_KEYS = {'source_id', 'title', 'publisher', 'url', 'published', 'locator', 'access', 'retrieved'}
RESEARCH_KEYS = {'kind', 'ref', 'note'}
REVIEW_KEYS = {'date'}

EVENT_ID = re.compile(r'[a-z0-9][a-z0-9:._-]{0,159}')
SITE_ID = re.compile(r'[a-z]{2}:[A-Za-z0-9._-]{1,120}')
SOURCE_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9:._-]{0,119}')
PARTIAL_DATE = re.compile(r'(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?')
EIN = re.compile(r'\d{2}-?\d{7}')
CCN = re.compile(r'[0-9A-Z]{6}')
# Private register identifiers look like "history-ed-event:example-closure-2020"; none may reach public text.
REGISTER_ID = re.compile(r'\b[a-z]+(?:-[a-z]+)*-event:[a-z0-9][a-z0-9-]*')
# Public text describes sources, never the private register, the review tools or the reviewer's own reading.
PRIVATE_WORDING = re.compile(r"\b[Tt]he register\b|\b[Rr]egister(?:'s)? (?:date|flag|lists|files|shows|adds|cites)\b"
                             r"|\b[a-z_]+\.py\b|\bI (?:read|could|found|checked|fetched|did|have|was)\b"
                             r"|\b[Ss]ources? read\b|\bread visually\b|\breview tool\b|\b[Rr]eviewer\b"
                             r"|\b[Tt]he review (?:is|was)\b|\breturns (?:HTTP )?40[34]\b")
TABLES = ('history_events', 'history_event_counties', 'history_event_sites', 'history_stages', 'history_organizations',
          'history_sources', 'history_competing_evidence', 'history_research_links', 'history_meta')


class InvalidRecord(ValueError):
    pass


def fail(where, message):
    raise InvalidRecord(f'{where}: {message}')


def text(value, where, name, limit=2000, optional=False):
    if value is None and optional:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > limit or '\0' in value:
        fail(where, f'{name} must be non-empty text of at most {limit} characters')
    return value


def keys(value, allowed, where, required=None):
    if not isinstance(value, dict):
        fail(where, 'expected an object')
    extra = set(value) - allowed
    if extra:
        fail(where, f'unexpected field(s) {sorted(extra)}')
    missing = (required if required is not None else allowed) - set(value)
    if missing:
        fail(where, f'missing field(s) {sorted(missing)}')


def items(value, where, name, minimum=0):
    if not isinstance(value, list) or len(value) < minimum:
        fail(where, f'{name} must be a list' + (f' with at least {minimum} item' if minimum else ''))
    return value


def parse_date(value, where, name, optional=True):
    """A partial ISO date: YYYY, YYYY-MM or YYYY-MM-DD. Returns (low, high, parts)."""
    if value is None:
        if optional:
            return None
        fail(where, f'{name} is required')
    match = PARTIAL_DATE.fullmatch(value) if isinstance(value, str) else None
    if not match:
        fail(where, f'{name} must be YYYY, YYYY-MM or YYYY-MM-DD')
    year, month, day = match.groups()
    try:
        if day:
            point = date(int(year), int(month), int(day))
            return point.isoformat(), point.isoformat(), 3
        if month:
            last = calendar.monthrange(int(year), int(month))[1]
            return date(int(year), int(month), 1).isoformat(), date(int(year), int(month), last).isoformat(), 2
        return f'{year}-01-01', f'{year}-12-31', 1
    except ValueError:
        fail(where, f'{name} is not a calendar date')


def widen(parsed, precision):
    """Bounds of a reviewed date at the stated precision ("2025-04-30" at month precision spans April)."""
    low, high, parts = parsed
    level = PRECISIONS[precision]
    if parts < level:
        return None
    if level == 3:
        return low, high
    if level == 2:
        y, m = int(low[:4]), int(low[5:7])
        return f'{low[:7]}-01', date(y, m, calendar.monthrange(y, m)[1]).isoformat()
    return f'{low[:4]}-01-01', f'{low[:4]}-12-31'


def roster_sites(path):
    if path is None or not Path(path).exists():
        return None
    return {s['id'] for s in json.loads(Path(path).read_text(encoding='utf-8'))['sites']}


def validate(record, line, roster):
    """Check one record against the reviewed-event format; return it with derived stage bounds."""
    where = f'line {line}'
    keys(record, KEYS, where)
    event_id = record['event_id']
    if not isinstance(event_id, str) or not EVENT_ID.fullmatch(event_id):
        fail(where, 'event_id must be 1–160 lowercase letters, digits or : . _ -')
    where = f'line {line} ({event_id})'
    if record['decision'] not in DECISIONS:
        fail(where, f'decision must be one of {sorted(DECISIONS)}')
    # Validate even the records that will be withheld.
    private_text(json.dumps(record, ensure_ascii=False), where)
    if record['decision'] != 'publish':
        return None
    if record['category'] not in CATEGORIES:
        fail(where, f'category must be one of {sorted(CATEGORIES)}')
    text(record['change'], where, 'change', 300)
    if not re.fullmatch(r'[a-z][a-z0-9_]*', record['change']):
        fail(where, 'change must be a lowercase code such as acute_care_hospital_closure; pages build the title from it and the sites')
    text(record['summary'], where, 'summary', 1200)
    counties = items(record['county_fips'], where, 'county_fips', 1)
    if any(c not in COUNTIES for c in counties) or len(set(counties)) != len(counties):
        fail(where, 'county_fips must list distinct regional county FIPS codes')

    sources = items(record['sources'], where, 'sources', 1)
    source_ids = set()
    for i, source in enumerate(sources):
        at = f'{where} sources[{i}]'
        keys(source, SOURCE_KEYS, at)
        sid = source['source_id']
        if not isinstance(sid, str) or not SOURCE_ID.fullmatch(sid) or sid in source_ids:
            fail(at, 'source_id must be a distinct identifier')
        source_ids.add(sid)
        text(source['title'], at, 'title', 500)
        text(source['publisher'], at, 'publisher', 300)
        if not valid_url(source['url']):
            fail(at, 'url must be a public https URL')
        parse_date(source['published'], at, 'published')
        parse_date(source['retrieved'], at, 'retrieved')
        if not isinstance(source['locator'], str) or len(source['locator']) > 500:
            fail(at, 'locator must be text of at most 500 characters')
        if source['access'] not in ACCESS:
            fail(at, f'access must be one of {sorted(ACCESS)}')

    def cited(ids, at):
        if not isinstance(ids, list) or not ids or any(s not in source_ids for s in ids) or len(set(ids)) != len(ids):
            fail(at, 'source_ids must list distinct sources of this record')

    sites = items(record['sites'], where, 'sites', 1)
    site_ids = set()
    for i, site in enumerate(sites):
        at = f'{where} sites[{i}]'
        keys(site, SITE_KEYS, at)
        sid = site['site_id']
        if sid is not None and (not isinstance(sid, str) or not SITE_ID.fullmatch(sid)):
            fail(at, 'site_id must be a roster identifier such as pa:037201, or null')
        text(site['name'], at, 'name', 300)
        if site['role'] not in SITE_ROLES:
            fail(at, f'role must be one of {sorted(SITE_ROLES)}')
        if not isinstance(site['roster_match'], bool) or (site['roster_match'] and sid is None):
            fail(at, 'roster_match must be true only for a site with a site_id')
        if site['roster_match'] and roster is not None and sid not in roster:
            fail(at, f'{sid} is not on the hospital site roster')
        if sid is not None:
            site_ids.add(sid)
    for i, org in enumerate(items(record['organizations'], where, 'organizations')):
        at = f'{where} organizations[{i}]'
        keys(org, ORG_KEYS, at)
        text(org['name'], at, 'name', 300)
        if org['role'] not in ORG_ROLES:
            fail(at, f'role must be one of {sorted(ORG_ROLES)}')
        if org['ein'] is not None and (not isinstance(org['ein'], str) or not EIN.fullmatch(org['ein'])):
            fail(at, 'ein must be nine digits or null')
        if org['ccn'] is not None and (not isinstance(org['ccn'], str) or not CCN.fullmatch(org['ccn'])):
            fail(at, 'ccn must be a six-character CMS Certification Number or null')

    # When each source became public: (first possible day, day by which it was certainly public).
    published = {s['source_id']: parse_date(s['published'], where, 'published')[:2] if s['published'] else None for s in sources}

    def dates(item, at):
        """Bounds of item's date_start..date_end at its precision, plus the end of the start's own period."""
        if item['precision'] not in PRECISIONS:
            fail(at, f'precision must be one of {sorted(PRECISIONS)}')
        start = parse_date(item['date_start'], at, 'date_start')
        end = parse_date(item['date_end'], at, 'date_end')
        if end and not start:
            fail(at, 'date_end needs a date_start')
        if not start:
            return None, None, None
        first = widen(start, item['precision'])
        if first is None:
            fail(at, 'date_start is coarser than its precision')
        low, high = first
        if end:
            last = widen(end, item['precision'])
            if last is None or last[1] < low:
                fail(at, 'date_end must not precede date_start and must match its precision')
            high = last[1]
        return low, high, first[1]

    def earliest_public(ids, value, at, name):
        """value must be the day by which the earliest of these sources was certainly public, or null if none is dated."""
        knowable = parse_date(value, at, name)
        if knowable and knowable[2] != 3:
            fail(at, f'{name} must be a full date (YYYY-MM-DD) or null')
        expected = min((published[s][1] for s in ids if published[s]), default=None)
        if value != expected:
            fail(at, f'{name} must be the earliest publication date of its cited sources ({expected})')

    derived = []
    for i, stage in enumerate(items(record['stages'], where, 'stages', 1)):
        at = f'{where} stages[{i}]'
        keys(stage, STAGE_KEYS, at)
        if stage['stage'] not in STAGES:
            fail(at, f'stage must be one of {sorted(STAGES)}')
        if stage['service'] not in SERVICES:
            fail(at, f'service must be one of {sorted(SERVICES)}')
        if stage['site_id'] is not None and stage['site_id'] not in site_ids:
            fail(at, 'site_id must be one of the record\'s sites, or null')
        if stage['date_kind'] not in DATE_KINDS:
            fail(at, f'date_kind must be one of {sorted(DATE_KINDS)}')
        if stage['status'] not in STATUSES:
            fail(at, f'status must be one of {sorted(STATUSES)}')
        cited(stage['source_ids'], at)
        text(stage['note'], at, 'note', 1000, optional=True)
        low, high, first = dates(stage, at)
        if stage['date_kind'] == 'interval' and (stage['precision'] != 'day' or not stage['date_end'] or low == high):
            fail(at, 'an interval needs exact first and last days (day precision, date_end after date_start)')
        # A point is known only to lie within low..high, so it had certainly happened only by high. An
        # interval had begun on its first day.
        began_by = first if stage['date_kind'] == 'interval' else high
        for sid in stage['source_ids']:
            if low and published[sid] and published[sid][1] < low:
                fail(at, f'{sid} was published before the stage could have happened, so it can only support a plan: cite it under planned')
        earliest_public(stage['source_ids'], stage['knowable_from'], at, 'knowable_from')
        # Evidence first published while a point stage could still have been ahead (before its last possible
        # day) may describe a plan. It counts only with a human assertion of what the evidence reports.
        asserted = stage['evidence_reports_occurrence']
        mid_window = stage['date_kind'] == 'point' and stage['knowable_from'] and high and stage['knowable_from'] < high
        if mid_window and asserted is None:
            fail(at, f'knowable_from {stage["knowable_from"]} falls before the end of the stage\'s dates ({high}): '
                     'state in evidence_reports_occurrence what the evidence reports as already done, or cite it under planned')
        if not mid_window and asserted is not None:
            fail(at, 'evidence_reports_occurrence is only for a point stage whose evidence was published before its last possible day')
        text(asserted, at, 'evidence_reports_occurrence', 1000, optional=True)
        plan = stage['planned']
        planned = None
        if plan is not None:
            pat = f'{at} planned'
            keys(plan, PLAN_KEYS, pat)
            cited(plan['source_ids'], pat)
            text(plan['note'], pat, 'note', 1000, optional=True)
            plan_low, plan_high, _ = dates(plan, pat)
            if not plan_low:
                fail(pat, 'a plan needs the intended date_start')
            for sid in plan['source_ids']:
                if published[sid] and high and published[sid][0] > high:
                    fail(pat, f'{sid} was published after the stage had happened, so it is not a plan')
            earliest_public(plan['source_ids'], plan['knowable_from'], pat, 'knowable_from')
            planned = {'date_low': plan_low, 'date_high': plan_high}
        derived.append({'date_low': low, 'date_high': high, 'began_by': began_by, 'planned': planned})

    for i, item in enumerate(items(record['competing_evidence'], where, 'competing_evidence')):
        at = f'{where} competing_evidence[{i}]'
        keys(item, EVIDENCE_KEYS, at)
        text(item['claim'], at, 'claim', 1000)
        text(item['resolution'], at, 'resolution', 1000)
        cited(item['source_ids'], at)
    for i, link in enumerate(items(record['related_research'], where, 'related_research')):
        at = f'{where} related_research[{i}]'
        keys(link, RESEARCH_KEYS, at)
        if link['kind'] not in RESEARCH:
            fail(at, f'kind must be one of {sorted(RESEARCH)}')
        text(link['ref'], at, 'ref', 500)
        text(link['note'], at, 'note', 1000, optional=True)
        if link['ref'].startswith(('http:', 'https:')) and not valid_url(link['ref']):
            fail(at, 'ref URLs must be public https URLs')
    review = record['reviewed']
    keys(review, REVIEW_KEYS, f'{where} reviewed')
    if not isinstance(review['date'], str) or parse_date(review['date'], where, 'reviewed.date', False)[2] != 3:
        fail(where, 'reviewed.date must be YYYY-MM-DD')
    return derived


def private_text(public, where):
    if REGISTER_ID.search(public):
        fail(where, 'public text names a private register identifier')
    wording = PRIVATE_WORDING.search(public)
    if wording:
        fail(where, f'public text describes the private review ("{wording.group(0)}")')


def public_record(record, derived):
    """The published form, with derived stage bounds. The decision (a recommendation) is not published; the
    review date stays because citations use it."""
    stages = []
    for stage, extra in zip(record['stages'], derived):
        plan = stage['planned'] and {**stage['planned'], **extra['planned']}
        stages.append({**stage, 'date_low': extra['date_low'], 'date_high': extra['date_high'],
                       'began_by': extra['began_by'], 'planned': plan})
    return {
        'event_id': record['event_id'], 'category': record['category'], 'change': record['change'],
        'summary': record['summary'], 'county_fips': record['county_fips'], 'sites': record['sites'],
        'organizations': record['organizations'], 'stages': stages,
        'competing_evidence': record['competing_evidence'], 'sources': record['sources'],
        'related_research': record['related_research'],
        'reviewed': {'date': record['reviewed']['date']},
    }


def read(path, roster):
    published, withheld, seen = [], {'hold': 0, 'reject': 0}, set()
    with open(path, encoding='utf-8') as handle:
        for line, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                record = json.loads(raw)
            except json.JSONDecodeError as error:
                raise InvalidRecord(f'line {line}: not JSON ({error.msg})') from None
            derived = validate(record, line, roster)
            if record['event_id'] in seen:
                fail(f'line {line}', f'duplicate event_id {record["event_id"]}')
            seen.add(record['event_id'])
            if derived is None:
                withheld[record['decision']] += 1
            else:
                published.append(public_record(record, derived))
    return published, withheld


def packed(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'), sort_keys=True)


def value(v):
    if v is None:
        return 'NULL'
    if isinstance(v, bool):
        return str(int(v))
    if isinstance(v, int):
        return str(v)
    return quote(str(v))


def insert(table, row):
    statement = f'INSERT INTO {table} ({",".join(row)}) VALUES ({",".join(value(v) for v in row.values())});'
    if len(statement.encode()) > 100000:
        raise InvalidRecord(f'{table}: a record exceeds the D1 statement limit')
    return statement


def publisher_names():
    """Spelling as filed -> the one name used for that publisher (publishers.json also holds its kind)."""
    table = json.loads(PUBLISHERS.read_text(encoding='utf-8'))['publishers']
    return {spelling: row['name'] for spelling, row in table.items()}


def stage(records, loaded=None):
    """SQL that atomically replaces the history tables with these published records."""
    revision = hashlib.sha256(packed(records).encode()).hexdigest()[:16]
    loaded = loaded or datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    names = publisher_names()
    lines = [f'DELETE FROM {t};' for t in TABLES]
    for r in sorted(records, key=lambda r: r['event_id']):
        eid, stages = r['event_id'], r['stages']
        lows = [s['date_low'] for s in stages if s['date_low']]
        highs = [s['date_high'] for s in stages if s['date_high']]
        knowable = [s['knowable_from'] for s in stages if s['knowable_from']]
        lines.append(insert('history_events', {
            'id': eid, 'category': r['category'], 'change': r['change'], 'summary': r['summary'],
            'date_low': min(lows, default=None), 'date_high': max(highs, default=None),
            'knowable_from': min(knowable, default=None), 'reviewed_date': r['reviewed']['date'], 'record': packed(r)}))
        lines.extend(insert('history_event_counties', {'county_fips': c, 'event_id': eid}) for c in r['county_fips'])
        lines.extend(insert('history_event_sites', {'event_id': eid, 'position': i, 'site_id': s['site_id'], 'name': s['name'],
                                                    'role': s['role'], 'roster_match': s['roster_match']}) for i, s in enumerate(r['sites']))
        lines.extend(insert('history_stages', {
            'event_id': eid, 'position': i, 'stage': s['stage'], 'service': s['service'], 'site_id': s['site_id'],
            'date_kind': s['date_kind'], 'date_start': s['date_start'], 'date_end': s['date_end'], 'precision': s['precision'],
            'date_low': s['date_low'], 'date_high': s['date_high'], 'began_by': s['began_by'], 'knowable_from': s['knowable_from'],
            'planned_low': s['planned'] and s['planned']['date_low'], 'planned_high': s['planned'] and s['planned']['date_high'],
            'planned_knowable_from': s['planned'] and s['planned']['knowable_from'], 'status': s['status'],
            'source_ids': packed(s['source_ids']), 'note': s['note']}) for i, s in enumerate(stages))
        lines.extend(insert('history_organizations', {'event_id': eid, 'position': i, **o}) for i, o in enumerate(r['organizations']))
        lines.extend(insert('history_sources', {'event_id': eid, 'position': i, **s, 'publisher': names.get(s['publisher'], s['publisher'])})
                     for i, s in enumerate(r['sources']))
        lines.extend(insert('history_competing_evidence', {'event_id': eid, 'position': i, 'claim': c['claim'],
                                                           'source_ids': packed(c['source_ids']), 'resolution': c['resolution']})
                     for i, c in enumerate(r['competing_evidence']))
        lines.extend(insert('history_research_links', {'event_id': eid, 'position': i, **link}) for i, link in enumerate(r['related_research']))
    lines.append(insert('history_meta', {'id': 1, 'revision': revision, 'loaded': loaded, 'event_count': len(records)}))
    return '\n'.join(lines) + '\n', revision


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('output', type=Path, help='SQL file to write')
    parser.add_argument('--input', type=Path, required=True, help='private reviewed events, one JSON record per line')
    parser.add_argument('--matrix', type=Path, default=MATRIX, help='hospital site roster used to check roster matches')
    args = parser.parse_args(argv)
    if not args.input.is_file():
        print('Missing reviewed history input. No SQL staged.', file=sys.stderr)
        return 1
    try:
        records, withheld = read(args.input, roster_sites(args.matrix))
        if not records and not sum(withheld.values()):
            raise InvalidRecord('Empty history input. No SQL staged.')
    except InvalidRecord as error:
        print(f'{args.input}: {error}', file=sys.stderr)
        return 1
    sql, revision = stage(records)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(sql, encoding='utf-8')
    print(json.dumps({'output': str(args.output), 'published': len(records), 'held': withheld['hold'],
                      'rejected': withheld['reject'], 'revision': revision}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
