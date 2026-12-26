"""Make reviewed, dated graphic inputs from a read-only public Commons edition.

Only used by editors. The Worker never loads a database snapshot, runs these
queries or accepts SQL. Normal builds verify and use the checked-in results.
"""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys
import time

ROOT = Path(__file__).resolve().parents[2] / "graphics"
EDITION = json.loads((ROOT / "edition.json").read_text())["edition"]
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}$")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()


def snapshot(folder):
    # This edition has no separate bindings, raw research listings or patient records.
    def file(name):
        return (folder / (name + ".sqlite")).resolve(strict=True).as_uri() + "?mode=ro&immutable=1"
    db = sqlite3.connect(file("commons"), uri=True)
    db.execute("ATTACH ? AS lab", (file("lab"),))
    db.execute("PRAGMA query_only=ON")
    db.execute("PRAGMA temp_store=MEMORY")
    return db


def report(db, folder):
    path = folder / "queries.json"
    spec = json.loads(path.read_bytes())
    files = {"edition": {}}
    for name, query in spec.items():
        if not NAME.fullmatch(name) or query.get("params"):
            raise ValueError(f"{name}: expected one named, self-contained table")
        part = query.get("file", "edition")
        if not NAME.fullmatch(part) or part in {"queries", "catalog", "sources"}:
            raise ValueError(f"{name}: invalid file")
        if "records" in query:
            # Individually checked return pairs and announcement links are
            # editorial records. No query against the live roster can infer them.
            if query["records"] != name or name == part or set(query) != {"records", "sha256"}:
                raise ValueError(f"{name}: invalid reviewed input")
            raw = (folder / (name + ".json")).read_bytes()
            records = json.loads(raw)
            if not records or sha(raw) != query["sha256"] or len({r["id"] for r in records}) != len(records):
                raise ValueError(f"{name}: review record identities and bytes")
            cols = list(records[0])
            if not all(set(r) == set(cols) for r in records):
                raise ValueError(f"{name}: inconsistent columns")
            files[part][name] = {"columns": cols, "rows": [[r[c] for c in cols] for r in records]}
            continue
        sql = query["sql"]
        if isinstance(sql, list):
            sql = "\n".join(sql)
        start = time.monotonic()
        db.set_progress_handler(lambda: time.monotonic() - start > 90, 20_000)
        try:
            cursor = db.execute(sql)
            cols = [item[0] for item in cursor.description]
            if len(set(cols)) != len(cols):
                raise ValueError(f"{name}: duplicate column names")
            rows = cursor.fetchmany(250_001)
        finally:
            db.set_progress_handler(None, 0)
        if len(rows) > 250_000:
            raise ValueError(f"{name}: table needs partitioning")
        files.setdefault(part, {})[name] = {"columns": cols, "rows": rows}
    return {part: encoded(dict(
        graphic=folder.name, edition=EDITION, query_sha256=sha(path.read_bytes()),
        tables=groups,
    )) for part, groups in files.items()}


HOSPITAL_GRAPHICS = ("emergency-visits", "patient-surveys")


def hospital_links():
    """Ship only IDs that can open the 2025 results shown by the initial controls."""
    eligible = {}
    for slug in HOSPITAL_GRAPHICS:
        edition = json.loads((ROOT / slug / "edition.json").read_bytes())
        if edition["edition"] != EDITION or edition["graphic"] != slug:
            raise ValueError(f"{slug}: wrong hospital edition")
        table = edition["tables"]["hospitals"]
        if slug == "patient-surveys" and edition["tables"]["span"]["rows"][0][:2] != ["2025-01-01", "2025-12-31"]:
            raise ValueError("Review patient survey dates in profile links")
        ids = []
        for values in table["rows"]:
            row = dict(zip(table["columns"], values, strict=True))
            if row["status"] != "open" or not re.fullmatch(r"facility:[0-9A-Z]{6}", row["id"]):
                continue
            if slug == "emergency-visits":
                visit = json.loads(row["m"]).get("OP_18b") or {}
                if not isinstance(visit.get("v"), (int, float)) or visit["v"] < 0:
                    continue
                if (visit["from"], visit["to"]) != ("2025-01-01", "2025-12-31"):
                    raise ValueError("Review emergency visit dates in profile links")
            else:
                # A published small sample can be read even when excluded from ranks.
                survey = json.loads(row["v"])
                if not row["surveys"] or int(row["surveys"]) <= 0:
                    continue
                results = (survey.get("H_RECMND_DY"), survey.get("H_COMP_1_A_P"))
                if not all(isinstance(p, (int, float)) and 0 <= p <= 100 for p in results):
                    continue
            ids.append(row["id"])
        eligible[slug] = sorted(ids)
    return encoded(eligible)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("slugs", nargs="*")
    parser.add_argument("--write", action="store_true", help="Write the reviewed source tables instead of comparing")
    args = parser.parse_args()
    available = {f.parent.name: f.parent for f in sorted(ROOT.glob("*/queries.json"))}
    failed = 0
    with closing(snapshot(args.snapshot)) as db:
        for slug in args.slugs or available:
            try:
                folder = available[slug]
                files = report(db, folder)
                for key, raw in files.items():
                    if len(raw) > 8_000_000:
                        raise ValueError(f"{key}: split the download first")
                    dest = folder / (key + ".json")
                    if args.write:
                        dest.write_bytes(raw)
                    elif not dest.exists() or raw != dest.read_bytes():
                        raise ValueError(f"{key}: data changed")
                    print(f"{slug}/{key} {len(raw):,} bytes {sha(raw)}", flush=True)
            except (KeyError, TypeError, ValueError, OSError, sqlite3.Error) as e:
                print(slug, str(e), file=sys.stderr)
                failed += 1
    if not failed and (not args.slugs or set(args.slugs).intersection(HOSPITAL_GRAPHICS)):
        dest = ROOT / "hospital-links.json"
        raw = hospital_links()
        if args.write:
            dest.write_bytes(raw)
        elif not dest.exists() or raw != dest.read_bytes():
            print("hospital-links.json: hospital coverage changed", file=sys.stderr)
            return True
        print(f"hospital-links.json {len(raw):,} bytes {sha(raw)}")
    return bool(failed)


if __name__ == "__main__":
    sys.exit(main())
