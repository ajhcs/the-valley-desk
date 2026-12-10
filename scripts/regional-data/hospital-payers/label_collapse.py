"""Compare pairs of prequalified MS-DRG per-case schedules without exposing prices."""

from collections import Counter
from fractions import Fraction
from statistics import median

from schedule_relationships import weight_support


def compare_case_schedules(left, right):
    """Return exact-collapse and scaled-difference evidence for one schedule pair.

    Inputs map codes to sets of Decimal amounts. An empty set is an unresolved
    posting. Callers must scope each schedule to one literal label or file group
    and supply only eligible case postings.
    """
    shared = left.keys() & right.keys()
    accounting = Counter(left_only=len(left) - len(shared), right_only=len(right) - len(shared))
    ratios = {}
    for code in shared:
        if not left[code] or not right[code]:
            accounting["missing_amount"] += 1
        elif len(left[code]) != 1 or len(right[code]) != 1:
            accounting["multiple_posted_amounts"] += 1
        else:
            first, = left[code]
            second, = right[code]
            if not all(amount.is_finite() and amount > 0 for amount in (first, second)):
                accounting["invalid_amount"] += 1
            else:
                ratios[code] = Fraction(second) / Fraction(first)
    count = len(ratios)
    accounting["evaluable"] = count
    if sum(accounting.values()) != len(left.keys() | right.keys()):
        raise ValueError("Schedule collapse accounting did not close")
    exact = sum(value == 1 for value in ratios.values())
    testable = count >= 10
    share, support = weight_support(ratios)
    return {
        "code_accounting": dict(accounting),
        "testable": testable,
        "exact_codes": exact,
        "ratio_support_codes": len(support),
        "equal_schedule": testable and 20 * exact >= 19 * count,
        "scaled_schedule": share >= Fraction(4, 5)
        and int(median(ratios.values()) * 1000 + Fraction(1, 2)) != 1000,
    }
