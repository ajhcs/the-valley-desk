"""List every payer and plan name pair in the archived hospital price files."""
import argparse
import gzip
import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
WIDE_FIELDS = {"negotiated_dollar", "negotiated_percentage", "negotiated_algorithm", "methodology"}


def clean(value):
    """Keep the publisher's spelling; trim only surrounding whitespace."""
    return value.strip() if isinstance(value, str) else "" if value is None else str(value)


def header_key(name):
    return "|".join(part.strip().lower() for part in name.split("|"))


def wide_pairs(columns):
    """Map each payer and plan named in a wide header to its column positions."""
    pairs = {}
    for position, column in enumerate(columns):
        parts = [part.strip() for part in column.split("|")]
        if len(parts) == 4 and parts[0].lower() == "standard_charge" and parts[3].lower() in WIDE_FIELDS:
            pairs.setdefault((parts[1], parts[2]), []).append(position)
    return pairs


def json_pairs(item):
    for charge in item.get("standard_charges") or []:
        for payer in charge.get("payers_information") or []:
            yield clean(payer.get("payer_name")), clean(payer.get("plan_name"))


def observe(path):
    """Return (source sha256, records read, records naming a payer, pair counts)."""
    meta = json.loads(gzip.open(path / "meta.json.gz").read())
    columns = meta.get("columns") or []
    keys = [header_key(column) for column in columns]
    counts = Counter()
    records = named = 0
    tall = ("payer_name" in keys and "plan_name" in keys) and (keys.index("payer_name"), keys.index("plan_name"))
    wide = {} if tall else wide_pairs(columns)
    for shard in sorted((path / "rows").iterdir()):
        for row in json.loads(gzip.open(shard).read())["rows"]:
            records += 1
            value = row["v"]
            if meta["format"] == "json":
                pairs = set(json_pairs(json.loads(value)))
            elif tall:
                pairs = {(clean(value[tall[0]]), clean(value[tall[1]]))}
            else:
                pairs = {pair for pair, positions in wide.items() if any(clean(value[p]) for p in positions)}
            pairs.discard(("", ""))
            named += bool(pairs)
            counts.update(pairs)
    if records != meta["row_count"]:
        raise ValueError(f"{path.name}: read {records} records, metadata says {meta['row_count']}")
    layout = "json" if meta["format"] == "json" else "csv-tall" if tall else "csv-wide" if wide else "csv-no-payer"
    return meta["sha256"], layout, records, named, counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Private archive prefix holding hospital-prices/v1.")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    root = args.archive / "hospital-prices" / "v1"
    catalog = [f for f in json.loads((root / "catalog.json").read_text())["files"] if f.get("sha256")]
    status = json.loads((HERE.parent / "hospital-full-prices" / "file-status.json").read_text())
    by_sha = {f["sha256"]: f for f in catalog}
    if len(by_sha) != len(catalog):
        raise ValueError("Duplicate source digests in the archive catalog")
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        results = list(pool.map(observe, [root / "files" / sha for sha in sorted(by_sha)]))
    files, rows = [], []
    for sha, layout, records, named, counts in results:
        entry = by_sha[sha]
        files.append({
            "source_sha256": sha, "mrf_url": entry["mrf_url"], "publisher": entry["publisher"],
            "locations": [location["location"] for location in entry["locations"]], "layout": layout,
            "full_price_status": status.get(entry["mrf_url"], {}).get("full_price_status"),
            "records": records, "records_naming_a_payer": named, "pairs": len(counts),
        })
        rows.extend({"source_sha256": sha, "payer_name": payer, "plan_name": plan, "records": count}
                    for (payer, plan), count in counts.items())
    rows.sort(key=lambda r: (r["source_sha256"], r["payer_name"], r["plan_name"]))
    files.sort(key=lambda f: f["source_sha256"])
    (HERE / "observed-files.json").write_text(json.dumps(files, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    with (HERE / "observed.jsonl").open("w", encoding="utf-8") as out:
        for row in rows:
            out.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(files)} files, {len(rows)} payer and plan pairs, "
          f"{len({(r['payer_name'], r['plan_name']) for r in rows})} distinct")


if __name__ == "__main__":
    main()
