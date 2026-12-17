"""One private, replaceable view of nightly work. No database or network access."""
from datetime import date, timedelta
import hashlib
import json

from commons_wave_refresh import ARCHIVE_AVAILABILITY, _write_json, load_policies


def file_reviews(today, waves):
    # Reuse the released file index. Skip the charge observations without decoding them.
    folder = waves.parent / 'hospital-full-prices'
    manual = json.loads((folder / 'manual-checks.json').read_text())
    opais = json.loads((waves / 'drug-pricing-340b/inputs.json').read_text())['opais']
    entries = []

    def add(group, key, checked, interval, manual_only, digest, **fields):
        due = (date.fromisoformat(checked) + timedelta(days=interval)).isoformat()
        entries.append(dict(group=group, id=key, checked_on=checked, due_on=due, interval_days=interval,
                            due=today >= due, manual_only=manual_only, sha256=digest, **fields))

    # One export supplies registrations AND pharmacy contracts for all three cohorts.
    policies = json.loads((waves / 'drug-pricing-340b/refresh.json').read_text())
    add('340B', 'opais-covered-entity-export', opais['retrieved'], min(p['interval_days'] for p in policies),
        True, opais['sha256'], covers=['340b-registration', '340b-contract-pharmacy'],
        sources=[p['source_id'] for p in policies])
    with (waves / 'hospital-prices/records.jsonl').open('rb') as stream:
        for line in stream:
            if b'"hospital-price-file"' not in line:
                continue
            record = json.loads(line)
            if record['record_type'] != 'hospital-price-file':
                continue
            row = record['fields']
            key = hashlib.sha256(row['mrf_url'].encode()).hexdigest()[:16]
            add('MRF', key, row['checked_on'], 30, row['publisher'] in manual,
                row.get('sha256'), publisher=row['publisher'], sources=[record['source_id']],
                release=row['full_price_status'])
    if len(entries) == 1:
        raise ValueError('missing price file index')
    if len({r['id'] for r in entries}) != len(entries):
        raise ValueError('duplicate file review')
    return sorted(entries, key=lambda entry: (entry['due_on'], entry['id']))


def update(state, waves, today, result, automatic, calendar, datasets):
    policies, invalid = load_policies(waves)
    history = json.loads((state / 'commons-waves-state.json').read_text())['sources']
    sources = {}
    for key, (policy, folder) in policies.items():
        check = result['sources'][key]
        previous = history.get(key, {})
        status = check['status']
        next_due = check.get('next_due', today)
        failure = previous.get('last_failure')
        sources[key] = dict(track=folder.name, mode=policy['mode'], auto_enabled=key in automatic,
                            interval_days=policy['interval_days'], checked_on=previous.get('checked_on'),
                            collected_on=previous.get('collected_on'), status=status, next_due=next_due,
                            review_pending=bool(check.get('review_pending')), failure=failure)
        if any(url.startswith(ARCHIVE_AVAILABILITY) for url in policy['probes']):
            sources[key]['archive_capture_utc'] = previous.get('archive_capture_utc')
        if check.get('challenge_probes'):
            blocked = set(check['challenge_probes'])
            sources[key]['browser_review_urls'] = [url for n, url in enumerate(policy['probes'], 1) if n in blocked]
    snapshot = dict(version=1, day=today, sources=sources, invalid_policies=invalid,
                    files=calendar, datasets=datasets,
                    due_files=[r['id'] for r in calendar if r['due']],
                    pending=[k for k, v in sources.items() if v['review_pending'] or v['status'] in
                             ('failed', 'backoff', 'collection_pending', 'deferred')])
    _write_json(state / 'source-ledger.json', snapshot)
    return snapshot


def retire_staging(folder, files, verification):
    """Persist hashes before unlinking only the current batch's verified files."""
    folder = folder.resolve()
    hashes = {}
    snapshots = {}
    for path in files:
        if path.is_symlink() or path.resolve().parent != folder or not path.is_file():
            raise ValueError('unsafe staging path')
        snapshots[path] = path.stat()
        with path.open('rb') as stream:
            hashes[path.name] = hashlib.file_digest(stream, 'sha256').hexdigest()
    receipt = folder / (files[0].name + '.receipt.json')
    _write_json(receipt, {'verified': verification, 'sha256': hashes})
    for path, before in snapshots.items():
        after = path.lstat()
        if (path.is_symlink() or before.st_ino != after.st_ino or before.st_size != after.st_size
                or before.st_mtime_ns != after.st_mtime_ns):
            raise ValueError('staging file changed')
        path.unlink()
    return hashes
