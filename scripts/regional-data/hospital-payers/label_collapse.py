"""Compare pairs of prequalified MS-DRG per-case schedules without exposing prices."""

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from itertools import combinations, product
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


@dataclass(frozen=True)
class ConfirmedFileSet:
    """Exact file locators co-listed by the issuer and confirmed by membership."""

    files: tuple[str, ...]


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


def _compare_file_pair(hospital, label_a, label_b, file_a, file_b, groups_a, groups_b):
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


def _qualified_set(files, payer_files):
    selected = {}
    for file_a, file_b in combinations(files, 2):
        ids, reason = _aligned_group_pair(payer_files[file_a], payer_files[file_b])
        if reason:
            return None, "set_schedule_unverified"
        for file, group in zip((file_a, file_b), ids):
            if file in selected and group not in selected[file]:
                return None, "set_schedule_unverified"
            selected[file] = {group: payer_files[file][group]}
    members = [next(iter(selected[file].values())) for file in files]
    if not frozenset.intersection(*(member.billing_pairs for member in members)):
        return None, "set_schedule_unverified"
    checks = [compare_case_schedules(a.schedule, b.schedule) for a, b in combinations(members, 2)]
    if any(check["testable"] and not check["equal_schedule"] for check in checks):
        return None, "set_with_differing_schedules"
    if any(not check["testable"] for check in checks):
        return None, "set_schedule_unverified"
    return selected, None


def _aligned_pair(hospital, mapped, payer_files, qualified_sets, pair):
    label_a, label_b = pair
    files_a, files_b = (mapped.get(label) for label in pair)
    if not files_a or not files_b:
        return {"class": "not_testable", "reason": "unmapped_label"}
    if files_a == files_b:
        return {"class": "not_testable", "reason": "same_file" if len(files_a) == 1 else "same_file_set",
                "files": (files_a[0], files_b[0]) if len(files_a) == 1 else (files_a, files_b)}
    if set(files_a) & set(files_b):
        return {"class": "not_testable", "reason": "overlapping_file_sets", "files": (files_a, files_b)}
    observed = [
        _compare_file_pair(hospital, label_a, label_b, file_a, file_b,
                           qualified_sets.get(label_a, payer_files)[file_a],
                           qualified_sets.get(label_b, payer_files)[file_b])
        for file_a, file_b in product(files_a, files_b)
    ]
    if len(observed) == 1:
        return observed[0]
    classes = {row["class"] for row in observed}
    if classes == {"not_testable"}:
        result = {"class": "not_testable", "reason": "set_cross_comparison_unverified"}
    elif len(classes) != 1:
        result = {"class": "not_testable", "reason": "set_cross_comparison_disagreement"}
    else:
        result = {"class": classes.pop()}
    return result | {"files": (files_a, files_b), "aligned_file_pairs": observed}


def _rollup(classes):
    tested = sum(classes.values()) - classes["not_testable"]
    collapse = classes["hospital_equal_payer_scaled"]
    if tested == 0:
        return "not_classifiable", "no_testable_aligned_pair"
    reverse = classes["hospital_scaled_payer_equal"]
    if collapse:
        if reverse:
            return "mixed", None
        if classes["agree_scaled"] or classes["scaled_ratio_disagreement"]:
            return "partial_collapse", None
        if collapse >= 2:
            return "full_collapse", None
        return "not_classifiable", "single_collapse_pair"
    if reverse:
        return "reverse", None
    if classes["scaled_ratio_disagreement"]:
        return "not_classifiable", "scaled_ratio_disagreement"
    return "consistent", None


def classify_label_collapse(hospital, reviewed_files, payer_files, *, record_pair=None):
    """Summarize one hospital revision and payer using explicit, independently supplied mappings.

    Hospital keys are literal label pairs, with values as per-case schedules.
    Reviewed files maps each hospital key to exact payer file locators or a ConfirmedFileSet.
    Payer files maps each locator to file-local IDs and PayerGroup instances.
    Callers qualify sources, groups and case observations before passing inputs.
    A private callback may retain source-scoped pair records without parameters.
    """
    mapped, mapping_counts, qualified_sets = {}, Counter(), {}
    for label in hospital:
        assignment = reviewed_files.get(label, ())
        confirmed_set = isinstance(assignment, ConfirmedFileSet)
        files = tuple(sorted(set(assignment.files if confirmed_set else assignment)))
        if not files:
            mapping_counts["no_reviewed_mapping"] += 1
        elif len(files) > 1 and not confirmed_set:
            mapping_counts["ambiguous_file_mapping"] += 1
        elif any(file not in payer_files for file in files):
            mapping_counts["mapped_file_not_in_scope"] += 1
        else:
            if len(files) > 1:
                selected, reason = _qualified_set(files, payer_files)
                if reason:
                    mapping_counts[reason] += 1
                    continue
                qualified_sets[label] = selected
            mapped[label] = files
            mapping_counts["mapped"] += 1

    classes, set_aside = Counter(), Counter()
    for pair in combinations(sorted(hospital), 2):
        evidence = _aligned_pair(hospital, mapped, payer_files, qualified_sets, pair)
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
