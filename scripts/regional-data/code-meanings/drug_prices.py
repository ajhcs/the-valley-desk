"""Turn drug price lines into amounts per HCPCS billing unit and ratios to Medicare's payment limit.

Usage:
  python3 -B drug_prices.py RAW_ROOT DRUG_LINES.jsonl.gz PRIVATE_OUT.jsonl.gz [--check]

Price files state a drug quantity (drug_unit_of_measurement and
drug_type_of_measurement), but hospitals use it in two ways: some price the
stated quantity, others price one HCPCS billing unit whatever quantity they
state. The rule below decides which, file by file, without looking at
Medicare's price:

1. Convert each line's stated quantity into HCPCS billing units, where the
   conversion is exact (see stated_billing_units).
2. Within each drug, compare log price with log billing units across lines
   whose quantities differ. The pooled within-drug slope is about 1 when the
   file prices the stated quantity and about 0 when it prices one billing unit.
3. A file is 'stated' when the slope is at least 0.8, 'per_unit' when it is at
   most 0.2, 'mixed' between, and 'untested' when fewer than three drugs vary.

Review of the rows showed that the convention can change within one row. For example, a
vial's gross charge and its percent-of-charges rates price the vial, while
fee-schedule rates on the same row price one billing unit. Some stated
quantities are also wrong (a 100-unit Botox vial stated as "1 UN"). So each
amount chooses its own divisor from up to four candidates:
- one billing unit ('unit');
- the stated quantity ('stated');
- the billing units in one NDC item ('ndc_item'); and
- the billing units in one NDC package ('ndc_package'), both from the ASP crosswalk.
Candidates with the same number of billing units count once. The amount
uses the only candidate whose ratio falls inside BAND ('only_in_band'). When
several fall inside, the file test chooses between 'unit' and 'stated' for
charge-based amounts only: gross, cash, and percent-of-charges rates
('file_rule'). Otherwise the amount has no ratio and keeps its reason.
Ratios outside the band therefore cannot be observed. Publish them as a
reading of what lies inside it.

The ratio divides the per-unit amount by the ASP payment limit (106% of ASP)
for the quarter in force on the file's reported update date. Undated files use
the quarter in force on 2026-12-15.
"""

import argparse
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
import gzip
from hashlib import sha256
import json
import math
import re
from pathlib import Path
from statistics import median

from build import Vocabulary

HERE = Path(__file__).resolve().parent
OUT = HERE / "drugs"
UNDATED_DAY = "2026-12-15"
STATED_SLOPE, PER_UNIT_SLOPE, MIN_DRUGS = 0.8, 0.2, 3
# Plausible ratios to the payment limit, used only to choose a divisor. A chargemaster (gross) price
# below 80% of Medicare's payment is not plausible for these drugs; rates and cash prices can be lower.
BAND = (Decimal("0.25"), Decimal("40"))
BANDS = {"gross": (Decimal("0.8"), Decimal("40"))}
CHARGE_BASED = ("gross", "cash")
PUBLISHED_KINDS = ("gross", "cash", "negotiated")  # min and max only summarize the row's payer rates
RATIO_PLACES = Decimal("0.0001")
REFERENCES = {
    "medicare_limit": {"ratio": "1", "meaning": "Medicare Part B payment limit: ASP plus 6%, or 95% of AWP where "
                                                  "limit_basis is 'awp' (vaccines)"},
    "asp": {"ratio": str((Decimal(1) / Decimal("1.06")).quantize(RATIO_PLACES)),
            "meaning": "Average sales price, the manufacturers' reported average (ASP-based limits only)"},
    "asp_minus_22_5": {"ratio": str((Decimal("0.775") / Decimal("1.06")).quantize(RATIO_PLACES)),
                       "meaning": "ASP minus 22.5%, Medicare's 2018–2022 rate for drugs bought through 340B "
                                  "(ASP-based limits only)"},
}

# Milligrams per stated mass type, per HCPCS dosage unit, and per FDA strength unit.
MASS_TYPES = {"ME": Decimal(1), "GR": Decimal(1000), "GM": Decimal(1000)}
MASS_DOSE = {"MG": Decimal(1), "MCG": Decimal("0.001")}
MASS = {"MG": Decimal(1), "G": Decimal(1000), "MCG": Decimal("0.001"), "UG": Decimal("0.001")}


def number(text):
    try:
        value = Decimal(str(text).strip())
    except (InvalidOperation, ValueError):
        return None
    return value if value.is_finite() and value > 0 else None


def dosage(text):
    """('1 MG' → (1, 'MG')); None for combined or unknown dosages such as '3 mg/1 mg'."""
    m = re.fullmatch(r"\s*([0-9]*\.?[0-9]+)\s*(MG|MCG|ML|UNIT|UNITS|SQ CM)\s*", (text or "").upper())
    if not m:
        return None
    return Decimal(m[1]), {"UNITS": "UNIT"}.get(m[2], m[2])


def strength_mg_per_ml(product):
    """Milligrams per millilitre for a single-ingredient FDA product, else None."""
    if not product:
        return None
    value, unit = product.get("active_numerator_strength", ""), product.get("active_ingred_unit", "")
    if ";" in value or ";" in unit:
        return None
    m = re.fullmatch(r"(MG|G|MCG|UG)/([0-9]*\.?[0-9]*)ML", unit.upper().replace(" ", ""))
    amount = number(value)
    if not m or amount is None:
        return None
    per = number(m[2]) if m[2] else Decimal(1)
    return amount * MASS[m[1]] / per if per else None


def stated_billing_units(line, dose, ndc_items, ndc_packages, ndc_strengths):
    """(billing units, how) for the line's stated quantity, or (None, reason).

    dose: dosage() of the billing code. ndc_items and ndc_packages: crosswalk
    BILLUNITS and BILLUNITSPKG, every quarter's value for each of the line's NDCs
    paired with the code. ndc_strengths: mg/mL for each of the line's NDCs.
    """
    kind, quantity = line.get("drug_type"), number(line.get("drug_unit"))
    if not kind or line.get("drug_unit") in (None, ""):
        return None, "no_quantity"
    if quantity is None:
        return None, "bad_quantity"
    if dose is None:
        return None, "no_dosage"
    amount, unit = dose
    if unit == "ML":
        return None, "per_dose_code"  # vaccines and other millilitre-dosed codes are billed per dose
    dose_mg = amount * MASS_DOSE[unit] if unit in MASS_DOSE else None
    if kind in MASS_TYPES and dose_mg is not None:
        return quantity * MASS_TYPES[kind] / dose_mg, "same_unit"
    if kind == "UN" and unit == "UNIT":
        return quantity / amount, "same_unit"
    if kind == "EA":
        items, packages = set(ndc_items), set(ndc_packages)
        if len(items) != 1:
            return None, "ndc_terms_" + ("missing" if not items else "disagree")
        if packages != items:
            return None, "ndc_item_or_package"  # a kit or carton of several items: 'each' could mean either
        return quantity * items.pop(), "ndc_item"
    if kind == "ML" and dose_mg is not None:
        strengths = set(ndc_strengths)
        if len(strengths) != 1:
            return None, "ndc_strength_" + ("missing" if not strengths else "disagree")
        return quantity * strengths.pop() / dose_mg, "ndc_strength"
    return None, "unit_mismatch"


def file_convention(points):
    """points: {drug: set of (billing units, price)}. Returns the test and its decision."""
    sxy = sxx = 0.0
    drugs = count = 0
    for pts in points.values():
        xs = [math.log(float(u)) for u, p in sorted(pts)]
        ys = [math.log(float(p)) for u, p in sorted(pts)]
        if len(set(xs)) < 2:
            continue
        mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
        sxy += sum((x - mx) * (y - my) for x, y in zip(xs, ys))
        sxx += sum((x - mx) ** 2 for x in xs)
        drugs, count = drugs + 1, count + len(xs)
    slope = round(sxy / sxx, 3) if sxx else None
    if drugs < MIN_DRUGS or slope is None:
        decision = "untested"
    elif slope >= STATED_SLOPE:
        decision = "stated"
    elif slope <= PER_UNIT_SLOPE:
        decision = "per_unit"
    else:
        decision = "mixed"
    return {"slope": slope, "drugs_tested": drugs, "points": count, "decision": decision}


def choose_divisor(amount, limit, candidates, kind, methodology, decision):
    """(billing units, method) or (None, reason) for one amount.

    candidates: {billing units: [candidate names]}. decision: the file test.
    For charge-based amounts the file test narrows the candidates first: a
    'per_unit' file keeps only the one-unit reading, and a 'stated' file drops
    a reading that is only one unit. Then the amount takes the only remaining
    candidate inside BAND. In a 'stated' file, a tie inside the band goes to the
    stated quantity.
    """
    if amount == 0:
        return None, "zero_amount"
    charge_based = kind in CHARGE_BASED or methodology == "percent of total billed charges"
    allowed = candidates
    if charge_based and decision == "per_unit":
        allowed = {k: n for k, n in candidates.items() if "unit" in n}
    elif charge_based and decision == "stated":
        allowed = {k: n for k, n in candidates.items() if n != ["unit"]}
    if not allowed:
        return None, "file_rule_excludes_all"
    low, high = BANDS.get(kind, BAND)
    fits = lambda pool: [k for k in sorted(pool) if low <= amount / (k * limit) <= high]
    inside, inside_all = fits(allowed), fits(candidates)
    if len(inside) == 1:
        return inside[0], "only_in_band" if inside == inside_all else "file_rule"
    if len(inside) > 1 and charge_based and decision == "stated":
        pick = [k for k in inside if "stated" in allowed[k]]
        if len(pick) == 1:
            return pick[0], "file_rule"
    return None, "none_in_band" if not inside else "several_in_band"


def quarter_for(day, quarters):
    """The latest pinned quarter that starts on or before the day."""
    q = day[:5] + f"{(int(day[5:7]) - 1) // 3 * 3 + 1:02d}"
    earlier = [x for x in sorted(quarters) if x <= q]
    return earlier[-1] if earlier else None


def base_amount(line):
    for kind in ("gross", "cash"):
        for a in line["amounts"]:
            if a["kind"] == kind and Decimal(a["amount"]) > 0:
                return Decimal(a["amount"])
    return None


MEDICARE_WORDS = r"medicare|\bmapd\b|\bd-?snp\b|dual snp|\bsnp\b|vip choice|dual eligible"
MEDICAID_WORDS = (r"medicaid|\bcaid\b|\bchip\b|medical assistance|\bchc\b|community healthchoices|familycare|"
                  r"community plan|healthcare community|americhoice|better health|horizon nj health|keystone first|"
                  r"amerihealth caritas|health partners|pa health and wellness|pennsylvania health and wellness|"
                  r"wellcare of new jersey|fidelis")


def plan_type(payer, plan):
    """'medicare', 'medicaid' or 'other', from words in the payer and plan names. Names only; no roster.

    Medicare words win first (dual-eligible plans are Medicare Advantage plans), then Medicaid
    words, then 'advantage' alone counts as Medicare.
    """
    text = f" {payer or ''} {plan or ''} ".lower()
    if re.search(MEDICARE_WORDS, text):
        return "medicare"
    if re.search(MEDICAID_WORDS, text):
        return "medicaid"
    if "advantage" in text:
        return "medicare"
    return "other"


def plain(value):
    """A Decimal without exponent notation: 200, 0.5."""
    return format(value.normalize(), "f")


def dumps(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def mid(values):
    return str(Decimal(median(values)).quantize(RATIO_PLACES))


def build(v, lines, listing):
    files = {f["id"]: f for f in listing}
    ndc_items, ndc_packages = defaultdict(set), defaultdict(set)  # (hcpcs, ndc) → BILLUNITS, BILLUNITSPKG
    for (hcpcs, ndc), terms in v.crosswalk.items():
        for t in terms:
            if number(t[3]):
                ndc_items[(hcpcs, ndc)].add(Decimal(t[3]))
            if number(t[4]):
                ndc_packages[(hcpcs, ndc)].add(Decimal(t[4]))

    def strength(ndc):
        pid = v.fda_packages.get(ndc)
        return strength_mg_per_ml(v.fda_products.get(pid)) if pid else None

    quarters = sorted({q for code in v.limits for q in v.limits[code]})
    product_codes = defaultdict(set)  # first nine NDC digits (labeler and product) → crosswalked codes
    for hcpcs, ndc in v.crosswalk:
        product_codes[ndc[:9]].add(hcpcs)

    # Pass 1: billing code, stated quantity and the file test.
    prepared, points = [], defaultdict(lambda: defaultdict(set))
    for line in lines:
        drug = line["drug"]
        quarter = quarter_for(files[line["file"]]["updated"] or UNDATED_DAY, quarters)
        in_force = [c for c in line["billing_codes"] if quarter in v.limits.get(c, {})]
        code = in_force[0] if len(in_force) == 1 else None
        problem = None
        if code is None:
            problem = "no_payment_limit_in_quarter" if not in_force else "billing_code_ambiguous"
        elif line["via"] == "code":
            # Codes the crosswalk gives this package, or else other packages of the same labeler and product.
            named = [set(v.crosswalk_ndc.get(n) or product_codes.get(n[:9], ())) for n in line["ndcs"]]
            named = [s for s in named if s]
            if named and all(code not in s for s in named):
                problem = "ndc_names_other_code"  # e.g. plain octreotide coded as the depot product
        limit = v.limits[code][quarter] if code else None
        dose = dosage(limit[0]) if limit else None
        # Every quarter's terms for every NDC on the line: terms that changed or differ count as disagreeing.
        items = [x for n in line["ndcs"] for x in ndc_items.get((code, n), ())]
        packages = [x for n in line["ndcs"] for x in ndc_packages.get((code, n), ())]
        strengths = [strength(n) for n in line["ndcs"] if strength(n) is not None]
        units, how = stated_billing_units(line, dose, items, packages, strengths)
        base = base_amount(line)
        if units and base and not problem:
            points[line["file"]][drug].add((units, base))
        if how == "per_dose_code":
            units, how = Decimal(1), "one_dose"  # a dose is the billing unit whatever volume is stated
        candidates = {"unit": Decimal(1)}
        if units is not None:
            candidates["stated"] = units
        for name, table in (("ndc_item", ndc_items), ("ndc_package", ndc_packages)):
            values = {x for n in line["ndcs"] for x in table.get((code, n), ())}
            if len(values) == 1:
                candidates[name] = values.pop()
        basis = "awp" if code and quarter in v.awp_limited.get(code, ()) else "asp"
        prepared.append((line, quarter, code, limit, basis, problem, units, how, candidates))
    conventions = {f: file_convention(points.get(f, {})) for f in sorted({l["file"] for l in lines})}

    # Pass 2: each amount chooses its divisor.
    private, groups = [], defaultdict(list)
    reasons, bases, methods = Counter(), Counter(), Counter()
    for line, quarter, code, limit, limit_basis, problem, units, how, candidates in prepared:
        decision = conventions[line["file"]]["decision"]
        limit_value = number(limit[1]) if limit else None
        by_units = defaultdict(list)  # billing units → candidate names
        for name, k in candidates.items():
            by_units[k].append(name)
        for a in line["amounts"]:
            amount = Decimal(a["amount"])
            rec = {"file": line["file"], "n": line["n"], "part": line["part"], "drug": line["drug"], "via": line["via"],
                   "kind": a["kind"], "payer": a.get("payer"), "plan": a.get("plan"), "methodology": a.get("methodology"),
                   "amount": a["amount"], "setting": line.get("setting"), "billing_class": line.get("billing_class"),
                   "drug_unit": line.get("drug_unit"), "drug_type": line.get("drug_type"),
                   "candidates": {"+".join(names): plain(k) for k, names in sorted(by_units.items())},
                   "stated_conversion": how, "quarter": quarter, "billing_code": code,
                   "payment_limit": limit[1] if limit else None, "limit_basis": limit_basis if limit else None,
                   "basis": None, "method": None}
            if problem:
                rec["reason"] = problem
            elif limit_value is None:
                rec["reason"] = "payment_limit_not_numeric"
            else:
                chosen, method = choose_divisor(amount, limit_value, by_units, a["kind"], a.get("methodology"), decision)
                if chosen is None:
                    rec["reason"] = method
                else:
                    per_unit = amount / chosen
                    ratio = per_unit / limit_value
                    rec |= {"basis": "+".join(by_units[chosen]), "method": method,
                            "per_unit": str(per_unit.quantize(RATIO_PLACES)), "ratio": str(ratio.quantize(RATIO_PLACES))}
                    if a["kind"] in PUBLISHED_KINDS:
                        groups[(line["file"], line["drug"], a["kind"], a.get("payer"), a.get("plan"))].append(ratio)
            if rec["basis"]:
                bases[rec["basis"]] += 1
                methods[rec["method"]] += 1
            else:
                reasons[rec["reason"]] += 1
            private.append(dumps(rec))

    ratio_lines = []
    for (fid, drug, kind, payer, plan), ratios in sorted(groups.items(), key=lambda kv: tuple(x or "" for x in kv[0])):
        ratio_lines.append(dumps({"file": fid, "drug": drug, "kind": kind, "payer": payer, "plan": plan,
                                  "plan_type": plan_type(payer, plan) if kind == "negotiated" else None,
                                  "amounts": len(ratios), "median_ratio": mid(ratios),
                                  "min_ratio": str(min(ratios).quantize(RATIO_PLACES)),
                                  "max_ratio": str(max(ratios).quantize(RATIO_PLACES))}))

    # Regional view: each publisher counts once per drug and amount kind (median of its files' medians).
    by_publisher = defaultdict(lambda: defaultdict(list))
    for (fid, drug, kind, payer, plan), ratios in groups.items():
        by_publisher[(drug, kind)][files[fid]["publisher"]].append(Decimal(median(ratios)))
        if kind == "negotiated":
            by_publisher[(drug, "negotiated_" + plan_type(payer, plan))][files[fid]["publisher"]].append(Decimal(median(ratios)))
    limit_bases = defaultdict(set)
    for line, quarter, code, limit, limit_basis, *_ in prepared:
        if limit:
            limit_bases[line["drug"]].add(limit_basis)
    regional = {}
    for (drug, kind), pubs in sorted(by_publisher.items()):
        values = [Decimal(median(x)) for x in pubs.values()]
        regional.setdefault(drug, {"limit_basis": sorted(limit_bases[drug])})[kind] = {"publishers": len(values), "median_ratio": mid(values),
                                               "min_ratio": str(min(values).quantize(RATIO_PLACES)),
                                               "max_ratio": str(max(values).quantize(RATIO_PLACES))}
    summary = {
        "references": REFERENCES,
        "rule": {"stated_slope_at_least": STATED_SLOPE, "per_unit_slope_at_most": PER_UNIT_SLOPE,
                 "min_drugs": MIN_DRUGS, "undated_day": UNDATED_DAY},
        "band": [str(x) for x in BAND],
        "amounts": sum(bases.values()) + sum(reasons.values()),
        "amounts_by_basis": dict(sorted(bases.items())),
        "amounts_by_method": dict(sorted(methods.items())),
        "amounts_without_ratio_by_reason": dict(sorted(reasons.items())),
        "file_decisions": dict(sorted(Counter(c["decision"] for c in conventions.values()).items())),
        "regional_by_drug": regional,
    }
    return private, conventions, ratio_lines, summary


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("drug_lines", type=Path)
    cli.add_argument("private_out", type=Path)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    if args.private_out.exists():
        raise SystemExit("private output exists; choose a new path")
    body = gzip.decompress(args.drug_lines.read_bytes())
    receipt = json.loads(args.drug_lines.with_suffix(".receipt.json").read_text())
    if sha256(body).hexdigest() != receipt["output_sha256"]:
        raise SystemExit("drug lines do not match their receipt")
    lines = [json.loads(x) for x in body.decode().splitlines() if x]
    listing = json.loads((HERE / "price-files.json").read_text())["files"]
    private, conventions, ratio_lines, summary = build(Vocabulary(args.raw), lines, listing)
    summary["inputs"] = {"drug_lines_sha256": receipt["output_sha256"], "drug_set_sha256": receipt["drug_set_sha256"],
                         "sources_sha256": sha256((HERE / "sources.json").read_bytes()).hexdigest(),
                         "price_files_sha256": sha256((HERE / "price-files.json").read_bytes()).hexdigest()}
    outputs = {"conventions.json": json.dumps(conventions, indent=1, sort_keys=True) + "\n",
               "hospital-drug-ratios.jsonl": "\n".join(ratio_lines) + "\n",
               "summary.json": json.dumps(summary, indent=1, sort_keys=True, ensure_ascii=False) + "\n"}
    for name, text in outputs.items():
        if args.check:
            if (OUT / name).read_text() != text:
                raise SystemExit(f"{name} differs")
        else:
            (OUT / name).write_text(text)
    private_body = ("\n".join(private) + "\n").encode()
    args.private_out.write_bytes(gzip.compress(private_body, mtime=0))
    print(("checked " if args.check else "wrote ") + ", ".join(outputs), json.dumps(summary["amounts_by_method"]),
          json.dumps(summary["amounts_without_ratio_by_reason"]))


if __name__ == "__main__":
    main()
