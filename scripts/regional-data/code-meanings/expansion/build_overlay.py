"""Build an additive Commons drug-price release from the reviewed local filing scan."""
from collections import Counter, defaultdict
from decimal import Decimal
from functools import lru_cache
import gzip
from hashlib import sha256
from itertools import groupby
import json
from pathlib import Path
from statistics import median
import sys

import argparse
from scan import BASELINE, CODE, CHECKOUT, HERE, RAW, json_line, read
from scan_pin import baseline_inputs, baseline_ratios, prepare_output, verify_scan
from build import Vocabulary
from drug_prices import (BAND, BANDS, OUTSIDE_REGION, PUBLISHED_KINDS, RATIO_PLACES, BillingIndex,
                         filing_amounts, plan_group, plan_type)

LINES = HERE / "private-lines.jsonl.gz"
sys.path.insert(0, str(CODE / "context/patient_cost"))
sys.path.insert(0, str(CODE / "context/program_340b"))
import build_patient_cost as patient
import build_program_340b as access

PLAN_LABELS = {
    "other": "Commercial and other",
    "medicare": "Medicare plans",
    "medicaid": "Medicaid plans",
    "self_pay": "Self-pay and charity",
    "military": "Military, VA and other federal programs",
    "supplement": "Medicare supplement",
}


def dump(path, value):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(value, indent=1, ensure_ascii=False, sort_keys=True) + "\n")


def written_digest(path):
    return sha256(path.read_bytes()).hexdigest()


def stat(values):
    return tuple(str(v.quantize(RATIO_PLACES)) for v in (min(values), median(values), max(values)))


def group_key(row):
    return row["file"], row["drug"], row["kind"], row.get("payer") or "", row.get("plan") or ""


def supported(amount, convention):
    if amount["kind"] not in PUBLISHED_KINDS:
        return False
    basis = set((amount.get("basis") or "").split("+"))
    if basis & {"stated", "ndc_item", "ndc_package"}:
        return True
    charge = amount["kind"] in ("gross", "cash") or amount["methodology"] == "percent of total billed charges"
    return bool("unit" in basis and charge and convention["decision"] == "per_unit")


def add_money_record(amount):
    billing_units, = [Decimal(n) for k, n in amount["candidates"].items() if k == amount["basis"]]
    decimals = Decimal(amount["amount"])
    price, ratio = decimals / billing_units, decimals / billing_units / Decimal(amount["payment_limit"])
    lo, hi = BANDS.get(amount["kind"], BAND)
    if not lo <= ratio <= hi or amount["ratio"] != str(ratio.quantize(RATIO_PLACES)):
        raise ValueError("reported amount or payment limit does not reproduce the published ratio")
    if amount["per_unit"] != str(price.quantize(RATIO_PLACES)):
        raise ValueError("reported amount does not reproduce published per-unit price")
    return price, ratio


def regional_stats(rows, files):
    groups = defaultdict(list)
    for row in rows:
        if row["file"] in OUTSIDE_REGION:
            continue
        drug, kind, ptype = row["drug"], row["kind"], row["plan_type"]
        publisher = files[row["file"]]["publisher"]
        mid = Decimal(row["median_ratio"])
        if ptype:
            groups[drug, "negotiated_" + ptype, publisher].append(mid)
        if not ptype or plan_group(ptype) != "self_pay_supplemental":
            groups[drug, kind, publisher].append(mid)
    by_publisher = defaultdict(list)
    for (drug, kind, publisher), ratios in groups.items():
        by_publisher[drug, kind].append(median(ratios))
    result = {}
    for key, pubs in by_publisher.items():
        lo, mid, hi = stat(pubs)
        result[key] = {"min_ratio": lo, "median_ratio": mid, "max_ratio": hi, "publishers": len(pubs)}
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out", type=Path, required=True, help="absent or empty folder for drugs/, context/ and receipts/")
    cli.add_argument("--lines", type=Path, default=LINES, help="private-lines.jsonl.gz written by scan.py")
    cli.add_argument("--price-engine", choices=("python", "native", "native-audit"), default="python",
                     help="Rust JSON decoding and Polars regional medians, optionally verified by R")
    args = cli.parse_args()
    receipt = (HERE / "scan-receipt.json").read_bytes()
    with args.lines.open("rb") as lines:
        digest = verify_scan(receipt, lines)
        build_overlay(args.out, lines, json.loads(receipt), digest, args.price_engine)


def build_overlay(out, lines, scan_receipt, scan_digest, price_engine):
    if price_engine not in ("python", "native", "native-audit"):
        raise ValueError("unknown price engine")
    native = price_engine != "python"
    if native:
        import native_expansion
    decode = native_expansion.decode if native else json.loads
    inputs = baseline_inputs(BASELINE)
    baseline = baseline_ratios(BASELINE / "hospital-drug-ratios.jsonl")
    receipts = prepare_output(out)
    drugs = out / "drugs"
    listing = read(HERE / "price-files.json")
    previous = inputs["drug-set"]
    ranked = read(HERE / "ranked-candidates.json")
    rank = {item["code"]: item for item in ranked["drugs"]}
    old_codes = {item["code"] for item in previous["drugs"]}
    old_files = {item["id"] for item in inputs["price-files"]["files"]}
    files = {f["id"]: f for f in listing["files"]}
    access_types = {f["file"]: f["projection"] for f in scan_receipt["filings"]}
    old_conventions = inputs["conventions"]
    conventions = dict(old_conventions)
    old_summary = inputs["summary"]
    amounts, exclusions, evaluated = Counter(), Counter(), Counter()
    by_drug = defaultdict(Counter, {drug: Counter(n) for drug, n in old_summary["amounts_by_drug"].items()})
    added_rows, paired_projection = [], []
    v = Vocabulary(RAW)
    index = BillingIndex(v)
    classify = lru_cache(maxsize=8192)(plan_type)
    with gzip.open(lines, "rb" if native else "rt") as source:
        for file_id, stream in groupby(map(decode, source), key=lambda row: row["file"]):
            file = files[file_id]
            tested, _, private_records = filing_amounts(index, list(stream), files, old_conventions)
            if not tested:
                continue
            conventions.update(tested)
            convention = tested[file_id]
            plan_rows, observed = defaultdict(list), defaultdict(list)
            for amount, _ in private_records:
                if amount["kind"] not in PUBLISHED_KINDS:
                    continue
                evaluated[file_id] += 1
                tally = by_drug[amount["drug"]] if file_id not in OUTSIDE_REGION else Counter()
                if amount.get("reason"):
                    exclusions[amount["reason"]] += 1
                    tally[amount["reason"]] += 1
                    continue
                if not supported(amount, convention):
                    exclusions["unit_not_independently_supported"] += 1
                    tally["unit_not_independently_supported"] += 1
                    continue
                tally["compared"] += 1
                drug, kind = amount["drug"], amount["kind"]
                if file_id in old_files and drug in old_codes:
                    raise ValueError("scan overlaps baseline")
                price, ratio = add_money_record(amount)
                amounts[amount["basis"], amount["method"]] += 1
                payer, plan = amount["payer"], amount["plan"]
                ptype = classify(payer, plan) if kind == "negotiated" else None
                lookup = access_types[file_id] == "hospital-price-facts-v1"
                if lookup and ptype == "unknown":
                    ptype = "other"  # look-up-only files keep one aggregate line per plan type; 'Commercial and other' covers it
                if lookup and ptype:
                    payer, plan = "Aggregate of reported contracts", PLAN_LABELS[ptype]
                plan_rows[(drug, kind, payer, plan, ptype)].append(ratio)
                observed[(drug, amount["billing_code"], amount["quarter"], amount["payment_limit"],
                          amount["limit_basis"], kind, ptype)].append((price, ratio))
            for (drug, kind, payer, plan, ptype), ratios in plan_rows.items():
                floor, mid, ceil = stat(ratios)
                added_rows.append({"file": file_id, "drug": drug, "kind": kind, "payer": payer, "plan": plan,
                                   "plan_type": ptype, "plan_group": plan_group(ptype) if ptype else None,
                                   "amounts": len(ratios), "min_ratio": floor, "median_ratio": mid, "max_ratio": ceil})
            for (drug, code, quarter, limit, basis, kind, ptype), group in observed.items():
                prices, ratios = zip(*group)
                paired_projection.append({"file": file_id, "hospital": file["name"], "publisher": file["publisher"],
                                         "file_updated": file["updated"], "source_sha256": file["sha256"],
                                         "lookup_only": access_types[file_id] == "hospital-price-facts-v1",
                                         "drug": drug, "rank": rank[drug]["rank"], "billing_code": code,
                                         "brand": rank[drug]["brand"], "generic": rank[drug]["generic"],
                                         "quarter": quarter, "limit_source": "asp-limits-" + quarter,
                                         "dosage": v.limits[code][quarter][0], "limit_basis": basis,
                                         "payment_limit": limit, "amount_kind": kind, "plan_type": ptype,
                                         "amount_count": len(prices), "usd_per_billing_unit_min_median_max": stat(prices),
                                         "ratio_min_median_max": stat(ratios)})
            if evaluated[file_id]:
                print(file_id, "evaluated", evaluated[file_id], "qualified groups", len(observed), flush=True)
    if not added_rows:
        raise ValueError("expected additional verified prices")
    merged = sorted(baseline + added_rows, key=group_key)
    if len({group_key(r) for r in merged}) != len(merged):
        raise ValueError("duplicate payer/plan group")
    updated = {r["drug"] for r in added_rows}
    added_codes = updated - old_codes
    refreshed = updated & old_codes
    # A refreshed drug includes every original line and every addition.
    regional_lines = [r for r in merged if r["drug"] in updated]
    stats = (native_expansion.summarize(regional_lines, files, check_r=price_engine == "native-audit")
             if native else regional_stats(regional_lines, files))
    total = Decimal(ranked["total_spending_2024"])
    running = Decimal(0)
    selected = []
    for d in ranked["drugs"]:
        if d["code"] in added_codes | old_codes:
            running += Decimal(d["spending_2024"])
            selected.append(d | {"cumulative_share": str((running / total).quantize(RATIO_PLACES))})
    expanded_ranking = {**previous, "rule": ("Top 113 HCPCS codes by Tot_Spndng_2024, plus further CMS-ranked codes "
                                              "with a qualifying hospital-reported price per billing unit"),
                        "drugs": selected}
    if selected[:len(previous["drugs"])] != previous["drugs"]:
        raise ValueError("historical spending panel changed")
    dump(out / "drugs" / "price-files.json", listing)
    dump(drugs / "drug-set.json", expanded_ranking)
    manual = read(HERE / "manual-unit-checks.json")["files"]
    for file_id, check in manual.items():
        if file_id in conventions:
            conventions[file_id] = {**conventions[file_id], "manual_check": check}
    dump(drugs / "conventions.json", conventions)
    with (drugs / "hospital-drug-ratios.jsonl").open("wb") as output:
        for row in merged:
            output.write(native_expansion.ratio_line(row) if native else (json_line(row) + "\n").encode())
    by_basis = defaultdict(set)
    for row in paired_projection:
        by_basis[row["drug"]].add(row["limit_basis"])
    regional = dict(old_summary["regional_by_drug"])
    for drug in refreshed:
        by_basis[drug].update(regional.get(drug, {}).get("limit_basis", ()))
        regional[drug] = {"limit_basis": sorted(by_basis[drug])}
    for (drug, kind), fields in sorted(stats.items()):
        regional.setdefault(drug, {"limit_basis": sorted(by_basis[drug])})[kind] = fields
    by_divisor, by_method = Counter(), Counter()
    for (basis, method), count in amounts.items():
        by_divisor[basis] += count
        by_method[method] += count
    additions = {"scan_receipt_sha256": scan_digest, "candidate_codes": scan_receipt["candidate_codes"],
                 "qualified_codes_added": len(added_codes), "files_screened": len(files),
                 "detections_with_published_kind": sum(evaluated.values()), "qualified_amounts": sum(amounts.values()),
                 "qualified_file_drug_pairs": len({(r["file"], r["drug"]) for r in added_rows}),
                 "payer_and_plan_names_aggregated_for_lookup_only": True}
    kept = {d["code"] for d in selected}
    summary = {**old_summary, "amounts_by_drug": {drug: dict(sorted(n.items())) for drug, n in sorted(by_drug.items()) if drug in kept},
               "regional_by_drug": regional, "expansion": additions}
    summary["amounts"] += sum(evaluated.values())
    for key, new in (("amounts_by_basis", by_divisor), ("amounts_by_method", by_method),
                     ("amounts_without_ratio_by_reason", exclusions)):
        summary[key] = dict(Counter(summary[key]) + new)
    summary["file_decisions"] = dict(Counter(v["decision"] for v in conventions.values()))
    dump(drugs / "summary.json", summary)
    coinsurance = patient.build_medicare(RAW, patient.load_sources(), expanded_ranking)
    baseline_coins = inputs["medicare-coinsurance"]
    if coinsurance["drugs"][:len(previous["drugs"])] != baseline_coins["drugs"]:
        raise ValueError("historical coinsurance rows changed")
    dump(out / "context/patient_cost/out/medicare-coinsurance.json", coinsurance)
    hospitals, status_builder = access.load_builders()
    status = access.build(hospitals.build(CHECKOUT)["entities"], status_builder.build(CHECKOUT), listing["files"],
                          {r["file"] for r in merged})
    status["inputs"]["scripts/regional-data/code-meanings/drugs/price-files.json"] = written_digest(out / "drugs" / "price-files.json")
    status["inputs"]["scripts/regional-data/code-meanings/drugs/hospital-drug-ratios.jsonl"] = written_digest(drugs / "hospital-drug-ratios.jsonl")
    dump(out / "context/program_340b/out/file-status.json", status)
    paired_projection.sort(key=lambda row: (row["drug"], row["file"], row["billing_code"],
                                            row["quarter"], row["amount_kind"], row["plan_type"] or ""))
    with (receipts / "additional-prices.jsonl.gz").open("wb") as output:
        with gzip.GzipFile(fileobj=output, filename="", mode="wb", mtime=0) as stream:
            for row in paired_projection:
                stream.write(json_line(row).encode() + b"\n")
    dump(receipts / "build-receipt.json", additions | {
        "old_panel_codes": len(previous["drugs"]), "expanded_panel_codes": len(selected),
        "old_spending_share": previous["drugs"][-1]["cumulative_share"], "expanded_spending_share": selected[-1]["cumulative_share"],
        "old_ratio_rows": len(baseline), "added_ratio_rows": len(added_rows), "expanded_ratio_rows": len(merged),
        "added_priced_filings": len({r["file"] for r in added_rows}), "added_priced_publishers": len({r["publisher"] for r in paired_projection}),
        "observed_file_drug_kind_plan_quarter_groups": len(paired_projection),
        "reported_amount_kinds": dict(Counter(r["amount_kind"] for r in paired_projection)),
        "reported_quarters": sorted({r["quarter"] for r in paired_projection}),
        "withheld_amounts_by_reason": dict(exclusions),
        "overlay_files": {str(p.relative_to(out)): {"bytes": p.stat().st_size, "sha256": written_digest(p)}
                          for p in sorted(p for p in out.rglob("*.json*") if p.parent != receipts)},
        "additional_prices": {"sha256": written_digest(receipts / "additional-prices.jsonl.gz"),
                              "bytes": (receipts / "additional-prices.jsonl.gz").stat().st_size},
        "official_sources": {"payment_limits": "https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files",
                             "spending": "https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-b-spending-by-drug"}
    })
    print((receipts / "build-receipt.json").read_text())


if __name__ == "__main__":
    main()
