"""Check the December 24 payer correction against the original public snapshot.

The archived queries still define the observation window. Replay them first as
published, then substitute the reviewed filing projection and its lab medians.
The two inputs independently determine every byte of the proposed row edits.
No live database, network access or files to generate.
"""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import sys


# The source queries group by these leading columns. A change to any other
# table or a reordered result needs a separate editorial review. Each edit is
# [index, before, after]: a null after removes the row, and a null before adds
# one ahead of the original row at that index.
# The new pooled series is generated and checked separately below.
KEYS = {
    "drug-prices": {"prices": 2, "insurers": 2},
    "insurance-files": {"filed": 6, "hospitals": 1},
    # Each file names a payer and plan once. Their coverage classification is under review.
    "pricing": {"lines": 3},
    "system-prices": {"prices": 2},
}


def check(ok, label):
    if not ok:
        raise ValueError(f"Price review mismatch in {label}")


def project(db, source, glossary):
    """Repeat the loader's ordered digest, keeping only the four queried tables."""
    codes = list(source.code_rows())
    drugs, files, lines, _, pages = source.drug_rows(dict(codes))
    tables = {
        "code_meanings": codes,
        "drug_price_drugs": [((k[0], rank), source.pack_page(body, f"drug {k[0]}")) for k, rank, body in drugs],
        "drug_price_files": files,
        "drug_price_lines": lines,
        "code_meaning_context": [*source.context_rows(), *source.pack_context_pages(pages)],
    }
    digest = hashlib.sha256()
    for table in source.TABLES:
        if table != "code_meanings":
            # Match the original WITHOUT ROWID key order for group_concat.
            keys = source.COLUMNS[table]
            columns = ", ".join(f"{k} {'INTEGER' if k in ('seq', 'rank') else 'TEXT'}" for k in keys)
            primary = keys[:1] if table == "drug_price_drugs" else keys
            db.execute(f"CREATE TABLE {table}({columns}, body TEXT, PRIMARY KEY ({','.join(primary)})) WITHOUT ROWID")
            insert = f"INSERT INTO {table} VALUES ({','.join('?' for _ in range(len(keys)+1))})"
        for key, body in tables[table]:
            text = source.dumps(body)
            digest.update(source.dumps([table, list(key), text]).encode() + b"\n")
            if table != "code_meanings":
                db.execute(insert, (*key, text))
    check(digest.hexdigest() == glossary["revision"], "glossary projection")
    db.execute("""CREATE TABLE reviewed_ratios AS
        SELECT d.drug, d.file, d.body->>'$.display_name' hospital, d.body->>'$.ccn' ccn,
               d.body->>'$.publisher' publisher, d.body->>'$.convention' convention,
               d.body->>'$.updated' updated, j.key kind, j.value->>'$.lines' lines,
               CAST(j.value->>'$.median_of_line_medians' AS REAL) median_ratio
        FROM drug_price_files d, json_each(d.body,'$.kinds') j""")
    db.execute("CREATE INDEX byfile ON reviewed_ratios(file)")


def compare(db, folder, original, prepare):
    spec = (folder / "queries.json").read_bytes()
    pack = json.loads(original)
    edits = {}
    for table, item in json.loads(spec).items():
        label = f"{folder.name}.{table}"
        sql = item["sql"]
        if isinstance(sql, list):
            sql = "\n".join(sql)
        # The original hospital and filing evidence stays in the archive.
        sql = sql.replace("main.commons_records", "archive.commons_records")
        cursor = db.execute(sql.replace("lab.drug_ratios", "reviewed_ratios"))
        data = pack["tables"][table]
        check([x[0] for x in cursor.description] == data["columns"], label + " columns")
        old = data["rows"]
        new = [list(row) for row in cursor]
        if prepare.encoded(new) == prepare.encoded(old):
            continue
        width = KEYS[folder.name].get(table)
        check(width, label + " unexpected change")
        previous = [tuple(row[:width]) for row in old]
        current = {tuple(row[:width]): row for row in new}
        check(len(set(previous)) == len(old) and len(current) == len(new), label + " duplicate keys")
        known = set(previous)
        check([key for key in previous if key in current] == [key for key in current if key in known],
              label + " reordered keys")
        added, waiting = {}, []
        for key, row in current.items():
            if key in known:
                added[key], waiting = waiting, []
            else:
                waiting.append(row)
        edits[table] = []
        for i, (key, row) in enumerate(zip(previous, old)):
            edits[table].extend([i, None, extra] for extra in added.get(key, []))
            if prepare.encoded(row) != prepare.encoded(current.get(key)):
                edits[table].append([i, row, current.get(key)])
        edits[table].extend([len(old), None, extra] for extra in waiting)
        data["rows"] = new
    check(set(edits) == set(KEYS[folder.name]), folder.name + " changed tables")
    asset = dict(query_sha256=prepare.sha(spec), previous_sha256=prepare.sha(original), tables=edits)
    if folder.name == "system-prices":
        # The correction adds a comparison with the pooled median across eligible
        # rows. Use the original file floor and payment limits, changing only
        # the price kind. Never take a median of the subtype medians.
        sql = json.loads(spec)["prices"]["sql"]
        if isinstance(sql, list):
            sql = "\n".join(sql)
        kinds = "r.kind in ('negotiated_other','negotiated_medicare','negotiated_medicaid','cash','gross')"
        check(sql.count(kinds) == 1, "system price kinds")
        pooled = sql.replace(kinds, "r.kind = 'negotiated'") + " order by r.file"
        rows = [list(r) for r in db.execute(pooled.replace("lab.drug_ratios", "reviewed_ratios"))]
        check(len(rows) == len({r[0] for r in rows}) and rows and all(r[1] == "negotiated" for r in rows),
              "pooled files")
        asset["pooled"] = dict(sql=pooled, rows=rows)
        pack["tables"]["prices"]["rows"].extend(rows)
    asset["sha256"] = prepare.sha(prepare.encoded(pack))
    return asset


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="folder containing the public commons.sqlite and lab.sqlite")
    parser.add_argument("--checkout", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args()
    root = args.checkout.resolve(strict=True)
    sys.dont_write_bytecode = True
    sys.path[:0] = [str(root / "scripts/graphics"), str(root / "ops")]
    import prepare
    import code_meanings_d1 as source

    check(prepare.EDITION == "2026-12-24", "observation date")
    review = (prepare.ROOT / "pricing/review.json").read_bytes()
    glossary = json.loads((root / "scripts/filing-index/release.json").read_bytes())["glossary"]
    assets = {}
    with closing(prepare.snapshot(args.snapshot)) as base, closing(sqlite3.connect(":memory:", uri=True)) as db:
        db.execute("PRAGMA temp_store=MEMORY")
        for name, schema in (("commons", "archive"), ("lab", "lab")):
            uri = (args.snapshot / f"{name}.sqlite").resolve(strict=True).as_uri() + "?mode=ro&immutable=1"
            db.execute(f"ATTACH ? AS {schema}", (uri,))
        project(db, source, glossary)
        db.execute("PRAGMA query_only=ON")
        for slug in KEYS:
            folder = prepare.ROOT / slug
            original = prepare.report(base, folder)["edition"]
            check(original == (folder / "edition.json").read_bytes(), slug + " archived bytes")
            assets[slug] = compare(db, folder, original, prepare)

    def digest(name):
        with (source.CODE / name).open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest()

    observed = dict(edition=prepare.EDITION, review="2026-12-27",
                    glossary={k: glossary[k] for k in ("generation", "revision")},
                    ratios_sha256=digest("drugs/hospital-drug-ratios.jsonl"),
                    payer_map_sha256=digest("context/enrollment/out/payer-map.json"), assets=assets)
    check(prepare.encoded(observed) == review, "source digests, original or corrected hashes, or ordered row edits")
    for slug, asset in assets.items():
        print(slug, sum(map(len, asset["tables"].values())), "edits", asset["sha256"])


if __name__ == "__main__":
    main()
