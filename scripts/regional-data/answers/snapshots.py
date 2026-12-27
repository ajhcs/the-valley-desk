"""Rebuild the v1 answer tables offline. Run --check by default or --write to ADD missing files.

Requires Python 3.12, pyarrow==25.0.1 and duckdb==1.5.5. No requests or extension downloads.
Only fixed, approved public inputs are in scope. New data needs a new reviewed version.
"""
from __future__ import annotations

import argparse
import csv
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
import re

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq


SITE = "https://thevalleydesk.org"
BASE = SITE + "/data-answers/"
ROOT = Path(__file__).resolve().parents[3] / "public/data-answers"
INDEX = "tables.v1.json"
PLACES = "county-coverage/2025"
CENSUS = "poverty-insurance/2020-2024"
EARLY = "overdoses/2025-04-29"
LATER = "overdoses/2026-05-11"
# Versioned sources verified against the public files, including the original richer PLACES Parquet.
PINS = {
    PLACES: {
        "answer.json": "ac25d3443e8367289c8edcabf8b43c2f903e3aed63472302f33207eeac742d06",
        "grid.csv": "d72379e340115fc95225120f78a6b46d30301087803e4ae1a6575becc88cc182",
        "coverage.csv": "9af5aab82be915b61b58874451b982bbed0b83b82dd0644913e3e1008a2b6afb",
        "observations.csv": "616741de3573f89e7b771994732e3225a2a0761d1c2ff2476bf2ea1da4b31577",
        "sleep.csv": "e41ba9dcde3d9e6795060727a6d98d6573b038ebd5bfd3a53a6e17513d1815a1",
        "places.parquet": "ca88426a8900af150366109dd1b73f88d53e81f3af65f77ec572da48c0b4b309",
    },
    CENSUS: {
        "source.json": "313a3b6d9a1a281d4367f30fc6d0f89beb08a5948ec3877390650033f5599d50",
        "counties.csv": "a2bb2e172005b7851937af87c37dde2b4ba2f2fb7c02c532484440e789d95b5d",
        "census.csv": "0cb02e039e622349939b4b14449e312328ecda89d8c86bf9cb6d3ab403bcef39",
    },
    EARLY: {
        "answer.json": "336d3a86296716bb720809bd1ec47c0fa92ece980778e1eb8259a0748f9b1e75",
        "counts.csv": "d4205c948b0545e62182a2d91cd78684448f4e59105c3935a1243193b761dfbe",
    },
    LATER: {
        "answer.json": "cb5a8df2215d0b364c4dd72118c05675e404da17a556fe6f07d53a0efc199033",
        "counts.csv": "1e0cb6dd9d5ced284801d50bce5cd4f942b12f0c6121951e3a82cee5e5475d10",
    },
}
# A key identifies a row within a single dated edition. The same year can occur in two editions.
GRID_KEY = "indicator form survey_year county_fips"
TABLES = {
    "grid": (720, GRID_KEY, "County, survey year, indicator and prevalence form. Missing estimates retain their coverage code."),
    "observations": (370, GRID_KEY, "Reported grid rows with links to CDC data and the Desk release record."),
    "sleep": (9, GRID_KEY, "Age-adjusted short sleep prevalence for each county, 2022 survey."),
    "coverage": (40, "indicator survey_year", "County coverage by indicator and survey year. A county needs both prevalence forms."),
    "counties": (135, "county_fips period age income_line", "County, age and poverty band. Shares are percentages and their 90% margins are percentage points."),
    "census": (1458, "GEO_ID period", "C27016 estimates (E) and 90% margins (M) by county or tract. Filter geo_type before aggregation. Counties and tracts overlap."),
    "counts": (3, "record_id year", "Annual unintentional drug overdose deaths occurring in Philadelphia. Use one evidence cutoff. A direction alone supplies no count."),
}
TYPES = {
    "VARCHAR": (pa.string(), str),
    "BIGINT": (pa.int64(), int),
    "DECIMAL(5,1)": (pa.decimal128(5, 1), Decimal),
    "DECIMAL(12,5)": (pa.decimal128(12, 5), Decimal),
}
MIME = {"csv": "text/csv", "json": "application/json", "parquet": "application/vnd.apache.parquet"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def column_type(name, column):
    if column in {"estimate", "low95", "high95", "change_percent"}:
        return "DECIMAL(5,1)"
    if column in {"share_pct", "share_moe90_pp"}:
        return "DECIMAL(12,5)"
    if (column in {"survey_year", "pa_counties", "nj_counties", "counties_both_forms",
                   "year", "count", "change_count", "income_line", "population_moe90", "uninsured", "uninsured_moe90"}
            or (column == "population" and name == "counties") or re.fullmatch(r"C27016_[EM]\d{3}", column)):
        return "BIGINT"
    return "VARCHAR"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_record(path, data):
    return {"url": BASE + path, "bytes": len(data), "sha256": sha(data), "media_type": MIME[path.split(".")[-1]]}


def encode(data):
    # These fixed-precision values fit in JSON numbers. Require exact decimal readback.
    encoded = (json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False, default=float) + "\n").encode()
    require(json.loads(encoded, parse_float=Decimal) == data, "lossy JSON conversion")
    return encoded


def source_details(edition, record):
    if edition == PLACES:
        return dict(publisher="Centers for Disease Control and Prevention", urls=["https://data.cdc.gov/d/swc5-untb"],
                    checked=record["as_checked"], release=record["release"], notice=record["notice"],
                    interpretation=record["guidance"]["interpretation"], corrections=record["corrections"])
    if edition == CENSUS:
        return dict(publisher="U.S. Census Bureau", urls=[record["url"], record["shell_url"]],
                    checked=record["checked_utc"], notice=record["notice"], universe=record["universe"],
                    source_sha256=record["source_sha256"])
    return dict(publisher=record["sources"][0]["publisher"], urls=[s["url"] for s in record["sources"]],
                checked=record["reviewed"], evidence_through=record["evidence_through"], limits=record["limits"])


def parse_table(name, data):
    reader = csv.reader(io.StringIO(data.decode(), newline=""), strict=True)
    names = next(reader)
    require(len(set(names)) == len(names) and all(re.fullmatch(r"[A-Za-z_]\w*", c) for c in names), name)
    sql = {c: column_type(name, c) for c in names}
    rows = [{c: TYPES[sql[c]][1](v) if v else None for c, v in zip(names, row, strict=True)} for row in reader]
    expected, key, description = TABLES[name]
    require(len(rows) == expected, name + " row count")
    keys = {tuple(row[k] for k in key.split()) for row in rows}
    require(len(keys) == expected and all(None not in k for k in keys), name + " row keys")
    missing = {c: sum(row[c] is None for row in rows) for c in names}
    fields = [pa.field(c, TYPES[kind][0], nullable=missing[c] > 0) for c, kind in sql.items()]
    descriptor = dict(name=name, description=description, rows=expected, key=key.split(),
                      columns=sql, null_counts={c: n for c, n in missing.items() if n})
    return rows, fields, descriptor


def parquet(rows, fields, metadata):
    schema = pa.schema(fields, metadata={k: v if isinstance(v, str) else encode(v) for k, v in metadata.items()})
    table = pa.Table.from_pylist(rows, schema=schema)
    sink = pa.BufferOutputStream()
    pq.write_table(table, sink, compression="zstd", version="2.6", write_statistics=True)
    data = sink.getvalue().to_pybytes()
    restored = pq.read_table(pa.BufferReader(data), use_threads=False)
    require(restored.equals(table, check_metadata=True) and restored.to_pylist() == rows, "Arrow round trip")
    return data


def check_values(edition, tables, record, original):
    if edition == PLACES:
        grid = tables["grid"]
        old = pq.read_table(pa.BufferReader(original["places.parquet"]), use_threads=False)
        old_rows = old.select(list(grid[0])).to_pylist()
        by_key = lambda r: tuple(r[k] for k in GRID_KEY.split())
        require(sorted(grid, key=by_key) == sorted(old_rows, key=by_key), "PLACES archive disagrees with grid")
        reported = [r for r in grid if r["coverage"] == "reported"]
        require(len(reported) == record["rows_reported"] == 370, "PLACES coverage")
        for r in grid:
            missing = r["state"] == "PA" and r["survey_year"] == 2023
            require((r["coverage"] == "unavailable_pa_2023") == missing and
                    all((r[c] is None) == missing for c in ("estimate", "low95", "high95")), "PLACES missingness")
        projection = [{c: r[c] for c in grid[0]} for r in tables["observations"]]
        require(sorted(reported, key=by_key) == sorted(projection, key=by_key), "reported observations")
        require(sum(r["counties_both_forms"] == 9 for r in tables["coverage"]) == 5, "full coverage")
    elif edition == CENSUS:
        counties = {}
        for r in tables["census"]:
            code = r["geo_code"]
            require(r["GEO_ID"] == {"county": "0500000US", "tract": "1400000US"}[r["geo_type"]] + code
                    and r["county_fips"] == code[:5] and len(code) == (5 if r["geo_type"] == "county" else 11),
                    "Census identifier")
            if r["geo_type"] == "county":
                counties[code] = r
        require(len(counties) == 9 and sum(r["geo_type"] == "tract" and r["C27016_E006"] == 0
                                          for r in tables["census"]) == 36, "Census geography and true zeros")
        for group in tables["counties"]:
            raw = counties[group["county_fips"]]
            for k in ("population", "uninsured"):
                line = group[k + "_line"][-3:]
                require(group[k] == raw["C27016_E" + line] and group[k + "_moe90"] == raw["C27016_M" + line],
                        "ACS estimate and margin")
            require(group["share_pct"] == round(100 * Decimal(group["uninsured"]) / group["population"], 5),
                    "ACS share")
    else:
        for row, source in zip(tables["counts"], record["rows"], strict=True):
            require(row["evidence_through"] == edition.split("/")[1] and row["record_id"] == record["record_id"]
                    and {k: row[k] for k in source} == source, "overdose evidence mismatch")
        require(tables["counts"][-1]["count"] == (None if edition == EARLY else 1069), "overdose vintage")


def build(root):
    files, checks, catalog = {}, [], []
    for edition, pins in PINS.items():
        original = {}
        for filename, digest in pins.items():
            path = root / edition / filename
            require(path.resolve() == path and path.is_file(), f"expected regular file {path}")
            data = path.read_bytes()
            require(sha(data) == digest, f"source changed at {path}. Review and issue a new snapshot.")
            original[filename] = data
        doc = "source.json" if edition == CENSUS else "answer.json"
        record = json.loads(original[doc], parse_float=Decimal)
        name, version = edition.split("/")
        provenance = dict(id=name, edition=version, page=SITE + "/discover/data/answers/" + edition,
                          api=SITE + "/api/data/v1/answers/" + edition, record=file_record(edition + "/" + doc, original[doc]),
                          source=source_details(edition, record))
        manifest = dict(version=1, **provenance,
                        layout="JSON arrays of row objects and Parquet columns match the CSV fields and row order. Empty CSV fields are null. Keep codes as strings.",
                        tables=[])
        tables = {}
        for filename, raw in original.items():
            if not filename.endswith(".csv"):
                continue
            table = filename[:-4]
            rows, fields, spec = parse_table(table, raw)
            tables[table] = rows
            relative = edition + "/" + table + ".v1."
            csv_file = file_record(edition + "/" + filename, raw)
            metadata = dict(**provenance, csv=csv_file["url"], csv_sha256=csv_file["sha256"], table=table,
                            description=spec["description"], key=spec["key"], manifest=BASE + edition + "/" + INDEX)
            files[relative + "json"] = encode(rows)
            files[relative + "parquet"] = parquet(rows, fields, metadata)
            spec["files"] = dict(csv=csv_file, **{f: file_record(relative + f, files[relative + f]) for f in ("json", "parquet")})
            manifest["tables"].append(spec)
            checks.append((edition + "/" + filename, relative, spec["columns"], rows))
        check_values(edition, tables, record, original)
        index = edition + "/" + INDEX
        files[index] = encode(manifest)
        catalog.append(dict(id=name, edition=version, tables=list(tables), manifest=file_record(index, files[index])))
    files[INDEX] = encode(dict(version=1, snapshot_date="2026-12-26", editions=catalog,
                               latest_in_snapshot={"county-coverage": "2025", "poverty-insurance": "2020-2024",
                                                   "overdoses": "2026-05-11"}))
    return files, checks


def verify_readers(root, out, checks):
    # Independent DuckDB readers must agree with every source value, including text IDs and nulls.
    cfg = dict(threads=1, memory_limit="128MB", temp_directory="", autoinstall_known_extensions=False,
               autoload_known_extensions=False)
    with duckdb.connect(":memory:", config=cfg) as db:
        for csv_path, relative, columns, rows in checks:
            types = "{" + ", ".join(f"'{k}':'{v}'" for k, v in columns.items()) + "}"
            expected = [tuple(row.values()) for row in rows]
            for path, function in [
                (root / csv_path, f"read_csv(?,header=true,auto_detect=false,columns={types})"),
                (out / (relative + "json"), f"read_json(?,format='array',columns={types})"),
                (out / (relative + "parquet"), "read_parquet(?)"),
            ]:
                result = db.execute("SELECT * FROM " + function, [str(path)])
                require([(c[0], str(c[1])) for c in result.description] == list(columns.items()), f"column drift {path}")
                require(result.fetchall() == expected, f"cell drift {path}")
            print(f"{csv_path}  {len(rows)} rows × {len(columns)} columns  CSV = JSON = Parquet")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT, help="existing public/data-answers directory")
    parser.add_argument("--out", type=Path, help="output public/data-answers directory, defaults to source")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="add missing outputs only, never replace")
    mode.add_argument("--check", action="store_true", help="verify without writing (default)")
    args = parser.parse_args()
    root = args.source.resolve()
    out = args.out.resolve() if args.out else root
    require(pa.__version__ == "25.0.1" and duckdb.__version__ == "1.5.5", "use the pinned offline environment")
    files, checks = build(root)
    pending = {}
    for filename, data in files.items():
        path = out / filename
        require(path.resolve() == path, f"unexpected link {path}")
        if path.exists():
            require(path.is_file() and path.read_bytes() == data, f"snapshot changed {path}")
        else:
            require(args.write, f"missing snapshot {path}")
            pending[path] = data
    for path, data in pending.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(data)
    verify_readers(root, out, checks)
    print(f"{len(checks)} tables, {sum(len(rows) for _, _, _, rows in checks)} rows, "
          f"{len(files)} files, {sum(map(len, files.values()))} added bytes. Index SHA-256 {sha(files[INDEX])}")


if __name__ == "__main__":
    main()
