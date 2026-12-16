"""What a patient pays for the Phase 2 drugs: public rules and plan data only.

Usage (run from anywhere; RAW is the raw download root):

    python3 -I build_patient_cost.py RAW            # write out/*.json
    python3 -I build_patient_cost.py RAW --check    # rebuild in memory and compare

Every input is checked against sources.json (bytes and SHA-256) before it is read.
Outputs are deterministic: sorted keys, sorted rows, no timestamps.

Outputs
  out/medicare-coinsurance.json        Traditional Medicare coinsurance per drug, billing unit and quarter
  out/ma-part-b-drug-cost-sharing.json Medicare Advantage Part B drug cost-sharing and MOOP, nine counties
  out/marketplace-data-access.json     What PA and NJ marketplace plan data is public, plus a rate-review summary
"""

import argparse
import csv
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from hashlib import sha256
import html
import io
import json
from pathlib import Path
import re
import statistics
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources.json"
OUT = HERE / "out"
DRUG_SET = HERE.parent.parent / "drugs" / "drug-set.json"

# The nine counties: FIPS, state, name, SSA state-county code (checked against PlanArea and CPSC).
COUNTIES = (
    ("34005", "NJ", "Burlington", "31150"),
    ("34007", "NJ", "Camden", "31160"),
    ("34015", "NJ", "Gloucester", "31220"),
    ("34021", "NJ", "Mercer", "31260"),
    ("42017", "PA", "Bucks", "39140"),
    ("42029", "PA", "Chester", "39210"),
    ("42045", "PA", "Delaware", "39290"),
    ("42091", "PA", "Montgomery", "39560"),
    ("42101", "PA", "Philadelphia", "39620"),
)
SSA_TO_FIPS = {ssa: fips for fips, _, _, ssa in COUNTIES}
NAME_TO_FIPS = {(st, name): fips for fips, st, name, _ in COUNTIES}

# pbp_a_plan_type codes from the PBP data dictionary.
PLAN_TYPES = {
    "01": "HMO", "02": "HMOPOS", "04": "Local PPO", "05": "PSO (State License)", "07": "MSA",
    "08": "RFB PFFS", "09": "PFFS", "18": "1876 Cost", "19": "HCPP - 1833 Cost", "20": "National PACE",
    "29": "Medicare Prescription Drug Plan", "30": "Employer/Union Only Direct Contract PDP",
    "31": "Regional PPO", "32": "Fallback", "40": "Employer/Union Only Direct Contract PFFS",
    "42": "RFB HMO", "43": "RFB HMOPOS", "44": "RFB Local PPO", "45": "RFB PSO (State License)",
    "47": "Employer Direct PPO",
}
PDP_TYPES = {"29", "30"}  # drug-only plans: no Part B medical benefit
SNP_TYPES = {"1": "snp_institutional", "3": "snp_dual", "4": "snp_chronic"}
MOOP_TYPES = {"1": "lower", "2": "mandatory", "3": "intermediate"}
SEGMENTS = ("individual", "snp_dual", "snp_chronic", "snp_institutional", "pace", "employer")

STANDARD_PCT = Decimal("20")
CENT = Decimal("0.001")  # the ASP files carry limits to three decimals


# Inputs -----------------------------------------------------------------------------

def load_sources(path=SOURCES):
    return {s["id"]: s for s in json.loads(Path(path).read_text())}


def read_checked(raw_root, source):
    data = (Path(raw_root) / source["path"]).read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: file differs from sources.json")
    return data


def member(names, pattern):
    hits = [n for n in names if re.search(pattern, n, re.I)]
    if len(hits) != 1:
        raise ValueError(f"expected one member matching {pattern!r}, found {hits}")
    return hits[0]


def dec(text):
    """A decimal from a data field, or None when blank."""
    text = (text or "").strip().replace(",", "")
    if not text:
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        raise ValueError(f"not a number: {text!r}")


def dollars(text):
    """A rate-review dollar field: '$40722307', '1,234.5' or '(12)' (negative); None when blank."""
    text = (text or "").strip().replace("$", "").replace(",", "")
    if re.fullmatch(r"\([0-9.]+\)", text):
        text = "-" + text[1:-1]
    return dec(text)


def plain(d):
    """Decimal to a plain string without trailing zeros ('20.000' -> '20', '0.00' -> '0')."""
    if d is None:
        return None
    s = format(d, "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def money(d):
    return format(d.quantize(CENT, rounding=ROUND_HALF_UP), "f")


def page_text(data):
    t = data.decode("utf-8", "replace")
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", t, flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t)))


# (1) Traditional Medicare ---------------------------------------------------------------

def read_asp_quarter(raw_root, source):
    """{code: {dosage, limit, coins_pct, awp}} from one quarterly payment limit file.

    The short description column is never read: some rows carry AMA CPT text.
    """
    with ZipFile(io.BytesIO(read_checked(raw_root, source))) as z:
        name = member(z.namelist(), r"508.*(Payment Limit File|ASP Pricing File).*\.csv$")
        text = z.read(name).decode("latin-1")
    rows = list(csv.reader(io.StringIO(text)))
    for i, row in enumerate(rows):
        head = [c.strip().upper() for c in row]
        if "HCPCS CODE" in head and "PAYMENT LIMIT" in head:
            break
    else:
        raise ValueError(f"{source['id']}: no header row")
    col = {h: j for j, h in enumerate(head) if h}
    for need in ("HCPCS CODE DOSAGE", "PAYMENT LIMIT", "CO-INSURANCE PERCENTAGE", "VACCINE AWP%", "BLOOD AWP%"):
        if need not in col:
            raise ValueError(f"{source['id']}: missing column {need}")
    out = {}
    for row in rows[i + 1:]:
        row = row + [""] * (len(head) - len(row))
        code = row[col["HCPCS CODE"]].strip().upper()
        if not re.fullmatch(r"[A-Z0-9][0-9]{3}[0-9A-Z]", code):
            continue  # blank lines and trailing notes
        if code in out:
            raise ValueError(f"{source['id']}: repeated code {code}")
        out[code] = {
            "dosage": row[col["HCPCS CODE DOSAGE"]].strip(),
            "limit": row[col["PAYMENT LIMIT"]].strip(),
            "coins_pct": row[col["CO-INSURANCE PERCENTAGE"]].strip(),
            "awp": bool(row[col["VACCINE AWP%"]].strip() or row[col["BLOOD AWP%"]].strip()),
        }
    return out


DEDUCTIBLE_RE = re.compile(
    r"annual deductible for all Medicare Part B beneficiaries will be \$([0-9,]+) in ([0-9]{4}), "
    r"an increase of \$[0-9,]+ from the annual deductible of \$([0-9,]+) in ([0-9]{4})")


def read_deductibles(raw_root, sources):
    """{year: (amount, source id)} from the CMS fact sheets; the two sheets must agree on their shared year."""
    found = {}
    for sid in ("cms-partb-deductible-2026", "cms-partb-deductible-2027"):
        m = DEDUCTIBLE_RE.search(page_text(read_checked(raw_root, sources[sid])))
        if not m:
            raise ValueError(f"{sid}: deductible sentence not found")
        for amount, year in ((m.group(1), m.group(2)), (m.group(3), m.group(4))):
            amount = amount.replace(",", "")
            if year in found and found[year][0] != amount:
                raise ValueError(f"Part B deductible for {year} disagrees between fact sheets")
            if year not in found or year == m.group(2):
                found[year] = (amount, sid)
    return found


def coinsurance_row(entry):
    """Beneficiary coinsurance per billing unit from one payment limit file row."""
    try:
        limit, pct = dec(entry["limit"]), dec(entry["coins_pct"])
    except ValueError:
        limit = pct = None
    if limit is None or pct is None:
        return {"dosage": entry["dosage"], "payment_limit": entry["limit"] or None,
                "limit_basis": "awp" if entry["awp"] else "asp", "coinsurance_pct": entry["coins_pct"] or None,
                "coinsurance_per_unit": None, "coinsurance_per_unit_at_20pct": None, "reduction_per_unit": None,
                "rule": "not_numeric"}
    standard = limit * STANDARD_PCT / 100
    actual = limit * pct / 100
    if pct == 0:
        rule = "no_cost_sharing"
    elif pct < STANDARD_PCT:
        rule = "inflation_adjusted"
    elif pct == STANDARD_PCT:
        rule = "standard_20"
    else:
        raise ValueError(f"coinsurance above 20%: {pct}")
    return {
        "dosage": entry["dosage"],
        "payment_limit": entry["limit"],
        "limit_basis": "awp" if entry["awp"] else "asp",
        "coinsurance_pct": entry["coins_pct"],
        "coinsurance_per_unit": money(actual),
        # Vaccines have no 20% baseline to compare with; the reduction is the difference of the rounded amounts.
        "coinsurance_per_unit_at_20pct": None if rule == "no_cost_sharing" else money(standard),
        "reduction_per_unit": None if rule == "no_cost_sharing" else format(
            Decimal(money(standard)) - Decimal(money(actual)), "f"),
        "rule": rule,
    }


def build_medicare(raw_root, sources, drug_set):
    quarters = sorted((s for s in sources.values() if s["kind"] == "asp_limits"), key=lambda s: s["effective_from"])
    tables = [(s, read_asp_quarter(raw_root, s)) for s in quarters]
    deductibles = read_deductibles(raw_root, sources)
    drugs, adjusted, missing_total = [], {}, 0
    for d in sorted(drug_set["drugs"], key=lambda d: d["rank"]):
        rows, missing = [], []
        for s, table in tables:
            q = s["id"].replace("asp-limits-", "")
            in_force = [c for c in d["billing_codes"] if c in table]
            if not in_force:
                missing.append(q)
                continue
            for code in in_force:
                year = s["effective_from"][:4]
                r = coinsurance_row(table[code])
                r.update({"quarter": q, "effective_from": s["effective_from"], "effective_to": s["effective_to"],
                          "billing_code": code, "source": s["id"],
                          "part_b_deductible": deductibles[year][0] if year in deductibles else None,
                          "deductible_applies": r["rule"] != "no_cost_sharing"})
                rows.append(r)
                if r["rule"] == "inflation_adjusted":
                    adjusted.setdefault(d["code"], []).append(q)
        missing_total += len(missing)
        drugs.append({"rank": d["rank"], "code": d["code"], "billing_codes": d["billing_codes"],
                      "brand": d["brand"], "generic": d["generic"],
                      "quarters": sorted(rows, key=lambda r: (r["quarter"], r["billing_code"])),
                      "quarters_without_limit": missing})
    latest = quarters[-1]["id"].replace("asp-limits-", "")
    rule_counts = {}
    for d in drugs:
        for r in d["quarters"]:
            rule_counts[r["rule"]] = rule_counts.get(r["rule"], 0) + 1
    return {
        "about": ("Traditional Medicare (Part B) beneficiary coinsurance for the Phase 2 drug set, per HCPCS billing "
                  "unit and quarter. Coinsurance = the file's co-insurance percentage x the payment limit. It is owed "
                  "after the annual Part B deductible is met, and before any Medigap, Medicaid or other secondary "
                  "coverage pays."),
        "rules": {
            "standard": "20% of the Medicare payment limit (ASP + 6%, or 95% of AWP for vaccines)",
            "inflation_adjusted": ("For Part B rebatable drugs whose price rose faster than inflation, CMS lowers the "
                                   "coinsurance to 20% of the inflation-adjusted payment amount and publishes it as a "
                                   "lower co-insurance percentage in the quarterly payment limit file "
                                   "(source: cms-inflation-rebates-page)"),
            "no_cost_sharing": ("The file gives 0% for influenza, pneumococcal and COVID-19 vaccines: Part B pays them "
                                "in full and the deductible does not apply (Social Security Act 1833(a)(1)(B) and "
                                "1833(b)(1)); the 0% is read from the file"),
            "rounding": "Per-unit amounts are rounded half up to 3 decimals, the precision of the payment limit files",
            "missing": "A quarter whose file has none of the drug's billing codes gets no row; limits are never carried forward",
        },
        "part_b_deductible": [{"year": int(y), "amount": a, "source": sid} for y, (a, sid) in sorted(deductibles.items())],
        "quarters": [{"quarter": s["id"].replace("asp-limits-", ""), "effective_from": s["effective_from"],
                      "effective_to": s["effective_to"], "source": s["id"]} for s in quarters],
        "summary": {
            "drugs": len(drugs),
            "drugs_with_any_limit": sum(1 for d in drugs if d["quarters"]),
            "rows": sum(len(d["quarters"]) for d in drugs),
            "rows_by_rule": rule_counts,
            "drug_quarters_without_limit": missing_total,
            "inflation_adjusted_quarters_by_drug": {k: sorted(v) for k, v in sorted(adjusted.items())},
            "latest_quarter": latest,
        },
        "drugs": drugs,
    }


# (2) Medicare Advantage ------------------------------------------------------------------

def tsv(z, name):
    """Rows of a PBP tab-delimited member as dicts keyed by the first occurrence of each column."""
    with z.open(member(z.namelist(), rf"(^|/){re.escape(name)}$")) as f:
        reader = csv.reader(io.TextIOWrapper(f, encoding="latin-1", newline=""), delimiter="\t",
                            quoting=csv.QUOTE_NONE)
        head = next(reader)
        index = {}
        for i, h in enumerate(head):
            index.setdefault(h.strip().lower(), i)
        for row in reader:
            if not row:
                continue
            row = row + [""] * (len(head) - len(row))
            yield {h: row[i].strip() for h, i in index.items()}


def flag(value):
    return {"1": True, "2": False}.get(value)


def range_of(lo, hi):
    lo, hi = dec(lo), dec(hi)
    if lo is None and hi is None:
        return None
    return {"min": plain(lo), "max": plain(hi)}


def part_b_drug_terms(b):
    """Normalise one pbp_b15_partb_rx_drugs row (in-network Part B drug cost-sharing)."""
    if b is None or not b.get("mrx_b_coins_yn") and not b.get("mrx_b_copay_yn"):
        return None
    coins_on = b["mrx_b_coins_yn"] in ("1", "3")
    copay_on = b["mrx_b_copay_yn"] in ("1", "3")
    # The ehc flags are positional: character 1 = other Part B drugs, character 2 = chemotherapy/radiation drugs.
    ce = (b["mrx_b_coins_ehc"] + "00")[:2]
    pe = (b["mrx_b_copay_ehc"] + "00")[:2]
    terms = {}
    for cls, pos, coins, copay in (
            ("chemo", 1, ("mrx_b_chemo_coins_min_pct", "mrx_b_chemo_coins_max_pct"),
             ("mrx_b_chemo_copay_amt_min", "mrx_b_chemo_copay_amt_max")),
            ("other", 0, ("mrx_b_coins_min_pct", "mrx_b_coins_max_pct"),
             ("mrx_b_copay_min_amt", "mrx_b_copay_max_amt"))):
        terms[cls] = {
            "coinsurance_pct": range_of(b[coins[0]], b[coins[1]]) if coins_on and ce[pos] == "1" else None,
            "copay": range_of(b[copay[0]], b[copay[1]]) if copay_on and pe[pos] == "1" else None,
        }
    return {
        **terms,
        "drug_deductible": plain(dec(b["mrx_b_ded_amt"])) if b["mrx_b_ded_yn"] == "1" else None,
        "service_moop": plain(dec(b["mrx_b_max_oop_amt"])) if b["mrx_b_max_oop_yn"] == "1" else None,
        "prior_authorization": flag(b["mrx_b_auth_yn"]),
        "step_therapy": flag(b["mrx_b_step_tpy_yn"]),
    }


def pattern(t):
    """A short label for one drug class's cost-sharing, used to count plans."""
    if t is None:
        return "not_reported"
    parts = []
    if t["coinsurance_pct"]:
        lo, hi = t["coinsurance_pct"]["min"], t["coinsurance_pct"]["max"]
        parts.append(f"coinsurance {lo}%" if lo == hi else f"coinsurance {lo}-{hi}%")
    if t["copay"]:
        lo, hi = t["copay"]["min"], t["copay"]["max"]
        parts.append(f"copay ${lo}" if lo == hi else f"copay ${lo}-${hi}")
    return " + ".join(parts) if parts else "none"


def max_coins(t):
    """The highest coinsurance a class can carry, as a Decimal (None if no coinsurance)."""
    if t is None or not t["coinsurance_pct"] or t["coinsurance_pct"]["max"] is None:
        return None
    return Decimal(t["coinsurance_pct"]["max"])


def segment_of(a):
    if a["pbp_a_eghp_yn"] == "1":
        return "employer"
    if a["pbp_a_special_need_flag"] == "1":
        return SNP_TYPES[a["pbp_a_special_need_plan_type"]]
    if a["pbp_a_plan_type"] == "20":
        return "pace"
    return "individual"


def read_pbp(raw_root, source):
    """Plans (non-PDP) offered in the nine counties, keyed by bid id."""
    with ZipFile(io.BytesIO(read_checked(raw_root, source))) as z:
        area = {}
        seen_codes = {}
        for r in tsv(z, "PlanArea.txt"):
            key = (r["stcd"], r["county"])
            if key not in NAME_TO_FIPS:
                continue
            seen_codes[key] = r["county_code"]
            fips = SSA_TO_FIPS.get(r["county_code"])
            if fips != NAME_TO_FIPS[key]:
                raise ValueError(f"{source['id']}: {key} has SSA code {r['county_code']}")
            area.setdefault(r["bid_id"], {})[fips] = r["partial_flag"] == "*"
        if len(seen_codes) != len(COUNTIES):
            raise ValueError(f"{source['id']}: found {len(seen_codes)} of the nine counties")
        a_rows = {r["bid_id"]: r for r in tsv(z, "pbp_Section_A.txt") if r["bid_id"] in area}
        b_rows = {r["bid_id"]: r for r in tsv(z, "pbp_b15_partb_rx_drugs.txt") if r["bid_id"] in area}
        d_rows = {r["bid_id"]: r for r in tsv(z, "pbp_Section_D.txt") if r["bid_id"] in area}
    plans = {}
    skipped_pdp = 0
    for bid, counties in area.items():
        a = a_rows[bid]
        ptype = a["pbp_a_plan_type"]
        if ptype not in PLAN_TYPES:
            raise ValueError(f"{source['id']}: unknown plan type {ptype!r} for {bid}")
        if ptype in PDP_TYPES:
            skipped_pdp += 1
            continue
        d = d_rows.get(bid, {})
        contract, plan_id, seg = bid.split("_")
        plans[bid] = {
            "bid_id": bid, "contract": contract, "plan": plan_id, "segment_id": seg,
            "organization": a["pbp_a_org_marketing_name"], "plan_name": a["pbp_a_plan_name"],
            "plan_type": PLAN_TYPES[ptype], "segment": segment_of(a),
            "counties": sorted(counties), "partial_counties": sorted(f for f, p in counties.items() if p),
            "part_b_drugs": part_b_drug_terms(b_rows.get(bid)),
            "moop": {
                "in_network": plain(dec(d.get("pbp_d_out_pocket_amt"))) if d.get("pbp_d_out_pocket_amt_yn") == "1" else None,
                "in_network_type": MOOP_TYPES.get(d.get("pbp_d_out_pocket_amt_type", "")),
                "combined": plain(dec(d.get("pbp_d_comb_max_enr_amt"))) if d.get("pbp_d_comb_max_enr_amt_yn") == "1" else None,
                "combined_type": MOOP_TYPES.get(d.get("pbp_d_comb_max_enr_amt_type", "")),
            },
            "plan_deductible": {
                "in_network": plain(dec(d.get("pbp_d_ann_deduct_amt"))) if d.get("pbp_d_ann_deduct_yn") == "1" else None,
                "combined": plain(dec(d.get("pbp_d_comb_deduct_amt"))) if d.get("pbp_d_comb_deduct_yn") == "1" else None,
            },
        }
    return plans, skipped_pdp


def read_cpsc(raw_root, source):
    """{(contract, plan): {fips: enrollment or None (suppressed)}} for the nine counties."""
    with ZipFile(io.BytesIO(read_checked(raw_root, source))) as z:
        name = member(z.namelist(), r"CPSC_Enrollment_Info_[0-9_]+\.csv$")
        reader = csv.DictReader(io.TextIOWrapper(z.open(name), encoding="latin-1", newline=""))
        out = {}
        for r in reader:
            fips = r["FIPS State County Code"].strip()
            if fips not in SSA_TO_FIPS.values():
                continue
            if SSA_TO_FIPS.get(r["SSA State County Code"].strip()) != fips:
                raise ValueError(f"{source['id']}: SSA/FIPS mismatch for {fips}")
            e = r["Enrollment"].strip()
            out.setdefault((r["Contract Number"].strip(), r["Plan ID"].strip()), {})[fips] = None if e == "*" else int(e)
    return out


def median_str(values):
    return plain(statistics.median(values)) if values else None


def moop_stats(plans):
    vals = sorted(Decimal(p["moop"]["in_network"]) for p in plans if p["moop"]["in_network"] is not None)
    types = {}
    for p in plans:
        t = p["moop"]["in_network_type"] or "none"
        types[t] = types.get(t, 0) + 1
    return {"plans_with_in_network_moop": len(vals), "min": plain(vals[0]) if vals else None,
            "median": median_str(vals), "max": plain(vals[-1]) if vals else None, "by_type": types}


def count_by(plans, key):
    out = {}
    for p in plans:
        k = key(p)
        out[k] = out.get(k, 0) + 1
    return out


def segment_summary(plans):
    terms = [p["part_b_drugs"] for p in plans]
    reported = [t for t in terms if t]
    return {
        "plans": len(plans),
        "chemo_patterns": count_by(plans, lambda p: pattern(p["part_b_drugs"] and p["part_b_drugs"]["chemo"])),
        "other_patterns": count_by(plans, lambda p: pattern(p["part_b_drugs"] and p["part_b_drugs"]["other"])),
        "prior_authorization": sum(1 for t in reported if t["prior_authorization"]),
        "step_therapy": sum(1 for t in reported if t["step_therapy"]),
        "drug_deductible": sum(1 for t in reported if t["drug_deductible"] is not None),
        "moop": moop_stats(plans),
    }


def enrollment_weights(plans, enrollment, fips=None):
    """Enrollment by the highest chemo coinsurance a plan can charge.

    CPSC counts are by contract and plan, PBP rows by contract, plan and segment. A contract-plan counts only when
    all its in-region segments share one chemo pattern; otherwise its enrollment is reported as unassigned.
    """
    groups = {}
    for p in plans:
        groups.setdefault((p["contract"], p["plan"]), []).append(p)
    by_max, unassigned, suppressed = {}, 0, 0
    for key, segs in groups.items():
        counts = enrollment.get(key, {})
        cells = [counts[f] for f in counts if fips is None or f == fips]
        suppressed += sum(1 for c in cells if c is None)
        n = sum(c for c in cells if c is not None)
        if not n:
            continue
        labels = {plain(max_coins(s["part_b_drugs"] and s["part_b_drugs"]["chemo"])) or "no_coinsurance" for s in segs}
        if len(labels) != 1:
            unassigned += n
            continue
        label = labels.pop()
        by_max[label] = by_max.get(label, 0) + n
    return {"enrollment_by_max_chemo_coinsurance_pct": by_max, "unassigned": unassigned,
            "suppressed_cells": suppressed}


def build_ma(raw_root, sources):
    years = []
    cpsc = read_cpsc(raw_root, sources["cms-ma-enrollment-cpsc-2026-12"])
    for sid, year in (("pbp-benefits-2026", 2026), ("pbp-benefits-2027", 2027)):
        plans, skipped = read_pbp(raw_root, sources[sid])
        rows = sorted(plans.values(), key=lambda p: p["bid_id"])
        enroll = cpsc if year == 2026 else None
        if enroll is not None:
            for p in rows:
                counts = enroll.get((p["contract"], p["plan"]), {})
                p["enrollment_2026_12"] = {
                    "region": sum(c for c in counts.values() if c is not None),
                    "suppressed_counties": sum(1 for c in counts.values() if c is None),
                    "shared_with_segments": sum(1 for q in rows if (q["contract"], q["plan"]) == (p["contract"], p["plan"])) > 1,
                }
        by_seg = {s: [p for p in rows if p["segment"] == s] for s in SEGMENTS}
        region = {s: segment_summary(v) for s, v in by_seg.items() if v}
        if enroll is not None:
            for s, v in by_seg.items():
                if v:
                    region[s]["enrollment"] = enrollment_weights(v, enroll)
        counties = []
        for fips, st, name, ssa in COUNTIES:
            c = {"fips": fips, "state": st, "county": name, "ssa_code": ssa, "segments": {}}
            for s in SEGMENTS:
                v = [p for p in by_seg[s] if fips in p["counties"]]
                if not v:
                    continue
                seg = segment_summary(v)
                if enroll is not None:
                    seg["enrollment"] = enrollment_weights(v, enroll, fips)
                c["segments"][s] = seg
            counties.append(c)
        years.append({"plan_year": year, "source": sid,
                      "enrollment_source": "cms-ma-enrollment-cpsc-2026-12" if enroll is not None else None,
                      "pdp_plans_skipped": skipped, "plans_listed": len(rows),
                      "region": region, "counties": counties, "plans": rows})
    return {
        "about": ("Medicare Advantage in-network cost-sharing for Part B drugs (PBP section 15: chemotherapy/radiation "
                  "drugs and other Part B drugs), plus plan maximum out-of-pocket limits, for plans whose CMS service "
                  "area includes any of the nine counties. Ranges are the minimum and maximum the plan filed; a 0-20% "
                  "range usually means up to 20% depending on the drug, with lower inflation-adjusted coinsurance."),
        "rules": {
            "plans": "Every PBP bid (contract, plan, segment) whose PlanArea rows include a region county; drug-only PDPs are skipped",
            "segments": ("employer = employer/union-only (not open to the public); snp_* = special needs plans by type; "
                         "pace = National PACE; individual = everything else"),
            "in_network_only": "PBP section 15 is in-network cost-sharing; out-of-network terms are not summarised",
            "moop": ("in_network = pbp_d_out_pocket_amt; combined = in- and out-of-network MOOP; type = CMS tier the "
                     "plan chose (lower, intermediate, mandatory)"),
            "enrollment": ("2026 only, CMS CPSC enrollment for December 2026 by contract and plan; counts of 10 or fewer "
                           "are suppressed by CMS. Segments of one plan share a count, so enrollment is assigned only "
                           "when all in-region segments of a plan share one chemo coinsurance maximum"),
        },
        "plan_years": years,
    }


# (3) Marketplace --------------------------------------------------------------------------

def urr_summary(raw_root, source, year):
    """PA and NJ individual-market plans in the CMS Unified Rate Review PUF (Worksheet 2)."""
    with ZipFile(io.BytesIO(read_checked(raw_root, source))) as z:
        name = member(z.namelist(), r"PUF_WKSH2_.*\.csv$")
        reader = csv.DictReader(io.TextIOWrapper(z.open(name), encoding="latin-1", newline=""))
        out = {}
        for r in reader:
            if r["STATE"] not in ("PA", "NJ") or r["MARKET"] != "Individual" or r["CYCLE"] != "Annual":
                continue
            if not r["EFF_DT"].endswith(str(year)) or r["PLAN_CAT"] == "Terminated":
                continue
            s = out.setdefault(r["STATE"], {"issuers": set(), "plans": set(), "on_exchange_plans": set(), "metal": {}})
            if r["PLAN_ID"] in s["plans"]:
                raise ValueError(f"{source['id']}: repeated plan {r['PLAN_ID']}")
            s["issuers"].add(r["ISSUER_ID"])
            s["plans"].add(r["PLAN_ID"])
            if r["EXCHANGE"] == "Yes":
                s["on_exchange_plans"].add(r["PLAN_ID"])
            m = s["metal"].setdefault(r["METAL"], {"plans": 0, "member_cost_sharing": Decimal(0), "allowed": Decimal(0)})
            m["plans"] += 1
            cs, tac = dollars(r["PRJ_MMBR_CST_SHR"]), dollars(r["PRJ_TAC"])
            if cs is not None and tac:
                m["member_cost_sharing"] += cs
                m["allowed"] += tac
    result = {}
    for st, s in sorted(out.items()):
        result[st] = {
            "issuers": len(s["issuers"]), "plans": len(s["plans"]), "on_exchange_plans": len(s["on_exchange_plans"]),
            "by_metal": {k: {"plans": v["plans"],
                             "projected_member_share_of_allowed": format(
                                 (v["member_cost_sharing"] / v["allowed"]).quantize(Decimal("0.001"), ROUND_HALF_UP), "f")
                             if v["allowed"] else None}
                         for k, v in sorted(s["metal"].items())},
        }
    return result


MARKETPLACE_FINDINGS = [
    {"state": "PA", "resource": "Pennie plan shopping (pennie.com)", "url": "https://pennie.com/",
     "access": "anonymous_web_tool", "bulk_download": False, "drug_cost_sharing": "per plan on screen only",
     "note": "No plan-benefit or rate data file is offered for download; plans are browsed one at a time."},
    {"state": "PA", "resource": "PA Insurance Department ACA health rate filings",
     "url": "https://www.pa.gov/agencies/insurance/posted-filings-reports-company-orders/posted-product-and-rate-filings/aca-health-rate-filings",
     "access": "public_download", "bulk_download": False, "drug_cost_sharing": "no",
     "note": "Per-issuer PDF rate change request and decision summaries and coverage maps, no login. Premium changes only.",
     "source": "pa-aca-rate-filings-page"},
    {"state": "PA", "resource": "SERFF Filing Access, Pennsylvania", "url": "https://filingaccess.serff.com/sfa/home/PA",
     "access": "blocked_user_agreement", "bulk_download": False, "drug_cost_sharing": "unknown",
     "note": ("'Begin Search' leads to /sfa/userAgreement.xhtml, a terms click-through inside a session; a direct "
              "request returns 'Session Expired'. Not accepted or bypassed. Filings may include plan templates, but "
              "only one filing at a time after agreeing.")},
    {"state": "NJ", "resource": "GetCoveredNJ plan comparison", "url": "https://nj.gov/getcoverednj/getstarted/compare/",
     "access": "anonymous_web_tool", "bulk_download": False, "drug_cost_sharing": "per plan on screen only",
     "note": "Compare tool only; no plan-benefit data file found."},
    {"state": "NJ", "resource": "NJ DOBI Individual Health Coverage monthly rates (2026, 2027)",
     "url": "https://www.nj.gov/dobi/division_insurance/ihcseh/ihcrates.htm",
     "access": "public_download", "bulk_download": True, "drug_cost_sharing": "no",
     "note": "PDF tables of monthly premiums by carrier, metal and plan, no login. No benefit or drug cost-sharing fields.",
     "source": "nj-ihc-rates-2026, nj-ihc-rates-2027"},
    {"state": "NJ", "resource": "SERFF Filing Access, New Jersey", "url": "https://filingaccess.serff.com/sfa/home/NJ",
     "access": "blocked_user_agreement", "bulk_download": False, "drug_cost_sharing": "unknown",
     "note": "Same user-agreement click-through as Pennsylvania. Not accepted or bypassed. NJ also accepts OPRA requests."},
    {"state": "PA, NJ", "resource": "CMS Exchange public use files (benefits and cost sharing, plan attributes)",
     "url": "https://www.cms.gov/marketplace/resources/data/public-use-files",
     "access": "public_download", "bulk_download": True, "drug_cost_sharing": "not for PA or NJ",
     "note": "Cover HealthCare.gov states only. Pennie and GetCoveredNJ are state-based exchanges and are absent."},
    {"state": "PA, NJ", "resource": "CMS Unified Rate Review PUF (Worksheets 1-3)",
     "url": "https://www.cms.gov/marketplace/resources/data/rate-review-data",
     "access": "public_download", "bulk_download": True, "drug_cost_sharing": "no (plan-level projected cost sharing only)",
     "note": ("Covers every state, including PA and NJ: plan ids, metal, on/off exchange, projected allowed claims and "
              "member cost sharing. Summarised below by state and metal; no service area or drug detail."),
     "source": "cms-urr-puf-2026, cms-urr-puf-2027"},
]


def build_marketplace(raw_root, sources):
    for sid in ("nj-ihc-rates-2026", "nj-ihc-rates-2027"):
        if not read_checked(raw_root, sources[sid]).startswith(b"%PDF"):
            raise ValueError(f"{sid}: not a PDF")
    pa_page = page_text(read_checked(raw_root, sources["pa-aca-rate-filings-page"]))
    if "Rate Change Decision Details" not in pa_page:
        raise ValueError("pa-aca-rate-filings-page: expected rate decision links")
    return {
        "about": ("Whether Pennsylvania (Pennie) and New Jersey (GetCoveredNJ) marketplace plan benefits or rate filings "
                  "can be downloaded without a login, checked 2026-12-15. No login, CAPTCHA or user agreement was "
                  "accepted or bypassed."),
        "answer": ("No public, downloadable source gives drug cost-sharing for PA or NJ marketplace plans. Premiums are "
                   "public (NJ rate PDFs, PA rate summaries, CMS rate review PUF). Benefit templates sit behind the "
                   "SERFF Filing Access user agreement, and the CMS exchange PUFs exclude state-based exchanges."),
        "findings": MARKETPLACE_FINDINGS,
        "rate_review_individual_market": {
            "2026": urr_summary(raw_root, sources["cms-urr-puf-2026"], 2026),
            "2027": urr_summary(raw_root, sources["cms-urr-puf-2027"], 2027),
            "rule": ("Annual-cycle Worksheet 2 rows, individual market, effective in the plan year, plan category not "
                     "'Terminated'. projected_member_share_of_allowed = sum of projected member cost sharing / sum of "
                     "projected total allowed claims, statewide (no county detail)."),
        },
    }


# Main -------------------------------------------------------------------------------------

def dumps(obj):
    return json.dumps(obj, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def build(raw_root):
    sources = load_sources()
    drug_bytes = DRUG_SET.read_bytes()
    drug_set = json.loads(drug_bytes)
    inputs = {"drug_set": {"path": "scripts/regional-data/code-meanings/drugs/drug-set.json",
                           "sha256": sha256(drug_bytes).hexdigest()}}
    medicare = build_medicare(raw_root, sources, drug_set)
    medicare["inputs"] = inputs
    ma = build_ma(raw_root, sources)
    market = build_marketplace(raw_root, sources)
    return {
        "medicare-coinsurance.json": dumps(medicare),
        "ma-part-b-drug-cost-sharing.json": dumps(ma),
        "marketplace-data-access.json": dumps(market),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("raw_root")
    ap.add_argument("--check", action="store_true", help="compare a fresh build with out/ instead of writing")
    args = ap.parse_args(argv)
    outputs = build(args.raw_root)
    if args.check:
        bad = [n for n, text in outputs.items() if not (OUT / n).exists() or (OUT / n).read_text() != text]
        if bad:
            print("differs: " + ", ".join(sorted(bad)))
            return 1
        print(f"check ok: {len(outputs)} files identical")
        return 0
    OUT.mkdir(exist_ok=True)
    for name, text in sorted(outputs.items()):
        (OUT / name).write_text(text)
        print(f"wrote out/{name} ({len(text.encode())} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
