"""Check publisher revisions for the regional Commons source waves."""

from datetime import date, timedelta
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from regional_data_freshness import PublisherChallenge


ARCHIVE_AVAILABILITY = 'https://archive.org/wayback/available?'
MAX_PROBES_PER_RUN = 24
MAX_PROBES_PER_SOURCE = 4
MAX_POLICIES_PER_TRACK = 128
MAX_MANIFEST_BYTES = 128_000
MAX_STATE_BYTES = 1_000_000
SOURCE_ID = re.compile(r'[a-z0-9][a-z0-9._:-]{0,119}\Z')
MODES = {'auto', 'monitor', 'review'}
POLICY_FIELDS = {'source_id', 'mode', 'interval_days', 'probes', 'collector'}


def _read_json(path, limit):
    with path.open('rb') as stream:
        body = stream.read(limit + 1)
    if len(body) > limit:
        raise ValueError('JSON file exceeds size limit')
    return json.loads(body)


def _write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(data, stream, indent=2, sort_keys=True, allow_nan=False)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def _valid_probe_url(url):
    if not isinstance(url, str) or len(url) > 2048 or any(ord(c) <= 32 for c in url):
        return False
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == 'https' and bool(parsed.hostname) and parsed.netloc == parsed.hostname
                and not parsed.fragment and '..' not in parsed.path)
    except ValueError:
        return False


def _validate_policy(row, track):
    if not isinstance(row, dict) or set(row) - POLICY_FIELDS:
        raise ValueError('policy fields')
    source_id = row.get('source_id')
    mode, interval, probes = row.get('mode'), row.get('interval_days'), row.get('probes')
    if not isinstance(source_id, str) or not SOURCE_ID.fullmatch(source_id):
        raise ValueError('source ID')
    if not isinstance(mode, str) or mode not in MODES or type(interval) is not int or not 1 <= interval <= 366:
        raise ValueError('mode or interval')
    if (not isinstance(probes, list) or not 1 <= len(probes) <= MAX_PROBES_PER_SOURCE
            or not all(_valid_probe_url(url) for url in probes) or len(set(probes)) != len(probes)):
        raise ValueError('probes')
    if mode == 'auto':
        collector = row.get('collector')
        if not isinstance(collector, str) or not collector or len(collector) > 200:
            raise ValueError('auto collector')
        path = Path(collector)
        if (path.is_absolute() or '..' in path.parts or path.suffix != '.py'
                or not (track / path).resolve().is_relative_to(track.resolve())
                or not (track / path).is_file()):
            raise ValueError('auto collector')
    elif 'collector' in row:
        raise ValueError('collector requires auto mode')


def load_policies(waves_dir):
    """Return reviewed policy candidates and validation errors keyed by location."""
    policies, errors, seen = {}, {}, set()
    for manifest in sorted(waves_dir.glob('*/refresh.json')):
        track = manifest.parent
        key = f'{track.name}/refresh.json'
        try:
            rows = _read_json(manifest, MAX_MANIFEST_BYTES)
            if not isinstance(rows, list) or len(rows) > MAX_POLICIES_PER_TRACK:
                raise ValueError('manifest must be a bounded list')
        except (OSError, ValueError, UnicodeError):
            errors[key] = 'invalid manifest'
            continue
        for index, row in enumerate(rows, start=1):
            location = f'{key}:{index}'
            source_id = row.get('source_id') if isinstance(row, dict) else None
            if isinstance(source_id, str) and SOURCE_ID.fullmatch(source_id):
                if source_id in seen:
                    policies.pop(source_id, None)
                    errors[location] = 'duplicate source ID'
                    continue
                seen.add(source_id)
            try:
                _validate_policy(row, track)
            except ValueError as error:
                errors[location] = str(error)
                continue
            except (OSError, RuntimeError):
                errors[location] = 'unavailable auto collector'
                continue
            policies[source_id] = (row, track)
    return policies, errors


def _policy_revision(policy):
    return hashlib.sha256(json.dumps(policy, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def _signature(value):
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > 1024:
        raise ValueError('invalid probe revision')
    return hashlib.sha256(value.encode()).hexdigest()


def _state(path):
    try:
        data = _read_json(path, MAX_STATE_BYTES)
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict) or data.get('version') != 1 or not isinstance(data.get('sources'), dict):
        raise ValueError('invalid waves refresh state')
    for source_id, entry in data['sources'].items():
        if not SOURCE_ID.fullmatch(source_id) or not isinstance(entry, dict):
            raise ValueError('invalid waves refresh source state')
        for field in ('attempted_on', 'checked_on', 'collected_on', 'retry_on'):
            if field in entry:
                value = entry[field]
                if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
                    raise ValueError('invalid waves refresh source date')
        failures = entry.get('failures', 0)
        if type(failures) is not int or not 0 <= failures <= 4:
            raise ValueError('invalid failure count')
        last_failure = entry.get('last_failure', {})
        if not isinstance(last_failure, dict):
            raise ValueError('invalid waves failure details')
        challenges = last_failure.get('challenge_probes', [])
        if not isinstance(challenges, list) or any(type(n) is not int or not 1 <= n <= MAX_PROBES_PER_SOURCE
                                                   for n in challenges):
            raise ValueError('invalid challenge index')
        for field in ('signatures', 'collected_signatures', 'partial_signatures'):
            revisions = entry.get(field, {})
            if (not isinstance(revisions, dict) or len(revisions) > MAX_PROBES_PER_SOURCE
                    or any(not _valid_probe_url(url) or
                           (signature is not None and (not isinstance(signature, str)
                            or not re.fullmatch(r'[a-f0-9]{64}', signature)))
                           for url, signature in revisions.items())):
                raise ValueError('invalid waves refresh revisions')
    return data['sources']


def _elapsed(iso_date, today, interval):
    return not iso_date or today >= date.fromisoformat(iso_date) + timedelta(days=interval)


def _collection_due(previous, signatures, today, interval, force):
    if force or previous.get('collection_pending') or not previous.get('collected_on'):
        return True
    collected = previous.get('collected_signatures', {})
    if set(signatures) != set(collected):
        return True
    if any(value is not None and value != collected[url] for url, value in signatures.items()):
        return True
    # One probe can represent a collection of files or entities. Revisit the
    # whole reviewed cohort on schedule even when the sampled signal is stable.
    return _elapsed(previous['collected_on'], today, interval)


def _is_due(policy, previous, today, force, eligible):
    if force or previous.get('retry') or previous.get('policy_revision') != _policy_revision(policy):
        return True
    if _elapsed(previous.get('checked_on'), today, policy['interval_days']):
        return True
    if eligible:
        return _collection_due(previous, previous.get('signatures', {}), today, policy['interval_days'], force=False)
    return False


def _check(policy, track, previous, today, probe, collect, force, result):
    checked_on = today.isoformat()
    entry = {**previous, 'attempted_on': checked_on}
    outcome = {'mode': policy['mode'], 'status': 'failed', 'attempted_on': checked_on}
    phase = 'probe'
    try:
        revisions = {}
        failures_by_probe = {}
        for number, url in enumerate(policy['probes'], 1):
            result['probe_count'] += 1
            try:
                signal = probe(url)
                revisions[url] = _signature(signal)
                if url.startswith(ARCHIVE_AVAILABILITY):
                    entry['archive_capture_utc'] = signal
            except Exception as failure:
                failures_by_probe[number] = failure
        if failures_by_probe:
            # A blocked index must not mask a change to a reachable document.
            partial = {**previous.get('signatures', {}), **previous.get('partial_signatures', {})}
            if policy['mode'] == 'review' and any(
                    value and partial.get(url) and value != partial[url] for url, value in revisions.items()):
                entry['review_pending'] = True
            entry['partial_signatures'] = {url: revisions.get(url, partial.get(url)) for url in policy['probes']}
            outcome['failed_probes'] = list(failures_by_probe)
            challenges = [n for n, error in failures_by_probe.items() if isinstance(error, PublisherChallenge)]
            if challenges:
                outcome['challenge_probes'] = challenges
                outcome['successful_probes'] = [n for n, url in enumerate(policy['probes'], 1) if url in revisions]
            raise next(iter(failures_by_probe.values()))
        known = sum(value is not None for value in revisions.values())
        baseline = previous.get('signatures')
        partial = entry.pop('partial_signatures', {})
        if policy['mode'] == 'review' and any(
                value and partial.get(url) and value != partial[url] for url, value in revisions.items()):
            entry['review_pending'] = True
        changed = baseline is not None and any(
            value is not None and value != baseline.get(url) for url, value in revisions.items()
        )
        status = 'baseline' if baseline is None else 'changed' if changed else 'current'
        if not known:
            status = 'no_revision_signal'
        if policy['mode'] == 'review' and (changed or entry.get('review_pending')):
            status = 'review_needed'
            entry['review_pending'] = True
        elif policy['mode'] != 'review':
            entry.pop('review_pending', None)
        if collect is not None and _collection_due(previous, revisions, today, policy['interval_days'], force):
            phase = 'collect'
            if collect(dict(policy), track):
                entry.update(collected_on=checked_on, collected_signatures=revisions)
                entry.pop('collection_pending', None)
                status = 'collected'
            else:
                entry['collection_pending'] = True
                status = 'collection_pending'
        entry.pop('last_failure', None)
        entry.pop('failed_policy', None)
        entry.pop('failures', None)
        entry.pop('retry_on', None)
        entry.update(policy_revision=_policy_revision(policy), checked_on=checked_on,
                     signatures=revisions, retry=False)
        outcome.update(status=status, checked_on=checked_on, changed=changed, revision_signals=known,
                       next_due=(today + timedelta(days=policy['interval_days'])).isoformat())
        if entry.get('review_pending'):
            outcome['review_pending'] = True
        if status == 'collection_pending':
            outcome['next_due'] = checked_on
    except Exception as error:
        entry['retry'] = True
        # Preserve the last good check. Nightly retries wait 1, 2, 4, then 7 days.
        failures = min(previous.get('failures', 0) + 1, 4)
        days = min(policy['interval_days'], 7, 2 ** (failures - 1))
        # Repeating a browser challenge on a shorter schedule won't retrieve a document.
        # Mixed/transient failures retain their usual retry schedule.
        if (policy['mode'] == 'review' and outcome.get('challenge_probes')
                and outcome['challenge_probes'] == outcome['failed_probes']):
            days = min(7, policy['interval_days'])
        entry.update(failures=failures, retry_on=(today + timedelta(days=days)).isoformat(),
                     failed_policy=_policy_revision(policy))
        if phase == 'probe':
            outcome['probe_number'] = outcome.get('failed_probes', [len(revisions) + 1])[0]
            if str(error) in {'unsafe redirect', 'redirect limit', 'nonpublic endpoint', 'DNS failure',
                              'oversize', 'HTTP failure', 'network failure', 'unapproved URL', 'browser challenge'}:
                outcome['reason'] = str(error)
        if phase == 'collect':
            entry['collection_pending'] = True
        outcome.update(phase=phase, error=type(error).__name__, next_due=checked_on)
        code = getattr(error, 'code', None)
        if type(code) is int and 100 <= code <= 599:
            outcome['http_status'] = code
        details = ('attempted_on', 'reason', 'phase', 'probe_number', 'failed_probes',
                   'challenge_probes', 'successful_probes', 'http_status', 'error')
        entry['last_failure'] = {key: outcome[key] for key in details if key in outcome}
    return entry, outcome


def refresh(waves_dir, state_path, receipt_path, *, today, probe, collect=None, source_ids=(),
            auto_source_ids=None, force=False, nightly=False, max_probes=MAX_PROBES_PER_RUN):
    """Check due sources. Only an explicitly selected auto policy can collect.

    The caller checks host policy and runs bounded network requests. Its probe
    returns a stable revision string, None when reachable with no stable
    revision, or raises on failure. Its collector returns true after a complete
    validated refresh. A false result leaves the collection pending.
    """
    if isinstance(today, str):
        today = date.fromisoformat(today)
    if type(max_probes) is not int or not 1 <= max_probes <= MAX_PROBES_PER_RUN:
        raise ValueError('invalid waves probe budget')
    waves_dir, state_path, receipt_path = map(Path, (waves_dir, state_path, receipt_path))
    if state_path.resolve() == receipt_path.resolve():
        raise ValueError('waves state and receipt require separate files')
    policies, invalid = load_policies(waves_dir)
    requested = set(source_ids)
    for source_id in sorted(requested - policies.keys()):
        invalid[f'request:{source_id}'] = 'unknown or invalid source policy'
    allow_auto = None if auto_source_ids is None else set(auto_source_ids)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = state_path.with_name(state_path.name + '.lock')
    with lock_path.open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        entries = _state(state_path)
        result = {'day': today.isoformat(), 'attempted': 0, 'probe_count': 0, 'sources': {},
                  'invalid_policies': invalid}
        queue = sorted(policies, key=lambda key: (entries.get(key, {}).get('attempted_on', ''), key))
        for source_id in queue:
            if requested and source_id not in requested:
                continue
            policy, track = policies[source_id]
            prior = entries.get(source_id, {})
            eligible = collect is not None and policy['mode'] == 'auto' and (
                allow_auto is None or source_id in allow_auto
            )
            if (nightly and not force and prior.get('retry') and prior.get('retry_on', '') > today.isoformat()
                    and prior.get('failed_policy') == _policy_revision(policy)):
                outcome = {'mode': policy['mode'], 'status': 'backoff', 'next_due': prior['retry_on']}
            elif not _is_due(policy, prior, today, force, eligible):
                outcome = {'mode': policy['mode'], 'status': 'not_due',
                           'next_due': (date.fromisoformat(prior['checked_on'])
                                        + timedelta(days=policy['interval_days'])).isoformat()}
            elif result['probe_count'] + len(policy['probes']) > max_probes:
                outcome = {'mode': policy['mode'], 'status': 'deferred'}
            else:
                result['attempted'] += 1
                entries[source_id], outcome = _check(
                    policy, track, prior, today, probe, collect if eligible else None, force, result,
                )
                if nightly and outcome['status'] == 'failed':
                    outcome['next_due'] = entries[source_id]['retry_on']
            if outcome['status'] == 'backoff' and prior.get('last_failure', {}).get('challenge_probes'):
                outcome['challenge_probes'] = prior['last_failure']['challenge_probes']
            if entries.get(source_id, {}).get('review_pending'):
                outcome['review_pending'] = True
            result['sources'][source_id] = outcome
        _write_json(state_path, {'version': 1, 'sources': entries})
        _write_json(receipt_path, result)
        return result
