#!/usr/bin/env python3
"""Medicare Part B spending context for the nine-county region, the two states and the nation.

Reads the pinned raw files listed in sources.json (checking bytes and SHA-256),
and writes out/geovar-part-b-drugs.json. Output is deterministic: sorted keys,
sorted rows, no timestamps.

    python3 -I build_geovar.py          # build
    python3 -I build_geovar.py --check  # rebuild in memory and compare with out/
"""

import csv
import hashlib
import io
import json
import os
import sys
from decimal import ROUND_HALF_UP, Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
CODE_MEANINGS = os.path.dirname(os.path.dirname(HERE))
SOURCES = os.path.join(HERE, "sources.json")
OUT_DIR = os.path.join(HERE, "out")
OUT_FILE = os.path.join(OUT_DIR, "geovar-part-b-drugs.json")

COUNTIES = [
    ("42017", "Bucks", "PA"),
    ("42029", "Chester", "PA"),
    ("42045", "Delaware", "PA"),
    ("42091", "Montgomery", "PA"),
    ("42101", "Philadelphia", "PA"),
    ("34005", "Burlington", "NJ"),
    ("34007", "Camden", "NJ"),
    ("34015", "Gloucester", "NJ"),
    ("34021", "Mercer", "NJ"),
]
STATES = [("42", "Pennsylvania", "PA"), ("34", "New Jersey", "NJ")]
REGION_KEY = "region"
YEARS = list(range(2014, 2025))

# Part B service lines in the GV file. Home health (Parts A and B) and the
# Part A settings (IP, SNF, IRF, LTCH, hospice) are left out.
PART_B_LINES = ["OP", "ASC", "EM", "PRCDRS", "TESTS", "IMGNG", "DME",
                "OP_DLYS", "FQHC_RHC", "AMBLNC", "TRTMNTS"]
ALL_LINES = PART_B_LINES + ["IP", "SNF", "IRF", "LTCH", "HH", "HOSPC"]
OTHER_B = ("PTB_OTHR_SRVCS_MDCR_PYMT_AMT", "PTB_OTHR_SRVCS_MDCR_STDZD_PYMT")
BLOCKS = {"treatments": "TRTMNTS", "hospital_outpatient": "OP", "dme": "DME"}

CENT = Decimal("0.01")
RATE = Decimal("0.0001")
DOLLAR = Decimal("1")


# ---------------------------------------------------------------- parsing

def num(value):
    """Parse a GV/MUP cell. '*' (suppressed), 'NA' and '' become None."""
    if value is None:
        return None
    v = value.strip()
    if v in ("", "*", "NA"):
        return None
    return Decimal(v.replace(",", ""))


def q(value, step):
    if value is None:
        return None
    return value.quantize(step, rounding=ROUND_HALF_UP)


def jnum(value, step):
    """Quantize a Decimal and convert to an int or float for JSON."""
    v = q(value, step)
    if v is None:
        return None
    if step == DOLLAR:
        return int(v)
    return float(v)


def ratio(a, b, step):
    if a is None or b is None or b == 0:
        return None
    return jnum(a / b, step)


def pct_change(a, b):
    """Percent change from a to b, one decimal."""
    if a is None or b is None or a == 0:
        return None
    return jnum((Decimal(str(b)) / Decimal(str(a)) - 1) * 100, Decimal("0.1"))


def cagr(a, b, years):
    if a is None or b is None or a <= 0 or years <= 0:
        return None
    g = (float(b) / float(a)) ** (1.0 / years) - 1
    return float(Decimal(repr(g * 100)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


# ---------------------------------------------------------------- sources

def load_sources():
    with open(SOURCES, encoding="utf-8") as f:
        doc = json.load(f)
    return doc, {s["id"]: s for s in doc["sources"]}


def read_pinned(entry, raw_root):
    """Return the bytes of a pinned file after checking size and SHA-256."""
    if entry.get("repo_path"):
        path = os.path.join(CODE_MEANINGS, entry["repo_path"])
    else:
        path = os.path.join(raw_root, entry["path"])
    with open(path, "rb") as f:
        data = f.read()
    if len(data) != entry["bytes"]:
        raise SystemExit(f"{entry['id']}: {len(data)} bytes, expected {entry['bytes']}")
    digest = hashlib.sha256(data).hexdigest()
    if digest != entry["sha256"]:
        raise SystemExit(f"{entry['id']}: sha256 {digest}, expected {entry['sha256']}")
    return data


def csv_rows(data):
    return csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))


# ---------------------------------------------------------------- GV file

def geo_key(row):
    lvl = row["BENE_GEO_LVL"]
    cd = row["BENE_GEO_CD"].strip()
    if lvl == "National":
        return "US"
    if lvl == "State" and cd in {s[0] for s in STATES}:
        return cd
    if lvl == "County" and cd in {c[0] for c in COUNTIES}:
        return cd
    return None


def gv_select(rows):
    """Keep all-ages rows for the target geographies, keyed (geo, year)."""
    out = {}
    for row in rows:
        if row["BENE_AGE_LVL"] != "All":
            continue
        key = geo_key(row)
        if key is None:
            continue
        year = int(row["YEAR"])
        if (key, year) in out:
            raise SystemExit(f"duplicate GV row {key} {year}")
        out[(key, year)] = row
    return out


def gv_amounts(row):
    """Decimal amounts and counts used downstream for one GV row."""
    a = {
        "benes_total": num(row["BENES_TOTAL_CNT"]),
        "benes_ab": num(row["BENES_WTH_PTAPTB_CNT"]),
        "benes_om": num(row["BENES_OM_CNT"]),
        "benes_ma": num(row["BENES_MA_CNT"]),
        "ma_rate_published": num(row["MA_PRTCPTN_RATE"]),
        "total_actual": num(row["TOT_MDCR_PYMT_AMT"]),
        "total_std": num(row["TOT_MDCR_STDZD_PYMT_AMT"]),
    }
    for name, prefix in BLOCKS.items():
        a[name + "_actual"] = num(row[prefix + "_MDCR_PYMT_AMT"])
        a[name + "_std"] = num(row[prefix + "_MDCR_STDZD_PYMT_AMT"])
        a[name + "_users"] = num(row["BENES_" + prefix + "_CNT"])
    a["treatments_events_per_1000"] = num(row["TRTMNTS_EVNTS_PER_1000_BENES"])
    a["part_b_actual"] = part_b_sum(row, False)
    a["part_b_std"] = part_b_sum(row, True)
    a["components_actual"] = all_lines_sum(row, False)
    a["components_std"] = all_lines_sum(row, True)
    return a


def part_b_sum(row, standardized):
    vals = [num(row[p + ("_MDCR_STDZD_PYMT_AMT" if standardized else "_MDCR_PYMT_AMT")])
            for p in PART_B_LINES]
    vals.append(num(row[OTHER_B[1] if standardized else OTHER_B[0]]))
    if any(v is None for v in vals):
        return None
    return sum(vals, Decimal(0))


def all_lines_sum(row, standardized):
    vals = [num(row[p + ("_MDCR_STDZD_PYMT_AMT" if standardized else "_MDCR_PYMT_AMT")])
            for p in ALL_LINES]
    vals.append(num(row[OTHER_B[1] if standardized else OTHER_B[0]]))
    if any(v is None for v in vals):
        return None
    return sum(vals, Decimal(0))


def region_amounts(per_county):
    """Sum counts and dollar amounts over the nine counties."""
    keys = [k for k in per_county[0] if k not in ("ma_rate_published", "treatments_events_per_1000")]
    out = {}
    for k in keys:
        vals = [c[k] for c in per_county]
        out[k] = None if any(v is None for v in vals) else sum(vals, Decimal(0))
    out["ma_rate_published"] = None
    out["treatments_events_per_1000"] = None
    return out


def spend_block(a, name):
    om = a["benes_om"]
    block = {
        "actual": jnum(a[name + "_actual"], DOLLAR),
        "standardized": jnum(a[name + "_std"], DOLLAR),
        "actual_per_capita": ratio(a[name + "_actual"], om, CENT),
        "standardized_per_capita": ratio(a[name + "_std"], om, CENT),
    }
    return block


def gv_record(key, year, a):
    om = a["benes_om"]
    rec = {
        "geo": key,
        "year": year,
        "beneficiaries": {
            "total": jnum(a["benes_total"], DOLLAR),
            "with_parts_a_and_b": jnum(a["benes_ab"], DOLLAR),
            "original_medicare": jnum(a["benes_om"], DOLLAR),
            "medicare_advantage": jnum(a["benes_ma"], DOLLAR),
            "ma_participation_rate": (jnum(a["ma_rate_published"], RATE)
                                      if a["ma_rate_published"] is not None
                                      else ratio(a["benes_ma"], a["benes_ab"], RATE)),
            "ma_rate_source": "published" if a["ma_rate_published"] is not None else "computed",
        },
        "total": spend_block(a, "total"),
        "part_b_services": spend_block(a, "part_b"),
    }
    for name in BLOCKS:
        b = spend_block(a, name)
        b["users"] = jnum(a[name + "_users"], DOLLAR)
        b["user_share"] = ratio(a[name + "_users"], om, RATE)
        b["share_of_part_b_actual"] = ratio(a[name + "_actual"], a["part_b_actual"], RATE)
        b["share_of_part_b_standardized"] = ratio(a[name + "_std"], a["part_b_std"], RATE)
        rec[name] = b
    rec["treatments"]["events_per_1000"] = jnum(a["treatments_events_per_1000"], RATE)
    return rec


def gv_checks(selected):
    """Identity checks against the published file."""
    worst_components = Decimal(0)
    worst_pc = Decimal(0)
    worst_ma = Decimal(0)
    for (key, year), row in selected.items():
        a = gv_amounts(row)
        for tot, comp in (("total_actual", "components_actual"), ("total_std", "components_std")):
            d = abs(a[comp] - a[tot]) / a[tot]
            worst_components = max(worst_components, d)
        for name, prefix in (("total", "TOT"), ("treatments", "TRTMNTS"), ("hospital_outpatient", "OP"), ("dme", "DME")):
            pub = num(row[prefix + "_MDCR_PYMT_PC"])
            calc = a[name + "_actual"] / a["benes_om"]
            worst_pc = max(worst_pc, abs(pub - calc))
        calc_ma = a["benes_ma"] / a["benes_ab"]
        worst_ma = max(worst_ma, abs(calc_ma - a["ma_rate_published"]))
    if worst_components > Decimal("0.0005"):
        raise SystemExit(f"GV service lines do not sum to total (worst {worst_components})")
    if worst_pc > Decimal("0.01"):
        raise SystemExit(f"GV per capita is not amount / OM beneficiaries (worst {worst_pc})")
    if worst_ma > Decimal("0.00005"):
        raise SystemExit(f"MA rate is not MA / (Parts A and B) (worst {worst_ma})")
    return {
        "rows_checked": len(selected),
        "service_lines_sum_to_total_max_relative_gap": float(q(worst_components, Decimal("0.000001"))),
        "per_capita_equals_amount_over_om_max_gap_dollars": float(q(worst_pc, CENT)),
        "ma_rate_equals_ma_over_parts_a_and_b_max_gap": float(q(worst_ma, Decimal("0.000001"))),
    }


# ---------------------------------------------------------------- physician by geography

PHYS_GEOS = {"National": "US", "42": "42", "34": "34"}


def phys_geo_key(row):
    if row["Rndrng_Prvdr_Geo_Lvl"] == "National":
        return "US"
    if row["Rndrng_Prvdr_Geo_Lvl"] == "State":
        return PHYS_GEOS.get(row["Rndrng_Prvdr_Geo_Cd"].strip().zfill(2))
    return None


def line_amounts(row):
    """Totals for one HCPCS x place row: average amount times services."""
    srv = num(row["Tot_Srvcs"]) or Decimal(0)
    return {
        "services": srv,
        "payment": (num(row["Avg_Mdcr_Pymt_Amt"]) or Decimal(0)) * srv,
        "allowed": (num(row["Avg_Mdcr_Alowd_Amt"]) or Decimal(0)) * srv,
        "standardized": (num(row["Avg_Mdcr_Stdzd_Amt"]) or Decimal(0)) * srv,
    }


def phys_aggregate(rows, drug_codes):
    """State and national carrier totals: all services, drugs, drugs by place, drug-set codes."""
    zero = lambda: {"services": Decimal(0), "payment": Decimal(0), "allowed": Decimal(0), "standardized": Decimal(0)}
    agg = {}
    for row in rows:
        key = phys_geo_key(row)
        if key is None:
            continue
        g = agg.setdefault(key, {"all": zero(), "drug": zero(), "drug_F": zero(), "drug_O": zero(),
                                 "drug_codes": set(), "set": {}})
        amt = line_amounts(row)
        targets = [g["all"]]
        is_drug = row["HCPCS_Drug_Ind"].strip() == "Y"
        code = row["HCPCS_Cd"].strip()
        if is_drug:
            targets += [g["drug"], g["drug_" + row["Place_Of_Srvc"].strip()]]
            g["drug_codes"].add(code)
        if code in drug_codes:
            targets.append(g["set"].setdefault(code, zero()))
        for t in targets:
            for k in t:
                t[k] += amt[k]
    return agg


def money_block(t):
    return {
        "payment": jnum(t["payment"], DOLLAR),
        "allowed": jnum(t["allowed"], DOLLAR),
        "standardized": jnum(t["standardized"], DOLLAR),
        "services": jnum(t["services"], DOLLAR),
    }


# ---------------------------------------------------------------- drug set and RBCS

def drug_set_codes(drug_set):
    codes = {}
    for d in drug_set["drugs"]:
        for c in d["billing_codes"]:
            codes[c] = d["code"]
    return codes


def rbcs_summary(rbcs_rows, drug_set):
    latest = {}
    for r in rbcs_rows:
        if r["RBCS_Latest_Assignment"].strip() == "1":
            latest[r["HCPCS_Cd"].strip()] = (r["RBCS_Cat_Desc"].strip(), r["RBCS_Subcat_Desc"].strip())
    groups = {}
    for d in drug_set["drugs"]:
        cat, sub = latest.get(d["code"], ("(not in RBCS)", "(not in RBCS)"))
        g = groups.setdefault((cat, sub), {"category": cat, "subcategory": sub, "drugs": 0,
                                           "spending_2024": Decimal(0), "codes": []})
        g["drugs"] += 1
        g["spending_2024"] += Decimal(d["spending_2024"])
        g["codes"].append(d["code"])
    out = []
    for g in sorted(groups.values(), key=lambda g: (-g["spending_2024"], g["category"], g["subcategory"])):
        g["spending_2024"] = jnum(g["spending_2024"], DOLLAR)
        g["codes"] = sorted(g["codes"])
        out.append(g)
    return out


# ---------------------------------------------------------------- trends

def trend(series, path, first=YEARS[0], last=YEARS[-1]):
    by_year = {r["year"]: r for r in series}

    def get(r):
        v = r
        for p in path:
            v = v.get(p) if v is not None else None
        return v

    a, b = get(by_year.get(first)), get(by_year.get(last))
    diff = None if a is None or b is None else jnum(Decimal(str(b)) - Decimal(str(a)), RATE)
    return {"first_year": first, "last_year": last, "first": a, "last": b, "difference": diff,
            "pct_change": pct_change(a, b), "cagr_pct": cagr(a, b, last - first)}


# ---------------------------------------------------------------- build

def build():
    doc, src = load_sources()
    raw_root = doc["raw_root"]

    gv_rows = csv_rows(read_pinned(src["gv-puf-2014-2024"], raw_root))
    selected = gv_select(gv_rows)
    expected = {(k, y) for y in YEARS for k in ["US"] + [s[0] for s in STATES] + [c[0] for c in COUNTIES]}
    missing = sorted(expected - set(selected))
    if missing:
        raise SystemExit(f"GV rows missing: {missing}")
    checks = gv_checks(selected)

    series = []
    for (key, year), row in sorted(selected.items()):
        series.append(gv_record(key, year, gv_amounts(row)))
    for year in YEARS:
        per = [gv_amounts(selected[(c[0], year)]) for c in COUNTIES]
        series.append(gv_record(REGION_KEY, year, region_amounts(per)))

    drug_set = json.loads(read_pinned(src["drug-set-2024"], raw_root).decode("utf-8"))
    set_codes = drug_set_codes(drug_set)
    rbcs = rbcs_summary(csv_rows(read_pinned(src["rbcs-ry26-2026-07-31"], raw_root)), drug_set)

    carrier = []
    carrier_set = []
    om_by = {(r["geo"], r["year"]): r["beneficiaries"]["original_medicare"] for r in series}
    for year in YEARS:
        agg = phys_aggregate(csv_rows(read_pinned(src[f"phys-geo-{year}"], raw_root)), set(set_codes))
        for key in sorted(agg):
            g = agg[key]
            om = om_by.get((key, year))
            rec = {
                "geo": key,
                "year": year,
                "all_services": money_block(g["all"]),
                "drugs": money_block(g["drug"]),
                "drugs_facility": money_block(g["drug_F"]),
                "drugs_office": money_block(g["drug_O"]),
                "drug_codes": len(g["drug_codes"]),
                "drug_share_of_carrier_payment": ratio(g["drug"]["payment"], g["all"]["payment"], RATE),
                "drugs_payment_per_om_beneficiary_approx": ratio(g["drug"]["payment"], Decimal(om) if om else None, CENT),
                "drug_set_payment": jnum(sum((t["payment"] for t in g["set"].values()), Decimal(0)), DOLLAR),
                "drug_set_codes_present": len(g["set"]),
            }
            carrier.append(rec)
            for code in sorted(g["set"]):
                t = g["set"][code]
                carrier_set.append({"geo": key, "year": year, "billing_code": code,
                                    "drug": set_codes[code], **money_block(t)})

    geos = [{"key": "US", "level": "national", "name": "United States", "fips": None},
            *[{"key": s[0], "level": "state", "name": s[1], "fips": s[0]} for s in STATES],
            *[{"key": c[0], "level": "county", "name": c[1], "state": c[2], "fips": c[0]} for c in COUNTIES],
            {"key": REGION_KEY, "level": "region", "name": "Nine-county region (sum)", "fips": None,
             "members": [c[0] for c in COUNTIES]}]

    trends = []
    for g in geos:
        s = [r for r in series if r["geo"] == g["key"]]
        t = {
            "geo": g["key"],
            "treatments_actual_per_capita": trend(s, ["treatments", "actual_per_capita"]),
            "treatments_standardized_per_capita": trend(s, ["treatments", "standardized_per_capita"]),
            "part_b_services_actual_per_capita": trend(s, ["part_b_services", "actual_per_capita"]),
            "part_b_services_standardized_per_capita": trend(s, ["part_b_services", "standardized_per_capita"]),
            "hospital_outpatient_actual_per_capita": trend(s, ["hospital_outpatient", "actual_per_capita"]),
            "original_medicare_beneficiaries": trend(s, ["beneficiaries", "original_medicare"]),
            "ma_participation_rate": trend(s, ["beneficiaries", "ma_participation_rate"]),
        }
        c = [r for r in carrier if r["geo"] == g["key"]]
        if c:
            t["carrier_drugs_payment"] = trend(c, ["drugs", "payment"])
            t["carrier_drugs_payment_per_om_beneficiary_approx"] = trend(c, ["drugs_payment_per_om_beneficiary_approx"])
        trends.append(t)

    out = {
        "version": 1,
        "dataset": "Medicare Part B spending context: Geographic Variation (2014-2024) and carrier drug payments",
        "sources": sorted(s["id"] for s in doc["sources"]),
        "years": YEARS,
        "geographies": geos,
        "part_b_drug_spending_direct": {
            "available": False,
            "reason": ("The 2014-2024 Original Medicare Geographic Variation file has no Part B drug column. "
                       "The 2007-2013 edition had PTB_DRUGS_* columns, but its national/state/county data "
                       "file is not listed in the data.cms.gov catalog. Proxies below: GV 'treatments' "
                       "(RBCS Treatment category on carrier claims, which holds all 50 drug-set codes plus "
                       "their administration, dialysis, radiation oncology and therapy) and carrier drug "
                       "payments from Physician & Other Practitioners by Geography and Service (state and national)."),
        },
        "definitions": {
            "population": "Original Medicare (Parts A and B, no MA) beneficiaries, all ages, by beneficiary residence. Per-capita figures divide by original_medicare.",
            "ma_participation_rate": "Medicare Advantage beneficiaries / beneficiaries with Parts A and B (CMS MA_PRTCPTN_RATE).",
            "part_b_services": "Sum of GV service lines OP, ASC, E&M, procedures, tests, imaging, DME, outpatient dialysis, FQHC/RHC, ambulance, treatments and other Part B. Excludes home health (Parts A and B) and Part A settings.",
            "treatments": "GV RBCS Treatment category (carrier claims): drugs and their administration, chemotherapy, injections and infusions, dialysis, radiation oncology, therapy.",
            "hospital_outpatient": "GV outpatient hospital facility payments, including separately paid hospital outpatient drugs, which are not broken out.",
            "dme": "GV DME category, including drugs administered through DME.",
            "standardized": "CMS payment standardized to remove geographic price differences.",
            "carrier": "Physician & Other Practitioners by Geography and Service: carrier (Part B physician and supplier) lines with HCPCS_Drug_Ind = Y, summed as average amount x services, by rendering provider state, not beneficiary residence. Rows with fewer than 11 beneficiaries are suppressed by CMS.",
            "region": "Sum of the nine counties' counts and dollars; per capita and MA rate recomputed from the sums.",
        },
        "checks": checks,
        "drug_set_rbcs": rbcs,
        "series": sorted(series, key=lambda r: (r["geo"], r["year"])),
        "carrier_drugs": sorted(carrier, key=lambda r: (r["geo"], r["year"])),
        "carrier_drug_set": sorted(carrier_set, key=lambda r: (r["geo"], r["year"], r["billing_code"])),
        "trends": sorted(trends, key=lambda r: r["geo"]),
    }
    return json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv):
    text = build()
    if "--check" in argv:
        with open(OUT_FILE, encoding="utf-8") as f:
            current = f.read()
        if current != text:
            print("geovar: out/geovar-part-b-drugs.json differs from a fresh build")
            return 1
        print("geovar: output matches a fresh build")
        return 0
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT_FILE, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"geovar: wrote {OUT_FILE} ({len(text.encode('utf-8'))} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
