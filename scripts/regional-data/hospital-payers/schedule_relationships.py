"""Account for code relationships without retaining either source's prices."""

import re
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction
from statistics import median

EXACT_RATIO_BASIS = "exact_source_precision"
POSTED_CASE_RATIO_BASIS = "posted_case_three_decimals"
SIMPLE_KINDS = {"exact", "fixed_offset", "fixed_ratio"}


def ms_drg_version(value):
    """Normalize a CMS major-version spelling while preserving other source labels."""
    if value is None:
        return None
    text = str(value).strip()
    version = re.fullmatch(r"([1-9][0-9]*)(?:\.0+)?", text)
    return version[1] if version else text or None


def weight_support(values):
    if len(values) < 10:
        return Fraction(0), set()
    center = median(values.values())
    support = {code for code, value in values.items() if abs(value - center) * 100 <= center}
    return Fraction(len(support), len(values)), support


def weight_scores(amounts, tables):
    scores = {}
    for version, weights in tables.items():
        quotients = {code: amount / Fraction(weights[code]) for code, amount in amounts.items()
                     if weights.get(code, 0) > 0}
        share, support = weight_support(quotients)
        scores[version] = share, support, quotients
    return scores


def best_weight_version(scores):
    top = max(score[0] for score in scores.values())
    winners = [version for version, (share, _, _) in scores.items() if share == top]
    return winners[0] if len(winners) == 1 else None


def clear_runner_up(scores, version):
    return len(scores) > 1 and all(share < Fraction(1, 2) for key, (share, _, _) in scores.items()
                                  if key != version)


def describe_weight_table(hospital, payer, payer_version, weight_tables):
    """Test weight-adjusted case amounts without returning either fitted base rate."""
    amounts = {side: {} for side in ("hospital", "payer")}
    for code in hospital.keys() & payer.keys():
        left, right = hospital[code], payer[code]
        if not code.startswith("MS-DRG:") or len(left) != 1 or len(right) != 1:
            continue
        h, = left
        p, = right
        if h.is_finite() and p.is_finite() and h > 0 and p > 0:
            amounts["hospital"][code], amounts["payer"][code] = Fraction(h), Fraction(p)
    codes = len(amounts["hospital"])
    if codes < 10 or not weight_tables:
        return None

    stated = ms_drg_version(payer_version)
    inferred = stated not in weight_tables
    payer_tables = weight_tables if inferred else {stated: weight_tables[stated]}
    p_scores = weight_scores(amounts["payer"], payer_tables)
    h_scores = weight_scores(amounts["hospital"], weight_tables)
    p_version = best_weight_version(p_scores) if inferred else stated
    h_version = best_weight_version(h_scores)
    if p_version is None or h_version is None:
        return None
    if inferred and not (clear_runner_up(p_scores, p_version) and clear_runner_up(h_scores, h_version)):
        return None
    p_share, p_support, p_quotients = p_scores[p_version]
    h_share, h_support, h_quotients = h_scores[h_version]
    if min(p_share, h_share) < Fraction(4, 5):
        return None
    ratios = {code: p_quotients[code] / h_quotients[code] for code in p_quotients.keys() & h_quotients.keys()}
    r_share, r_support = weight_support(ratios)
    if r_share < Fraction(4, 5):
        return None
    thousandths = int(median(ratios.values()) * 1000 + Fraction(1, 2))
    whole, fraction = divmod(thousandths, 1000)
    return {
        "payer_version": p_version, "hospital_version": h_version, "payer_version_inferred": inferred,
        "base_ratio": f"{whole}.{fraction:03d}", "eligible_case_codes": codes,
        "base_relationship": "equal_base" if thousandths == 1000 else "scaled_base",
        "joint_supporting_codes": len(p_support & h_support & r_support),
        "shares": {name: {"supporting_codes": len(support), "evaluable_codes": len(values),
                          "missing_weight_codes": codes - len(values)}
                   for name, support, values in (("payer", p_support, p_quotients),
                                                 ("hospital", h_support, h_quotients),
                                                 ("base_ratio", r_support, ratios))},
    }


def describe(hospital, payer, hospital_methods, payer_methods, *, offset=None, flat=None):
    shared = hospital.keys() & payer.keys()
    groups = {kind: [] for kind in ("exact", "fixed_offset", "flat_rate", "unexplained")}
    tight = 0
    exceptions = Counter()
    for code in sorted(shared, key=lambda value: (value.split(":")[0], value.split(":")[1].zfill(9))):
        left, right = hospital[code], payer[code]
        h_methods, p_methods = hospital_methods[code], payer_methods[code]
        if ("per diem" in h_methods) != ("per diem" in p_methods):
            kind, reason = "unexplained", "different_payment_units"
        elif len(left) != 1 or len(right) != 1:
            kind, reason = "unexplained", "multiple_posted_amounts"
        else:
            amount, = right
            gap = amount - next(iter(left))
            if gap == 0:
                kind, reason = "exact", ""
            elif offset is not None and gap.quantize(Decimal("1"), rounding=ROUND_HALF_UP) == offset:
                kind, reason = "fixed_offset", ""
                tight += abs(gap - offset) <= Decimal(".10")
            elif flat is not None and amount == flat:
                kind, reason = "flat_rate", ""
            else:
                kind, reason = "unexplained", "other_difference"
        entry = {"code": code}
        if reason:
            entry["reason"] = reason
            exceptions[reason] += 1
        groups[kind].append(entry)
    if sum(map(len, groups.values())) != len(shared) or sum(exceptions.values()) != len(groups["unexplained"]):
        raise ValueError("Schedule relationship counts do not reconcile")
    return {
        "hospital_codes": len(hospital), "payer_codes": len(payer), "shared_codes": len(shared),
        "hospital_only_codes": len(hospital.keys() - payer.keys()),
        "payer_only_codes": len(payer.keys() - hospital.keys()),
        "relationships": [{"kind": kind, "count": len(rows), "codes": rows} for kind, rows in groups.items()],
        "exceptions": dict(exceptions),
        "offset_dollars": int(offset) if offset is not None else None,
        "offset_within_ten_cents": tight,
    }


def identifier_format(ein, npi):
    invalid, missing = [], []
    for name, value, width in (("ein", ein, 9), ("npi", npi, 10)):
        if not value:
            missing.append(name)
        elif not re.fullmatch(rf"[0-9]{{{width}}}", str(value)):
            invalid.append(name)
        elif name == "npi":
            digits = (int(digit) for digit in reversed("80840" + str(value)))
            total = sum(sum(map(int, str(digit * (2 if i % 2 else 1)))) for i, digit in enumerate(digits))
            if total % 10:
                invalid.append(name)
    return {"invalid": invalid, "missing": missing}


def iso_day(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return None


def date_order(terms):
    dates = {name: iso_day(terms.get(name)) for name in ("start", "end")}
    missing = [name for name in dates if not terms.get(name)]
    return {"missing": missing,
            "invalid": [name for name, value in dates.items() if value is None and name not in missing],
            "reversed": all(dates.values()) and dates["start"] > dates["end"]}


def one_amount_per_code(schedule):
    return {"conflicting_codes": sum(len(amounts) > 1 for amounts in schedule.values()),
            "missing_amount_codes": sum(not amounts for amounts in schedule.values())}


def term_scope(scope, diagnostics):
    if not scope.get("contract_evidence"):
        return "unknown_contract_scope"
    if diagnostics["identifier_format"]["invalid"] or diagnostics["identifier_format"]["missing"]:
        return "unknown_billing_identity"
    sides = [scope.get(name, {}) for name in ("hospital", "payer")]
    if any(not side.get("version") or not side.get("version_source") for side in sides):
        return "unknown_code_version"
    if any(side.get("version_conflict") for side in sides) or sides[0]["version"] != sides[1]["version"]:
        return "incompatible_code_version"
    when = iso_day(scope.get("reference_day"))
    if when is None:
        return "unknown_reference_day"
    terms = [side.get("terms") or {} for side in sides]
    if any(not term.get("source") for term in terms) or any(
        any(issues.values()) for issues in diagnostics["date_order"].values()
    ):
        return "unknown_effective_terms"
    if any(not iso_day(term["start"]) <= when <= iso_day(term["end"]) for term in terms):
        return "outside_effective_terms"
    return ""


def documented_unit(side, code):
    terms = side.get("terms") or {}
    evidence = (side.get("units_by_code") or {}).get(code) or terms
    unit = evidence.get("unit")
    return " ".join(unit.casefold().split()) if isinstance(unit, str) and evidence.get("source") else ""


def transform_values(hospital, payer):
    left, right = Fraction(hospital), Fraction(payer)
    delta = right - left
    rounded = int(abs(delta) + Fraction(1, 2))
    return {
        "exact": right == left,
        "fixed_offset": -rounded if delta < 0 else rounded,
        "fixed_ratio": right / left if left > 0 and right > 0 else None,
        "flat_payer": payer,
    }


def validate_prediction(prediction, *, posted_case=False):
    kind = prediction["kind"]
    ratio_basis = prediction.get("ratio_basis")
    text = prediction.get("parameter")
    if kind == "fixed_ratio" and ratio_basis == POSTED_CASE_RATIO_BASIS:
        if not posted_case or not isinstance(text, str) or not re.fullmatch(r"[0-9]+\.[0-9]{3}", text):
            raise ValueError("A posted-case ratio prediction requires an exact three-decimal parameter")
        thousandths = int(text.replace(".", ""))
        if thousandths == 1000:
            raise ValueError("The unit ratio does not qualify as a fixed-ratio prediction")
        return "rounded_ratio", thousandths
    if ratio_basis is not None and (kind != "fixed_ratio" or ratio_basis != EXACT_RATIO_BASIS):
        raise ValueError("Unknown prospective ratio basis")
    if kind == "exact":
        return kind, True
    converters = {"fixed_offset": int, "fixed_ratio": Fraction, "flat_payer": Decimal}
    if kind not in converters:
        raise ValueError("Unknown prospective prediction")
    if not isinstance(text, str) or (kind == "fixed_offset" and not re.fullmatch(r"-?[0-9]+", text)):
        raise ValueError("A prospective prediction parameter must use exact text")
    parameter = converters[kind](text)
    if ((kind == "fixed_offset" and parameter == 0)
            or (kind == "fixed_ratio" and (parameter <= 0 or parameter == 1))
            or (kind == "flat_payer" and not parameter.is_finite())):
        raise ValueError("Invalid prospective prediction parameter")
    return kind, parameter


def assess_prospective(hospital, payer, scope, *, prediction=None):
    """Apply the frozen rules to one explicitly qualified pair of schedules."""
    sides = {name: scope.get(name, {}) for name in ("hospital", "payer")}
    diagnostics = {
        "identifier_format": identifier_format(sides["payer"].get("ein"), sides["payer"].get("npi")),
        "date_order": {name: date_order(side.get("terms") or {}) for name, side in sides.items()},
        "one_amount_per_code": {name: one_amount_per_code(values)
                                for name, values in (("hospital", hospital), ("payer", payer))},
    }
    outside_scope = term_scope(scope, diagnostics)
    return _assess_schedules(hospital, payer, sides=sides, outside_scope=outside_scope,
                             diagnostics=diagnostics, prediction=prediction)


def assess_posted_case(hospital, payer, *, prediction=None, payer_version=None, weight_tables=None,
                       compare_nominal=True):
    """Compare case-scoped code-to-Decimal-set maps supplied by the caller.

    Keep all eligible hospital codes in the map, including those without an amount.
    This descriptive comparison assumes compatible posted case units.
    The private result can include fitted parameters and repeated payer amounts.
    """
    diagnostics = {"one_amount_per_code": {"hospital": one_amount_per_code(hospital),
                                          "payer": one_amount_per_code(payer)}}
    return _assess_schedules(hospital, payer, sides=None, outside_scope="",
                             diagnostics=diagnostics, prediction=prediction, payer_version=payer_version,
                             weight_tables=weight_tables, compare_nominal=compare_nominal)


def _assess_schedules(hospital, payer, *, sides, outside_scope, diagnostics, prediction, payer_version=None,
                      weight_tables=None, compare_nominal=True):
    posted_case = sides is None
    shared = hospital.keys() & payer.keys()
    dispositions = Counter()
    evidence = defaultdict(set)
    hospital_amounts = defaultdict(set)
    assessed = {}
    for code in sorted(shared):
        left, right = hospital[code], payer[code]
        unit_h, unit_p = ("case", "case") if posted_case else (documented_unit(sides[name], code) for name in sides)
        if outside_scope:
            dispositions[outside_scope] += 1
        elif not unit_h or not unit_p:
            dispositions["unknown_payment_unit"] += 1
        elif unit_h != unit_p:
            dispositions["different_payment_unit"] += 1
        elif not left or not right:
            dispositions["missing_amount"] += 1
        elif len(left) != 1 or len(right) != 1:
            dispositions["multivalue"] += 1
        else:
            h, = left
            p, = right
            if not h.is_finite() or not p.is_finite():
                dispositions["invalid_amount"] += 1
                continue
            observed = transform_values(h, p)
            if posted_case:
                precise_ratio = observed["fixed_ratio"]
                observed["rounded_ratio"] = (None if precise_ratio is None
                                             else int(precise_ratio * 1000 + Fraction(1, 2)))
            assessed[code] = observed
            dispositions["evaluable"] += 1
            if not compare_nominal:
                continue
            for kind, parameter in observed.items():
                if (parameter is None or (kind == "fixed_ratio" and parameter == 1)
                        or (kind == "rounded_ratio" and parameter == 1000)):
                    continue
                if kind in {"exact", "fixed_offset"} and not parameter:
                    continue
                key = kind, parameter
                evidence[key].add(code)
                hospital_amounts[key].add(h)

    if sum(dispositions.values()) != len(shared):
        raise ValueError("Prospective schedule code counts do not reconcile")
    evaluable = dispositions["evaluable"]
    sufficient = evaluable >= 10 and 4 * evaluable >= len(hospital)
    both_units = sum(dispositions[name] for name in (
        "different_payment_unit", "missing_amount", "multivalue", "invalid_amount", "evaluable",
    ))
    unit_count = dispositions["different_payment_unit"]
    unit_qualifies = unit_count >= 10 and 4 * unit_count >= len(hospital) and 5 * unit_count >= 4 * both_units
    dominant, paired_flat = [], []
    exact_ratio_diagnostic = {"strongest_supporting_codes": 0, "qualifying_candidates": []}
    for (kind, parameter), codes in sorted(evidence.items()):
        count = len(codes)
        if posted_case and kind == "fixed_ratio":
            exact_ratio_diagnostic["strongest_supporting_codes"] = max(
                count, exact_ratio_diagnostic["strongest_supporting_codes"],
            )
        if not sufficient or count < 10 or (kind != "exact" and len(hospital_amounts[kind, parameter]) < 2):
            continue
        candidate = {"kind": kind, "supporting_codes": count}
        if kind != "exact":
            candidate["parameter"] = str(parameter)
        if kind == "fixed_ratio":
            candidate["ratio_basis"] = EXACT_RATIO_BASIS
        elif kind == "rounded_ratio":
            whole, fraction = divmod(parameter, 1000)
            candidate.update(kind="fixed_ratio", ratio_basis=POSTED_CASE_RATIO_BASIS,
                             parameter=f"{whole}.{fraction:03d}")
        if kind == "flat_payer":
            paired_flat.append({"parameter": str(parameter), "supporting_codes": count})
        if 5 * count >= 4 * evaluable:
            if posted_case and kind == "fixed_ratio":
                exact_ratio_diagnostic["qualifying_candidates"].append(candidate)
            else:
                dominant.append(candidate)

    exact = next((candidate for candidate in dominant if candidate["kind"] == "exact"), None)
    weight = None
    if posted_case and weight_tables and not SIMPLE_KINDS.intersection(candidate["kind"] for candidate in dominant):
        weight = describe_weight_table(hospital, payer, payer_version, weight_tables)
    if weight:
        selected = {"kind": "weight_table", "supporting_codes": weight["joint_supporting_codes"]}
        dominant.append(selected)
    else:
        selected = exact or (dominant[0] if len(dominant) == 1 else None)
    if selected:
        relationship = selected["kind"]
    elif len(dominant) > 1:
        relationship = "ambiguous"
    elif unit_qualifies:
        relationship = "different_payment_unit"
    elif sufficient:
        relationship = "unexplained"
    else:
        relationship = "insufficient"

    payer_levels = Counter(amount for amounts in payer.values() if len(amounts) == 1
                           for amount in amounts if amount.is_finite())
    supporting = selected["supporting_codes"] if selected else 0
    unexplained = evaluable - supporting if selected or relationship == "unexplained" else None
    relation = {
        "relationship": relationship,
        "shared_dispositions": dict(sorted(dispositions.items())),
        "hospital_codes": len(hospital), "payer_codes": len(payer), "shared_codes": len(shared),
        "hospital_only_codes": len(hospital) - len(shared), "payer_only_codes": len(payer) - len(shared),
        "units_known": both_units, "different_unit_codes": unit_count,
        "paired_amount_agreement": {"supporting_codes": supporting, "evaluable_codes": evaluable},
        "dominant_candidates": dominant, "paired_flat_patterns": paired_flat, "unexplained_codes": unexplained,
        "payer_level_repeats": {"eligible_codes": len(payer), "levels": [
            {"parameter": str(level), "supporting_codes": count, "qualifies": count >= 10}
            for level, count in sorted(payer_levels.items()) if count >= 2
        ]},
        "diagnostics": diagnostics,
    }
    if selected and "parameter" in selected:
        relation["parameter"] = selected["parameter"]
    if selected and "ratio_basis" in selected:
        relation["ratio_basis"] = selected["ratio_basis"]
    if weight:
        relation["weight_table"] = weight
    if posted_case:
        relation["basis"] = "posted_case_assumption"
        relation["exact_rational_ratio"] = exact_ratio_diagnostic
    if relationship == "insufficient":
        relation["reason"] = outside_scope or "insufficient_evaluable_coverage"
    if prediction is not None:
        kind, value = validate_prediction(prediction, posted_case=posted_case)
        count = sum(observed[kind] == value for observed in assessed.values())
        relation["prediction"] = prediction | {
            "supporting_codes": count,
            "non_supporting_codes": evaluable - count,
            "evaluable_codes": evaluable,
        }
    return relation
