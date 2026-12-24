"""Retire owned downloads only after independent production readback."""
from datetime import date
import gzip
import hashlib
import json
from pathlib import Path
import re
import time

import commons_wave_data as data
from commons_wave_refresh import _write_json
from daily_d1 import ORIGIN
from regional_data_freshness import request


def regular(root, path):
    return path.resolve() == path and path.is_relative_to(root) and path.is_file()


def retire(root, path, expected, proof, today):
    if not regular(root, path) or not re.fullmatch('[0-9a-f]{64}', expected):
        raise ValueError('unexpected source path or hash')
    before = path.stat()
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
            raise ValueError('changed source')
    _write_json(path.with_name(path.name + '.ingested.json'),
                dict(sha256=expected, size=before.st_size, day=today, verification=proof))
    after = path.lstat()
    if (before.st_ino, before.st_mtime_ns, before.st_size) != (after.st_ino, after.st_mtime_ns, after.st_size):
        raise ValueError('changed source')
    path.unlink()


def opais_proof(folder, db):
    sources = data.source_catalog(folder)
    groups = data.wave_records(folder, sources)
    expected = {key: {'revision': data.revision(sources[key], sorted(rows, key=lambda r: r['id'])),
                      'row_count': len(rows)} for key, rows in groups.items()}
    rows = db.rows("SELECT s.source_id,s.revision,s.row_count,(SELECT count(*) FROM commons_records r "
                   "WHERE r.track=s.track AND r.source_id=s.source_id) AS actual FROM commons_sources s "
                   "WHERE s.track='drug-pricing-340b' AND s.active=1", 'verify OPAIS release')
    actual = {row['source_id']: {'revision': row['revision'], 'row_count': row['row_count']}
              for row in rows if row['actual'] == row['row_count']}
    if set(expected) != set(sources) or actual != expected:
        raise ValueError('OPAIS release not verified')
    return expected


def price_proof(key, sha, count, fetch=request):
    url = f'{ORIGIN}/api/data/v1/hospital-prices?file={key}&browse=rows&size=1'
    body = fetch(url, extra_urls={url}, metadata=True, raw=True, attempts=1, timeout=12)
    live = json.loads(body)
    row, summary = live['file'], live['summary']
    if (row['id'] != key or row['full_price_status'] != 'indexed' or row['sha256'] != sha
            or summary['sha256'] != sha or summary['row_count'] != count or count <= 0
            or len(live['rows']) != 1):
        raise ValueError('price release not verified')
    return dict(id=key, rows=count, response_sha256=hashlib.sha256(body).hexdigest())


def cleanup(state, today, db, waves=data.WAVES):
    """No requests for empty staging. Bound file readbacks to four a night."""
    root = state.resolve() / 'ingest'
    if not root.exists() and not root.is_symlink():
        return {}
    result = {}
    if not root.is_dir() or root.resolve() != root:
        raise ValueError('unsafe ingest root')
    track = waves / 'drug-pricing-340b'
    spec = json.loads((track / 'inputs.json').read_text())['opais']
    name = spec['filename']
    if (not re.fullmatch(r'340B_CoveredEntityJson_Daily_[0-9]{8}_[0-9]{6}\.zip', name)
            or date.fromisoformat(spec['retrieved']).isoformat() != spec['retrieved']
            or not re.fullmatch('[0-9a-f]{64}', spec['sha256'])):
        raise ValueError('invalid OPAIS release identifier')
    archive = root / 'opais' / spec['retrieved'] / Path(name).stem / spec['sha256'] / name
    if archive.exists():
        try:
            receipt = archive.with_name('receipt.json')
            if (db is None or not regular(root, archive) or not regular(root, receipt)
                    or json.loads(receipt.read_text())['export'] != spec):
                raise ValueError('unexpected OPAIS receipt')
            retire(root, archive, spec['sha256'], opais_proof(track, db), today)
            result['opais'] = 'removed'
        except (OSError, ValueError, RuntimeError, KeyError, TypeError):
            result['opais'] = 'held'
    folder = waves.parent / 'hospital-full-prices'
    entries = {r['id']: (r['sha256'], r['row_count']) for r in json.loads((folder / 'facts-files.json').read_text())}
    for url, row in json.loads((folder / 'file-status.json').read_text()).items():
        if row['full_price_status'] == 'indexed':
            entries[hashlib.sha256(url.encode()).hexdigest()[:16]] = row['source_sha256'], row['rows']
    native = root / 'private' / 'hospital-prices/v1/files'
    candidates = []
    for key, (sha, count) in sorted(entries.items()):
        if not re.fullmatch('[0-9a-f]{64}', sha) or not re.fullmatch('[0-9a-f]{16}', key):
            raise ValueError('invalid manifest identifier')
        paths = [root / 'mrf' / (name + '.raw') for name in (key, sha)]
        raw = [path for path in paths if path.exists()]
        archive = native / sha
        if raw or archive.exists():
            candidates.append((key, sha, count, raw, archive))
    if not candidates:
        return result
    # Rotate failures behind other eligible filings, including on a busy intake.
    offset = date.fromisoformat(today).toordinal() % len(candidates)
    batch = (candidates[offset:] + candidates[:offset])[:4]
    for index, (key, sha, count, raw, archive) in enumerate(batch):
        try:
            if any(not regular(root, path) for path in raw):
                raise ValueError('unsafe raw input')
            if index:
                time.sleep(2)
            proof = price_proof(key, sha, count)
            for path in raw:
                retire(root, path, sha, proof, today)
            if archive.exists():
                retire_native(root, archive, sha, proof, today)
            result[key] = 'removed'
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, EOFError):
            result[key] = 'held'
    return result


def retire_native(root, folder, sha, proof, today):
    """Retire only archive.py's enumerated private objects, never a release prefix."""
    receipt = root / 'private/receipts' / (sha + '.json')
    meta = folder / 'meta.json.gz'
    if (folder != root / 'private/hospital-prices/v1/files' / sha or not regular(root, receipt)
            or not regular(root, meta)):
        raise ValueError('unsafe archive')
    summary = json.loads(receipt.read_text())['summary']
    with gzip.open(meta) as stream:
        info = json.load(stream)
    if (info['sha256'] != sha or info['row_count'] != proof['rows'] or any(
            summary[k] != info[k] for k in ('sha256', 'row_count', 'rows_sha256', 'shard_count', 'code_page_count'))):
        raise ValueError('archive receipt mismatch')
    paths = [folder / 'uncoded.json.gz']
    for directory, field in [('rows', 'shard_count'), ('codes-page', 'code_page_count')]:
        if not 0 <= info[field] <= min(100_000, proof['rows'] * 10):
            raise ValueError('invalid shard count')
        paths.extend(folder / directory / f'{n:06d}.json.gz' for n in range(info[field]))
    for bucket in info['index_buckets']:
        if not re.fullmatch('[0-9a-f]{2}', bucket):
            raise ValueError('invalid code bucket')
        paths.append(folder / 'codes' / (bucket + '.json.gz'))
    paths.append(meta)
    marker = receipt.with_suffix('.ingested.json')
    hashes = {}
    # A prior interruption can leave a subset. Only resume from the same proof.
    if regular(root, marker):
        prior = json.loads(marker.read_text())
        if prior['source_sha256'] == sha and prior['verification']['rows'] == proof['rows']:
            hashes = prior['sha256']
    verified = {}
    for path in paths:
        name = str(path.relative_to(folder))
        if not path.exists() and name in hashes:
            continue
        if not regular(root, path):
            raise ValueError('unexpected archive object')
        verified[path] = path.stat()
        with path.open('rb') as stream:
            hashes[name] = hashlib.file_digest(stream, 'sha256').hexdigest()
    _write_json(marker, dict(sha256=hashes, source_sha256=sha, day=today, verification=proof))
    for path, before in verified.items():
        after = path.lstat()
        if (not regular(root, path) or before.st_ino != after.st_ino or before.st_size != after.st_size
                or before.st_mtime_ns != after.st_mtime_ns):
            raise ValueError('changed archive object')
        path.unlink()
    for sub in ('rows', 'codes', 'codes-page'):
        child = folder / sub
        if child.is_dir() and not child.is_symlink():
            child.rmdir()
    folder.rmdir()
