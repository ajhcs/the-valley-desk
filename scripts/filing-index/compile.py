"""Compile a verified filing comparison from one read-only D1 snapshot."""

import argparse
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from functools import lru_cache
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import struct

# Match the public projection in ops/code_price_links.py. Local descriptions
# or unexpected spellings must never enter a downloadable code dictionary.
CODE_TEXT = re.compile(r"[A-Za-z0-9'+][A-Za-z0-9 '.:_/#()+\-]{0,95}")


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def digest(data):
    return sha256(data).hexdigest()


@lru_cache(None)
def spelling(key, reported):
    """An empty recipe copies the full key. Other recipes mix offsets and literals."""
    recipe = []
    if key != reported:
        for op, i, j, lo, hi in SequenceMatcher(None, key, reported, autojunk=False).get_opcodes():
            if op == "equal":
                recipe.extend(range(i, j))
            elif op in ("insert", "replace"):
                recipe.append(reported[lo:hi])
    return tuple(recipe)


def ordinals(items):
    return {item: i for i, (item, _) in enumerate(Counter(items).most_common())}


def u16(values):
    return b"".join(struct.pack("<H", value) for value in values)


def compile_index(db):
    db.execute("BEGIN")
    build = db.execute("""SELECT b.generation, b.revision, b.loaded, b.file_count,
                                 b.code_count, b.posting_count
        FROM code_price_link_release l JOIN code_price_link_builds b
        ON b.generation=l.generation AND b.revision=l.revision
        WHERE l.id=1 AND b.sealed=1""").fetchone()
    if not build:
        raise ValueError("No active sealed filing index")
    generation, revision, day, count, num_keys, num_links = build
    active = db.execute("SELECT generation,revision,about FROM code_meaning_release WHERE id=1").fetchone()
    if not active:
        raise ValueError("No active glossary")
    glossary = dict(generation=active[0], revision=active[1], systems=json.loads(active[2])["systems"])
    eligible = {f"{system}:{code}" for system, code in db.execute(
        "SELECT system,code FROM code_meanings WHERE generation=?", (active[0],)) if system in glossary["systems"]}
    files = []
    for fid, file_hash, publisher, fields in db.execute("""
        SELECT f.id, f.sha256, s.publisher, r.fields FROM code_price_files f
        JOIN commons_records r ON r.id=f.record_id AND r.source_id=f.source_id
        JOIN commons_sources s ON r.track=s.track AND r.source_id=s.source_id
        WHERE f.generation=? AND r.track='hospital-prices' AND s.active=1
          AND r.record_type='hospital-price-file' AND r.status='reported'
        ORDER BY f.id""", (generation,)):
        data = json.loads(fields)
        if (data.get("full_price_status") != "indexed" or data.get("sha256") != file_hash
                or digest(data["mrf_url"].encode())[:16] != fid):
            raise ValueError("Filing identity changed")
        files.append([fid, file_hash, publisher, [site["location"] for site in data["locations"]]])
    if len(files) != count or count < 1:
        raise ValueError("Incomplete filing set")
    word_bytes = max(10, (count + 7) // 8)
    positions = {file[0]: i for i, file in enumerate(files)}
    prefix = bytearray()
    prior = ""
    shapes = []
    links = 0
    for key, source in db.execute("""SELECT key,postings FROM code_price_postings
                                     WHERE generation=? ORDER BY key""", (generation,)):
        if key not in eligible or not key.isascii() or not CODE_TEXT.fullmatch(key.partition(":")[2]):
            raise ValueError("Unsupported key")
        common = len(os.path.commonprefix([key, prior]))
        prefix.extend(bytes([common]) + key[common:].encode() + b"\0")
        prior = key
        name = key.split(":", 1)[1]
        masks = defaultdict(int)
        postings = json.loads(source)
        if not postings:
            raise ValueError("Empty code posting")
        for fid, raw in postings:
            if fid not in positions or not CODE_TEXT.fullmatch(raw):
                raise ValueError("Unexpected filing or code text")
            recipe = spelling(name, raw)
            bit = 1 << positions[fid]
            if masks[recipe] & bit:
                raise ValueError("Duplicate posting")
            masks[recipe] |= bit
            links += 1
        shapes.append(tuple(sorted(((mask, fmt) for fmt, mask in masks.items()),
                                   key=lambda pair: (pair[0], repr(pair[1])))))
    if (len(shapes), links) != (num_keys, num_links):
        raise ValueError("Index counts do not match the sealed release")

    patterns = ordinals(shapes)
    formats = ordinals(fmt for shape in shapes for _, fmt in shape)
    bitsets = ordinals(mask for shape in shapes for mask, _ in shape)
    entries = []
    for pattern in patterns:
        entries.append(len(pattern))
        for mask, fmt in pattern:
            entries.extend([bitsets[mask], formats[fmt]])
    parts = [
        compact(dict(generation=generation, day=day, revision=revision, files=files, formats=list(formats))),
        bytes(prefix),
        u16(patterns[shape] for shape in shapes),
        b"".join(mask.to_bytes(word_bytes, "little") for mask in bitsets),
        u16(entries),
    ]
    raw = b"TVD1" + struct.pack("<5I", *map(len, parts)) + b"".join(parts)
    block = gzip.compress(raw, compresslevel=7, mtime=0)
    version = dict(generation=generation, revision=revision, sha256=digest(block),
                   files=count, codes=len(shapes), links=links, bytes=len(block))
    return block, dict(version=version, filingMetadataSha256=digest(compact(files)), glossary=glossary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("output", type=Path, help="New private file outside the checkout")
    args = parser.parse_args()
    os.umask(0o077)
    if args.output.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error("Keep private data outside the checkout")
    source = sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        payload, receipt = compile_index(source)
    finally:
        source.close()
    with args.output.open("xb") as stream:
        stream.write(payload)
    print(json.dumps(receipt, indent=2))
