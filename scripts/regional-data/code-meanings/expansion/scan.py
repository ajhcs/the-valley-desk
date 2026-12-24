"""Read matching HCPCS rows from the local, digest-pinned Commons price projections."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from collections import defaultdict, Counter
import gzip
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
CHECKOUT = HERE.parents[3]
CODE = CHECKOUT / "scripts/regional-data/code-meanings"
# The 113-drug build this expansion adds to: drug-set.json, conventions.json, summary.json, price-files.json,
# hospital-drug-ratios.jsonl (regenerate it with drug_prices.py --out, see README) and medicare-coinsurance.json.
BASELINE = Path(os.environ.get("VALLEY_BASELINE", HERE / "baseline"))
FULL = CODE.parent / "hospital-full-prices"
sys.path.insert(0, str(CODE))

from drug_lines import lines_for
from normalize import HCPCS_SYSTEMS, hcpcs_shape, system_key
import drug_set
import extract_drugs as extract
import vocab


def need(name):
    if name not in os.environ:
        raise SystemExit(f"set {name}: see README.md")
    return os.environ[name]


# VALLEY_RAW: the vocabulary folder (ASP limits, NDC crosswalk). VALLEY_ARCHIVES: the folders holding the
# digest-pinned archive projections (hospital-prices/v1/files/SHA256/...), separated by os.pathsep.
RAW = Path(need("VALLEY_RAW"))
PROJECTIONS = tuple(Path(p) for p in need("VALLEY_ARCHIVES").split(os.pathsep))
ARCHIVE_PATH = Path("hospital-prices/v1/files")


def read(path):
    if path.suffix == ".gz":
        return json.loads(gzip.decompress(path.read_bytes()))
    return json.loads(path.read_text())


def json_line(row):
    return json.dumps(row, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def file_inventory():
    baseline = read(BASELINE / "price-files.json")
    known = {f["id"]: f for f in baseline["files"]}
    additions = read(FULL / "pa-additions.json")
    for fact in read(FULL / "facts-files.json"):
        if fact["id"] in known:
            continue
        source, = [entry for entry in additions if entry["sha256"] == fact["sha256"]]
        name, = {location["location"] for location in source["locations"]}
        known[fact["id"]] = {"id": fact["id"], "sha256": fact["sha256"], "updated": fact["updated"],
                              "name": name, "publisher": source["publisher"]}
    from drug_prices import apply_date_corrections
    return {**baseline, "files": apply_date_corrections(sorted(known.values(), key=lambda f: f["id"]))}


def init(codes, ndc_map, listed):
    extract.init(codes, ndc_map, listed)


def code_for(text):
    kind, norm = hcpcs_shape(text)
    return norm if kind in ("level1", "level2", "level1_padded") else None


def scan(job):
    file, folder, expected, extras, dated_candidates = job
    meta = read(folder / "meta.json.gz")
    if meta["sha256"] != file["sha256"] or meta["projection"] not in ("hospital-price-fields-v1", "hospital-price-facts-v1"):
        raise ValueError("unexpected local projection for " + file["id"])
    if expected and meta["row_count"] != expected["row_count"]:
        raise ValueError("source row count changed for " + file["id"])
    if expected and meta["format"] != expected["format"]:
        raise ValueError("source format changed for " + file["id"])
    postings = defaultdict(set)
    for bucket in meta["index_buckets"]:
        for text, post in read(folder / "codes" / (bucket + ".json.gz"))["codes"].items():
            code = code_for(text)
            if code in dated_candidates:
                for lo, hi in post["shards"]:
                    for index in range(lo, hi + 1):
                        postings[index].add(code)
    kept, found = [], Counter()
    for shard, possible in sorted(postings.items()):
        rows = read(folder / "rows" / f"{shard:06d}.json.gz")["rows"]
        for row in rows:
            codes = [(c, "") if isinstance(c, str) else
                     (c[0], c[1] if len(c) > 1 else "") for c in row.get("c") or ()]
            if not any(system_key(system) in HCPCS_SYSTEMS and code_for(code) in possible
                       for code, system in codes):
                continue
            hit = extract.match(codes)
            if not hit or hit[1] != "code":
                continue
            drug, via, billing_codes, ndcs = hit
            if not extras and not any(c in possible for c in billing_codes):
                continue
            found[drug] += 1
            for part, line in enumerate(lines_for(meta, row)):
                if line["amounts"]:
                    kept.append(json_line({"file": file["id"], "n": row["n"], "part": part, "drug": drug,
                                           "via": via, "billing_codes": billing_codes, "ndcs": ndcs, **line}))
    return kept, {"file": file["id"], "source_sha256": file["sha256"], "source_rows": meta["row_count"],
                  "projection": meta["projection"], "projection_rows_sha256": meta["rows_sha256"],
                  "matched_source_rows": sum(found.values()), "matched_codes": len(found),
                  "scanned_shards": len(postings), "total_shards": meta["shard_count"],
                  "lines_with_amounts": len(kept)}


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--jobs", default=6, type=int)
    args.add_argument("--out", default=HERE, type=Path)
    opt = args.parse_args()
    out = opt.out
    out.mkdir(exist_ok=True, parents=True)
    old_ranking = read(BASELINE / "drug-set.json")
    ranked = drug_set.drug_set(RAW, 10000)
    if ranked["drugs"][:len(old_ranking["drugs"])] != old_ranking["drugs"]:
        raise ValueError("CMS spending does not reproduce existing panel")
    sources = vocab.load_sources()["sources"]
    from build import Vocabulary
    v = Vocabulary(RAW)
    known = {d["code"] for d in old_ranking["drugs"]}
    original_bill = {c for d in old_ranking["drugs"] for c in d["billing_codes"]}
    candidates = {d["code"] for d in ranked["drugs"] if d["code"] not in known
                  and d["code"] not in original_bill and d["code"] not in extract.NOT_OTHERWISE_CLASSIFIED
                  and d["code"] in v.limits and (d["brand"] or d["generic"])}
    ranked["drugs"] = [d for d in ranked["drugs"] if d["code"] in candidates | known]
    price_files = file_inventory()
    facts = {f["id"]: f for f in read(FULL / "facts-files.json")}
    existing_files = {f["id"] for f in read(BASELINE / "price-files.json")["files"]}
    periods = sorted({quarter for limits in v.limits.values() for quarter in limits})
    from drug_prices import number, quarter_for, UNDATED_DAY
    jobs = []
    for f in price_files["files"]:
        root = next((p for p in PROJECTIONS if (p / ARCHIVE_PATH / f["sha256"] / "meta.json.gz").exists()), None)
        if root is None:
            raise ValueError("local approved projection missing for " + f["id"])
        is_new_file = f["id"] not in existing_files
        quarter = quarter_for(f["updated"] or UNDATED_DAY, periods)
        possible = (candidates | original_bill if is_new_file else candidates)
        dated = {c for c in possible if quarter in v.limits.get(c, {}) and number(v.limits[c][quarter][1])}
        jobs.append((f, root / ARCHIVE_PATH / f["sha256"], facts.get(f["id"]), is_new_file, dated))
    mapping = {c: d["code"] for d in ranked["drugs"] for c in d["billing_codes"]}
    print(f"{len(candidates)} additional CMS-ranked candidate codes; reading {len(jobs)} filings", flush=True)
    receipts = []
    with (out / "private-lines.jsonl.gz").open("wb") as output:
        with gzip.GzipFile(fileobj=output, filename="", mode="wb", mtime=0, compresslevel=3) as zipped:
            with ProcessPoolExecutor(opt.jobs, initializer=init, initargs=(mapping, v.crosswalk_ndc, v.listed_ndc)) as pool:
                for lines, receipt in pool.map(scan, jobs):
                    for line in lines:
                        zipped.write(line.encode() + b"\n")
                    receipts.append(receipt)
                    if len(receipts) % 10 == 0:
                        print("read", len(receipts), "filings", flush=True)
    (out / "ranked-candidates.json").write_text(json_line(ranked) + "\n")
    (out / "price-files.json").write_text(json.dumps(price_files, ensure_ascii=False, indent=2) + "\n")
    (out / "scan-receipt.json").write_text(json.dumps({"method": "explicit unique HCPCS or CPT codetype match, including eligible Level II codes; require numeric payment limit for the same quarter", "candidate_codes": len(candidates), "filings": receipts}, indent=2) + "\n")
    print("Finished", len(receipts), "filings,", sum(f["lines_with_amounts"] for f in receipts), "source price lines")


if __name__ == "__main__":
    main()
