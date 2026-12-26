"""Rebuild the read-only compatibility data for the pre-audit December 24, 2026 release.

git show 321d9bba:scripts/regional-data/code-meanings/drugs/hospital-drug-ratios.jsonl > PATH/ratios.jsonl
python3 -B ops/drug_county_review.py PATH/commons.sqlite PATH/ratios.jsonl > PATH/audit.json
cmp PATH/audit.json src/data/drug-county-review.json
New generations include their own audit in the overview. Never apply these rows to another revision.
"""
import base64
import gzip
import hashlib
import json
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

from code_meanings_d1 import county_comparisons, dumps, read_json, source_file
from regional_commons import COUNTIES

REVISION = "61bb3f6d8d25f2a28b192d22694175a1687c0410dab949e35b17039379a4889c"


def build(path, ratios=None):
    db = sqlite3.connect(path.resolve().as_uri() + "?immutable=1&mode=ro", uri=True)
    db.execute("PRAGMA query_only=ON")
    release = db.execute("SELECT generation,revision FROM code_meaning_release WHERE id=1").fetchone()
    if release[1] != REVISION:
        raise ValueError("Expected the December 24 code-meanings release")
    files = {f["id"]: f for f in read_json("drugs/price-files.json")["files"]}
    heads, pairs = {}, defaultdict(list)
    for body, in db.execute("SELECT body FROM drug_price_drugs WHERE generation=?", (release[0],)):
        row = json.loads(body)
        if "gzip_page" in row:
            row = json.loads(gzip.decompress(base64.b64decode(row["gzip_page"])))
        for f in row["files"]:
            heads[f["file"]] = f
            if files[f["file"]]["publisher"] != f["publisher"]:
                raise ValueError("Publisher mismatch")
    db.close()
    path = ratios or source_file("drugs/hospital-drug-ratios.jsonl", None)
    if hashlib.sha256(path.read_bytes()).hexdigest() != "3b28b5213fae2d10fd4173af9718e250af7f4a464d79e25df1be28caaef55dd8":
        raise ValueError("Expected the reviewed drug ratios")
    with path.open() as rows:
        for raw in rows:
            line = json.loads(raw)
            pairs[line["drug"], line["file"]].append(line)
    _, audit = county_comparisons(COUNTIES, heads, files, pairs)
    return {"revision": REVISION, "audit": audit}


if __name__ == "__main__":
    print(dumps(build(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None)))
