"""Run or rehearse the reviewed Commons source refresh policies."""

import argparse
from datetime import date, datetime, timezone
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import commons_wave_data
import commons_wave_refresh
import source_ledger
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


def archive_capture(url, payload):
    """Read a capture time only. Never fetch a URL supplied by the archive."""
    params = parse_qs(urlsplit(url).query, strict_parsing=True, max_num_fields=1)
    source, = params.get('url', [])
    if not isinstance(payload, dict) or payload.get('url') != source:
        raise ValueError('archive source mismatch')
    snapshots = payload.get('archived_snapshots')
    record = snapshots.get('closest') if isinstance(snapshots, dict) else None
    if not isinstance(record, dict) or record.get('available') is not True or record.get('status') != '200':
        raise ValueError('archive capture unavailable')
    stamp = record.get('timestamp')
    if not isinstance(stamp, str) or not re.fullmatch('[0-9]{14}', stamp):
        raise ValueError('archive capture date missing')
    if record.get('url') not in {f'{scheme}://web.archive.org/web/{stamp}/{source}' for scheme in ('http', 'https')}:
        raise ValueError('archive capture mismatch')
    captured = datetime.strptime(stamp, '%Y%m%d%H%M%S')
    if captured.date() > datetime.now(timezone.utc).date():
        raise ValueError('future archive capture')
    return captured.isoformat() + 'Z'


FBI_SIGNING_ENDPOINT = 'https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key='
FBI_OBJECTS = {
    FBI_SIGNING_ENDPOINT + key: key for key in (
        'master_files/reta/reta-2025.zip',
        'additional-datasets/law-enforcement/lee_1960_2025.csv',
    )
}


def fbi_availability(key, payload):
    """Only the signing service was reached. Its response cannot date the file."""
    if not isinstance(payload, dict) or set(payload) != {key} or not isinstance(payload[key], str):
        raise ValueError('unexpected FBI metadata')
    value = payload[key]
    try:
        if not value.isascii() or any(ord(c) <= 32 or ord(c) == 127 for c in value):
            raise ValueError
        target = urlsplit(value)
        fields = parse_qs(target.query, strict_parsing=True, keep_blank_values=True, max_num_fields=20)
        required = {'X-Amz-Algorithm', 'X-Amz-Signature', 'X-Amz-Credential', 'X-Amz-Date', 'X-Amz-Expires'}
        required.update({'X-Amz-Content-Sha256', 'X-Amz-Security-Token', 'X-Amz-SignedHeaders',
                         'x-amz-checksum-mode', 'x-id'})
        if (target.scheme != 'https' or target.fragment or '#' in value
                or not re.fullmatch(r'(?:[a-z0-9-]+\.)*s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com', target.netloc)
                or not re.fullmatch(r'/(?:[a-z0-9-]+/)?' + re.escape(key), target.path)
                or set(fields) != required
                or any(len(items) != 1 or not items[0].strip() for items in fields.values())):
            raise ValueError
    except ValueError:
        raise ValueError('invalid FBI metadata') from None
    return None


def probe_source(url, approved, fetch=request):
    if url not in approved:
        raise ValueError('unreviewed source probe')
    if url in FBI_OBJECTS:
        # Pin only this exact metadata URL. No other URL is approved for this request.
        payload = fetch(url, metadata=True, limit=16_384, extra_urls={url}, timeout=8, attempts=1)
        return fbi_availability(FBI_OBJECTS[url], payload)
    options = {'extra_urls': approved, 'timeout': 8, 'attempts': 1, 'head_fallback': (405, 501),
               'redirect_check': nih_public_download_redirect}
    if url.startswith(commons_wave_refresh.ARCHIVE_AVAILABILITY):
        return archive_capture(url, fetch(url, metadata=True, limit=16_384, **options))
    # These two reviewed HTML pages serve GET but reject or redirect HEAD.
    # Discard rotating session tokens before comparing the public page.
    if url in {'https://ctsedwweb.ee.doe.gov/ctsdataanalysis/DataDownload',
               'https://www.eia.gov/electricity/data/eia923/'}:
        body = fetch(url, metadata=True, limit=2_000_000, raw=True, **options)
        marker = b'FEMP EISA 432' if 'doe.gov/' in url else b'EIA-923'
        if marker not in body:
            raise ValueError('unexpected publisher page')
        body = re.sub(rb'<input[^>]*__RequestVerificationToken[^>]*>', b'', body, flags=re.I)
        return hashlib.sha256(body).hexdigest()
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
            try:
                signals[url] = probe_source(url, approved, fetch)
            except (ValueError, OSError) as error:
                signals[url] = error
        if isinstance(signals[url], Exception):
            raise signals[url]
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
    return source_ledger.file_reviews(today, waves)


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
            'browser_challenges': sorted(k for k, v in result['sources'].items() if v.get('challenge_probes')),
            'review_pending': sorted(k for k, v in result['sources'].items() if v.get('review_pending')),
            'failed': failures, 'invalid_policies': result['invalid_policies'], 'collections': collected,
        }
        calendar = review_calendar(today)
        datasets_path = out.parent / 'commons/commons-receipt.json'
        datasets = json.loads(datasets_path.read_text()) if datasets_path.exists() else {}
        schedules = {key: {'status': row['status'], 'check_days': 1, 'max_age_days': 7,
                           'loaded_on': row.get('loaded_on', today if row['status'] == 'loaded' else None),
                           **({'source_change': row['source_change']} if 'source_change' in row else {})}
                     for key, row in datasets.items()}
        ledger = source_ledger.update(state, commons_wave_data.WAVES, today, result, automatic, calendar, schedules)
        due = set(ledger['due_files'])
        receipt['regional_commons_waves']['reviews_due'] = {
            group: sum(row['id'] in due and row['group'] == group for row in ledger['files'])
            for group in ('340B', 'MRF')
        }
        if (state / 'ingest').exists():
            import verified_inputs
            try:
                receipt['input_cleanup'] = verified_inputs.cleanup(state, today, d1)
            except (OSError, ValueError, RuntimeError, KeyError, TypeError):
                receipt['input_cleanup'] = {'status': 'held'}
            if 'held' in receipt['input_cleanup'].values():
                receipt.setdefault('attempt_errors', []).append('Input cleanup held pending verification')
    except (OSError, ValueError, RuntimeError, TypeError, KeyError) as error:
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
