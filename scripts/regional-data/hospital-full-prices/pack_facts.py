"""Pack the independently verified facts into a private R2-only release."""
import argparse
import hashlib
import json
from pathlib import Path

import archive
import facts
import pack_release
import verify_mirror
from finalize import expected_keys


def pack(source, output, specs):
    folder = source / archive.PREFIX
    catalog = folder / "catalog.json"
    entries = json.loads(catalog.read_bytes())["files"]
    if len(specs) != len(entries) or [r["id"] for r in entries] != [r["id"] for r in specs]:
        raise ValueError("Unexpected facts catalog")
    for spec, entry in zip(specs, entries):
        if any(entry[k] != v for k, v in spec.items()) or entry["projection"] != facts.PROJECTION:
            raise ValueError("Facts not pinned")
        path = folder / "files" / entry["sha256"]
        meta = archive.read_gz(path / "meta.json.gz")
        manifest = hashlib.sha256()
        for key in sorted(expected_keys(meta)):
            obj = path / key
            manifest.update(archive.compact([key, obj.stat().st_size, archive.sha_file(obj)]) + b"\n")
        if manifest.hexdigest() != entry["public_sha256"] or meta["projection"] != facts.PROJECTION:
            raise ValueError("Object changed since verification")
    release, receipt = pack_release.build(source, output, projection=facts.PROJECTION)
    if receipt["logical_objects"] != 1 + sum(entry["public_objects"] for entry in entries):
        raise ValueError("Unexpected objects")
    catalog_sha = archive.sha_file(catalog)
    result = verify_mirror.verify(output, release, catalog_sha)
    pin = dict(release, r2Only=True, catalogSha256=catalog_sha)
    (output / "facts-release.json").write_text(json.dumps(pin, indent=2) + "\n")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    files = json.loads(Path(__file__).with_name("facts-files.json").read_text())
    print(json.dumps(pack(args.source, args.output, files), indent=2))
