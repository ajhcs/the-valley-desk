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
# Depot products given whole: a stated dose smaller than the smallest item is not a dose of this code
# (leuprolide: Eligard and Lupron Depot come as 7.5 mg and larger).
WHOLE_ITEM_CODES = frozenset({"J9217"})
STATED_SLOPE, PER_UNIT_SLOPE, MIN_DRUGS = 0.8, 0.2, 3
# Plausible ratios to the payment limit, used only to choose a divisor. A chargemaster (gross) price
# below 80% of Medicare's payment is not plausible for these drugs; rates and cash prices can be lower.
BAND = (Decimal("0.25"), Decimal("40"))
BANDS = {"gross": (Decimal("0.8"), Decimal("40"))}
CHARGE_BASED = ("gross", "cash")
BUNDLED_METHODOLOGIES = ("case rate", "per diem")  # one amount for a whole case or day: never a price per drug unit
OUTSIDE_REGION = {"6003faeadb2be3b5"}  # Penn Medicine Princeton Medical Center, Plainsboro: on its own page, in no nine-county figure
PUBLISHED_KINDS = ("gross", "cash", "negotiated")  # min and max only summarize the row's payer rates
RATIO_PLACES = Decimal("0.0001")
REFERENCES = {
    "medicare_limit": {"ratio": "1", "meaning": "Medicare Part B limit for the billing unit and quarter. "
                                                  "AWP-based limits do not use ASP comparisons."},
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
    upper = (text or "").upper().strip()
    if upper.startswith("UP TO"):
        return Decimal(1), "DOSE"  # cell and gene therapies: one therapeutic dose, whatever the cell count
    m = re.fullmatch(r"\s*([0-9]*\.?[0-9]+)\s*(MG|MCG|ML|UNIT|UNITS|SQ CM)\s*", upper)
    if not m:
        return None
    return Decimal(m[1]), {"UNITS": "UNIT"}.get(m[2], m[2])


def strength_mg_per_ml(product):
    """Milligrams per millilitre for a single-ingredient FDA product, else None."""
    if not product or "POWDER" in product.get("dosageformname", "").upper():
        return None  # a powder's strength is per reconstituted volume, not the volume a row states
    value, unit = product.get("active_numerator_strength", ""), product.get("active_ingred_unit", "")
    if ";" in value or ";" in unit:
        return None
    m = re.fullmatch(r"(MG|G|MCG|UG)/([0-9]*\.?[0-9]*)ML", unit.upper().replace(" ", ""))
    amount = number(value)
    if not m or amount is None:
        return None
    per = number(m[2]) if m[2] else Decimal(1)
    return amount * MASS[m[1]] / per if per else None


def strength_mg_each(product):
    """Milligrams in one tablet or capsule of a single-ingredient oral solid, else None."""
    if not product or not re.search(r"TABLET|CAPSULE", product.get("dosageformname", "").upper()):
        return None
    value, unit = product.get("active_numerator_strength", ""), product.get("active_ingred_unit", "")
    m = re.fullmatch(r"(MG|G|MCG|UG)/1", unit.upper().replace(" ", ""))
    amount = number(value) if ";" not in value else None
    return amount * MASS[m[1]] if m and amount is not None else None


def stated_billing_units(line, dose, ndc_items, ndc_packages, ndc_strengths, ndc_each=(), smallest_item=None,
                         me_is_units=False):
    """(billing units, how) for the line's stated quantity, or (None, reason).

    dose: dosage() of the billing code. ndc_items and ndc_packages: crosswalk
    BILLUNITS and BILLUNITSPKG, every quarter's value for each of the line's NDCs
    paired with the code. ndc_strengths: mg/mL for each of the line's NDCs. ndc_each: mg per tablet
    or capsule for oral solid NDCs. smallest_item: for codes whose products are given whole (depots),
    the fewest billing units any item holds; a stated quantity below it is not a dose. me_is_units: the
    file states 'ME' quantities in billing units, not milligrams (see me_convention).
    """
    kind, quantity = line.get("drug_type"), number(line.get("drug_unit"))
    if not kind or line.get("drug_unit") in (None, ""):
        return None, "no_quantity"
    if quantity is None:
        return None, "bad_quantity"
    if dose is None:
        return None, "no_dosage"
    amount, unit = dose
    if unit in ("ML", "DOSE"):
        return None, "per_dose_code"  # vaccines and other millilitre-dosed codes are billed per dose
    dose_mg = amount * MASS_DOSE[unit] if unit in MASS_DOSE else None
    if kind == "ME" and me_is_units and quantity in set(ndc_items) | set(ndc_packages):
        return quantity, "stated_units"  # the file's 'ME' is the package's billing units where it matches them
    if kind in MASS_TYPES and dose_mg is not None:
        units = quantity * MASS_TYPES[kind] / dose_mg
        if smallest_item is not None and units < smallest_item:
            return None, "below_smallest_item"
        return units, "same_unit"
    if kind == "UN" and unit == "UNIT":
        return quantity / amount, "same_unit"
    # 'UN' on a code dosed by mass counts items, as 'EA' does (Cooper: 0.23 or 2.0 vials).
    if kind in ("EA", "UN") and ndc_each:
        each = set(ndc_each)
        if len(each) != 1 or dose_mg is None:
            return None, "ndc_each_strength_" + ("disagree" if len(each) > 1 else "unusable")
        return quantity * each.pop() / dose_mg, "ndc_each_strength"  # tablets or capsules, not bottles
    if kind in ("EA", "UN") and dose_mg is not None or kind == "EA":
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
        units = quantity * strengths.pop() / dose_mg
        # FDA strength times a labelled fill volume can miss the package's billing units by a hair
        # (Tezspire 210 mg/1.9 mL stated as 1.91 mL): within 2%, the crosswalk count is the dose.
        near = [k for k in set(ndc_items) if abs(units - k) <= k * Decimal("0.02")]
        return (near[0], "ndc_strength_item") if len(near) == 1 else (units, "ndc_strength")
    return None, "unit_mismatch"


def me_convention(evidence):
    """True when a file's 'ME' quantities are billing units rather than milligrams.

    evidence: (stated quantity, billing units in the NDC's package, milligrams in it, milligrams in one
    billing unit) for the file's 'ME' lines whose NDC fixes one package. A quantity that fits more than
    one reading says nothing. Inspira states a 400 mg bevacizumab vial as '40 ME'; Capital Health states
    the milligrams of one billing unit ('10' for rituximab's 10 mg unit), which is not this convention.
    """
    as_units = as_other = 0
    for q, units, mg, one in evidence:
        fits = (q == units, q == mg, q == one)
        if sum(fits) == 1:
            as_units, as_other = as_units + fits[0], as_other + (not fits[0])
    return as_units >= 3 and as_units >= 4 * as_other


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


def choose_divisor(amount, limit, candidates, kind, methodology, decision, package_stated=False):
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
    inside = fits(allowed)
    inside_all = inside if allowed is candidates else fits(candidates)
    if len(inside) == 1:
        return inside[0], "only_in_band" if inside == inside_all else "file_rule"
    if len(inside) > 1 and charge_based and decision == "stated":
        pick = [k for k in inside if "stated" in allowed[k]]
        if len(pick) == 1:
            return pick[0], "file_rule"
    if len(inside) > 1 and charge_based and package_stated:
        # A file shown to state packages in billing units (me_convention) prices its charges per
        # package: a tie goes to the reading where the stated quantity and the NDC package agree.
        pick = [k for k in inside if "stated" in allowed[k] and any(n.startswith("ndc_") for n in allowed[k])]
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


MEDICARE_WORDS = r"medicare|\bmapd\b|\bd-?snp\b|dual snp|\bsnp\b|vip choice|dual eligible|\btoday[’']?s options?\b"
MEDICAID_WORDS = (r"medicaid|\bcaid\b|\bchip\b|medical assistance|\bchc\b|community healthchoices|familycare|"
                  r"community plan|healthcare community|americhoice|\bbetter health\b|horizon nj health|keystone first|"
                  r"amerihealth caritas|health partners|pa health and wellness|pennsylvania health and wellness|"
                  r"wellcare of new jersey|fidelis|"
                  # Philadelphia's HealthChoices behavioral health plan (context/enrollment/out/medicaid-enrollment.json)
                  r"\bcbh\b|community behavioral health|city of philadelphia behavioral")


# Lines listed among payers that are not health-plan contracts, or are government plans of another kind.
# Hospitals often list the gross charge for these, so they must not count as commercial rates.
# 'Not Adjusted' (Penn Medicine) is the undiscounted charge listed as a payer line.
SELF_PAY_WORDS = r"self[- _]?pay|uninsured|charity|\bnot adjusted\b"
SUPPLEMENT_WORDS = r"medigap|medicare supplement|med supp"
# 'VA' alone also abbreviates Virginia (BLUE CROSS - VA), so only the VA's own programs count. The US Family
# Health Plan is a TRICARE Prime plan; one file splits its name into payer 'US' and plan 'Family'. The World
# Trade Center Health Program is a federal program run by CDC, so it joins this group.
MILITARY_WORDS = (r"tricare|champus|champva|veterans|\bva ?ccn\b|\bva (?:community care|medical center)\b|\bus family\b|"
                  r"\bwtc health program\b|world trade center health")

# Plan groups for medians. Self-pay, charity, Medigap and military lines form one group that is never part
# of a negotiated median: they are not commercial contracts, and hospitals often list the gross charge there.
PLAN_GROUPS = {"other": "commercial_other", "medicare": "medicare", "medicaid": "medicaid",
               "self_pay": "self_pay_supplemental", "supplement": "self_pay_supplemental",
               "military": "self_pay_supplemental", "unknown": "unknown"}
NOT_NEGOTIATED_GROUP = "self_pay_supplemental"


def plan_group(plan_type_value):
    """Return the negotiated group, including unknown when the plan type could not be assigned."""
    return PLAN_GROUPS[plan_type_value]


def _corrections():
    path = HERE / "plan-group-corrections.json"
    if not path.is_file():
        return {}
    return {(e["payer"], e["plan"], e["from"]): e["to"] for e in json.loads(path.read_text())["entries"]}


CORRECTIONS = _corrections()


def plan_type(payer, plan):
    """The plan type from the names, then the payer map's reviewed correction (plan-group-corrections.json)."""
    base = plan_type_from_words(payer, plan)
    if base in ("self_pay", "supplement", "military"):
        return base
    return CORRECTIONS.get((payer, plan, base)) or CORRECTIONS.get((payer, plan, "*")) or base


def plan_type_from_words(payer, plan):
    """'medicare', 'medicaid', 'military', 'supplement', 'self_pay' or 'other', from words in the payer
    and plan names. Names only; no roster.

    Self-pay, charity and unadjusted-charge lines, Medicare supplement (Medigap) lines and military, VA and
    other federal programs (TRICARE, CHAMPUS, US Family Health Plan, VA, WTC Health Program) come first. Then Medicare words win (dual-eligible plans
    are Medicare Advantage plans), then Medicaid words, then 'advantage' alone counts as Medicare.
    """
    text = f" {payer or ''} {plan or ''} ".lower().replace("_", " ")
    if re.search(SELF_PAY_WORDS, text):
        return "self_pay"
    if re.search(SUPPLEMENT_WORDS, text):
        return "supplement"
    if re.search(MILITARY_WORDS, text):
        return "military"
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


def apply_date_corrections(files):
    """Fill a filing's missing update date from the reviewed table that the price-file records also use.

    The table (waves/hospital-prices/date-corrections.json) is keyed by file address; each entry holds the file id,
    the date and where it came from. It was checked against the filing's SHA-256, so the date belongs to that exact
    filing. A date given as a month ('2026-11') stays a month: quarter_for reads only the month."""
    path = HERE.parent / "waves" / "hospital-prices" / "date-corrections.json"
    fixes = {fix["file"]: fix for fix in json.loads(path.read_text())["dates"].values()}
    for f in files:
        fix = fixes.get(f["id"])
        if fix is None:
            continue
        if not fix["sha256"] or f["sha256"] != fix["sha256"]:
            raise ValueError("review the date of the changed price file " + f["id"])
        date = fix["last_updated_on"]
        if f.get("updated") not in (None, date):
            raise ValueError("the filing states its own date; review " + f["id"])
        f["updated"] = date
    return files


class BillingIndex:
    """Crosswalks and FDA product lookups shared by all filings from one vocabulary."""

    def __init__(self, v):
        self.v = v
        self.ndc_items, self.ndc_packages = defaultdict(set), defaultdict(set)
        self.prefix_products = defaultdict(set)
        for ndc, pid in v.fda_packages.items():
            self.prefix_products[ndc[:9]].add(pid)

        self.code_routes = defaultdict(set)
        self.smallest = defaultdict(set)
        self.product_codes = defaultdict(set)
        for (hcpcs, ndc), terms in v.crosswalk.items():
            for t in terms:
                # Below one billing unit the crosswalk counts potency (e.g. alpha-1 proteinase inhibitor,
                # 0.1), not an item a row could price.
                item, package = number(t[3]), number(t[4])
                if item and item >= 1:
                    self.ndc_items[hcpcs, ndc].add(item)
                if package and package >= 1:
                    self.ndc_packages[hcpcs, ndc].add(package)
            prod = self.product(ndc)
            if prod and prod.get("routename") and prod.get("dosageformname"):
                self.code_routes[hcpcs].add(prod["routename"].upper())
            self.smallest[hcpcs] |= self.ndc_items.get((hcpcs, ndc), set())
            self.product_codes[ndc[:9]].add(hcpcs)
        self.quarters = sorted({q for code in v.limits for q in v.limits[code]})

    def product(self, ndc):
        pid = self.v.fda_packages.get(ndc)
        if pid:
            return self.v.fda_products.get(pid)
        found = {pid for pid in self.prefix_products.get(ndc[:9], ()) if pid in self.v.fda_products}
        return self.v.fda_products[found.pop()] if len(found) == 1 else None

    def prefix_value(self, ndc, reader):
        # For an unlisted package, use the strength only when all packages of its product agree.
        if self.v.fda_packages.get(ndc):
            return reader(self.v.fda_products.get(self.v.fda_packages[ndc]))
        values = {reader(self.v.fda_products.get(pid)) for pid in self.prefix_products.get(ndc[:9], ())}
        return values.pop() if len(values) == 1 else None

    def other_product(self, code, ndcs):
        """A listed product no crosswalk pairs with any code, given by another route
        (subcutaneous Actemra or Simponi under the code for the IV product)."""
        for n in ndcs:
            prod = self.product(n)
            if self.v.crosswalk_ndc.get(n) or self.product_codes.get(n[:9]) or not prod:
                continue
            route, form = (prod.get("routename") or "").upper(), (prod.get("dosageformname") or "").upper()
            if not route or not form or not self.code_routes.get(code):
                continue  # older listings often omit both; they say nothing
            if route not in self.code_routes[code]:
                return True
        return False


def filing_amounts(index, lines, files, locked_conventions=None):
    """Determine filing conventions, then stream the private records and their unrounded ratios."""
    v = index.v
    ndc_items, ndc_packages = index.ndc_items, index.ndc_packages
    locked_conventions = locked_conventions or {}

    # Pass 0: does each file state 'ME' in milligrams or in billing units?
    evidence = defaultdict(list)
    for line in lines:
        if line.get("drug_type") != "ME" or number(line.get("drug_unit")) is None:
            continue
        for c in line["billing_codes"]:
            doses = {dosage(l[0]) for l in v.limits.get(c, {}).values()}
            packs = {x for n in line["ndcs"] for x in ndc_packages.get((c, n), ())}
            if len(doses) == 1 and len(packs) == 1:
                dose, pack = doses.pop(), packs.pop()
                if dose and dose[1] in MASS_DOSE and dose[0] * MASS_DOSE[dose[1]] != 1:
                    one = dose[0] * MASS_DOSE[dose[1]]
                    evidence[line["file"]].append((number(line["drug_unit"]), pack, pack * one, one))
    me_units = {f for f, ev in evidence.items() if me_convention(ev)}
    for file, convention in locked_conventions.items():  # a fixed convention for filings already published
        if convention["me_is_units"]:
            me_units.add(file)
        else:
            me_units.discard(file)

    # Pass 1: billing code, stated quantity and the file test.
    prepared, points = [], defaultdict(lambda: defaultdict(set))
    quarters, limit_bases = {}, defaultdict(set)
    for line in lines:
        drug = line["drug"]
        fid = line["file"]
        if fid not in quarters:
            quarters[fid] = quarter_for(files[fid]["updated"] or UNDATED_DAY, index.quarters)
        quarter = quarters[fid]
        in_force = [c for c in line["billing_codes"] if quarter in v.limits.get(c, {})]
        code = in_force[0] if len(in_force) == 1 else None
        problem = None
        if code is None:
            problem = "no_payment_limit_in_quarter" if not in_force else "billing_code_ambiguous"
        elif line["via"] == "code":
            # Codes the crosswalk gives this package, or else other packages of the same labeler and product.
            named = [set(v.crosswalk_ndc.get(n) or index.product_codes.get(n[:9], ())) for n in line["ndcs"]]
            named = [s for s in named if s]
            if named and all(code not in s for s in named):
                problem = "ndc_names_other_code"  # e.g. plain octreotide coded as the depot product
            if not problem and index.other_product(code, line["ndcs"]):
                problem = "ndc_other_product"
        limit = v.limits[code][quarter] if code else None
        dose = dosage(limit[0]) if limit else None
        # Every quarter's terms for every NDC on the line: terms that changed or differ count as disagreeing.
        items = [x for n in line["ndcs"] for x in ndc_items.get((code, n), ())]
        packages = [x for n in line["ndcs"] for x in ndc_packages.get((code, n), ())]
        strengths = [x for n in line["ndcs"] if (x := index.prefix_value(n, strength_mg_per_ml)) is not None]
        eaches = [x for n in line["ndcs"] if (x := index.prefix_value(n, strength_mg_each)) is not None]
        least = min(index.smallest[code]) if code in WHOLE_ITEM_CODES and index.smallest.get(code) else None
        units, how = stated_billing_units(line, dose, items, packages, strengths, eaches, least,
                                          line["file"] in me_units)
        base = base_amount(line)
        if units and base and not problem:
            points[line["file"]][drug].add((units, base))
        if how == "per_dose_code":
            units, how = Decimal(1), "one_dose"  # a dose is the billing unit whatever volume is stated
        candidates = {"unit": Decimal(1)}
        if units is not None:
            candidates["stated"] = units
        for name, table in (("ndc_item", ndc_items), ("ndc_package", ndc_packages)):
            if eaches:
                break  # an oral solid's crosswalk units are a whole bottle, never one 'each'
            values = {x for n in line["ndcs"] for x in table.get((code, n), ())}
            if len(values) == 1:
                candidates[name] = values.pop()
        basis = "awp" if code and quarter in v.awp_limited.get(code, ()) else "asp"
        if limit:
            limit_bases[drug].add(basis)  # Include lines even when no amount qualifies.
        prepared.append((line, quarter, code, limit, basis, problem, units, how, candidates))
    conventions = {f: {**file_convention(points.get(f, {})), "me_is_units": f in me_units}
                   for f in sorted({l["file"] for l in lines})}
    for file in conventions.keys() & locked_conventions.keys():
        conventions[file] = locked_conventions[file]

    return conventions, limit_bases, _amounts(prepared, conventions)


def _amounts(prepared, conventions):
    # Pass 2: each amount chooses its divisor.
    for line, quarter, code, limit, limit_basis, problem, units, how, candidates in prepared:
        decision = conventions[line["file"]]["decision"]
        limit_value = number(limit[1]) if limit else None
        by_units = defaultdict(list)  # billing units → candidate names
        for name, k in candidates.items():
            by_units[k].append(name)
        # Tablets and capsules: a charge prices tablets, never a fraction of one; fee schedules may pay per unit.
        tablet_charge = {k: n for k, n in by_units.items() if n != ["unit"]} if how == "ndc_each_strength" else by_units
        for a in line["amounts"]:
            amount = Decimal(a["amount"])
            ratio = None
            charge_based = a["kind"] in CHARGE_BASED or a.get("methodology") == "percent of total billed charges"
            offered = tablet_charge if charge_based else by_units
            rec = {"file": line["file"], "n": line["n"], "part": line["part"], "drug": line["drug"], "via": line["via"],
                   "kind": a["kind"], "payer": a.get("payer"), "plan": a.get("plan"), "methodology": a.get("methodology"),
                   "amount": a["amount"], "setting": line.get("setting"), "billing_class": line.get("billing_class"),
                   "drug_unit": line.get("drug_unit"), "drug_type": line.get("drug_type"),
                   "candidates": {"+".join(names): plain(k) for k, names in sorted(offered.items())},
                   "stated_conversion": how, "quarter": quarter, "billing_code": code,
                   "payment_limit": limit[1] if limit else None, "limit_basis": limit_basis if limit else None,
                   "basis": None, "method": None}
            if problem:
                rec["reason"] = problem
            elif limit_value is None:
                rec["reason"] = "payment_limit_not_numeric"
            elif (a.get("methodology") or "").strip().lower() in BUNDLED_METHODOLOGIES:
                rec["reason"] = "bundled_amount_not_per_unit"
            else:
                chosen, method = choose_divisor(amount, limit_value, offered, a["kind"], a.get("methodology"), decision,
                                                conventions[line["file"]]["me_is_units"])
                if chosen is None:
                    rec["reason"] = method
                else:
                    per_unit = amount / chosen
                    ratio = per_unit / limit_value
                    rec |= {"basis": "+".join(by_units[chosen]), "method": method,
                            "per_unit": str(per_unit.quantize(RATIO_PLACES)), "ratio": str(ratio.quantize(RATIO_PLACES))}
            yield rec, ratio


def build(v, lines, listing, locked_conventions=None):
    files = {f["id"]: f for f in listing}
    conventions, limit_bases, records = filing_amounts(BillingIndex(v), lines, files, locked_conventions)
    private, groups = [], defaultdict(list)
    reasons, bases, methods = Counter(), Counter(), Counter()
    by_drug = defaultdict(Counter)  # drug → {'compared' or the reason an amount has no ratio: amounts}, nine counties only
    for rec, ratio in records:
        if rec["kind"] in PUBLISHED_KINDS:
            if ratio is not None:
                groups[rec["file"], rec["drug"], rec["kind"], rec["payer"], rec["plan"]].append(ratio)
            if rec["file"] not in OUTSIDE_REGION:
                by_drug[rec["drug"]][rec.get("reason") or "compared"] += 1
        if rec["basis"]:
            bases[rec["basis"]] += 1
            methods[rec["method"]] += 1
        else:
            reasons[rec["reason"]] += 1
        private.append(dumps(rec))

    ratio_lines = []
    for (fid, drug, kind, payer, plan), ratios in sorted(groups.items(), key=lambda kv: tuple(x or "" for x in kv[0])):
        ptype = plan_type(payer, plan) if kind == "negotiated" else None
        ratio_lines.append(dumps({"file": fid, "drug": drug, "kind": kind, "payer": payer, "plan": plan,
                                  "plan_type": ptype, "plan_group": plan_group(ptype) if ptype else None,
                                  "amounts": len(ratios), "median_ratio": mid(ratios),
                                  "min_ratio": str(min(ratios).quantize(RATIO_PLACES)),
                                  "max_ratio": str(max(ratios).quantize(RATIO_PLACES))}))

    # Regional view: each publisher counts once per drug and amount kind (median of its files' medians).
    # 'negotiated' pools plan contracts only: self-pay, charity, Medigap and military lines keep their own keys.
    by_publisher = defaultdict(lambda: defaultdict(list))
    for (fid, drug, kind, payer, plan), ratios in groups.items():
        if fid in OUTSIDE_REGION:
            continue
        value = Decimal(median(ratios))
        if kind != "negotiated":
            by_publisher[(drug, kind)][files[fid]["publisher"]].append(value)
            continue
        ptype = plan_type(payer, plan)
        if plan_group(ptype) != NOT_NEGOTIATED_GROUP:
            by_publisher[(drug, kind)][files[fid]["publisher"]].append(value)
        by_publisher[(drug, "negotiated_" + ptype)][files[fid]["publisher"]].append(value)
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
        "bands": {"default": [str(x) for x in BAND], **{k: [str(x) for x in v] for k, v in sorted(BANDS.items())},
                  "about": "A divisor is chosen only when the ratio falls inside the band for its amount kind: "
                           "gross charges 0.8-40, every other amount 0.25-40. Charts draw 0.25-40."},
        "plan_groups": {"groups": PLAN_GROUPS, "excluded_from_negotiated": [NOT_NEGOTIATED_GROUP],
                        "about": "regional_by_drug.negotiated includes commercial_other, medicare, medicaid and "
                                 "unknown (plan type unstated). Self-pay, charity, unadjusted charges, Medigap, "
                                 "military, VA and other federal program lines keep their own negotiated_<plan_type> keys and stay out "
                                 "of the pooled median."},
        "amounts": sum(bases.values()) + sum(reasons.values()),
        "amounts_by_basis": dict(sorted(bases.items())),
        "amounts_by_method": dict(sorted(methods.items())),
        "amounts_without_ratio_by_reason": dict(sorted(reasons.items())),
        "file_decisions": dict(sorted(Counter(c["decision"] for c in conventions.values()).items())),
        "amounts_by_drug": {drug: dict(sorted(n.items())) for drug, n in sorted(by_drug.items())},
        "regional_by_drug": regional,
    }
    return private, conventions, ratio_lines, summary


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("drug_lines", type=Path)
    cli.add_argument("private_out", type=Path)
    cli.add_argument("--check", action="store_true")
    cli.add_argument("--listing", type=Path, default=HERE / "price-files.json", help="price-files.json to read dates from")
    cli.add_argument("--out", type=Path, default=OUT, help="folder for conventions, ratios and summary")
    args = cli.parse_args()
    OUTDIR = args.out
    OUTDIR.mkdir(parents=True, exist_ok=True)
    if args.private_out.exists():
        raise SystemExit("private output exists; choose a new path")
    body = gzip.decompress(args.drug_lines.read_bytes())
    receipt = json.loads(args.drug_lines.with_suffix(".receipt.json").read_text())
    if sha256(body).hexdigest() != receipt["output_sha256"]:
        raise SystemExit("drug lines do not match their receipt")
    lines = [json.loads(x) for x in body.decode().splitlines() if x]
    listing = apply_date_corrections(json.loads(args.listing.read_text())["files"])
    private, conventions, ratio_lines, summary = build(Vocabulary(args.raw), lines, listing)
    summary["inputs"] = {"drug_lines_sha256": receipt["output_sha256"], "drug_set_sha256": receipt["drug_set_sha256"],
                         "sources_sha256": sha256((HERE / "sources.json").read_bytes()).hexdigest(),
                         "price_files_sha256": sha256((HERE / "price-files.json").read_bytes()).hexdigest()}
    outputs = {"conventions.json": json.dumps(conventions, indent=1, sort_keys=True) + "\n",
               "hospital-drug-ratios.jsonl": "\n".join(ratio_lines) + "\n",
               "summary.json": json.dumps(summary, indent=1, sort_keys=True, ensure_ascii=False) + "\n"}
    for name, text in outputs.items():
        if args.check:
            if (OUTDIR / name).read_text() != text:
                raise SystemExit(f"{name} differs")
        else:
            (OUTDIR / name).write_text(text)
    private_body = ("\n".join(private) + "\n").encode()
    args.private_out.write_bytes(gzip.compress(private_body, mtime=0))
    print(("checked " if args.check else "wrote ") + ", ".join(outputs), json.dumps(summary["amounts_by_method"]),
          json.dumps(summary["amounts_without_ratio_by_reason"]))


if __name__ == "__main__":
    main()
