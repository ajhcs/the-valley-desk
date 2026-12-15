"""Package verified logical hospital price objects as range-readable GitHub release assets."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

BUCKETS = 32
PACK_LIMIT = 256 * 1024 * 1024
PREFIX = 'hospital-prices/v1/'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()


def build(source, dest, *, projection='hospital-price-fields-v1'):
    if not (source / PREFIX / 'catalog.json').is_file():
        raise ValueError('The complete logical catalog must exist before packing')
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()):
        raise ValueError('Choose an empty output directory for this immutable release')
    catalog = json.loads((source / PREFIX / 'catalog.json').read_text())
    if projection not in {'hospital-price-fields-v1', 'hospital-price-facts-v1'} or catalog.get('projection') != projection:
        raise ValueError('Only reviewed factual price projections may be published')
    approved = {entry['sha256'] for entry in catalog['files']
                if entry.get('sha256') and entry.get('full_price_status') == 'indexed'}
    grouped = [[] for _ in range(BUCKETS)]
    for path in sorted((source / PREFIX).rglob('*')):
        if path.is_symlink():
            raise ValueError(f'Unexpected symlink: {path}')
        if path.is_file():
            key = path.relative_to(source).as_posix()
            local = path.relative_to(source / PREFIX)
            if local.as_posix() != 'catalog.json' and (
                len(local.parts) < 3 or local.parts[0] != 'files' or local.parts[1] not in approved
            ):
                raise ValueError(f'Object is outside the cleared release catalog: {key}')
            grouped[hashlib.sha256(key.encode()).digest()[0] % BUCKETS].append((key, path))
    return write_packs(grouped, dest)


def write_packs(grouped, dest):
    """Write previously checked logical objects to a new, immutable pack directory."""
    index_hashes, assets = [], {}
    objects = total = 0
    for bucket, members in enumerate(grouped):
        table = {}
        stream = None
        part = -1
        try:
            for key, path in members:
                size = path.stat().st_size
                if not 0 < size <= PACK_LIMIT:
                    raise ValueError(f'Invalid object size {size} for {key}')
                if stream is None or stream.tell() + size > PACK_LIMIT:
                    if stream:
                        stream.close()
                    part += 1
                    stream = (dest / f'data-{bucket:02d}-{part:03d}.pack').open('wb')
                body = path.read_bytes()
                if len(body) != size:
                    raise ValueError(f'Object changed during packing: {key}')
                table[key] = [part, stream.tell(), size, sha(body)]
                stream.write(body)
                objects += 1
                total += size
        finally:
            if stream:
                stream.close()
        body = gzip.compress(compact(table), compresslevel=6, mtime=0)
        (dest / f'index-{bucket:02d}.bin').write_bytes(body)
        index_hashes.append(sha(body))
    tag = 'hospital-prices-' + sha(compact(index_hashes))[:24]
    for path in sorted(dest.iterdir()):
        with path.open('rb') as stream:
            assets[path.name] = {'bytes': path.stat().st_size,
                                 'sha256': hashlib.file_digest(stream, 'sha256').hexdigest()}
    manifest = {'version': 1, 'tag': tag, 'bucketHashes': index_hashes}
    (dest / 'price-release.json').write_text(json.dumps(manifest, indent=2) + '\n')
    receipt = {'tag': tag, 'logical_objects': objects, 'logical_bytes': total, 'assets': assets}
    (dest / 'asset-inventory.json').write_text(json.dumps(receipt, indent=2) + '\n')
    return manifest, receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Directory containing hospital-prices/v1/')
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    manifest, receipt = build(args.source, args.destination)
    print(manifest['tag'], receipt['logical_objects'], 'objects,', receipt['logical_bytes'], 'bytes')
