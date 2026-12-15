"""Verify the exact range-readable public release and list private R2 destination keys. No network I/O."""
import argparse
import collections
import gzip
import hashlib
import json
from pathlib import Path

import pack_release

HERE = Path(__file__).resolve().parent


def verify(directory, pinned, catalog_sha):
    if (pinned['version'] != 1 or len(pinned['bucketHashes']) != pack_release.BUCKETS
            or 'hospital-prices-' + pack_release.sha(pack_release.compact(pinned['bucketHashes']))[:24] != pinned['tag']):
        raise ValueError('Unrecognized pinned release')
    assets = []
    objects = {}
    total = 0

    def asset(name):
        path = directory / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Missing or linked asset {name}')
        raw = path.read_bytes()
        assets.append({'name': name, 'key': pinned['tag'] + '/' + name, 'bytes': len(raw),
                       'sha256': pack_release.sha(raw)})
        return raw

    for bucket, expected in enumerate(pinned['bucketHashes']):
        index = asset(f'index-{bucket:02d}.bin')
        if pack_release.sha(index) != expected:
            raise ValueError(f'Index verification failed for bucket {bucket}')
        parts = collections.defaultdict(list)
        for key, (part, offset, length, digest) in json.loads(gzip.decompress(index)).items():
            if hashlib.sha256(key.encode()).digest()[0] % pack_release.BUCKETS != bucket:
                raise ValueError(f'Wrong index bucket for {key}')
            parts[part].append((offset, length, digest, key))
        for part, ranges in sorted(parts.items()):
            body = asset(f'data-{bucket:02d}-{part:03d}.pack')
            end = 0
            for offset, length, digest, key in sorted(ranges):
                if offset != end or length < 1 or key in objects:
                    raise ValueError(f'Unexpected range for {key}')
                end = offset + length
                if end > len(body) or pack_release.sha(memoryview(body)[offset:end]) != digest:
                    raise ValueError(f'Object verification failed for {key}')
                objects[key] = digest
            if end != len(body):
                raise ValueError('Unindexed bytes in pack')
            total += end
    if objects.get(pack_release.PREFIX + 'catalog.json') != catalog_sha:
        raise ValueError('Expected the catalog used for hospital coverage')
    return dict(release=pinned['tag'], objects=len(objects), logical_bytes=total,
                stored_bytes=sum(a['bytes'] for a in assets), assets=assets)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    pin = json.loads((HERE / 'price-release.json').read_text())
    corpus = json.loads((HERE.parent / 'hospital-coverage/price-corpus.json').read_text())
    print(json.dumps(verify(args.directory, pin, corpus['catalog_sha256']), indent=2))
