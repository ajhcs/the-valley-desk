"""Stage the unified Commons layer (migration 0010) as one generation of D1 inserts.

The unified layer gives every hospital, price file, county and 340B covered entity one card, resolves
any identifier for them to that card, and indexes their names (and the public titles of billing codes)
for one search. Its inputs are the checked-in files read by three builders:

- `ops/unified_hospitals.py`: hospitals (facility:<CCN>), price files, counties, the hospital list,
  records by track, and the aliases and search names for them;
- `ops/unified_340b.py`: the 340B overview, DSH lanes, covered-entity cards, events, contract
  pharmacies and a per-CCN summary that this loader puts on each hospital card;
- `ops/unified_search.py`: drugs and billing codes.

Output, as for code meanings: NNN-insert.sql files, a guarded flip.sql that switches the release only
when every table holds the expected count, prune.sql, and receipt.json.

    python3 -B ops/commons_unified_d1.py OUT --generation N [--loaded YYYY-MM-DD]
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

STATEMENT_LIMIT = 95_000   # D1 refuses statements over 100,000 bytes
FILE_LIMIT = 4_000_000
BODY_LIMIT = 80_000
TABLES = ("commons_entities", "commons_entity_items", "commons_aliases", "commons_search", "commons_code_search")
COLUMNS = {
    "commons_entities": ("kind", "id", "body"),
    "commons_entity_items": ("kind", "id", "collection", "key", "body"),
    "commons_aliases": ("alias", "kind", "id"),
    "commons_search": ("name", "terms", "kind", "id", "county_fips", "weight"),
    "commons_code_search": ("name", "terms", "kind", "id", "county_fips", "weight"),
}
FTS = frozenset({"commons_search", "commons_code_search"})
CODE_KINDS = frozenset({"code"})
LICENSED_TEXT_SYSTEMS = ("CPT:", "RC:", "CDT:", "APR-DRG:")


class LoadError(Exception):
    pass


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return repr(value)
    text = str(value)
    if "\x00" in text:
        raise LoadError("a value holds a NUL character")
    return "'" + text.replace("'", "''") + "'"


def merge_340b(hospitals, p340b):
    """Put each CCN's 340B summary on its hospital card, list row and county card."""
    by_ccn = p340b.get("by_ccn", {})
    entities = []
    for kind, id_, body in hospitals["entities"]:
        if kind == "hospital":
            summary = by_ccn.get(body.get("ccn"))
            ids = sorted({r["id_340b"] for r in (summary or {}).get("registrations", []) if r.get("id_340b")})
            identifiers = {**(body.get("identifiers") or {}), "id_340b": ids}
            body = {**body, "program_340b": summary or {"status": "none"}, "identifiers": identifiers}
        entities.append((kind, id_, body))
    overview = next((b for k, i, b in p340b["entities"] if k == "340b" and i == ""), {})
    by_county = {c.get("county_fips"): c for c in overview.get("counties", []) if isinstance(c, dict)}
    entities = [(k, i, {**b, "program_340b": by_county.get(i)} if k == "county" else b) for k, i, b in entities]
    items = []
    for kind, id_, collection, key, body in hospitals["items"]:
        if kind == "list" and collection == "rows":
            status = (by_ccn.get(body.get("ccn")) or {}).get("status", "none")
            body = {**body, "has_340b": status}
            if isinstance(body.get("data"), dict):
                body["data"] = {**body["data"], "program_340b": status != "none"}
        items.append((kind, id_, collection, key, body))
    return entities, items


API = "/api/data/v1"


def links_340b(id_, cards):
    """Links on a covered entity's card: its hospital card when it is one, its contracts and its events."""
    out = {"contract_pharmacies": f"{API}/340b/entities/{id_}/contract-pharmacies",
           "events": f"{API}/340b/events?subject_id={id_}",
           "records": f"{API}/records?subject_id={id_}"}
    # Hospitals registered outside the nine counties have no hospital card to link to.
    if ("hospital", id_) in cards:
        out["hospital"] = f"{API}/hospitals/{id_}"
    return out


def gather(builders=None):
    if builders is None:
        import unified_340b
        import unified_hospitals
        import unified_search
        builders = (unified_hospitals.build, unified_340b.build, unified_search.build)
    hospitals, p340b, search = (b(ROOT) for b in builders)
    entities, items = merge_340b(hospitals, p340b)
    cards = {(k, i) for k, i, _b in entities}
    for kind, id_, body in p340b["entities"]:
        if kind == "340b-entity":
            body = {**body, "links": links_340b(id_, cards)}
        entities.append((kind, id_, body))
        cards.add((kind, id_))
    items += p340b["items"]
    aliases = set(hospitals["aliases"]) | set(p340b["aliases"])
    # A hospital that is a covered entity answers its bare CCN on the 340B route too.
    for kind, id_, _b in p340b["entities"]:
        if kind == "340b-entity" and id_.startswith("facility:"):
            aliases.add((id_.split(":", 1)[1].lower(), "340b-entity", id_))
    # The 340B data names a few CCNs (parents outside the region, Reading in Berks) with no hospital card here.
    aliases = sorted(a for a in aliases if a[1] not in ("hospital", "price-file", "county", "340b-entity") or (a[1], a[2]) in cards)
    names = hospitals["search"] + p340b["search"] + list(search)
    return {"entities": entities, "items": items, "aliases": aliases, "names": names}


def check(data):
    seen = set()
    for kind, id_, body in data["entities"]:
        if (kind, id_) in seen:
            raise LoadError(f"duplicate entity {kind} {id_}")
        seen.add((kind, id_))
        if len(dumps(body).encode()) > BODY_LIMIT:
            raise LoadError(f"{kind} {id_}: body over {BODY_LIMIT} bytes")
    keys = set()
    for kind, id_, collection, key, body in data["items"]:
        if (kind, id_, collection, key) in keys:
            raise LoadError(f"duplicate item {kind} {id_} {collection} {key}")
        keys.add((kind, id_, collection, key))
        if len(dumps(body).encode()) > BODY_LIMIT:
            raise LoadError(f"{kind} {id_} {collection} {key}: body over {BODY_LIMIT} bytes")
    for alias, kind, id_ in data["aliases"]:
        if alias != alias.lower() or not alias:
            raise LoadError(f"alias {alias!r} is not lower-case")
        if (kind, id_) not in seen and kind not in ("drug", "code"):
            raise LoadError(f"alias {alias} names a missing {kind} {id_}")
    for row in data["names"]:
        if row["kind"] == "code" and row["id"].startswith(LICENSED_TEXT_SYSTEMS) and row["name"].strip() != row["id"].split(":", 1)[1]:
            raise LoadError(f"licensed descriptor text for {row['id']}")


def table_rows(data):
    small = [n for n in data["names"] if n["kind"] not in CODE_KINDS]
    codes = [n for n in data["names"] if n["kind"] in CODE_KINDS]

    def fts(rows):
        return sorted(((n["name"], n.get("terms") or "", n["kind"], n["id"], n.get("county_fips"), float(n.get("weight", 1.0)))
                       for n in rows), key=lambda r: (r[2], r[3], r[0], r[1]))
    return {
        "commons_entities": sorted(((k, i, dumps(b)) for k, i, b in data["entities"]), key=lambda r: r[:2]),
        "commons_entity_items": sorted(((k, i, c, key, dumps(b)) for k, i, c, key, b in data["items"]), key=lambda r: r[:4]),
        "commons_aliases": [tuple(a) for a in data["aliases"]],
        "commons_search": fts(small),
        "commons_code_search": fts(codes),
    }


def about_of(data, counts):
    kinds = {}
    for kind, _id, _b in data["entities"]:
        kinds[kind] = kinds.get(kind, 0) + 1
    overview = next((b for k, i, b in data["entities"] if k == "340b" and i == ""), {})
    return {"counts": counts, "entities": dict(sorted(kinds.items())),
            "as_of_340b": overview.get("as_of"),
            "source": "ops/commons_unified_d1.py over checked-in scripts/regional-data inputs"}


def stage(out, generation, loaded, data=None):
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise LoadError(f"{out} is not empty")
    data = data or gather()
    check(data)
    tables = table_rows(data)
    out.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    counts, written, chunk, chunk_size, number = {}, [], [], 0, 0

    def flush():
        nonlocal chunk, chunk_size, number
        if not chunk:
            return
        number += 1
        name = f"{number:03d}-insert.sql"
        (out / name).write_text("".join(chunk), encoding="utf-8")
        written.append(name)
        chunk, chunk_size = [], 0

    for table in TABLES:
        rows = tables[table]
        counts[table] = len(rows)
        columns = ("generation",) + COLUMNS[table]
        verb = "INSERT INTO" if table in FTS else "INSERT OR REPLACE INTO"
        head = f"{verb} {table}({','.join(columns)}) VALUES"
        statement = []
        pending_bytes = 0
        for row in rows:
            digest.update(dumps([table, list(row)]).encode() + b"\n")
            values = "(" + ",".join([str(generation)] + [literal(v) for v in row]) + ")"
            value_bytes = len(values.encode())
            if len(head) + value_bytes + 2 > STATEMENT_LIMIT:
                raise LoadError(f"{table} {row[:2]}: a row exceeds the D1 statement limit")
            if statement and len(head) + pending_bytes + value_bytes + 2 > STATEMENT_LIMIT:
                sql = head + ",".join(statement) + ";\n"
                chunk.append(sql); chunk_size += len(sql.encode())
                statement = []
                pending_bytes = 0
                if chunk_size > FILE_LIMIT:
                    flush()
            statement.append(values)
            pending_bytes += value_bytes + 1  # Include the comma before the next row.
        if statement:
            sql = head + ",".join(statement) + ";\n"
            chunk.append(sql); chunk_size += len(sql.encode())
        flush()
    revision = digest.hexdigest()
    about = about_of(data, counts)
    checks = " AND ".join(f"(SELECT COUNT(*) FROM {t} WHERE generation={generation})={counts[t]}" for t in TABLES)
    flip = (f"INSERT INTO commons_unified_release(id,generation,revision,loaded,about) "
            f"SELECT 1,{generation},{literal(revision)},{literal(loaded)},{literal(dumps(about))} WHERE {checks} "
            f"ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,"
            f"loaded=excluded.loaded,about=excluded.about;\n")
    (out / "flip.sql").write_text(flip, encoding="utf-8")
    guard = f"(SELECT generation FROM commons_unified_release WHERE id=1)={generation}"
    # Key ranges on the keyed tables. The search tables have no key on generation, so their prune reads
    # every index row once per load; that is the only scan, and it happens at load time, never per request.
    prune = "".join(f"DELETE FROM {t} WHERE generation{op}{generation} AND {guard};\n" for t in TABLES for op in ("<", ">"))
    (out / "prune.sql").write_text(prune, encoding="utf-8")
    files_out = written + ["flip.sql", "prune.sql"]
    receipt = {"generation": generation, "loaded": loaded, "revision": revision, "counts": counts,
               "files": {name: hashlib.sha256((out / name).read_bytes()).hexdigest() for name in files_out},
               "order": files_out}
    (out / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out")
    parser.add_argument("--generation", type=int, required=True)
    parser.add_argument("--loaded", default=None, help="load date, YYYY-MM-DD (default: today, UTC)")
    args = parser.parse_args(argv)
    if args.generation < 1:
        parser.error("--generation must be positive")
    if args.loaded is None:
        from datetime import datetime, timezone
        args.loaded = datetime.now(timezone.utc).date().isoformat()
    try:
        receipt = stage(args.out, args.generation, args.loaded)
    except LoadError as error:
        print(f"commons_unified_d1: {error}", file=sys.stderr)
        return 2
    print(json.dumps({k: receipt[k] for k in ("generation", "revision", "counts")}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
