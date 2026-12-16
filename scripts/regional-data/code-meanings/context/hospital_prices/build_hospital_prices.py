"""Verify the seven added hospital price files and publish their file-level status.

    python3 -I build_hospital_prices.py [--raw RAW] [--archive ARCHIVE] [--deep] [--check]

RAW is the raw download root (paths in sources.json are relative to it).
ARCHIVE is the private `hospital-prices/v1` root written by
hospital-full-prices/archive.py. The script checks each raw file's bytes and
SHA-256 against sources.json, reads each archived `meta.json.gz` and checks
its source hash and byte count, compares the hash with price-files.json, and
writes out/missing-files.json. `--deep` also replays every archived shard and
index with archive.verify. `--check` compares instead of writing.
No price rows are published: only ids, names, URLs, hashes and counts.
"""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
CODE_MEANINGS = HERE.parent.parent
REGIONAL = CODE_MEANINGS.parent
DEFAULT_RAW = Path("/workspace/build/builderbob/tvd-code-meanings-20261215/raw")
DEFAULT_ARCHIVE = Path("/workspace/build/builderbob/tvd-code-meanings-20261215/prices-extra/hospital-prices/v1")
OUTPUT = HERE / "out" / "missing-files.json"
MISSING_IDS = (
    "24d1344a9d0fd411", "4a6d67332357a216", "552a7bcad5ca5330", "84147779d86f201d",
    "b38dd06063509a07", "d5aa82b7eb8c4ef1", "fc1f5e891b8ae917",
)


def sha_and_size(path):
    digest, size = hashlib.sha256(), 0
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


RIGHTS = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "hospital-full-prices", name)
          for name in ("pa-rights.json", "nj-rights.json")]


def lookup_only(publisher):
    """True when the Commons rights files mark the publisher lookup_only (its URL is not republished)."""
    for path in RIGHTS:
        with open(path, encoding="utf-8") as fh:
            decision = json.load(fh).get(publisher)
        if isinstance(decision, dict) and decision.get("status") == "lookup_only":
            return True
    return False


def url_id(url):
    """The Commons file id: first 16 hex characters of SHA-256 of the exact URL."""
    return hashlib.sha256(url.encode()).hexdigest()[:16]


def status_for(expected_sha, served_sha, meta):
    """Classify one file.

    archived: served bytes equal the indexed file and the archive holds them.
    replaced: the hospital now serves different bytes; those were archived.
    not_archived: no archive folder, or its meta disagrees with the bytes.
    """
    if meta is None or meta.get("sha256") != served_sha:
        return "not_archived"
    return "archived" if served_sha == expected_sha else "replaced"


def read_meta(archive, sha):
    path = archive / "files" / sha / "meta.json.gz"
    if not path.is_file():
        return None
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        return json.load(stream)


def render(value):
    return (json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode()


def build(raw_root, archive, sources, listing, deep=False):
    by_id = {f["id"]: f for f in listing["files"]}
    if sorted(s["file_id"] for s in sources) != sorted(MISSING_IDS):
        raise ValueError("sources.json does not list exactly the seven missing files")
    verify = None
    if deep:
        sys.path.insert(0, str(REGIONAL / "hospital-full-prices"))
        from archive import verify  # repository code, not downloaded data
    rows = []
    for s in sorted(sources, key=lambda r: r["file_id"]):
        if url_id(s["url"]) != s["file_id"]:
            raise ValueError(f"URL does not hash to its file id: {s['file_id']}")
        sha, size = sha_and_size(raw_root / s["path"])
        if (sha, size) != (s["sha256"], s["bytes"]):
            raise ValueError(f"Raw bytes differ from sources.json: {s['path']}")
        meta = read_meta(archive, sha)
        if meta is not None and meta.get("source_bytes") != size:
            raise ValueError(f"Archive byte count differs: {s['file_id']}")
        if deep and meta is not None:
            summary = verify(archive / "files" / sha, sha)
            if summary["row_count"] != meta["row_count"]:
                raise ValueError(f"Archive replay differs: {s['file_id']}")
        expected = by_id[s["file_id"]]
        status = status_for(expected["sha256"], sha, meta)
        rows.append({
            "id": s["file_id"],
            "name": expected["name"],
            "publisher": expected["publisher"],
            "updated": expected["updated"],
            "url": None if lookup_only(expected["publisher"]) else s["url"],
            "url_withheld": "publisher terms limit reuse; the Commons links to the hospital page instead"
                            if lookup_only(expected["publisher"]) else None,
            "expected_sha256": expected["sha256"],
            "archived_sha256": sha if meta is not None else None,
            "source_bytes": size,
            "row_count": meta["row_count"] if meta is not None else None,
            "code_count": meta["code_count"] if meta is not None else None,
            "format": meta["format"] if meta is not None else None,
            "status": status,
        })
    counts = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {
        "note": ("The seven indexed price files that were absent from the private archive used by "
                 "the drug ratios, fetched December 15, 2026 and archived with hospital-full-prices/archive.py. "
                 "File-level facts only; no price rows."),
        "price_files_listing": "code-meanings/price-files.json",
        "status_counts": dict(sorted(counts.items())),
        "total_rows": sum(r["row_count"] or 0 for r in rows),
        "files": rows,
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--raw", type=Path, default=DEFAULT_RAW)
    cli.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    cli.add_argument("--deep", action="store_true")
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    sources = json.loads((HERE / "sources.json").read_text())
    listing = json.loads((CODE_MEANINGS / "price-files.json").read_text())
    data = render(build(args.raw, args.archive, sources, listing, args.deep))
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_bytes() != data:
            raise SystemExit(f"{OUTPUT} differs from a fresh build")
        print("check ok")
        return
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_bytes(data)
    print("wrote", OUTPUT)


if __name__ == "__main__":
    main()
