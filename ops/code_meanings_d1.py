#!/usr/bin/env python3
"""Stage the code meanings, drug price ratios and context for D1 (migrations-data/0009).

    python3 -B ops/code_meanings_d1.py OUT --generation N [--loaded YYYY-MM-DD]

OUT must be empty or absent. It receives numbered insert files for generation N, `flip.sql`,
`prune.sql` and `receipt.json`. Apply the insert files in order, then `flip.sql`, then check that
`code_meaning_release` names generation N before applying `prune.sql`. N must differ from the
generation being served (read it with `SELECT generation FROM code_meaning_release`).

Every row is precomputed here so the Worker only reads by key. The same inputs and arguments give
byte-identical files.
"""
import argparse
import hashlib
import json
import os
import sys
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_EVEN
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "scripts/regional-data/code-meanings"
STATEMENT_LIMIT = 95_000   # D1 refuses statements over 100,000 bytes
FILE_LIMIT = 4_000_000
TABLES = ("code_meanings", "drug_price_drugs", "drug_price_files", "drug_price_lines", "code_meaning_context")
NOTICE = ("CPT codes are listed with their Restructured BETOS category only; CPT descriptors belong to the "
          "American Medical Association and are not published. HCPCS Level II, MS-DRG, NDC, RxNorm and ASP "
          "data come from CMS, FDA and NLM public files.")

# Context sections: (section, path, {collection: key fields | None for sequence numbers | "dict" for a mapping's keys}).
# Collections not named stay in the section's description row. "drop" leaves a field out (it is served elsewhere).
CONTEXT = (
    ("code-outcomes", "out/summary.json", {"by_file": "dict"}),
    ("drug-ratios", "drugs/summary.json", {"regional_by_drug": "drop"}),
    ("file-conventions", "drugs/conventions.json", {"": "dict"}),
    ("price-files", "price-files.json", {"files": ["id"]}),
    ("county-population", "context/population/out/county-population.json", {"counties": ["fips"]}),
    ("county-burden", "context/disease/out/county-burden.json", {"counties": "dict", "cancer": "dict", "places": "dict"}),
    ("drug-conditions", "context/disease/out/drug-conditions.json", {"drugs": ["code"], "categories": "dict"}),
    ("geovar-part-b-drugs", "context/geovar/out/geovar-part-b-drugs.json", {
        "carrier_drug_set": ["geo", "year", "billing_code"], "carrier_drugs": ["geo", "year"], "series": ["geo", "year"],
        "trends": ["geo"], "geographies": ["key"], "sources": None}),
    ("drug-ccr", "context/hcris/out/drug-ccr.json", {"hospitals": ["ccn"], "price_files": ["id"]}),
    ("estimated-cost-ratios", "context/hcris/out/estimated-cost-ratios.json", {"files": ["id"], "hospitals": ["ccn"]}),
    ("ma-enrollment", "context/enrollment/out/ma-enrollment.json", {
        "counties": ["fips"], "groups": None, "parents": ["parent_organization"], "plans": ["contract_id", "plan_id"]}),
    ("medicaid-enrollment", "context/enrollment/out/medicaid-enrollment.json", {}),
    ("payer-map", "context/enrollment/out/payer-map.json", {"names": None, "unclear": None}),
    ("missing-files", "context/hospital_prices/out/missing-files.json", {"files": ["id"]}),
    ("ma-part-b-drug-cost-sharing", "context/patient_cost/out/ma-part-b-drug-cost-sharing.json", {"plan_years": "plan_years"}),
    ("marketplace-data-access", "context/patient_cost/out/marketplace-data-access.json", {"findings": None}),
    ("medicare-coinsurance", "context/patient_cost/out/medicare-coinsurance.json", {"drugs": ["code"]}),
    ("hospital-quality", "context/quality/out/hospital-quality.json", {"hospitals": ["ccn"], "price_files": ["id"]}),
)


class LoadError(Exception):
    pass



def unmarked(body):
    """A context item that copies a drug's Part B names gets the same cleanup as the drug rows."""
    if not isinstance(body, dict) or not any(isinstance(body.get(k), str) and body[k].endswith("*") for k in ("brand", "generic")):
        return body
    return {**body, "brand": unmark(body.get("brand")), "generic": unmark(body.get("generic")), "cms_asterisk": True}


def unmark(name):
    return name.rstrip("*").strip() or None if name else name

def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def read_json(path):
    with open(CODE / path, encoding="utf-8") as handle:
        return json.load(handle)


def read_lines(path):
    with open(CODE / path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def median(values):
    ordered = sorted(values)
    middle = len(ordered) // 2
    value = ordered[middle] if len(ordered) % 2 else (ordered[middle - 1] + ordered[middle]) / 2
    return str(value.quantize(Decimal("0.0001"), rounding=ROUND_HALF_EVEN))


# Revenue codes (NUBC), APR-DRG (Solventum) and CDT (ADA): only code parts and our own labels may be served.
LICENSED_SYSTEMS = frozenset({"RC", "APR-DRG", "CDT"})
USAGE_FIELDS = frozenset({"files", "occurrence_rows", "reported_as", "outcomes"})
LICENSED_FIELDS = frozenset({"group", "label", "label_source", "range", "drg", "severity", "severity_label", "mdc",
                             "versions", "sources"})


def code_rows():
    rbcs = read_json("out/rbcs.json")
    rxnorm = read_json("out/rxnorm.json")
    products = {p.pop("id"): p for p in read_lines("out/fda-products.jsonl")}
    ndcs, codes = defaultdict(list), defaultdict(list)
    for edge in read_lines("out/edges.jsonl"):
        ndcs[edge["from"]].append({"ndc": edge["to"].split(":", 1)[1], "terms": edge["terms"]})
        codes[edge["to"]].append({"code": edge["from"], "terms": edge["terms"]})
    for row in read_lines("out/codes.jsonl"):
        key = row.pop("key")
        system, code = key.split(":", 1)
        if system == "CPT" and ("descriptor" in row or "short_descriptor" in row):
            raise LoadError(f"{key}: a CPT descriptor would be published")
        if system in LICENSED_SYSTEMS and set(row) - USAGE_FIELDS - LICENSED_FIELDS:
            raise LoadError(f"{key}: fields beyond code parts and our labels: {sorted(set(row) - USAGE_FIELDS - LICENSED_FIELDS)}")
        if "rbcs" in row:
            row["rbcs"] = {"id": row["rbcs"], **rbcs[row["rbcs"]]}
        if "fda_product" in row:
            row["fda_product"] = {"id": row["fda_product"], **products[row["fda_product"]]}
        for field in ("ingredients", "rxcui"):
            if field in row:
                row[field] = [{"rxcui": c, **rxnorm.get(c, {})} for c in row[field]]
        if key in ndcs:
            row["crosswalk_ndcs"] = sorted(ndcs[key], key=lambda e: e["ndc"])
        if key in codes:
            row["crosswalk_codes"] = sorted(codes[key], key=lambda e: e["code"])
        yield (system, code), row


def drug_rows():
    drug_set = read_json("drugs/drug-set.json")
    summary = read_json("drugs/summary.json")
    conventions = read_json("drugs/conventions.json")
    files = {f["id"]: f for f in read_json("price-files.json")["files"]}
    lines = read_lines("drugs/hospital-drug-ratios.jsonl")
    by_pair = defaultdict(list)
    for line in lines:
        by_pair[(line["drug"], line["file"])].append(line)
    known = {d["code"] for d in drug_set["drugs"]}
    unknown = {drug for drug, _ in by_pair} - known
    if unknown:
        raise LoadError(f"ratio lines for drugs outside the drug set: {sorted(unknown)}")
    # CMS ends some Part B names with an asterisk, a footnote mark: serve the name without it and keep the mark as a flag.
    drug_set = {**drug_set, "drugs": [{**d, "brand": unmark(d["brand"]), "generic": unmark(d["generic"]),
                                       "cms_asterisk": any((d[k] or "").endswith("*") for k in ("brand", "generic"))}
                                      for d in drug_set["drugs"]]}
    names = {d["code"]: {k: d[k] for k in ("rank", "brand", "generic")} for d in drug_set["drugs"]}
    hospitals = defaultdict(set)
    for drug, file in by_pair:
        hospitals[drug].add(file)
    drugs = []
    for entry in drug_set["drugs"]:
        regional = summary["regional_by_drug"].get(entry["code"])
        drugs.append(((entry["code"],), entry["rank"], {**entry, "regional": regional, "price_files": len(hospitals[entry["code"]])}))
    file_rows, line_rows = [], []
    for (drug, file), group in sorted(by_pair.items()):
        if file not in files:
            raise LoadError(f"ratio lines for an unknown price file: {file}")
        kinds = defaultdict(list)
        for line in group:
            kinds[line["kind"] if line["kind"] != "negotiated" else "negotiated_" + line["plan_type"]].append(line)
        rollup = {kind: {
            "lines": len(rows), "amounts": sum(r["amounts"] for r in rows),
            "min_ratio": str(min(Decimal(r["min_ratio"]) for r in rows)),
            "median_of_line_medians": median([Decimal(r["median_ratio"]) for r in rows]),
            "max_ratio": str(max(Decimal(r["max_ratio"]) for r in rows)),
        } for kind, rows in sorted(kinds.items())}
        meta = files[file]
        file_rows.append(((drug, file), {"drug": drug, **names[drug], "file": file, "name": meta["name"], "publisher": meta["publisher"],
                                         "updated": meta["updated"], "convention": conventions.get(file, {}).get("decision"),
                                         "kinds": rollup}))
        for seq, line in enumerate(group):
            line_rows.append(((drug, file, seq), {k: v for k, v in line.items() if k not in ("drug", "file")}))
    return drugs, file_rows, line_rows, summary


def context_rows():
    def keyed(items, fields, collection, section):
        seen, out = defaultdict(int), []
        for index, item in enumerate(items):
            key = f"{index:05d}" if fields is None else "-".join(str(item[f]) for f in fields)
            seen[key] += 1
            if seen[key] > 1:
                raise LoadError(f"{section}.{collection}: duplicate key {key}")
            out.append((collection, key, item))
        return out

    for section, path, splits in CONTEXT:
        document = read_json(path)
        rows, meta = [], {}
        if "" in splits:
            rows = [("files", k, v) for k, v in sorted(document.items())]
            document = {}
        for name, value in document.items():
            split = splits.get(name)
            if split is None and name not in splits:
                meta[name] = value
            elif split == "drop":
                meta[name] = "served by /api/data/v1/drug-prices"
            elif split == "dict":
                rows += [(name, k, v) for k, v in sorted(value.items())]
            elif split == "plan_years":
                for year in value:
                    head = {k: v for k, v in year.items() if k != "plans"}
                    rows.append((name, str(year["plan_year"]), head))
                    rows += keyed(year["plans"], ["bid_id"], f"plans-{year['plan_year']}", section)
            else:
                rows += keyed(value, split, name, section)
        meta["source_path"] = "scripts/regional-data/code-meanings/" + path
        out = [piece for collection, key, body in rows for piece in fit(collection, key, unmarked(body))]
        collections = defaultdict(int)
        for collection, _, _ in out:
            collections[collection] += 1
        meta["collections"] = dict(sorted(collections.items()))
        yield (section, "", ""), meta
        for collection, key, body in out:
            yield (section, collection, key), body


ITEM_LIMIT = 80_000


def fit(collection, key, body):
    """An item too large for one statement becomes a pointer row plus a sub-collection of its parts."""
    if len(dumps(body).encode()) <= ITEM_LIMIT:
        return [(collection, key, body)]
    if isinstance(body, list):
        parts = [(f"{i:05d}", v) for i, v in enumerate(body)]
    elif isinstance(body, dict):
        parts = sorted(body.items())
    else:
        raise LoadError(f"{collection}/{key}: an indivisible value exceeds the D1 statement limit")
    child = f"{collection}/{key}"
    pieces = [(collection, key, {"split_into": child, "parts": len(parts)})]
    for part_key, value in parts:
        pieces += fit(child, part_key, value)
    return pieces


def literal(value):
    if isinstance(value, int):
        return str(value)
    text = str(value)
    if "\x00" in text:
        raise LoadError("a value holds a NUL character")
    return "'" + text.replace("'", "''") + "'"


COLUMNS = {
    "code_meanings": ("system", "code"),
    "drug_price_drugs": ("drug", "rank"),
    "drug_price_files": ("drug", "file"),
    "drug_price_lines": ("drug", "file", "seq"),
    "code_meaning_context": ("section", "collection", "key"),
}


def stage(out, generation, loaded):
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise LoadError(f"{out} is not empty")
    out.mkdir(parents=True, exist_ok=True)
    drugs, files, lines, ratio_summary = drug_rows()
    tables = {
        "code_meanings": [(k, b) for k, b in code_rows()],
        "drug_price_drugs": [((k[0], rank), b) for k, rank, b in drugs],
        "drug_price_files": files,
        "drug_price_lines": lines,
        "code_meaning_context": list(context_rows()),
    }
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
        columns = ("generation",) + COLUMNS[table] + ("body",)
        head = f"INSERT OR REPLACE INTO {table}({','.join(columns)}) VALUES"
        statement = []
        for key, body in rows:
            text = dumps(body)
            digest.update(dumps([table, list(key), text]).encode() + b"\n")
            values = "(" + ",".join([str(generation)] + [literal(k) for k in key] + [literal(text)]) + ")"
            if len(head) + len(values.encode()) + 2 > STATEMENT_LIMIT:
                raise LoadError(f"{table} {key}: a row exceeds the D1 statement limit")
            if statement and len(head) + sum(len(v.encode()) + 1 for v in statement) + len(values.encode()) + 2 > STATEMENT_LIMIT:
                sql = head + ",".join(statement) + ";\n"
                chunk.append(sql); chunk_size += len(sql.encode())
                statement = []
                if chunk_size > FILE_LIMIT:
                    flush()
            statement.append(values)
        if statement:
            sql = head + ",".join(statement) + ";\n"
            chunk.append(sql); chunk_size += len(sql.encode())
        flush()
    revision = digest.hexdigest()
    sections = {}
    for (section, collection, _key), body in tables["code_meaning_context"]:
        if collection == "":
            sections[section] = {"collections": body["collections"], "about": body.get("about")}
    systems = sorted({system for (system, _code), _body in tables["code_meanings"]})
    about = {"counts": counts, "systems": systems, "context_sections": sections, "notice": NOTICE, "references": ratio_summary["references"],
             "rule": ratio_summary["rule"], "band": ratio_summary["band"],
             "source": "scripts/regional-data/code-meanings"}
    checks = " AND ".join(f"(SELECT COUNT(*) FROM {t} WHERE generation={generation})={counts[t]}" for t in TABLES)
    flip = (f"INSERT INTO code_meaning_release(id,generation,revision,loaded,about) "
            f"SELECT 1,{generation},{literal(revision)},{literal(loaded)},{literal(dumps(about))} WHERE {checks} "
            f"ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,"
            f"loaded=excluded.loaded,about=excluded.about;\n")
    (out / "flip.sql").write_text(flip, encoding="utf-8")
    guard = f"(SELECT generation FROM code_meaning_release WHERE id=1)={generation}"
    # Two key ranges rather than generation<>N, which cannot use the primary key and would read every row.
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
        print(f"code_meanings_d1: {error}", file=sys.stderr)
        return 2
    print(json.dumps({k: receipt[k] for k in ("generation", "revision", "counts")}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
