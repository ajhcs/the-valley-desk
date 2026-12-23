"""Create a private exact-code index from the two pinned price projections, offline."""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import ExitStack
import gzip
import hashlib
import json
from pathlib import Path
import re
import tempfile

import archive
import pack_release
import verify_mirror
from finalize import expected_keys

HERE = Path(__file__).resolve().parent
# The primary reader already fills a normal page from one dense shard.
PAGE = 12
MAX_GROUP = 1_000_000


def source_tags(pins):
    """Bind the group index to the same releases that supplied the reviewed catalogs."""
    fields, facts = [json.loads((HERE / name).read_bytes())
                     for name in ("price-release.json", "facts-release.json")]
    for release in (fields, facts):
        hashes = release["bucketHashes"]
        if (release["version"] != 1 or len(hashes) != pack_release.BUCKETS
                or not all(re.fullmatch("[0-9a-f]{64}", h) for h in hashes)
                or release["tag"] != "hospital-prices-" + pack_release.sha(pack_release.compact(hashes))[:24]):
            raise ValueError("Invalid price release manifest")
    if fields["tag"] != pins["legacy_release"]:
        raise ValueError("Unexpected price fields release")
    if (facts["tag"] != pins["facts_release"] or facts["catalogSha256"] != pins["facts_catalog_sha256"]
            or facts.get("r2Only") is not True):
        raise ValueError("Unexpected private price facts release")
    return [fields["tag"], facts["tag"]]


def read_input(base, key):
    path = base
    for part in Path(key).parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("Unexpected link in price projection")
    return path.read_bytes()


def sparse(posting):
    shards = sum(hi - lo + 1 for lo, hi in posting["shards"])
    return shards > 1 and posting["count"] <= PAGE * shards


def check_bucket(bucket):
    if not isinstance(bucket, str) or not re.fullmatch("[0-9a-f]{2}", bucket):
        raise ValueError("Invalid price code bucket")


def group_bucket(bucket, spool, folder, expected):
    check_bucket(bucket)
    # Rows retain their original shard and source order. A block never splits a
    # code, so one directory lookup and one verified range suffice for any page.
    groups = defaultdict(list)
    with spool.open("rb") as source:
        for line in source:
            code, shard, item = json.loads(line)
            groups[code].append([shard, item])
    if groups.keys() != expected.keys():
        raise ValueError("Missing price code")
    parts = {}
    block = {}
    size = 2
    part = 0
    for code, rows in sorted(groups.items()):
        posting = expected[code]
        indices = [s for lo, hi in posting["shards"] for s in range(lo, hi + 1)]
        if len(rows) != posting["count"] or list(dict.fromkeys(s for s, _ in rows)) != indices:
            raise ValueError("Price posting does not match source rows")
        length = len(archive.compact(code)) + 2 + len(archive.compact(rows))
        # Very wide rows remain on the primary reader's bounded path.
        if length + 2 > MAX_GROUP:
            continue
        if size + length > MAX_GROUP:
            archive.gz_json(folder / bucket / f"{part:06d}.json.gz", block)
            block, size, part = {}, 2, part + 1
        parts[code] = part
        block[code] = rows
        size += length
    if block:
        archive.gz_json(folder / bucket / f"{part:06d}.json.gz", block)
    archive.gz_json(folder / (bucket + ".json.gz"), parts)
    return len(parts), sum(len(groups[c]) for c in parts)


def group_file(task):
    source, dest, entry, projection = task
    digest = entry["sha256"]
    if not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest):
        raise ValueError("Invalid price file digest")
    folder = Path("files") / digest
    output = dest / "files" / digest / "groups"
    evidence = {}

    def read(key):
        data = read_input(source, folder / key)
        evidence[key] = [key, len(data), archive.hex_digest(data)]
        return json.loads(gzip.decompress(data))

    meta = read("meta.json.gz")
    if meta["projection"] != projection or meta["sha256"] != digest:
        raise ValueError("Wrong price projection")
    wanted = {}
    for bucket in meta["index_buckets"]:
        # Metadata is read before the full projection digest can be checked.
        # Never let a metadata value supply a path to a spool or published block.
        check_bucket(bucket)
        codes = read(f"codes/{bucket}.json.gz")["codes"]
        for code, posting in codes.items():
            if archive.hex_digest(code.encode())[:2] != bucket:
                raise ValueError("Wrong price code bucket")
            if sparse(posting):
                wanted[code] = (bucket, posting)
    # Partition one file at a time on disk instead of holding every matching row in memory.
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        with ExitStack() as stack:
            streams = {}
            for shard in range(meta["shard_count"]):
                for row in read(f"rows/{shard:06d}.json.gz")["rows"]:
                    for code in dict.fromkeys(pair[0] for pair in row["c"]):
                        if code not in wanted:
                            continue
                        bucket = wanted[code][0]
                        if bucket not in streams:
                            streams[bucket] = stack.enter_context((Path(temp) / bucket).open("wb"))
                        streams[bucket].write(archive.compact([code, shard, row]) + b"\n")
        for key in expected_keys(meta) - evidence.keys():
            read(key)
        # Verify the exact bytes consumed, including every column and qualifier.
        check = hashlib.sha256()
        for key in sorted(evidence):
            check.update(archive.compact(evidence[key]) + b"\n")
        if check.hexdigest() != entry["public_sha256"]:
            raise ValueError("Unpinned price projection")
        postings = defaultdict(dict)
        for code, (bucket, posting) in wanted.items():
            postings[bucket][code] = posting
        stats = [group_bucket(b, Path(temp) / b, output, expected) for b, expected in postings.items()]
    return {"sha256": digest, "codes": sum(n for n, _ in stats), "matches": sum(n for _, n in stats)}


def build(fields, facts, output, workers):
    # The coverage report has its own observation date. Group only the exact
    # pair of projections approved for the active price reader.
    pins = json.loads((HERE / "group-inputs.json").read_bytes())
    sources = source_tags(pins)
    output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        root = Path(temp) / archive.PREFIX
        root.mkdir(parents=True)
        tasks = []
        for path, pin, kind in [(fields, "catalog_sha256", "fields"), (facts, "facts_catalog_sha256", "facts")]:
            base = path / archive.PREFIX
            raw = read_input(path, archive.PREFIX / "catalog.json")
            if archive.hex_digest(raw) != pins[pin]:
                raise ValueError("Expected the reviewed price catalog")
            projection = f"hospital-price-{kind}-v1"
            catalog = json.loads(raw)
            if catalog["projection"] != projection:
                raise ValueError("Unexpected price projection")
            for entry in catalog["files"]:
                if entry["full_price_status"] == "indexed":
                    tasks.append((base, root, entry, projection))
        if len({t[2]["sha256"] for t in tasks}) != len(tasks):
            raise ValueError("Duplicate file across price projections")
        with ProcessPoolExecutor(max_workers=workers) as pool:
            results = list(pool.map(group_file, tasks))
        index = archive.compact({"files": results})
        (root / "catalog.json").write_bytes(index)
        grouped = [[] for _ in range(pack_release.BUCKETS)]
        for path in sorted(root.rglob("*")):
            if path.is_file():
                key = path.relative_to(temp).as_posix()
                bucket = hashlib.sha256(key.encode()).digest()[0] % pack_release.BUCKETS
                grouped[bucket].append((key, path))
        release, _ = pack_release.write_packs(grouped, output)
        receipt = verify_mirror.verify(output, release, archive.hex_digest(index))
        pin = dict(release, r2Only=True, sources=sources)
        (output / "groups-release.json").write_text(json.dumps(pin, indent=2) + "\n")
        return dict(receipt, files=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("fields", "facts", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    print(json.dumps(build(args.fields, args.facts, args.output, args.workers), indent=2))
