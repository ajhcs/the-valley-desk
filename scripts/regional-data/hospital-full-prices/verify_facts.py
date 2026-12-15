"""Check the facts projection against every native row and verify all index objects."""
from concurrent.futures import ProcessPoolExecutor
from itertools import zip_longest
from pathlib import Path
import argparse
import hashlib
import json

import archive
import facts
from finalize import rows, expected_keys


def verify(spec, roots, output):
    digest = spec["sha256"]
    rel = archive.PREFIX / "files" / digest
    source, = [root / rel for root in roots if (root / rel / "meta.json.gz").is_file()]
    native = archive.read_gz(source / "meta.json.gz")
    folder = output / rel
    public = archive.read_gz(folder / "meta.json.gz")
    layout = facts.csv_layout(native["columns"]) if native["format"] == "csv" else None
    if (public["columns"] != ([name for name, _, _ in layout] if layout else None)
            or public["projection"] != facts.PROJECTION or public["format"] != spec["format"]
            or public["metadata"] != {"last_updated_on": spec["updated"], "formula_required": "yes indicates omitted formula terms"}):
        raise ValueError("Unexpected public file schema")
    manifest = hashlib.sha256()
    size = 0
    expected = expected_keys(public)
    if {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()} != expected:
        raise ValueError("Unexpected files in staging")
    for key in sorted(expected):
        obj = folder / key
        if obj.is_symlink():
            raise ValueError("Linked object")
        size += obj.stat().st_size
        manifest.update(archive.compact([key, obj.stat().st_size, archive.sha_file(obj)]) + b"\n")
    raw_hash = hashlib.sha256()
    for src, dest in zip_longest(rows(source, native), rows(folder, public)):
        if src is None or dest is None:
            raise ValueError("Missing row")
        raw_hash.update(archive.compact(src) + b"\n")
        codes, values = facts.project(src, layout)
        if dest != {"n": src["n"], "c": codes, "v": values}:
            raise ValueError(f"Price or qualifier mismatch at {spec['id']}:{src['n']}")
    if raw_hash.hexdigest() != native["rows_sha256"]:
        raise ValueError("Native row set changed")
    summary = archive.verify(folder, digest)
    for k in ("sha256", "row_count", "numeric_charge_rows", "format"):
        if native[k] != spec[k] or public[k] != spec[k]:
            raise ValueError(f"Filing mismatch for {k}")
    if any(public[k] != native[k] for k in ("code_count", "uncoded_count")):
        raise ValueError("Code counts changed")
    print("Verified", spec["id"], spec["row_count"], flush=True)
    return dict(spec, **{k: summary[k] for k in ("code_count", "shard_count", "uncoded_count", "rows_sha256", "local_label_rows")},
                public_bytes=size, public_objects=len(expected), public_sha256=manifest.hexdigest(),
                full_price_status="indexed", projection=facts.PROJECTION)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("roots", type=Path, nargs="+")
    parser.add_argument("--jobs", type=int, default=5)
    args = parser.parse_args()
    specs = json.loads(Path(__file__).with_name("facts-files.json").read_text())
    with ProcessPoolExecutor(args.jobs) as pool:
        jobs = [pool.submit(verify, s, args.roots, args.output)
                for s in sorted(specs, key=lambda s: -s["row_count"])]
        files = sorted([job.result() for job in jobs], key=lambda f: f["id"])
    index = args.output / archive.PREFIX / "catalog.json"
    index.write_bytes(archive.compact({"version": 1, "projection": facts.PROJECTION, "files": files}))
