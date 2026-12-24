"""Rates for the 24 common-service codes, from the price files cleared for publication.

Reads the digest-pinned archive projections that the full-price pipeline holds (rows/, codes/, meta.json.gz under
hospital-prices/v1/files/SHA256). Writes one JSON table: for each file and code, per setting, the count and median
of the gross, cash and negotiated dollar amounts, with negotiated amounts split by plan group. Codes only; no
descriptions. A file's edition is its pinned SHA-256 and its own update date.

    python3 -B common_services.py OUT.json --files FILES.json --archive ROOT [--archive ROOT ...] [--jobs 8]

FILES.json: [{"id", "sha256", "name", "publisher", "updated"}] of files whose terms allow reuse.
"""
import argparse
import gzip
import hashlib
import json
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from decimal import Decimal
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
CODE = HERE.parent / "code-meanings"
sys.path.insert(0, str(CODE))
from drug_lines import lines_for  # noqa: E402
from drug_prices import plan_group, plan_type  # noqa: E402
from normalize import system_key  # noqa: E402

COMMON = json.loads((HERE.parent / "waves/hospital-prices/common-services.json").read_text())
CPT_CODES = {c for g, cs in COMMON["groups"].items() if "(CPT)" in g for c in cs}
DRG_CODES = {c for g, cs in COMMON["groups"].items() if "(MS-DRG)" in g for c in cs}
CPT_SYSTEMS = {"CPT", "HCPCS", "HCPCS/CPT", "CPT/HCPCS", "CPT-4", "CPT4"}
DRG_SYSTEMS = {"MS-DRG", "MSDRG", "MS DRG", "DRG"}
AMOUNT_KINDS = ("gross", "cash", "negotiated")


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def variants(code):
    return {code, code.zfill(4), code.zfill(5)}


def row_matches(row):
    """[(code, 'cpt'|'drg')] for the target codes this row carries under a fitting code system."""
    found = []
    for item in row.get("c") or ():
        code, system = (item, "") if isinstance(item, str) else (item[0], item[1] if len(item) > 1 else "")
        code, system = str(code).strip(), system_key(system)
        if system in CPT_SYSTEMS and code in CPT_CODES:
            found.append((code, "CPT"))
        elif system in DRG_SYSTEMS and code.lstrip("0") in DRG_CODES:
            found.append((code.lstrip("0"), "MS-DRG"))
    return found


def money(values):
    values = sorted(values)
    mid = median(values)
    return {"n": len(values), "median": str(Decimal(mid).quantize(Decimal("0.01"))),
            "min": str(min(values).quantize(Decimal("0.01"))), "max": str(max(values).quantize(Decimal("0.01")))}


def scan(job):
    entry, folder = job
    meta = read(folder / "meta.json.gz")
    wanted = {v for c in CPT_CODES | DRG_CODES for v in variants(c)}
    shards = set()
    for text in wanted:
        bucket = hashlib.sha256(text.strip().lower().encode()).hexdigest()[:2]
        path = folder / "codes" / (bucket + ".json.gz")
        if not path.exists():
            continue
        post = read(path)["codes"].get(text)
        if post:
            for lo, hi in post["shards"]:
                shards.update(range(lo, hi + 1))
    cells = defaultdict(list)
    rows_used = defaultdict(int)
    for shard in sorted(shards):
        for row in read(folder / "rows" / f"{shard:06d}.json.gz")["rows"]:
            hits = row_matches(row)
            if not hits:
                continue
            for line in lines_for(meta, row):
                for code, system in hits:
                    rows_used[code] += 1
                    for a in line["amounts"]:
                        if a["kind"] not in AMOUNT_KINDS or Decimal(a["amount"]) <= 0:
                            continue
                        group = plan_group(plan_type(a.get("payer"), a.get("plan"))) if a["kind"] == "negotiated" else None
                        cells[(code, system, line.get("setting") or "unstated", a["kind"], group)].append(Decimal(a["amount"]))
    services = defaultdict(lambda: defaultdict(dict))
    for (code, system, setting, kind, group), values in sorted(cells.items(), key=lambda kv: tuple(x or "" for x in kv[0])):
        slot = services[(code, system)][setting]
        if kind == "negotiated":
            slot.setdefault("negotiated", {})[group] = money(values)
        else:
            slot[kind] = money(values)
    result = [{"code": code, "code_system": system, "source_rows": rows_used[code],
               "settings": {s: v for s, v in sorted(settings.items())}} for (code, system), settings in sorted(services.items())]
    return {"file": entry["id"], "name": entry["name"], "publisher": entry["publisher"], "sha256": entry["sha256"],
            "file_updated": entry["updated"], "projection": meta["projection"], "source_rows": meta["row_count"],
            "codes": result}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("out", type=Path)
    cli.add_argument("--files", type=Path, required=True)
    cli.add_argument("--archive", type=Path, action="append", required=True)
    cli.add_argument("--jobs", type=int, default=8)
    args = cli.parse_args()
    entries = json.loads(args.files.read_text())
    jobs, missing = [], []
    for entry in entries:
        folder = next((r / "hospital-prices/v1/files" / entry["sha256"] for r in args.archive
                       if entry.get("sha256") and (r / "hospital-prices/v1/files" / entry["sha256"] / "meta.json.gz").exists()), None)
        if folder is None:
            missing.append({"file": entry["id"], "name": entry["name"], "reason": "no pinned archived original"})
        else:
            jobs.append((entry, folder))
    with ProcessPoolExecutor(args.jobs) as pool:
        files = sorted(pool.map(scan, jobs), key=lambda f: f["file"])
    table = {"codes": sorted(CPT_CODES | DRG_CODES), "files": files, "files_without_archived_original": missing}
    args.out.write_text(json.dumps(table, separators=(",", ":"), sort_keys=True) + "\n")
    print(len(files), "files,", sum(len(f["codes"]) for f in files), "file-code pairs,", len(missing), "without an archive")


if __name__ == "__main__":
    main()
