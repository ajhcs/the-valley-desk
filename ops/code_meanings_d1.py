#!/usr/bin/env python3
"""Stage the code meanings, drug price ratios and context for D1 (migrations-data through 0017).

    python3 -B ops/code_meanings_d1.py OUT --generation N [--loaded YYYY-MM-DD] [--overlay INPUTS]

Use a new output directory and an unused generation. With published price links, supply
--expect-active GENERATION REVISION. Check the paired filing manifest before deployment.
Apply numbered files once, verify staging and coordinate flip.sql with the matching Worker.
Keep old generations for rollback. See scripts/regional-data/code-meanings/README.md.

Every row is precomputed here so the Worker only reads by key. The same inputs and arguments give
byte-identical files. INPUTS supplies replacement files relative to the code-meanings directory.

Each drug page is one row (release about.page_rows = 1): a drug_price_drugs row carries the drug's page head
(limits by quarter, coinsurance, NDCs) and every hospital file's rollup; the context section 'price-file' holds one
row per price file with its header and drugs; the section 'drug-overview' holds the overview (band, limit index,
compact drug list, county medians, file index). Large pages use gzip. If a compressed context page exceeds one row, its remaining parts are stored with a dedicated key prefix.
Drug price files and price lines stay available for the payer-line page.
A negotiated median never includes self-pay, Medigap, military, VA or other federal program lines (plan_group self_pay_supplemental).
Price-file CCN and county come from ops/unified_hospitals.py and the 340B status from
context/program_340b/out/file-status.json, so the drug pages and the unified hospital cards agree.
"""
import argparse
from base64 import b64encode
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_EVEN
from pathlib import Path

from filing_vocabulary import vocabulary

ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "scripts/regional-data/code-meanings"
DATE_CORRECTIONS = ROOT / "scripts/regional-data/waves/hospital-prices/date-corrections.json"
UNDATED_DAY = "2026-12-15"   # drug_prices.py compares an undated file with the quarter in effect on this day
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
    ("drug-ratios", "drugs/summary.json", {"regional_by_drug": "drop", "amounts_by_drug": "drop"}),
    ("file-conventions", "drugs/conventions.json", {"": "dict"}),
    ("shared-drugs", "drugs/shared-drugs.json", {"groups": "dict"}),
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
    if not isinstance(body, dict) or not any(isinstance(body.get(k), str) and unmark(body[k]) != body[k] for k in ("brand", "generic")):
        return body
    marked = any((body.get(k) or "").endswith("*") for k in ("brand", "generic"))
    return {**body, "brand": unmark(body.get("brand")), "generic": unmark(body.get("generic")), **({"cms_asterisk": True} if marked else {})}


def unmark(name):
    """The drug name without the footnote mark and without its own billing code: 'Cefepime (J0692)' is 'Cefepime'."""
    return re.sub(r"\s*\([A-Z]?\d{4,5}\)$", "", name.rstrip("*").strip()) or None if name else name

def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def source_file(path, overlay):
    replacement = overlay / path if overlay is not None else None
    return replacement if replacement is not None and replacement.is_file() else CODE / path


def read_json(path, overlay=None):
    with source_file(path, overlay).open(encoding="utf-8") as handle:
        return json.load(handle)


def read_lines(path, overlay=None):
    with source_file(path, overlay).open(encoding="utf-8") as handle:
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


def code_rows(overlay=None, *, supplement=True):
    rbcs = read_json("out/rbcs.json", overlay)
    rows, products, rxnorm = vocabulary(
        CODE, read_lines("out/codes.jsonl", overlay), read_lines("out/fda-products.jsonl", overlay),
        read_json("out/rxnorm.json", overlay), supplement=supplement)
    for product in products.values():
        del product["id"]
    ndcs, codes = defaultdict(list), defaultdict(list)
    for edge in read_lines("out/edges.jsonl", overlay):
        ndcs[edge["from"]].append({"ndc": edge["to"].split(":", 1)[1], "terms": edge["terms"]})
        codes[edge["to"]].append({"code": edge["from"], "terms": edge["terms"]})
    for row in rows:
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


NOT_NEGOTIATED_GROUP = "self_pay_supplemental"   # drug_prices.PLAN_GROUPS: never part of a negotiated median
PAGE_PLAIN_LIMIT = 64_000  # leave room for literal escaping in uncompressed pages
PAGE_LIMIT = 90_000  # compressed base64 needs no literal escaping
PAGE_CHUNK_SIZE = PAGE_LIMIT - 256
PAGE_PARTS_LIMIT = 64
STATUS_340B = frozenset({"participating", "future", "ended", "none", "outside_region", "unmapped"})
# Page rows store each rollup as an array in this order and the Worker serves it as an object with these keys,
# the shape drug_price_files.kinds has. That keeps the largest page row near 60 KB.
KIND_COLUMNS = ("lines", "amounts", "min_ratio", "median_of_line_medians", "max_ratio")
COUNTY_COLUMNS = ("median", "publishers")


def rollup(rows):
    return {"lines": len(rows), "amounts": sum(r["amounts"] for r in rows),
            "min_ratio": str(min(Decimal(r["min_ratio"]) for r in rows)),
            "median_of_line_medians": median([Decimal(r["median_ratio"]) for r in rows]),
            "max_ratio": str(max(Decimal(r["max_ratio"]) for r in rows))}


def kinds_of(group):
    """Rolled up by kind and plan type. 'negotiated' pools plan contracts (commercial and other, Medicare plans,
    Medicaid plans); self-pay, Medigap, military, VA and other federal program lines keep their own negotiated_<plan_type> keys only."""
    kinds, pooled = defaultdict(list), []
    for line in group:
        if line["kind"] != "negotiated":
            kinds[line["kind"]].append(line)
            continue
        if not line.get("plan_group"):
            raise LoadError(f"{line['drug']} {line['file']}: a negotiated line without plan_group (rebuild drugs/ with drug_prices.py)")
        kinds["negotiated_" + line["plan_type"]].append(line)
        if line["plan_group"] != NOT_NEGOTIATED_GROUP:
            pooled.append(line)
    if pooled:
        kinds["negotiated"] = pooled
    return {kind: rollup(rows) for kind, rows in sorted(kinds.items())}


def packed(kinds):
    return {kind: [value[c] for c in KIND_COLUMNS] for kind, value in kinds.items()}


# Price files of hospitals outside the nine counties: (county FIPS, name with state). Penn Medicine Princeton Medical Center is in Plainsboro.
OUTSIDE_COUNTY = {"6003faeadb2be3b5": ("34023", "Middlesex County, NJ")}
MIN_PUBLISHERS = 3   # D135: a regional figure rests on at least three publishers; below that only the count is stored


def limited(stat):
    """A regional kind {publishers, median_ratio, min_ratio, max_ratio} with fewer than MIN_PUBLISHERS keeps its count only."""
    if stat["publishers"] >= MIN_PUBLISHERS:
        return stat
    return {"publishers": stat["publishers"]}


SHARED_GROUP = "commercial_other"   # the plan group a hospital comparison names (D056)


def shared_by_file(table, publisher, outside=frozenset()):
    """Per price file: the drugs it lists in one plan group, and how many of them at least three publishers list (files of
    hospitals outside the nine counties do not count), so a comparison with the region rests on drugs the hospitals share.
    Read from drugs/shared-drugs.json (a bit mask per drug); publisher maps a file id to its publisher."""
    files, group = table["files"], table["groups"][SHARED_GROUP]
    out = {f: {"plan_group": SHARED_GROUP, "listed": 0, "with_three_publishers": 0} for f in files}
    for info in group.values():
        mask = int(info["mask"], 16)
        enough = len({publisher[f] for i, f in enumerate(files) if mask >> i & 1 and f not in outside}) >= MIN_PUBLISHERS
        for i, f in enumerate(files):
            if mask >> i & 1:
                out[f]["listed"] += 1
                out[f]["with_three_publishers"] += enough
    return out


def by_publisher_median(values):
    """The summary's regional rule: each publisher name counts once (median of its line medians), then the median."""
    medians = [Decimal(median(v)) for v in values.values()]
    if len(medians) < MIN_PUBLISHERS:
        return {"min": None, "median": None, "max": None, "publishers": len(medians)}
    return {"min": str(min(medians)), "median": median(medians), "max": str(max(medians)), "publishers": len(medians)}


SHORT_NAMES = (
    ("The Trustees of the University of Pennsylvania D/B/A The Hospital of the University of Pennsylvania", "Hospital of the University of Pennsylvania"),
    ("Presbyterian Medical Center of the University of Pennsylvania Health System D/B/A Penn Presbyterian Medical Center", "Penn Presbyterian Medical Center"),
    ("Pennsylvania Hospital of the University of Pennsylvania Health System", "Pennsylvania Hospital"),
)


def short_name(name):
    name = " ".join((name or "").split())
    for long, short in SHORT_NAMES:
        name = name.replace(long, short)
    for tail in (", Inc.", ", Inc", " Inc.", " Inc"):
        if name.endswith(tail):
            name = name[: -len(tail)]
    return name.strip(" ,")


def display_names(files, unified):
    """A readable name per file. Files sharing a name are told apart by their first listed location, else by CCN."""
    base = {fid: short_name(f["name"]) for fid, f in files.items()}
    shared = defaultdict(list)
    for fid, name in base.items():
        shared[name].append(fid)
    out = {}
    for name, fids in shared.items():
        if len(fids) == 1:
            out[fids[0]] = name
            continue
        locations = {fid: short_name(((unified.get(fid) or {}).get("locations") or [{}])[0].get("location")) for fid in fids}
        ccns = {fid: (unified.get(fid) or {}).get("ccn") for fid in fids}
        for fid in fids:
            if locations[fid] and list(locations.values()).count(locations[fid]) == 1:
                out[fid] = locations[fid]
            elif ccns[fid] and list(ccns.values()).count(ccns[fid]) == 1:
                out[fid] = f"{name} · CCN {ccns[fid]}"
            else:
                out[fid] = f"{name} · {fid[:6]}"
    return out


def unified_files():
    """Price-file CCN and home county exactly as the unified Commons cards and search serve them."""
    ops = str(Path(__file__).resolve().parent)
    if ops not in sys.path:
        sys.path.insert(0, ops)
    import unified_hospitals  # noqa: E402
    built = unified_hospitals.build(ROOT)
    cards = {id_: body for kind, id_, body in built["entities"] if kind == "price-file"}
    homes = {row["id"]: row["county_fips"] for row in built["search"] if row["kind"] == "price-file"}
    return {fid: {**card, "county_fips": homes.get(fid)} for fid, card in cards.items()}


def covers(head, fips):
    """Whether a price file counts in a county: its home county or any county the filing covers."""
    return head["county_fips"] == fips or fips in (head.get("counties") or ())


def quarter_for(day, quarters):
    """The payment-limit quarter a file dated `day` is compared with (the rule in drug_prices.py)."""
    start = day[:5] + f"{(int(day[5:7]) - 1) // 3 * 3 + 1:02d}"
    return max((q for q in quarters if q <= start), default=None)


def coinsurance_of(q):
    return {"quarter": q["quarter"], "per_unit": q["coinsurance_per_unit"], "pct": q["coinsurance_pct"],
            "deductible": q["part_b_deductible"], "deductible_applies": q["deductible_applies"],
            "rule": q["rule"], "dosage": q["dosage"]}


def limits(coinsurance):
    """Quarter limits and coinsurance from context/patient_cost (the drug's billing codes, by quarter)."""
    quarters = [q["quarter"] for q in coinsurance["quarters"]]
    by_drug = {}
    for drug in coinsurance["drugs"]:
        rows = {q["quarter"]: q for q in drug["quarters"]}
        series = [{"quarter": q, "payment_limit": rows[q]["payment_limit"], "dosage": rows[q]["dosage"],
                   "limit_basis": rows[q]["limit_basis"], "billing_code": rows[q]["billing_code"]} if q in rows
                  else {"quarter": q, "payment_limit": None} for q in quarters]
        latest = rows[max(rows)] if rows else None
        by_drug[drug["code"]] = {
            "latest_limit": {k: latest[k] for k in ("quarter", "payment_limit", "dosage", "limit_basis", "billing_code")} if latest else None,
            "limits_by_quarter": series,
            "coinsurance": coinsurance_of(latest) if latest else None,
            "coinsurance_by_quarter": [coinsurance_of(rows[q]) for q in quarters if q in rows],
        }
    return quarters, by_drug


def limit_index(quarters, by_drug):
    """Median across drugs of each quarter's limit ÷ the first quarter's, for drugs priced in every quarter at one
    billing code and one dosage (so the unit never changes)."""
    series = []
    for page in by_drug.values():
        points = page["limits_by_quarter"]
        if all(p["payment_limit"] for p in points) and len({(p["dosage"], p["billing_code"]) for p in points}) == 1:
            first = Decimal(points[0]["payment_limit"])
            series.append([Decimal(p["payment_limit"]) / first for p in points])
    index = [median([s[i] for s in series]) for i in range(len(quarters))] if series else []
    return {"quarters": quarters, "index": index, "drugs": len(series),
            "change": str((Decimal(index[-1]) - 1).quantize(Decimal("0.0001"))) if index else None,
            "about": "Median across drugs of each quarter's Part B payment limit divided by the first quarter's, for drugs "
                     "with a limit in every quarter at one billing code and one dosage."}


def ratio_listing(overlay=None):
    """The filings the drug ratios are built from (77), kept apart from price-files.json, the original 75-file audit that
    src/data/commons-drug-prices.ts imports. An overlay built before that split carries them as its own price-files.json."""
    if overlay is not None and (overlay / "price-files.json").exists() and not (overlay / "drugs/price-files.json").exists():
        return "price-files.json"
    return "drugs/price-files.json"


def ratio_files(listing):
    """Never label ratios from an old build with a corrected quarter."""
    dates = {d["file"]: d for d in json.loads(DATE_CORRECTIONS.read_text())["dates"].values()}
    result = {}
    for row in listing:
        fid = row["id"]
        publisher = row.get("publisher")
        if not isinstance(publisher, str) or not publisher or publisher != publisher.strip():
            raise LoadError(f"{fid}: missing or padded publisher name could change the publication threshold")
        fix = dates.get(fid)
        if fix and (not fix["sha256"] or row["sha256"] != fix["sha256"] or row["updated"] != fix["last_updated_on"]):
            raise LoadError(f"{fid}: rebuild drug ratios with the reviewed price file and date")
        if fid in result:
            raise LoadError(f"duplicate price file {fid}")
        result[fid] = row
    return result


def price_lists(lines):
    """File id → a list id. Hospitals of one system often post the same list, and one list is one source, not several."""
    return price_list_ids((line["file"], dumps({k: v for k, v in line.items() if k != "file"})) for line in lines)


def price_list_ids(rows):
    digests = defaultdict(list)
    for fid, row in rows:
        digests[fid].append(row)
    return {file: hashlib.sha256("\n".join(sorted(rows)).encode()).hexdigest()[:12] for file, rows in digests.items()}


def check_drug_inputs(overlay=None):
    """Match the listing and its ratios to the same expansion run, including partial overlays."""
    receipt = source_file("expansion/receipts/build-receipt.json", overlay)
    if overlay is not None and (overlay / "receipts/build-receipt.json").is_file():
        receipt = overlay / "receipts/build-receipt.json"
    produced = json.loads(receipt.read_bytes())["overlay_files"]
    for name in ("drugs/price-files.json", "drugs/hospital-drug-ratios.jsonl", "drugs/summary.json",
                 "drugs/drug-set.json", "drugs/conventions.json", "context/patient_cost/out/medicare-coinsurance.json"):
        path = source_file(ratio_listing(overlay) if name == "drugs/price-files.json" else name, overlay)
        with path.open("rb") as source:
            checksum = hashlib.file_digest(source, "sha256").hexdigest()
        if produced.get(name) != {"bytes": path.stat().st_size, "sha256": checksum}:
            raise LoadError(f"{name} disagrees with the expansion receipt, rebuild the complete drug panel")


def drug_rows(code_index, overlay=None, price_engine="python"):
    check_drug_inputs(overlay)
    drug_set = read_json("drugs/drug-set.json", overlay)
    summary = read_json("drugs/summary.json", overlay)
    conventions = read_json("drugs/conventions.json", overlay)
    files = ratio_files(read_json(ratio_listing(overlay), overlay)["files"])
    estimates = read_json("context/hcris/out/estimated-cost-ratios.json", overlay)
    ccr = read_json("context/hcris/out/drug-ccr.json", overlay)
    quality = read_json("context/quality/out/hospital-quality.json", overlay)
    status = {f["file"]: f for f in read_json("context/program_340b/out/file-status.json", overlay)["files"]}
    quarters, limit_pages = limits(read_json("context/patient_cost/out/medicare-coinsurance.json", overlay))
    unified = unified_files()
    native = None
    if price_engine != "python":
        if price_engine not in ("native", "native-audit"):
            raise LoadError("unknown price engine")
        try:
            from native_prices import NativePrices
            native = NativePrices(source_file("drugs/hospital-drug-ratios.jsonl", overlay),
                                  summary["plan_groups"]["groups"], NOT_NEGOTIATED_GROUP,
                                  check_r=price_engine == "native-audit")
        except (ImportError, ValueError) as error:
            raise LoadError(f"native price input: {error}") from error
    lines = native.source.to_dicts() if native else read_lines("drugs/hospital-drug-ratios.jsonl", overlay)
    by_pair = defaultdict(list)
    for line in lines:
        by_pair[(line["drug"], line["file"])].append(line)
    list_ids = price_list_ids(native.list_rows()) if native else price_lists(lines)
    known = {d["code"] for d in drug_set["drugs"]}
    unknown = {drug for drug, _ in by_pair} - known
    if unknown:
        raise LoadError(f"ratio lines for drugs outside the drug set: {sorted(unknown)}")
    for _, file in by_pair:
        if file not in files:
            raise LoadError(f"ratio lines for an unknown price file: {file}")
    missing = sorted(set(files) - set(status))
    if missing:
        raise LoadError(f"context/program_340b/out/file-status.json lacks price files {missing}: rebuild it")
    if native and native.rollups.keys() != by_pair.keys():
        raise LoadError("native price rollups do not cover every drug and filing")
    # CMS ends some Part B names with an asterisk, a footnote mark: serve the name without it and keep the mark as a flag.
    drug_set = {**drug_set, "drugs": [{**d, "brand": unmark(d["brand"]), "generic": unmark(d["generic"]),
                                       "cms_asterisk": any((d[k] or "").endswith("*") for k in ("brand", "generic"))}
                                      for d in drug_set["drugs"]]}
    names = {d["code"]: {k: d[k] for k in ("rank", "brand", "generic")} for d in drug_set["drugs"]}
    regional = {drug: {kind: limited(stat) if isinstance(stat, dict) else stat for kind, stat in kinds.items()}
                for drug, kinds in summary["regional_by_drug"].items()}
    awp = {code: "awp" in (regional.get(code) or {}).get("limit_basis", ())
           or ((limit_pages.get(code) or {}).get("latest_limit") or {}).get("limit_basis") == "awp" for code in known}

    # Each file's header: shared by the drug rows' files[], the file page row and the overview's file index.
    shown = display_names(files, unified)
    est_files = {f["id"]: f for f in estimates["files"]}
    est_skipped = {f["id"]: f["reason"] for f in estimates["files_skipped"]}
    ccr_files = {f["id"]: f["ccn"] for f in ccr["price_files"]}
    ccr_hospitals = {h["ccn"]: h for h in ccr["hospitals"]}
    stars = {h["ccn"]: h for h in quality["hospitals"]}
    heads = {}
    for fid, meta in sorted(files.items()):
        card, p340 = unified.get(fid) or {}, status[fid]
        ccn = card.get("ccn")
        if ccn != p340["ccn"]:
            raise LoadError(f"{fid}: file-status.json maps CCN {p340['ccn']}, the unified loader {ccn}: rebuild program_340b")
        if p340["program_340b"] not in STATUS_340B:
            raise LoadError(f"{fid}: unknown 340B status {p340['program_340b']}")
        heads[fid] = {"file": fid, "name": meta["name"], "display_name": shown[fid], "publisher": meta["publisher"],
                      "updated": meta["updated"], "price_list": list_ids.get(fid), "limit_quarter": quarter_for(meta["updated"] or UNDATED_DAY, quarters), "ccn": ccn, "county_fips": card.get("county_fips"),
                      "in_region": p340["in_region"], "convention": conventions.get(fid, {}).get("decision"),
                      "manual_verdict": (conventions.get(fid, {}).get("manual_check") or {}).get("verdict"),
                      "program_340b": p340["program_340b"]}
        # D034, D120, D286: every county the filing covers, the name the hospital filed under, and a closing date.
        if card.get("counties"):
            heads[fid]["counties"] = card["counties"]
        if card.get("filed_as"):
            heads[fid]["filed_as"] = card["filed_as"]
        if (card.get("hospital_closed") or {}).get("label"):
            heads[fid]["closed"] = "Closed " + card["hospital_closed"]["label"]
        if p340["in_region"] is False:
            # D202: the unified card may place the file in the county of a second location; the filing's own hospital is outside.
            heads[fid]["county_fips"] = OUTSIDE_COUNTY.get(fid, (None, None))[0]
            heads[fid]["outside_county"] = OUTSIDE_COUNTY.get(fid, (None, "outside the nine counties"))[1]
    cost = {(f["id"], d["drug"]): d["estimated_cost_ratio"] for f in estimates["files"] for d in f["drugs"]}

    # Code facts for each drug's page head (HCPCS descriptors are CMS public text; CPT never has one here).
    billing = {c for d in drug_set["drugs"] for c in d["billing_codes"]}
    ndc_edges = defaultdict(list)
    for edge in read_lines("out/edges.jsonl", overlay):
        system, code = edge["from"].split(":", 1)
        if system in ("HCPCS", "CPT") and code in billing and edge["to"].startswith("NDC:"):
            ndc_edges[code].append(edge)

    def code_row(code):
        return code_index.get(("HCPCS", code)) or code_index.get(("CPT", code))

    # Sort each file list once while preserving the original ordering within a drug.
    files_by_drug = defaultdict(list)
    for (drug, fid), group in sorted(by_pair.items()):
        files_by_drug[drug].append((fid, group))

    drugs, file_rows, line_rows = [], [], []
    per_file = defaultdict(list)
    for entry in drug_set["drugs"]:
        code = entry["code"]
        row = code_row(code) or {}
        system = "HCPCS" if ("HCPCS", code) in code_index else "CPT" if ("CPT", code) in code_index else None
        in_effect = sorted({q for c in entry["billing_codes"] for q in (code_row(c) or {}).get("in_effect_quarters", ())})
        ndcs = []
        for c in entry["billing_codes"]:
            for edge in sorted(ndc_edges.get(c, ()), key=lambda e: e["to"]):
                ndc = edge["to"].split(":", 1)[1]
                term = edge["terms"][-1]
                ndcs.append({"billing_code": c, "ndc": ndc, "files": (code_index.get(("NDC", ndc)) or {}).get("files", 0),
                             **{k: term.get(k) for k in ("pkg_qty", "pkg_size", "bill_units", "bill_units_pkg", "hcpcs_dosage")},
                             "quarters": term.get("quarters")})
        page = limit_pages.get(code) or {"latest_limit": None, "limits_by_quarter": [], "coinsurance": None, "coinsurance_by_quarter": []}
        hospital_files = []
        for fid, group in files_by_drug.get(code, ()):
            kinds = native.rollups.pop((code, fid)) if native else kinds_of(group)
            hospital_files.append({**heads[fid], "kinds": packed(kinds), "estimated_cost_ratio": cost.get((fid, code))})
            per_file[fid].append({"drug": code, **names[code], "awp": awp[code], "kinds": packed(kinds),
                                  "estimated_cost_ratio": cost.get((fid, code))})
            file_rows.append(((code, fid), {"drug": code, **names[code], "file": fid, "name": files[fid]["name"],
                                            "display_name": heads[fid]["display_name"], "publisher": files[fid]["publisher"],
                                            "updated": files[fid]["updated"], "convention": heads[fid]["convention"],
                                            "ccn": heads[fid]["ccn"], "county_fips": heads[fid]["county_fips"],
                                            **{k: heads[fid][k] for k in ("counties", "price_list", "in_region", "outside_county") if k in heads[fid]},
                                            "program_340b": heads[fid]["program_340b"], "latest_limit": page["latest_limit"],
                                            "limit_quarter": heads[fid]["limit_quarter"],
                                            "limit_used": next((q for q in page["limits_by_quarter"] if q["quarter"] == heads[fid]["limit_quarter"]), None),
                                            "estimated_cost_ratio": cost.get((fid, code)), "kinds": kinds}))
            for seq, line in enumerate(group):
                line_rows.append(((code, fid, seq), {k: v for k, v in line.items() if k not in ("drug", "file")}))
        body = {**entry, "awp": awp[code], "regional": regional.get(code), "price_files": sum(1 for f in hospital_files if f["in_region"] is not False),
                "amounts": (summary.get("amounts_by_drug") or {}).get(code),
                "system": system, "descriptor": row.get("descriptor") if system == "HCPCS" else None,
                "rbcs": row.get("rbcs") if isinstance(row.get("rbcs"), dict) else None,
                "in_price_files": {"files": row.get("files"), "rows": row.get("occurrence_rows"), "reported_as": row.get("reported_as")},
                "in_effect_quarters": in_effect, **page, "ndcs": ndcs, "kind_columns": list(KIND_COLUMNS), "files": hospital_files}
        drugs.append(((code,), entry["rank"], body))

    pages = list(page_rows(drug_set, regional, heads, per_file, files, by_pair, est_files, est_skipped, ccr_files,
                           ccr_hospitals, stars, quality, status, estimates, quarters, limit_pages, awp, conventions, native))
    return drugs, file_rows, line_rows, summary, pages


# Dated identity review. Source filings stay distinct. Only the alternate calculation groups these labels.
KINDRED_REVIEW = {
    "3aaa06ef3185c188": "dfb4fde75015ee19727404cd224d3ac4ecfca9d3a6a1ce9d84f96b93ab8e8953",
    "c5904d363681deb3": "4f0ccf65d373967d9ff6a781f85570d17ab0d31a17c82f1a2680a4c746b20c2f",
}


def county_comparisons(counties, heads, files, by_pair, native=None):
    """Preserve the published series. Store only changes for the two sensitivity checks.
    File indexes point into the sorted evidence below, including the outside-region files.
    """
    ids = sorted({fid for _, fid in by_pair})
    evidence = [{**{k: heads[fid].get(k) for k in ("file", "ccn", "county_fips", "counties", "in_region",
                                                    "outside_county", "price_list", "publisher", "updated")},
                 "source_sha256": files[fid].get("sha256")} for fid in ids]
    reviewed = all(fid in ids and files[fid].get("sha256") == digest and heads[fid]["ccn"] == "392027"
                   and heads[fid]["price_list"] == "6fd1d4cb5dd4" for fid, digest in KINDRED_REVIEW.items())
    if reviewed:
        rows = [[dumps({k: v for k, v in line.items() if k != "file"})
                 for (_, f), group in sorted(by_pair.items()) if f == fid for line in group] for fid in KINDRED_REVIEW]
        reviewed = len(rows[0]) == 202 and sorted(rows[0]) == sorted(rows[1])
    # Construct the selections once for both engines. Only the numeric
    # aggregation varies. In particular an unreviewed pairing stays absent.
    groups = defaultdict(set)
    amounts = {}
    for pair, group in by_pair.items():
        drug, fid = pair
        eligible = [line["median_ratio"] for line in group
                    if line["kind"] == "negotiated" and line["plan_group"] != NOT_NEGOTIATED_GROUP]
        if eligible:
            groups[drug].add(fid)
            if native is None:
                amounts[pair] = list(map(Decimal, eligible))

    cases = []

    def selection(drug, selected, merge=False):
        members = {fid: files["c5904d363681deb3" if merge and fid in KINDRED_REVIEW else fid]["publisher"]
                   for fid in sorted(selected)}
        cases.append((drug, members))
        return len(cases) - 1

    result, changes = {}, {}
    for fips, (name, state) in sorted(counties.items()):
        local = {f for f in ids if covers(heads[f], fips) and heads[f]["in_region"] is not False}
        negotiated = {}
        for drug, available in sorted(groups.items()):
            selected = local & available
            if not selected:
                continue
            negotiated[drug] = selection(drug, selected)
            scenarios = {}
            if reviewed and KINDRED_REVIEW.keys() <= selected:
                scenarios["grouped"] = selection(drug, selected, True)
            if all(heads[f].get("counties") for f in selected):
                filed = {f for f in selected if fips in heads[f]["counties"]}
                if filed != selected:
                    scenarios["filed"] = selection(drug, filed)
            else:
                scenarios["filed"] = None  # The filing scope is unknown.
            if scenarios:
                changes.setdefault(fips, {})[drug] = scenarios
        result[fips] = {"name": name, "state": state, "files": len(local), "negotiated": negotiated}
    if native:
        try:
            values = native.medians(cases, MIN_PUBLISHERS)
        except (OSError, subprocess.CalledProcessError, ValueError) as error:
            raise LoadError(f"native county price check failed: {error}") from error
    else:
        values = []
        for drug, members in cases:
            pools = defaultdict(list)
            for fid, publisher in members.items():
                pools[publisher].extend(amounts[drug, fid])
            stat = by_publisher_median(pools)
            values.append([stat[c] for c in COUNTY_COLUMNS])
    for county in result.values():
        county["negotiated"] = {drug: values[i] for drug, i in county["negotiated"].items()}
    for county in changes.values():
        for scenarios in county.values():
            for key, i in scenarios.items():
                if i is not None:
                    scenarios[key] = values[i]
    audit = {"files": evidence, "eligible": {drug: [i for i, fid in enumerate(ids) if fid in available]
                                            for drug, available in groups.items()}, "scenarios": changes}
    if reviewed:
        audit["review"] = {"files": sorted(KINDRED_REVIEW), "date": "2026-12-25", "matched_rows": 202,
                           "status": "independent contracting unverified",
                           "source": "https://www.kindredhospitals.com/locations/market/philadelphia-hospitals"}
    return result, audit


def page_rows(drug_set, regional, heads, per_file, files, by_pair, est_files, est_skipped, ccr_files, ccr_hospitals,
              stars, quality, status, estimates, quarters, limit_pages, awp, conventions, native=None):
    """Context sections 'price-file' (one row per file with drug lines) and 'drug-overview' (one row): each a whole page.
    The overview's band figures are under 'figures' ('band' is the ratio band in the release about)."""
    from regional_commons import COUNTIES  # noqa: E402  (ops/ is on the path once unified_files() ran)
    national = (((quality.get("benchmarks") or {}).get("op_35") or {}).get("OP_35_ADM") or {}).get("national_rate_per_100")
    yield ("price-file", "", ""), {
        "about": "One row per hospital price file with drug ratio lines: the file's header (publisher, convention, CCN, "
                 "drug cost-to-charge, quality, estimated cost, 340B status) and every drug it lists, in Part B rank order. "
                 "Served by /api/data/v1/drug-prices?file=.",
        "collections": {"files": len(per_file)}, "source_path": "scripts/regional-data/code-meanings"}
    shared = shared_by_file(read_json("drugs/shared-drugs.json"), {f: m["publisher"] for f, m in files.items()},
                            {f for f in files if heads[f]["in_region"] is False})
    for fid in sorted(per_file):
        head, p340 = heads[fid], status[fid]
        ccn = head["ccn"]
        est = est_files.get(fid)
        hospital = ccr_hospitals.get(ccn or ccr_files.get(fid) or "")
        report = (hospital or {}).get("reports", [None])[0]
        q = stars.get(ccn or "")
        op = ((q or {}).get("op_35") or {}).get("OP_35_ADM")
        body = {**head,
                "convention": {"decision": head["convention"], "drugs_tested": (conventions.get(fid) or {}).get("drugs_tested"),
                               **manual_check(conventions.get(fid))},
                "ccn_basis": p340["ccn_basis"],
                "drug_ccr": {"value": est["drug_ccr"], "fiscal_year_end": est["ccr_fiscal_year_end"]} if est else
                            {"value": report["drug_ccr"], "fiscal_year_end": report["fiscal_year_end"]} if report else None,
                "quality": {"stars": ((q.get("overall_rating") or {}).get("stars")),
                            "op_35_adm": {"rate_per_100": op.get("rate_per_100"), "compared_to_national": op.get("compared_to_national"),
                                          "national_rate_per_100": national, "period_end": op.get("period_end")} if op else None,
                            } if q else None,
                "estimated_cost": {"label": estimates["label"], **est["summary"]} if est else None,
                "estimated_cost_reason": None if est else est_skipped.get(fid, "no cost report mapped"),
                "program_340b": {"status": p340["program_340b"], "entity_id": p340["entity_id"], "sites": p340["sites"],
                                 "dsh_pct": p340["dsh_pct"], "dsh_period_end": p340["dsh_period_end"]},
                "shared_drugs": shared.get(fid),
                "kind_columns": list(KIND_COLUMNS), "drugs": sorted(per_file[fid], key=lambda d: d["rank"])}
        yield ("price-file", "files", fid), body

    # Overview: the band, the limit index, one compact entry per drug, county medians and the file index.
    estimate_by_drug = {d["drug"]: d for d in estimates["region"]["by_drug"]}
    compact, columns = [], ["rank", "code", "brand", "generic", "awp", "spending_2024", "price_files", "limit", "dosage", "limit_quarter",
                            "neg_min", "neg_median", "neg_max", "neg_publishers", "commercial_median", "commercial_publishers",
                            "medicare_median", "medicare_publishers", "medicaid_median", "medicaid_publishers",
                            "cash_min", "cash_median", "cash_max", "cash_publishers", "gross_min", "gross_median", "gross_max",
                            "gross_publishers", "cost_min", "cost_median", "cost_max", "cost_hospitals"]
    for d in drug_set["drugs"]:
        code, r = d["code"], regional.get(d["code"]) or {}
        latest = (limit_pages.get(code) or {}).get("latest_limit") or {}
        entry = {"rank": d["rank"], "code": code, "brand": d["brand"], "generic": d["generic"], "awp": awp[code],
                 "spending_2024": d["spending_2024"], "price_files": sum(1 for (drug, f) in by_pair if drug == code and heads[f]["in_region"] is not False),
                 "limit": latest.get("payment_limit"), "dosage": latest.get("dosage"), "limit_quarter": latest.get("quarter")}
        for prefix, key in (("neg", "negotiated"), ("commercial", "negotiated_other"), ("medicare", "negotiated_medicare"),
                            ("medicaid", "negotiated_medicaid"), ("cash", "cash"), ("gross", "gross")):
            if r.get(key):
                entry[prefix + "_publishers"] = r[key]["publishers"]
                if "median_ratio" in r[key]:
                    entry[prefix + "_median"] = r[key]["median_ratio"]
                    if prefix in ("neg", "cash", "gross"):
                        entry[prefix + "_min"], entry[prefix + "_max"] = r[key]["min_ratio"], r[key]["max_ratio"]
        e = estimate_by_drug.get(code)
        if e:
            entry.update({"cost_min": e["min"], "cost_median": e["median"], "cost_max": e["max"], "cost_hospitals": e["hospitals"]})
        if set(entry) - set(columns):
            raise LoadError(f"overview columns lack {sorted(set(entry) - set(columns))}")
        compact.append({k: v for k, v in entry.items() if v is not None})
    with_neg = [e for e in compact if "neg_median" in e]
    neg_medians = [Decimal(e["neg_median"]) for e in with_neg]
    by_county, audit = county_comparisons(COUNTIES, heads, files, by_pair, native)
    region = estimates["region"]
    outside = {f for f in files if heads[f]["in_region"] is False}
    regional_files = set(per_file) - outside
    payer_lines = sum(len(g) for (_, f), g in by_pair.items() if f not in outside)
    overview = {
        "about": "The drug-price overview page: band figures, the Part B limit index, one compact entry per drug in rank "
                 "order (stored as columns and rows; a null is no value), negotiated medians by county (the summary's "
                 "rule: each publisher name counts once) and the price files for the filter row. Served by "
                 "/api/data/v1/drug-prices.",
        "collections": {}, "source_path": "scripts/regional-data/code-meanings",
        "quarters": quarters,
        "figures": {
            "drugs": len(compact), "spending_share": drug_set["drugs"][-1]["cumulative_share"] if drug_set["drugs"] else None,
            "drugs_with_negotiated": len(with_neg), "drugs_with_ratio": sum(1 for e in compact if any(k in e for k in ("neg_median", "cash_median", "gross_median"))),
            "negotiated_median_drug": median(neg_medians) if neg_medians else None,
            "negotiated_below_1": [e["code"] for e in with_neg if Decimal(e["neg_median"]) < 1],
            "files": len(files) - len(outside), "files_with_ratios": len(regional_files),
            "price_lists": len({heads[f]["price_list"] for f in regional_files}), "payer_lines": payer_lines,
            "limit_index": limit_index(quarters, limit_pages),
        },
        "estimated_cost": {"label": estimates["label"], "hospitals": region.get("hospitals"),
                           "drug_ccr_median": region.get("drug_ccr_median"), "drug_ccr_min": region.get("drug_ccr_min"),
                           "drug_ccr_max": region.get("drug_ccr_max"), **(region.get("drugs") or {})},
        "drugs": {"columns": columns, "rows": [[e.get(c) for c in columns] for e in compact]},
        "county_columns": list(COUNTY_COLUMNS),
        "by_county": by_county, "county_audit": audit,
        "files": [{k: heads[f][k] for k in ("file", "display_name", "ccn", "county_fips", "counties", "closed", "program_340b") if k in heads[f]}
                  for f in sorted(regional_files, key=lambda f: (heads[f]["display_name"].casefold(), f))],
    }
    yield ("drug-overview", "", ""), overview


def context_rows(overlay=None):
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
        document = read_json(path, overlay)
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


def compress_page(body):
    payload = dumps(body).encode()
    if len(payload) <= PAGE_PLAIN_LIMIT:
        return None
    return b64encode(gzip.compress(payload, mtime=0)).decode("ascii")


def pack_page(body, label):
    """Keep a drug detail page in one keyed row."""
    encoded = compress_page(body)
    if encoded is None:
        return body
    packed = {"gzip_page": encoded}
    size = len(dumps(packed).encode())
    if size > PAGE_LIMIT:
        raise LoadError(f"{label}: a compressed page row of {size} bytes exceeds {PAGE_LIMIT}")
    return packed


def pack_context_pages(pages):
    for (section, collection, key), body in pages:
        encoded = compress_page(body)
        if encoded is None:
            yield (section, collection, key), body
            continue
        chunks = [encoded[i:i + PAGE_CHUNK_SIZE] for i in range(0, len(encoded), PAGE_CHUNK_SIZE)]
        extra = len(chunks) - 1
        if extra > PAGE_PARTS_LIMIT:
            raise LoadError(f"{section}/{collection}/{key}: a compressed page exceeds {PAGE_PARTS_LIMIT} extra rows")
        head = {"gzip_page": chunks[0]}
        if extra:
            head["gzip_page_parts"] = extra
        yield (section, collection, key), head
        for index, chunk in enumerate(chunks[1:], 1):
            yield (section, f"~page:{collection}:{key}", f"{index:03d}"), {"gzip_page": chunk}


def manual_check(convention):
    """A file the automatic unit test could not decide and a person checked: shown as 'checked by hand'."""
    check = (convention or {}).get("manual_check")
    if not check:
        return {}
    return {"manual_check": {k: check[k] for k in ("label", "verdict", "drugs_with_clear_reading", "drugs_listed") if k in check}}


def insert_guard(generation, expected_release):
    """Stop a stale upload before its first data statement, even on a replay.
    NULL violates code_meanings.code, so a failed precondition aborts the file.
    """
    invalid = f"EXISTS (SELECT 1 FROM code_meaning_release WHERE generation={generation})"
    if expected_release is not None:
        old_generation, old_revision = expected_release
        if generation <= old_generation:
            raise LoadError("use a new glossary generation greater than the active one")
        invalid += (f" OR NOT EXISTS (SELECT 1 FROM code_meaning_release WHERE id=1"
                    f" AND generation={old_generation} AND revision={literal(old_revision)})")
    return ("INSERT INTO code_meanings(generation,system,code,body) "
            f"SELECT {generation},'NDC',NULL,'' WHERE {invalid};\n")


def filing_guard(manifest, generation, revision, systems, *, require_pair=False):
    """With live postings, require the reviewed pair and coverage of every key.
    A fresh database can load the glossary before its first price release.
    """
    inactive = ("(NOT EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1)"
                " AND NOT EXISTS (SELECT 1 FROM code_price_link_builds WHERE sealed=1))")
    no_links = "0" if require_pair else inactive
    if manifest["glossary"] != {"generation": generation, "revision": revision, "systems": systems}:
        return no_links, False
    prices = manifest["version"]
    guard = f"""({no_links} OR EXISTS (
      SELECT 1 FROM code_price_link_release l
      JOIN code_price_link_builds b ON b.generation=l.generation AND b.revision=l.revision AND b.sealed=1
      WHERE l.id=1 AND l.generation={int(prices['generation'])} AND l.revision={literal(prices['revision'])}
        AND b.file_count={int(prices['files'])} AND b.code_count={int(prices['codes'])}
        AND b.posting_count={int(prices['links'])}
        AND (SELECT COUNT(*) FROM code_price_postings WHERE generation=l.generation)=b.code_count
        AND NOT EXISTS (SELECT 1 FROM code_price_postings p
          LEFT JOIN code_meanings m ON m.generation={generation}
            AND m.system=substr(p.key,1,instr(p.key,':')-1) AND m.code=substr(p.key,instr(p.key,':')+1)
          WHERE p.generation=l.generation AND m.code IS NULL)
        AND NOT EXISTS (SELECT 1 FROM filing_index_dirty_glossary
          WHERE generation={generation} AND revision={literal(revision)})
        AND NOT EXISTS (SELECT 1 FROM filing_index_ineligible_pair
          WHERE glossary_generation={generation} AND glossary_revision={literal(revision)}
          AND price_generation=l.generation AND price_revision=l.revision)
    ))"""
    return " ".join(guard.split()), True


def stage(out, generation, loaded, overlay=None, expected_release=None, *, price_engine="python"):
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise LoadError(f"{out} is not empty")
    out.mkdir(parents=True, exist_ok=True)
    precondition = insert_guard(generation, expected_release)
    code_list = list(code_rows(overlay))
    drugs, files, lines, ratio_summary, pages = drug_rows(dict(code_list), overlay, price_engine)
    context = list(context_rows(overlay))
    tables = {
        "code_meanings": code_list,
        "drug_price_drugs": [((k[0], rank), pack_page(b, f"drug {k[0]}")) for k, rank, b in drugs],
        "drug_price_files": files,
        "drug_price_lines": lines,
        "code_meaning_context": context + list(pack_context_pages(pages)),
    }
    digest = hashlib.sha256()
    counts, written, chunk, chunk_size, number = {}, [], [], 0, 0

    def flush():
        nonlocal chunk, chunk_size, number
        if not chunk:
            return
        number += 1
        name = f"{number:03d}-insert.sql"
        (out / name).write_text(precondition + "".join(chunk), encoding="utf-8")
        written.append(name)
        chunk, chunk_size = [], 0

    for table in TABLES:
        rows = tables[table]
        counts[table] = len(rows)
        columns = ("generation",) + COLUMNS[table] + ("body",)
        head = f"INSERT INTO {table}({','.join(columns)}) VALUES"
        statement = []
        pending_bytes = 0
        for key, body in rows:
            text = dumps(body)
            digest.update(dumps([table, list(key), text]).encode() + b"\n")
            values = "(" + ",".join([str(generation)] + [literal(k) for k in key] + [literal(text)]) + ")"
            value_bytes = len(values.encode())
            if len(head) + value_bytes + 2 > STATEMENT_LIMIT:
                raise LoadError(f"{table} {key}: a row exceeds the D1 statement limit")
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
    sections = {}
    for (section, collection, _key), body in context + pages:
        if collection == "":
            sections[section] = {"collections": body["collections"], "about": body.get("about")}
    systems = sorted({system for (system, _code), _body in tables["code_meanings"]})
    # page_rows tells the Worker that drug rows carry their files and that the price-file and drug-overview
    # page rows exist, so one keyed read serves each drug page (an older generation is read the old way).
    counts_by_system = {}
    for (system, _code), _body in tables["code_meanings"]:
        counts_by_system[system] = counts_by_system.get(system, 0) + 1   # D176: a code total is never shown without its parts
    about = {"counts": counts, "counts_by_system": dict(sorted(counts_by_system.items())), "systems": systems, "context_sections": sections, "notice": NOTICE, "references": ratio_summary["references"],
             "rule": ratio_summary["rule"], "band": ratio_summary["band"], "bands": ratio_summary.get("bands"),
             "plan_groups": ratio_summary.get("plan_groups"), "page_rows": 1,
             "source": "scripts/regional-data/code-meanings"}
    checks = " AND ".join(f"(SELECT COUNT(*) FROM {t} WHERE generation={generation})={counts[t]}" for t in TABLES)
    manifest = json.loads((ROOT / "scripts/filing-index/release.json").read_text())
    price_guard, paired = filing_guard(manifest, generation, revision, systems,
                                        require_pair=expected_release is not None)
    checks += " AND " + price_guard
    if expected_release is not None:
        old_generation, old_revision = expected_release
        checks += (f" AND EXISTS(SELECT 1 FROM code_meaning_release WHERE id=1 AND generation={old_generation} "
                   f"AND revision={literal(old_revision)})")
    flip = (f"INSERT INTO code_meaning_release(id,generation,revision,loaded,about) "
            f"SELECT 1,{generation},{literal(revision)},{literal(loaded)},{literal(dumps(about))} WHERE {checks} "
            f"ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,"
            f"loaded=excluded.loaded,about=excluded.about;\n")
    (out / "flip.sql").write_text(flip, encoding="utf-8")
    guard = (f"EXISTS (SELECT 1 FROM code_meaning_release WHERE id=1 AND generation={generation}"
             f" AND revision={literal(revision)})")
    # Older generations only. Preserve any newer upload in progress.
    prune = "".join(f"DELETE FROM {t} WHERE generation<{generation} AND {guard};\n" for t in TABLES)
    (out / "prune.sql").write_text(prune, encoding="utf-8")
    files_out = written + ["flip.sql", "prune.sql"]
    receipt = {"generation": generation, "loaded": loaded, "revision": revision, "counts": counts,
               "filing_manifest_matched": paired,
               "files": {name: hashlib.sha256((out / name).read_bytes()).hexdigest() for name in files_out},
               "order": files_out}
    if expected_release is not None:
        receipt["expected_active"] = {"generation": old_generation, "revision": old_revision}
    (out / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out")
    parser.add_argument("--generation", type=int, required=True)
    parser.add_argument("--loaded", default=None, help="load date, YYYY-MM-DD (default: today, UTC)")
    parser.add_argument("--overlay", type=Path, help="directory of replacements relative to the code-meanings input directory")
    parser.add_argument("--price-engine", choices=("python", "native", "native-audit"), default="python",
                        help="native uses Polars and Rust for prices, native-audit also reconciles county medians in R")
    parser.add_argument("--expect-active", nargs=2, metavar=("GENERATION", "REVISION"),
                        help="require this active generation and revision before switching the release pointer")
    args = parser.parse_args(argv)
    if args.generation < 1:
        parser.error("--generation must be positive")
    if args.overlay is not None and not args.overlay.is_dir():
        parser.error("--overlay must be a directory")
    if args.loaded is None:
        from datetime import datetime, timezone
        args.loaded = datetime.now(timezone.utc).date().isoformat()
    expected_release = None
    if args.expect_active is not None:
        old_generation, old_revision = args.expect_active
        if not old_generation.isdecimal() or int(old_generation) < 1 or not old_revision:
            parser.error("--expect-active requires a positive integer generation and a revision")
        expected_release = (int(old_generation), old_revision)
    try:
        receipt = stage(args.out, args.generation, args.loaded, args.overlay, expected_release, price_engine=args.price_engine)
    except LoadError as error:
        print(f"code_meanings_d1: {error}", file=sys.stderr)
        return 2
    print(json.dumps({k: receipt[k] for k in ("generation", "revision", "counts", "filing_manifest_matched")}, indent=2))
    if not receipt["filing_manifest_matched"]:
        print("Unpaired glossary. The flip is disabled on databases with live filing links. "
              "Verify the compiled index, update its reviewed manifest and stage again.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
