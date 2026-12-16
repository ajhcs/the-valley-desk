"""Count every reported code in the indexed hospital price files.

Usage:
  python3 -B observe.py ARCHIVE OUTPUT.jsonl.gz [--files price-files.json] [--jobs N]

ARCHIVE is a private `hospital-prices/v1` directory whose `files/{sha256}/`
folders hold `meta.json.gz` and `rows/*.json.gz` as described in
../hospital-full-prices/README.md. Each output line is one occurrence:
a file, a reported code system and the code exactly as reported, with the
number of source records carrying it. A record that lists the same code twice
counts once. The output stays private; build.py reads it.
"""

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import gzip
from hashlib import sha256
import json
from pathlib import Path

from normalize import system_key

HERE = Path(__file__).resolve().parent


def scan(folder):
    """Return (meta row count, rows read, Counter[(system, code)]) for one file folder."""
    meta = json.loads(gzip.decompress((folder / "meta.json.gz").read_bytes()))
    counts, rows = Counter(), 0
    for shard in sorted((folder / "rows").iterdir()):
        for row in json.loads(gzip.decompress(shard.read_bytes()))["rows"]:
            rows += 1
            seen = set()
            for entry in row.get("c") or ():
                if isinstance(entry, str):
                    code, system = entry, ""
                elif isinstance(entry, list) and entry and isinstance(entry[0], str):
                    code, system = entry[0], entry[1] if len(entry) > 1 and isinstance(entry[1], str) else ""
                else:
                    raise ValueError(f"{folder.name}: unreadable code entry {entry!r}")
                seen.add((system_key(system), code))
            counts.update(seen)
    return meta["row_count"], rows, counts


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("archive", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--extra-archive", type=Path, action="append", default=[],
                     help="another archive root; a file is read from the first root that holds it")
    cli.add_argument("--files", type=Path, default=HERE / "price-files.json")
    cli.add_argument("--jobs", type=int, default=4)
    args = cli.parse_args()
    if args.output.exists():
        raise SystemExit("output exists; choose a new path")
    listing = json.loads(args.files.read_text())
    roots = [args.archive, *args.extra_archive]
    folder = {f["sha256"]: next((r / "files" / f["sha256"] for r in roots if (r / "files" / f["sha256"]).is_dir()), None)
              for f in listing["files"]}
    present = [f for f in listing["files"] if folder[f["sha256"]]]
    missing = [f["id"] for f in listing["files"] if f not in present]
    with ProcessPoolExecutor(args.jobs) as pool:
        results = list(pool.map(scan, [folder[f["sha256"]] for f in present]))
    lines, files = [], []
    for f, (expected, rows, counts) in zip(present, results):
        if rows != expected:
            raise SystemExit(f"{f['id']}: read {rows} rows, metadata says {expected}")
        files.append({"id": f["id"], "sha256": f["sha256"], "rows": rows, "occurrences": len(counts)})
        for (system, code), n in sorted(counts.items()):
            lines.append(json.dumps({"file": f["id"], "system": system, "code": code, "rows": n},
                                    ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    body = ("\n".join(lines) + "\n").encode()
    args.output.write_bytes(gzip.compress(body, mtime=0))
    receipt = {"archive": str(args.archive) if not args.extra_archive else [str(r) for r in roots], "files_listing_sha256": sha256(args.files.read_bytes()).hexdigest(),
               "files_read": files, "files_missing": missing, "occurrences": len(lines),
               "output_sha256": sha256(body).hexdigest()}
    args.output.with_suffix(".receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps({k: v for k, v in receipt.items() if k != "files_read"}, indent=2))


if __name__ == "__main__":
    main()
