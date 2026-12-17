"""Run or rehearse the reviewed Commons source refresh policies."""

import argparse
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import commons_wave_data
import commons_wave_refresh
from regional_data_freshness import request


NIH_PUBLIC_DOWNLOADS = {
    'https://reporter.nih.gov/exporter/projects/download/2025',
    'https://reporter.nih.gov/exporter/linktables/download/2025',
    'https://reporter.nih.gov/exporter/clinicalstudies/download',
}


def nih_public_download_redirect(url, target):
    if url not in NIH_PUBLIC_DOWNLOADS or len(target) > 2048:
        return False
    parsed = urlsplit(target)
    tokens = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=1)
    return (
        parsed.scheme == 'https'
        and parsed.netloc == 'public.era.nih.gov'
        and parsed.path == '/docservice/public/DocService/ServeDocumentRedirect'
        and not parsed.fragment and set(tokens) == {'token'} and len(tokens['token']) == 1
        and 0 < len(tokens['token'][0]) <= 512
    )


def probe_source(url, approved, fetch=request):
    if url not in approved:
        raise ValueError('unreviewed source probe')
    options = {'extra_urls': approved, 'timeout': 8, 'attempts': 1, 'head_fallback': (405, 501),
               'redirect_check': nih_public_download_redirect}
    path = urlsplit(url).path
    if ('/metastore/schemas/dataset/items/' in path or '/data-api/v1/dataset-resources/' in path
            or '/wp-json/' in path or '/v2/organizations/' in path
            or path.endswith(('.json', '.rss')) or path.endswith('/feed/')):
        body = fetch(url, metadata=True, limit=2_000_000, raw=True, **options)
        if '/wp-json/' in path:
            metadata = json.loads(body)
            modified = metadata.get('modified_gmt') if isinstance(metadata, dict) else None
            return modified if isinstance(modified, str) else hashlib.sha256(body).hexdigest()
        return hashlib.sha256(body).hexdigest()
    raw_headers = fetch(url, **options)
    headers = {key.lower(): value for key, value in raw_headers.items()}
    signals = [f'{key}={headers[key]}' for key in ('etag', 'last-modified') if headers.get(key)]
    if signals:
        return ' '.join(signals)
    if headers.get('content-type', '').lower().startswith('text/html'):
        body = fetch(url, metadata=True, limit=2_000_000, raw=True, **options)
        return hashlib.sha256(body).hexdigest()
    return None


def check(state, out, today, *, source_ids=(), auto_source_ids=(), force=False, d1=None,
          waves=commons_wave_data.WAVES, fetch=request, scheduled=False):
    policies, _ = commons_wave_refresh.load_policies(waves)
    invalid_auto = [key for key in auto_source_ids if key not in policies or policies[key][0]['mode'] != 'auto']
    if invalid_auto:
        raise ValueError('invalid automatic source configuration')
    approved = {url for policy, _ in policies.values() for url in policy['probes']}
    collected = {}
    signals = {}

    def probe(url):
        # Several policies can share a single disclosure or export page.
        if url not in signals:
            signals[url] = probe_source(url, approved, fetch)
        return signals[url]

    def collect(policy, folder):
        result = commons_wave_data.collect(out, today, policy, folder, d1=d1)
        collected[policy['source_id']] = result
        return result['status'] in {'staged', 'unchanged', 'loaded', 'held'}

    result = commons_wave_refresh.refresh(
        waves, state / 'commons-waves-state.json', out / 'source-checks.json',
        today=today, probe=probe, nightly=scheduled,
        collect=collect if auto_source_ids else None, auto_source_ids=auto_source_ids,
        source_ids=source_ids, force=force,
    )
    (out / 'automatic-collections.json').write_text(json.dumps(collected, indent=2) + '\n', encoding='utf-8')
    return result, collected


def review_calendar(today, waves=commons_wave_data.WAVES):
    """A stable landing page cannot attest to the bytes of an export or price file."""
    opais = json.loads((waves / 'drug-pricing-340b/inputs.json').read_text())['opais']
    manual = json.loads((waves.parent / 'hospital-full-prices/manual-checks.json').read_text())
    calendar = []

    def add(group, key, checked, interval, manual_only):
        due = (date.fromisoformat(checked) + timedelta(days=interval)).isoformat()
        calendar.append(dict(group=group, id=key, checked_on=checked, due_on=due,
                             due=today >= due, manual_only=manual_only))

    add('340B', 'opais-covered-entity-export', opais['retrieved'], 7, True)
    with (waves / 'hospital-prices/records.jsonl').open(encoding='utf-8') as stream:
        for line in stream:
            row = json.loads(line)
            if row['record_type'] == 'hospital-price-file':
                fields = row['fields']
                add('MRF', row['id'], fields['checked_on'], 30, fields['publisher'] in manual)
    return sorted(calendar, key=lambda entry: (entry['due_on'], entry['id']))


def nightly(state, out, today, config, receipt, d1):
    if config.get('waves_enabled') is not True:
        return
    automatic = config.get('waves_auto_sources', [])
    try:
        if not isinstance(automatic, list) or not all(isinstance(source, str) for source in automatic):
            raise ValueError('invalid wave automatic source configuration')
        if automatic and d1 is None:
            from daily_d1 import D1
            d1 = D1(commons_wave_data.ROOT, 'VALLEY_DATA_DB', 'valley-desk-data')
        result, collected = check(state, out, today, auto_source_ids=automatic, d1=d1, scheduled=True)
        failures = sorted(k for k, v in result['sources'].items() if v['status'] == 'failed')
        receipt['regional_commons_waves'] = {
            'attempted': result['attempted'], 'probe_count': result['probe_count'],
            'deferred': sorted(k for k, v in result['sources'].items() if v['status'] == 'deferred'),
            'backoff': sorted(k for k, v in result['sources'].items() if v['status'] == 'backoff'),
            'review_pending': sorted(k for k, v in result['sources'].items() if v.get('review_pending')),
            'failed': failures, 'invalid_policies': result['invalid_policies'], 'collections': collected,
        }
        calendar = review_calendar(today)
        (out / 'file-reviews.json').write_text(json.dumps(calendar, indent=2) + '\n', encoding='utf-8')
        receipt['regional_commons_waves']['reviews_due'] = {
            group: sum(row['due'] and row['group'] == group for row in calendar) for group in ('340B', 'MRF')
        }
    except (OSError, ValueError, RuntimeError) as error:
        receipt['regional_commons_waves'] = {'status': 'failed', 'error': type(error).__name__}
        receipt.setdefault('attempt_errors', []).append('Regional Commons waves failed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('--source', action='append', default=[])
    parser.add_argument('--stage-auto', action='append', default=[])
    parser.add_argument('--force', action='store_true')
    args = parser.parse_args()
    result, collected = check(
        args.out / 'state', args.out, date.today().isoformat(),
        source_ids=args.source, auto_source_ids=args.stage_auto, force=args.force,
    )
    print(json.dumps({'checks': result, 'collections': collected}, indent=2))


if __name__ == '__main__':
    main()
