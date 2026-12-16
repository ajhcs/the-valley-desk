#!/usr/bin/env python3
"""Drug cost-to-charge ratios from CMS cost reports (HCRIS Form 2552-10).

Reads the pinned HCRIS archives, computes each hospital's drug cost-to-charge
ratio (Worksheet C Part I, line 73 and drug subscripts) for its latest two
cost reports, maps the indexed price files to CCNs through the reviewed
crosswalk, and multiplies each file's median gross-charge ratio per drug by the
hospital's drug CCR as a labelled estimate.

Usage:
    python3 -I build_hcris.py RAW            # write out/
    python3 -I build_hcris.py RAW --check    # rebuild in memory and compare

RAW is the raw download folder that the paths in sources.json are relative to.
Run with python3 -I: the archives are untrusted data.
"""
import csv
import hashlib
import io
from datetime import date
import json
import os
import sys
import zipfile
from decimal import ROUND_HALF_UP, Decimal

CODE_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(CODE_DIR, "out")
SOURCES = os.path.join(CODE_DIR, "sources.json")
CROSSWALK = os.path.join(CODE_DIR, "ccn-crosswalk.json")
REPO_BASE = os.path.normpath(os.path.join(CODE_DIR, "..", "..", ".."))  # scripts/regional-data

REGION_FIPS = {
    "42017": "Bucks", "42029": "Chester", "42045": "Delaware", "42091": "Montgomery",
    "42101": "Philadelphia", "34005": "Burlington", "34007": "Camden",
    "34015": "Gloucester", "34021": "Mercer",
}

DRUG_LINE = "07300"            # Worksheet C Part I line 73, Drugs charged to patients
COLS = {"00100": "cost", "00600": "inpatient_charges", "00700": "outpatient_charges",
        "00800": "total_charges", "00900": "reported_ratio"}
STATUS = {"1": "as submitted", "2": "settled without audit", "3": "settled with audit",
          "4": "reopened", "5": "amended"}
ASP_LINE = Decimal("0.94")     # 106% of ASP is 1.0, so ASP itself is 0.94


# ---------------------------------------------------------------- arithmetic

SHORT_PERIOD_DAYS = 300

def q(value, places):
    """Round a Decimal half-up to a fixed number of places and return a string."""
    return str(value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def median(values):
    vals = sorted(values)
    if not vals:
        raise ValueError("median of nothing")
    n = len(vals)
    mid = n // 2
    if n % 2:
        return vals[mid]
    return (vals[mid - 1] + vals[mid]) / 2


def parse_amount(text):
    """HCRIS numeric cells are plain decimals; blanks are absent values."""
    text = text.strip()
    if not text:
        return None
    return Decimal(text)


def drug_ccr(cost, charges):
    """Drug cost-to-charge ratio, six places. None when charges are missing or not positive."""
    if cost is None or charges is None or charges <= 0:
        return None
    return Decimal(q(cost / charges, 6))


def estimate(gross_ratio, ccr):
    """Estimated cost relative to Medicare's limit: gross ratio times CCR, four places."""
    return Decimal(q(gross_ratio * ccr, 4))


# ---------------------------------------------------------------- cost centers

def label_code(label):
    """Cost center labels on Worksheet A column 0 start with a five-digit code."""
    code = label[:5]
    return code if code.isdigit() else ""


def is_drug_subscript(line, label):
    """A subscript of line 73 counts only if its own label names drugs.

    Line 73 itself is always the drug cost center. Line 74 (renal dialysis)
    and other subscripts of 73 (infusion, psychology, renal treatment,
    pharmaceutical monitoring clinic) are not drug cost centers.
    """
    if line == DRUG_LINE:
        return True
    if not (line.startswith("073") and line != DRUG_LINE):
        return False
    text = label[5:].upper() if label_code(label) else label.upper()
    return "DRUG" in text


def select_lines(values, labels):
    """Split the line-73 family present on Worksheet C into included and excluded lines."""
    lines = sorted({line for (line, _col) in values if line.startswith("073")})
    included, excluded = [], []
    for line in lines:
        label = labels.get(line, "")
        row = {"line": line[:3] + "." + line[3:], "label": label[5:].strip() if label_code(label) else label.strip()}
        if is_drug_subscript(line, label):
            included.append((line, row))
        else:
            excluded.append((line, row))
    return included, excluded


def summarise_report(values, labels):
    included, excluded = select_lines(values, labels)
    sums = {}
    for col, name in COLS.items():
        if name == "reported_ratio":
            continue
        parts = [values.get((line, col)) for line, _ in included]
        parts = [p for p in parts if p is not None]
        sums[name] = sum(parts, Decimal(0)) if parts else None
    ccr = drug_ccr(sums.get("cost"), sums.get("total_charges"))
    reported = values.get((DRUG_LINE, "00900"))
    result = {
        "lines_included": [r for _, r in included],
        "lines_excluded": [r for _, r in excluded],
        "drug_cost": None if sums.get("cost") is None else q(sums["cost"], 0),
        "drug_charges_inpatient": None if sums.get("inpatient_charges") is None else q(sums["inpatient_charges"], 0),
        "drug_charges_outpatient": None if sums.get("outpatient_charges") is None else q(sums["outpatient_charges"], 0),
        "drug_charges_total": None if sums.get("total_charges") is None else q(sums["total_charges"], 0),
        "drug_ccr": None if ccr is None else str(ccr),
        "line_73_reported_ratio": None if reported is None else q(reported, 6),
        "flags": [],
    }
    if not included:
        result["flags"].append("no_line_73")
    elif ccr is None:
        result["flags"].append("no_drug_charges")
    elif ccr > 1:
        result["flags"].append("ccr_above_1")
    return result


def latest_two(reports):
    """Latest two cost reports by period end, then begin, then record number."""
    ordered = sorted(reports, key=lambda r: (r["fiscal_year_end"], r["fiscal_year_begin"], int(r["rpt_rec_num"])))
    return list(reversed(ordered[-2:]))


def iso(mdy):
    m, d, y = mdy.split("/")
    return f"{y}-{m}-{d}"


# ---------------------------------------------------------------- inputs

def sha256_file(path):
    h = hashlib.sha256()
    size = 0
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
            size += len(chunk)
    return size, h.hexdigest()


def verify(path, entry):
    size, digest = sha256_file(path)
    if size != entry["bytes"] or digest != entry["sha256"]:
        raise SystemExit(f"{entry['id']}: {path} has {size} bytes, sha256 {digest}; expected {entry['bytes']}, {entry['sha256']}")


def load_sources(raw):
    with open(SOURCES, encoding="utf-8") as f:
        sources = json.load(f)
    hcris, reused = [], {}
    for entry in sources:
        if "reused_from" in entry:
            path = os.path.join(REPO_BASE, entry["reused_from"])
            verify(path, entry)
            reused[entry["id"]] = path
        else:
            path = os.path.join(raw, entry["path"])
            verify(path, entry)
            hcris.append((entry, path))
    return hcris, reused


def open_member(zf, suffix):
    names = [n for n in zf.namelist() if n.lower().endswith(suffix)]
    if len(names) != 1:
        raise SystemExit(f"expected one *{suffix} member, found {names}")
    return io.TextIOWrapper(zf.open(names[0]), encoding="latin-1", newline="")


def read_hcris(path, year, ccns):
    """Return {rpt_rec_num: report} for the given CCNs from one HCRIS archive."""
    with zipfile.ZipFile(path) as zf:
        reports = {}
        for row in csv.reader(open_member(zf, "_rpt.csv")):
            if row[2] in ccns:
                reports[row[0]] = {
                    "rpt_rec_num": row[0], "ccn": row[2], "hcris_file": f"FY{year}",
                    "report_status": STATUS.get(row[4], row[4]),
                    "fiscal_year_begin": iso(row[5]), "fiscal_year_end": iso(row[6]),
                    "labels": {}, "values": {}, "s2": {},
                }
        for row in csv.reader(open_member(zf, "_alpha.csv")):
            rep = reports.get(row[0])
            if rep is None:
                continue
            if row[1] == "A000000" and row[3] == "00000" and row[2].startswith("07"):
                rep["labels"][row[2]] = row[4]
            elif row[1] == "S200001" and row[2] in ("00100", "00200", "00300") and row[3] in ("00100", "00200", "00300"):
                rep["s2"][(row[2], row[3])] = row[4].strip()
        for row in csv.reader(open_member(zf, "_nmrc.csv")):
            rep = reports.get(row[0])
            if rep is None or row[1] != "C000001":
                continue
            if row[2].startswith("073") and row[3] in COLS:
                rep["values"][(row[2], row[3])] = parse_amount(row[4])
    return reports


def read_identity(path):
    """Latest provider-file-counties row per CCN."""
    best = {}
    with open(path, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            cur = best.get(row["ccn"])
            if cur is None or row["release"] > cur["release"]:
                best[row["ccn"]] = row
    return best


def read_gross(path):
    """{file: {drug: Decimal median gross ratio}} from hospital-drug-ratios.jsonl."""
    out = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            if row["kind"] != "gross":
                continue
            drugs = out.setdefault(row["file"], {})
            if row["drug"] in drugs:
                raise SystemExit(f"two gross rows for {row['file']} {row['drug']}")
            drugs[row["drug"]] = Decimal(row["median_ratio"])
    return out


# ---------------------------------------------------------------- build

def spread(values):
    vals = sorted(values)
    return {
        "drugs": len(vals),
        "median": q(median(vals), 4),
        "min": q(vals[0], 4),
        "max": q(vals[-1], 4),
        "drugs_below_1": sum(1 for v in vals if v < 1),
        "drugs_below_asp_0_94": sum(1 for v in vals if v < ASP_LINE),
    }


def build(raw):
    hcris_sources, reused = load_sources(raw)
    with open(CROSSWALK, encoding="utf-8") as f:
        crosswalk = json.load(f)["files"]
    with open(reused["price-files"], encoding="utf-8") as f:
        price_files = {p["id"]: p for p in json.load(f)["files"]}
    identity = read_identity(reused["provider-file-counties"])
    gross = read_gross(reused["hospital-drug-ratios"])

    xw = {row["id"]: row for row in crosswalk}
    if set(xw) != set(price_files):
        raise SystemExit(f"crosswalk ids differ from price-files.json: {sorted(set(xw) ^ set(price_files))}")

    regional = {ccn for ccn, row in identity.items() if row["pos_county_fips"] in REGION_FIPS}
    mapped = {row["ccn"] for row in crosswalk if row["ccn"]}
    ccns = regional | mapped

    reports = {}
    for entry, path in hcris_sources:
        reports.update(read_hcris(path, entry["data_year"], ccns))

    by_ccn = {}
    for rep in reports.values():
        by_ccn.setdefault(rep["ccn"], []).append(rep)
    missing = sorted(mapped - set(by_ccn))
    if missing:
        raise SystemExit(f"mapped CCNs with no cost report: {missing}")
    no_reports = [
        {"ccn": ccn, "name": identity[ccn]["reporting_name"], "county_fips": identity[ccn]["pos_county_fips"],
         "last_report_end": identity[ccn]["report_end"]}
        for ccn in sorted(regional - set(by_ccn))
    ]

    hospitals = []
    ccr_by_ccn = {}
    for ccn in sorted(by_ccn):
        chosen = latest_two(by_ccn[ccn])
        ident = identity.get(ccn)
        latest_s2 = chosen[0]["s2"]
        rows = []
        for rep in chosen:
            summary = summarise_report(rep["values"], rep["labels"])
            days = (date.fromisoformat(rep["fiscal_year_end"]) - date.fromisoformat(rep["fiscal_year_begin"])).days + 1
            if days < SHORT_PERIOD_DAYS:
                summary["flags"].append("short_period")  # a part-year report; its ratio may not match a full year
            rows.append({
                "rpt_rec_num": rep["rpt_rec_num"], "hcris_file": rep["hcris_file"],
                "report_status": rep["report_status"],
                "fiscal_year_begin": rep["fiscal_year_begin"], "fiscal_year_end": rep["fiscal_year_end"],
                **summary,
            })
        hospitals.append({
            "ccn": ccn,
            "cost_report_name": latest_s2.get(("00300", "00100"), ""),
            "street": latest_s2.get(("00100", "00100"), ""),
            "city": latest_s2.get(("00200", "00100"), ""),
            "state": latest_s2.get(("00200", "00200"), ""),
            "county_fips": ident["pos_county_fips"] if ident else None,
            "in_region": bool(ident and ident["pos_county_fips"] in REGION_FIPS),
            "price_files": sorted(i for i, row in xw.items() if row["ccn"] == ccn),
            "reports": rows,
        })
        ccr_by_ccn[ccn] = [(r["fiscal_year_end"], Decimal(r["drug_ccr"]), "ccr_above_1" in r["flags"])
                           for r in rows if r["drug_ccr"] is not None]

    files_out = []
    for fid in sorted(price_files):
        pf, row = price_files[fid], xw[fid]
        files_out.append({
            "id": fid, "name": pf["name"], "publisher": pf["publisher"],
            "ccn": row["ccn"], "basis": row["basis"],
        })

    drug_ccr = {
        "about": "Drug cost-to-charge ratio (CCR) from CMS hospital cost reports, Form 2552-10, Worksheet C Part I: total cost (column 1) over total charges (column 8) for line 73, Drugs Charged to Patients, plus any subscript of line 73 whose own label names drugs. One row per regional hospital, latest two cost reports. The CCR is an average across every drug the hospital charged in the year, not the acquisition cost of any one drug.",
        "rules": {
            "lines": "Line 73 always. A subscript 73.01-73.99 only when its Worksheet A label contains DRUG. Line 74 (renal dialysis) and other subscripts are listed under lines_excluded.",
            "ccr": "sum of column 1 over sum of column 8, rounded half-up to 6 places. line_73_reported_ratio is the hospital's own column 9 for line 73, kept as a check.",
            "reports": "Latest two reports by fiscal year end among the FY2023, FY2024 and FY2025 HCRIS files (files group reports by the federal fiscal year in which the period begins).",
            "region": "in_region is true when the CCN's Provider of Services county (institution-identity/provider-file-counties.csv, latest release) is one of the nine counties. Hospitals outside it appear only because an indexed price file maps to them.",
            "flags": "no_line_73: the report has no drug cost center on Worksheet C. no_drug_charges: drug charges blank or zero. ccr_above_1: reported drug cost exceeds drug charges. short_period: the report covers fewer than 300 days.",
        },
        "counts": {
            "hospitals": len(hospitals),
            "in_region": sum(1 for h in hospitals if h["in_region"]),
            "reports": sum(len(h["reports"]) for h in hospitals),
            "reports_with_ccr": sum(1 for h in hospitals for r in h["reports"] if r["drug_ccr"] is not None),
            "price_files": len(files_out),
            "price_files_mapped": sum(1 for f in files_out if f["ccn"]),
            "regional_ccns_without_reports": len(no_reports),
        },
        "hospitals": hospitals,
        "price_files": files_out,
        "regional_ccns_without_reports": no_reports,
        "unmapped_price_files": [{"id": f["id"], "name": f["name"], "reason": xw[f["id"]]["evidence"]} for f in files_out if not f["ccn"]],
        "source": "Centers for Medicare & Medicaid Services, Healthcare Cost Report Information System (HCRIS), Hospital Form 2552-10 public use files. This use does not imply endorsement by CMS.",
    }

    # ---- estimates
    est_files = []
    per_ccn_drug = {}
    skipped = []
    for fid in sorted(gross):
        row = xw.get(fid)
        if row is None:
            raise SystemExit(f"ratio file {fid} not in price-files.json")
        ccn = row["ccn"]
        if not ccn:
            skipped.append({"id": fid, "reason": "no cost report mapped"})
            continue
        ccrs = ccr_by_ccn.get(ccn, [])
        if not ccrs:
            skipped.append({"id": fid, "reason": "cost report has no drug CCR"})
            continue
        latest_end, latest_ccr, above = ccrs[0]
        prior = ccrs[1] if len(ccrs) > 1 else None
        drugs = []
        for drug in sorted(gross[fid]):
            g = gross[fid][drug]
            item = {"drug": drug, "gross_median_ratio": q(g, 4),
                    "estimated_cost_ratio": q(estimate(g, latest_ccr), 4)}
            if prior:
                item["estimated_cost_ratio_prior_year"] = q(estimate(g, prior[1]), 4)
            drugs.append(item)
            per_ccn_drug.setdefault(ccn, {}).setdefault(drug, []).append(g)
        est_files.append({
            "id": fid, "name": price_files[fid]["name"], "ccn": ccn,
            "drug_ccr": str(latest_ccr), "ccr_fiscal_year_end": latest_end,
            "drug_ccr_prior_year": str(prior[1]) if prior else None,
            "ccr_prior_fiscal_year_end": prior[0] if prior else None,
            "ccr_above_1": above,
            "summary": spread([Decimal(d["estimated_cost_ratio"]) for d in drugs]),
            "drugs": drugs,
        })

    est_hosp = []
    region_drug = {}
    for ccn in sorted(per_ccn_drug):
        latest_end, latest_ccr, above = ccr_by_ccn[ccn][0]
        vals = {}
        for drug, gs in sorted(per_ccn_drug[ccn].items()):
            g = median(gs)
            vals[drug] = estimate(Decimal(q(g, 4)), latest_ccr)
            region_drug.setdefault(drug, []).append(vals[drug])
        hosp = next(h for h in hospitals if h["ccn"] == ccn)
        est_hosp.append({
            "ccn": ccn, "cost_report_name": hosp["cost_report_name"], "in_region": hosp["in_region"],
            "price_files": sorted(f["id"] for f in est_files if f["ccn"] == ccn),
            "drug_ccr": str(latest_ccr), "ccr_fiscal_year_end": latest_end,
            "summary": spread(vals.values()),
        })

    in_region = [h for h in est_hosp if h["in_region"]]
    region_drug = {}
    for h in in_region:
        for drug, gs in sorted(per_ccn_drug[h["ccn"]].items()):
            region_drug.setdefault(drug, []).append(estimate(Decimal(q(median(gs), 4)), ccr_by_ccn[h["ccn"]][0][1]))
    region = {
        "hospitals": len(in_region),
        "excluded_out_of_region": sorted(h["ccn"] for h in est_hosp if not h["in_region"]),
        "median_of_hospital_medians": q(median([Decimal(h["summary"]["median"]) for h in in_region]), 4),
        "drug_ccr_median": q(median([Decimal(h["drug_ccr"]) for h in in_region]), 6),
        "drug_ccr_min": min((h["drug_ccr"] for h in in_region), key=Decimal),
        "drug_ccr_max": max((h["drug_ccr"] for h in in_region), key=Decimal),
        "by_drug": [
            {"drug": drug, "hospitals": len(v), "median": q(median(v), 4), "min": q(min(v), 4), "max": q(max(v), 4)}
            for drug, v in sorted(region_drug.items())
        ],
    }
    # The figures the drug overview prints: how many drugs' regional median estimate is below the limit and ASP.
    region["drugs"] = spread([Decimal(d["median"]) for d in region["by_drug"]])

    estimates = {
        "label": "ESTIMATE. Not an acquisition cost.",
        "about": "Estimated cost relative to Medicare's Part B payment limit, per price file and drug: the file's median gross-charge ratio (drugs/hospital-drug-ratios.jsonl, kind gross; gross charge per billing unit over the payment limit) times the hospital's drug cost-to-charge ratio from its latest cost report. 1.0 is Medicare's payment (usually 106% of ASP); 0.94 is ASP. The CCR is one average for all drugs the hospital charged in a year, so this estimate assumes every drug is marked up by the same factor. Hospitals mark up drugs unevenly, so a drug-level figure can be far from that drug's real cost.",
        "rules": {
            "estimate": "estimated_cost_ratio = round(gross_median_ratio x drug_ccr, 4), with drug_ccr from the latest report and estimated_cost_ratio_prior_year from the one before.",
            "hospital_summary": "Per CCN, each drug's gross ratio is the median of that CCN's files (copies of one file count once per file), rounded to 4 places, times the latest CCR. Summaries give the median, range and count of drugs below 1.0 and below 0.94.",
            "region": "In-region hospitals only (Provider of Services county among the nine). by_drug: median across hospitals (each CCN once). median_of_hospital_medians: median of the hospital summary medians. drugs: the spread of the by_drug medians, with the drugs below 1.0 and below 0.94.",
            "band": "Phase 2 chooses a gross charge's divisor only when its ratio falls inside 0.8-40 (every other amount kind uses 0.25-40; drugs/summary.json 'bands'), so gross ratios, and estimates built on them, start at 0.8 x CCR. Charts draw every kind on one 0.25-40 axis.",
        },
        "counts": {
            "ratio_files_with_gross": len(gross),
            "files_estimated": len(est_files),
            "files_skipped": len(skipped),
            "hospitals_estimated": len(est_hosp),
        },
        "files": est_files,
        "files_skipped": skipped,
        "hospitals": est_hosp,
        "region": region,
    }
    return {"drug-ccr.json": drug_ccr, "estimated-cost-ratios.json": estimates}


def render(obj):
    return (json.dumps(obj, indent=1, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")


def main(argv):
    if len(argv) < 2 or argv[1].startswith("-"):
        print(__doc__)
        return 2
    raw = argv[1]
    check = "--check" in argv[2:]
    outputs = {name: render(obj) for name, obj in build(raw).items()}
    if check:
        bad = []
        for name, data in sorted(outputs.items()):
            path = os.path.join(OUT_DIR, name)
            if not os.path.exists(path) or open(path, "rb").read() != data:
                bad.append(name)
        if bad:
            print("differs: " + ", ".join(bad))
            return 1
        print("check ok: " + ", ".join(f"{n} {hashlib.sha256(d).hexdigest()[:12]}" for n, d in sorted(outputs.items())))
        return 0
    os.makedirs(OUT_DIR, exist_ok=True)
    for name, data in sorted(outputs.items()):
        with open(os.path.join(OUT_DIR, name), "wb") as f:
            f.write(data)
        print(f"wrote {name} {len(data)} bytes sha256 {hashlib.sha256(data).hexdigest()[:12]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
