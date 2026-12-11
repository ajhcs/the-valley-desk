"""Measure and verify Draft 3 relationships on pinned, normalized schedules.

These receipts are private. A numeric relationship cannot resolve a plan assignment
or authorize public wording.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from hashlib import sha256
from itertools import combinations, count
import json
from statistics import median
from types import MappingProxyType

from schedule_relationships import ms_drg_version


RULE = "schedule-world-draft-3"
CASE_SCOPE = ("MS-DRG", "inpatient", "institutional", "case")
DOLLAR_TOLERANCE = 1
FAMILIES = ("equality", "multiplicative", "additive")


def exact_number(value):
    """Accept source decimals or exact rationals before scoring."""
    if type(value) not in (str, int, Decimal, Fraction):
        raise ValueError("Schedule values require exact numeric inputs")
    try:
        return Fraction(value)
    except (ValueError, OverflowError, ZeroDivisionError) as exc:
        raise ValueError("Schedule values require finite exact numbers") from exc


def canonical_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False).encode("utf-8")


def fingerprint(value):
    return sha256(canonical_bytes(value)).hexdigest()


@dataclass(frozen=True)
class Schedule:
    """One source identity, eligible code domain and positive singleton amounts."""

    owner: tuple[str, ...]
    scope: tuple[str, str, str, str]
    eligible: frozenset[str]
    amounts: Mapping[str, Fraction]

    def __post_init__(self):
        owner, scope, eligible = tuple(self.owner), tuple(self.scope), frozenset(self.eligible)
        if not owner or any(type(field) is not str for field in owner):
            raise ValueError("A schedule needs a source identity")
        if len(scope) != len(CASE_SCOPE) or any(type(field) is not str or not field for field in scope):
            raise ValueError("A schedule needs a code, setting, class and method scope")
        if any(type(code) is not str or not code for code in eligible):
            raise ValueError("Eligible codes must be normalized strings")
        if not self.amounts.keys() <= eligible:
            raise ValueError("An amount has no eligible code")
        amounts = {code: exact_number(amount) for code, amount in self.amounts.items()}
        if any(amount <= 0 for amount in amounts.values()):
            raise ValueError("Comparable amounts must be positive")
        object.__setattr__(self, "owner", owner)
        object.__setattr__(self, "scope", scope)
        object.__setattr__(self, "eligible", eligible)
        object.__setattr__(self, "amounts", MappingProxyType(amounts))

    def digest(self):
        return fingerprint({
            "owner": self.owner, "scope": self.scope, "eligible": sorted(self.eligible),
            "amounts": {code: str(amount) for code, amount in self.amounts.items()},
        })


def rate_fit(values):
    if not values:
        return None, set()
    center = median(values.values())
    hits = {code for code, value in values.items() if 100 * abs(value - center) <= center}
    return center, hits


def fit_receipt(parameter, hits, codes):
    return {
        "parameter": str(parameter) if parameter is not None else None,
        "support": len(hits), "denominator": len(codes), "exceptions": sorted(codes - hits),
    }


def comparison_floor(schedule, codes):
    return (4 * len(codes) >= len(schedule.eligible)
            and len({schedule.amounts[code] for code in codes}) >= 2)


def measure(source, target, *, bilateral=False):
    comparable = source.scope == target.scope == CASE_SCOPE
    codes = source.amounts.keys() & target.amounts.keys() if comparable else set()
    differences = {code: target.amounts[code] - source.amounts[code] for code in codes}
    ratio, ratio_hits = rate_fit({code: target.amounts[code] / source.amounts[code] for code in codes})
    gap = median(differences.values()) if differences else None
    fits = {
        "equality": fit_receipt(
            None, {code for code, value in differences.items() if abs(value) <= DOLLAR_TOLERANCE}, codes),
        "multiplicative": fit_receipt(ratio, ratio_hits, codes),
        "additive": fit_receipt(
            gap, {code for code, value in differences.items() if abs(value - gap) <= DOLLAR_TOLERANCE}, codes),
    }
    floors = (len(codes) >= 10 and comparison_floor(source, codes)
              and (not bilateral or comparison_floor(target, codes)))
    dominant = [family for family in FAMILIES if floors and 10 * fits[family]["support"] >= 9 * len(codes)]
    classification = "insufficient"
    if floors:
        if "equality" in dominant:
            classification = "equal"
        elif len(dominant) > 1:
            classification = "coqualifying"
        elif dominant:
            classification = dominant[0]
        elif any(5 * fit["support"] >= 3 * len(codes) for fit in fits.values()):
            classification = "partial"
        else:
            classification = "none"
    return {
        "rule": RULE, "source": source.digest(), "target": target.digest(), "bilateral": bilateral,
        "codes": sorted(codes), "source_eligible": len(source.eligible), "target_eligible": len(target.eligible),
        "class": classification, "full_domain_exact": bool(
            floors and source.eligible == target.eligible == codes and not any(differences.values())),
        "dominant_families": dominant, "families": fits,
    }


def check_relation(source, target, recorded, *, bilateral=False):
    receipt = measure(source, target, bilateral=bilateral)
    if canonical_bytes(receipt) != canonical_bytes(recorded):
        raise ValueError("Relation receipt differs from recomputation")
    return receipt


def same_schedule_claim(receipt):
    """Extract the claim facts from a recomputed or E6-verified receipt."""
    if receipt["class"] != "equal":
        return None
    fit = receipt["families"]["equality"]
    return {"full_domain_exact": receipt["full_domain_exact"], "tolerance_dollars": DOLLAR_TOLERANCE,
            "support": fit["support"], "shared": fit["denominator"],
            "source_eligible": receipt["source_eligible"], "target_eligible": receipt["target_eligible"]}


def same_schedule(source, target):
    return same_schedule_claim(measure(source, target))


def fixed_difference_claim(source, receipt, *, approved_gap):
    """Qualify a previously approved number against a verified comparison."""
    if receipt["class"] not in {"additive", "partial"} or approved_gap is None:
        return None
    fit = receipt["families"]["additive"]
    gap = exact_number(fit["parameter"])
    if (gap == 0 or exact_number(approved_gap) != gap or fit["support"] < 10
            or 5 * fit["support"] < 3 * fit["denominator"]):
        return None
    hits = set(receipt["codes"]) - set(fit["exceptions"])
    if len({source.amounts[code] for code in hits}) < 2:
        return None
    return fit


def fixed_difference(source, target, *, approved_gap):
    return fixed_difference_claim(source, measure(source, target), approved_gap=approved_gap)


def table_fit(schedule, weights):
    weighted = {code: amount / weights[code] for code, amount in schedule.amounts.items() if weights.get(code, 0) > 0}
    base, hits = rate_fit(weighted)
    return base, hits, sorted(weighted)


def qualified_table(schedule, version, basis, attempt):
    base, hits, weighted = attempt
    if len(hits) < 10 or 10 * len(hits) < 9 * len(schedule.eligible):
        return None
    return {
        "version": version, "version_basis": basis, "base": str(base), "hits": sorted(hits),
        "codes": weighted, "eligible": len(schedule.eligible), "support": len(hits),
        "denominator": len(schedule.eligible), "exceptions": sorted(schedule.eligible - hits),
    }


def common_base(hospital, payer, hospital_weights, payer_weights):
    codes = {
        code for code in hospital.amounts.keys() & payer.amounts.keys()
        if hospital_weights.get(code, 0) > 0 and payer_weights.get(code, 0) > 0
    }
    if len(codes) < 10 or 4 * len(codes) < len(hospital.eligible):
        return None
    h_values = {code: hospital.amounts[code] / hospital_weights[code] for code in codes}
    p_values = {code: payer.amounts[code] / payer_weights[code] for code in codes}
    hospital_base, h_hits = rate_fit(h_values)
    payer_base, p_hits = rate_fit(p_values)
    ratio, ratio_hits = rate_fit({code: p_values[code] / h_values[code] for code in codes})
    joint_hits = h_hits & p_hits & ratio_hits
    category = "indeterminate"
    if 10 * len(joint_hits) >= 9 * len(codes):
        directionless = max(ratio, 1 / ratio)
        if below_exp(directionless, Fraction(1, 1000)):
            category = "equal_base"
        elif not below_exp(directionless, Fraction(1, 100)):
            category = "scaled_base"
    return {
        "class": category, "codes": sorted(codes), "hits": sorted(joint_hits),
        "support": len(joint_hits), "denominator": len(codes), "exceptions": sorted(codes - joint_hits),
        "hospital_base": str(hospital_base), "payer_base": str(payer_base), "ratio": str(ratio),
        "hospital_hits": sorted(h_hits), "payer_hits": sorted(p_hits), "ratio_hits": sorted(ratio_hits),
    }


def below_exp(value, exponent):
    """Compare a rational ratio to exp(exponent) using rational bounds.

    Each partial sum is low. Bound the remaining Taylor terms by the geometric
    series whose ratio is the largest remaining successive term ratio.
    """
    partial = term = Fraction(1)
    for order in count(1):
        term *= exponent / order
        upper = partial + term / (1 - exponent / (order + 1))
        partial += term
        if value <= partial:
            return True
        if value >= upper:
            return False


def cms_relation(hospital, payer, tables, payer_version):
    weights = {
        version: {code: exact_number(weight) for code, weight in table.items()}
        for version, table in tables.items()
    }
    typed_version = ms_drg_version(payer_version)
    attempts = {version: table_fit(hospital, table) for version, table in weights.items()} if (
        hospital.scope == CASE_SCOPE) else {}
    hospital_fit, payer_fit, payer_attempt = None, None, None
    if attempts:
        winner = max(sorted(attempts), key=lambda version: len(attempts[version][1]))
        if all(2 * len(attempt[1]) < len(hospital.eligible)
               for version, attempt in attempts.items() if version != winner):
            hospital_fit = qualified_table(hospital, winner, "inferred", attempts[winner])
    if payer.scope == CASE_SCOPE and typed_version in weights:
        payer_attempt = table_fit(payer, weights[typed_version])
        payer_fit = qualified_table(payer, typed_version, "stated", payer_attempt)
    return {
        "rule": RULE, "hospital": hospital.digest(), "payer": payer.digest(),
        "tables": fingerprint({version: {code: str(weight) for code, weight in table.items()}
                               for version, table in weights.items()}),
        "payer_version": typed_version, "hospital_fit": hospital_fit, "payer_fit": payer_fit,
        "hospital_table_support": {version: len(attempt[1]) for version, attempt in sorted(attempts.items())},
        "hospital_eligible": len(hospital.eligible),
        "payer_table_support": len(payer_attempt[1]) if payer_attempt is not None else None,
        "payer_eligible": len(payer.eligible),
        "joint_base": (
            common_base(hospital, payer, weights[hospital_fit["version"]], weights[typed_version])
            if hospital_fit and payer_fit else None
        ),
    }


def check_cms_relation(hospital, payer, tables, payer_version, recorded):
    receipt = cms_relation(hospital, payer, tables, payer_version)
    if canonical_bytes(receipt) != canonical_bytes(recorded):
        raise ValueError("CMS relation receipt differs from recomputation")
    return receipt


def measured_pair_verdict(receipt):
    if receipt["bilateral"] is not True:
        raise ValueError("A schedule pair needs a bilateral comparison")
    if receipt["class"] == "insufficient":
        return "unevaluable"
    return "agree" if receipt["class"] == "equal" else "different"


def pair_verdict(left, right):
    return measured_pair_verdict(measure(left, right, bilateral=True))


def schedule_partition(labels, verdicts):
    """Return the grouping if every direct pair gives a consistent verdict."""
    labels = list(labels)
    remaining = set(labels)
    expected = {frozenset(pair) for pair in combinations(remaining, 2)}
    if (not remaining or len(labels) != len(remaining) or verdicts.keys() != expected
            or any(value not in {"agree", "different"} for value in verdicts.values())):
        return None
    groups = []
    while remaining:
        pivot = min(remaining)
        group = {pivot} | {other for other in remaining - {pivot}
                           if verdicts[frozenset((pivot, other))] == "agree"}
        if any(verdicts[frozenset(pair)] != "agree" for pair in combinations(group, 2)):
            return None
        if any(verdicts[frozenset((member, outsider))] != "different"
               for member in group for outsider in remaining - group):
            return None
        groups.append(sorted(group))
        remaining -= group
    return groups
