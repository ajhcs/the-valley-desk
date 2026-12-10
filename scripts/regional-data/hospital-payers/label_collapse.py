"""Compare pairs of prequalified MS-DRG per-case schedules without exposing prices."""

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from itertools import combinations
from statistics import median

from schedule_relationships import weight_support


def compare_case_schedules(left, right):
    """Return exact-collapse and scaled-difference evidence for one schedule pair.

    Inputs map codes to sets of Decimal amounts. An empty set is an unresolved
    posting. Callers must scope each schedule to one literal label or file group
    and supply only eligible case postings.
    """
    evidence, _ = _compare(left, right)
    return evidence


def _compare(left, right):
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
    scaled = int(median(ratios.values()) * 1000 + Fraction(1, 2)) if share >= Fraction(4, 5) else None
    if scaled == 1000:
        scaled = None
    return {
        "code_accounting": dict(accounting),
        "testable": testable,
        "exact_codes": exact,
        "ratio_support_codes": len(support),
        "equal_schedule": testable and 20 * exact >= 19 * count,
        "scaled_schedule": scaled is not None,
    }, scaled


@dataclass(frozen=True)
class PayerGroup:
    """One file-local group with admitted same-group billing pairs for this hospital."""

    billing_pairs: frozenset[tuple[str, str]]
    schedule: dict[str, set[Decimal]]


def _aligned_group_pair(groups_a, groups_b):
    if not groups_a or not groups_b:
        return None, "missing_provider_group"
    compatible = (
        (id_a, id_b) for id_a, group_a in groups_a.items() for id_b, group_b in groups_b.items()
        if group_a.billing_pairs & group_b.billing_pairs
    )
    first = next(compatible, None)
    if first is None:
        return None, "no_common_billing_pair"
    if next(compatible, None) is not None:
        return None, "ambiguous_provider_group_pair"
    return first, None


def _aligned_pair(hospital, files, payer_files, pair):
    label_a, label_b = pair
    file_a, file_b = (files.get(label) for label in pair)
    if file_a is None or file_b is None:
        return {"class": "not_testable", "reason": "unmapped_label"}
    if file_a == file_b:
        return {"class": "not_testable", "reason": "same_file", "files": (file_a, file_b)}

    groups_a, groups_b = payer_files[file_a], payer_files[file_b]
    selected, reason = _aligned_group_pair(groups_a, groups_b)
    evidence = {"files": (file_a, file_b)}
    if reason is not None:
        return evidence | {"class": "not_testable", "reason": reason}
    group_a, group_b = selected
    hosp, hosp_ratio = _compare(hospital[label_a], hospital[label_b])
    payer, payer_ratio = _compare(groups_a[group_a].schedule, groups_b[group_b].schedule)
    evidence.update(provider_groups=selected, hospital=hosp, payer=payer)

    if not hosp["testable"] or not payer["testable"]:
        return evidence | {"class": "not_testable", "reason": "insufficient_shared_codes"}
    for side, summary in (("hospital", hosp), ("payer", payer)):
        if not summary["equal_schedule"] and not summary["scaled_schedule"]:
            return evidence | {"class": "not_testable", "reason": f"{side}_relationship_unqualified"}

    if hosp["equal_schedule"]:
        kind = "agree_equal" if payer["equal_schedule"] else "hospital_equal_payer_scaled"
    elif payer["equal_schedule"]:
        kind = "hospital_scaled_payer_equal"
    else:
        kind = "agree_scaled" if hosp_ratio == payer_ratio else "scaled_ratio_disagreement"
    return evidence | {"class": kind}


def _rollup(classes):
    tested = sum(classes.values()) - classes["not_testable"]
    collapse = classes["hospital_equal_payer_scaled"]
    if tested == 0:
        return "not_classifiable", "no_testable_aligned_pair"
    if collapse:
        if collapse < tested:
            return "partial_collapse", None
        if collapse >= 2:
            return "full_collapse", None
        return "not_classifiable", "single_collapse_pair"
    if classes["hospital_scaled_payer_equal"]:
        return "reverse", None
    if classes["scaled_ratio_disagreement"]:
        return "not_classifiable", "scaled_ratio_disagreement"
    return "consistent", None


def classify_label_collapse(hospital, reviewed_files, payer_files, *, record_pair=None):
    """Summarize one hospital revision and payer using explicit, independently supplied mappings.

    Hospital keys are literal label pairs, with values as per-case schedules.
    Reviewed files maps each hospital key to exact payer file locators.
    Payer files maps each locator to file-local IDs and PayerGroup instances.
    Callers qualify sources, groups and case observations before passing inputs.
    A private callback may retain source-scoped pair records without parameters.
    """
    mapped, mapping_counts = {}, Counter()
    for label in hospital:
        files = set(reviewed_files.get(label, ()))
        if not files:
            mapping_counts["no_reviewed_mapping"] += 1
        elif len(files) > 1:
            mapping_counts["ambiguous_file_mapping"] += 1
        else:
            file, = files
            if file in payer_files:
                mapped[label] = file
                mapping_counts["mapped"] += 1
            else:
                mapping_counts["mapped_file_not_in_scope"] += 1

    classes, set_aside = Counter(), Counter()
    for pair in combinations(sorted(hospital), 2):
        evidence = _aligned_pair(hospital, mapped, payer_files, pair)
        classes[evidence["class"]] += 1
        if "reason" in evidence:
            set_aside[evidence["reason"]] += 1
        if record_pair is not None:
            record_pair({"labels": pair} | evidence)

    labels = len(hospital)
    pair_count = labels * (labels - 1) // 2
    if labels != sum(mapping_counts.values()) or pair_count != sum(classes.values()):
        raise ValueError("Aligned schedule accounting did not close")
    if sum(set_aside.values()) != classes["not_testable"]:
        raise ValueError("Aligned schedule exclusion reasons did not close")
    rollup, reason = _rollup(classes)
    return {
        "label_mapping": dict(mapping_counts), "pair_classes": dict(classes), "pair_set_aside": dict(set_aside),
        "rollup": rollup, **({"rollup_reason": reason} if reason else {}),
    }
