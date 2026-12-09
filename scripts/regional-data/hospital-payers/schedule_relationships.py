"""Account for code relationships without retaining either source's prices."""

import re
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction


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


def validate_prediction(prediction):
    kind = prediction["kind"]
    if kind == "exact":
        return kind, True
    converters = {"fixed_offset": int, "fixed_ratio": Fraction, "flat_payer": Decimal}
    if kind not in converters:
        raise ValueError("Unknown prospective prediction")
    text = prediction.get("parameter")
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
    shared = hospital.keys() & payer.keys()
    dispositions = Counter()
    evidence = defaultdict(set)
    hospital_amounts = defaultdict(set)
    assessed = {}
    for code in sorted(shared):
        left, right = hospital[code], payer[code]
        unit_h, unit_p = (documented_unit(sides[name], code) for name in sides)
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
            assessed[code] = transform_values(h, p)
            dispositions["evaluable"] += 1
            for kind, parameter in assessed[code].items():
                if kind == "fixed_ratio" and parameter == 1:
                    continue
                if (kind != "flat_payer" and not parameter):
                    continue
                key = kind, parameter
                evidence[key].add(code)
                hospital_amounts[key].add(h)

    if sum(dispositions.values()) != len(shared):
        raise ValueError("Prospective schedule code counts do not reconcile")
    evaluable = dispositions["evaluable"]
    sufficient = evaluable >= 10 and 4 * evaluable >= len(hospital)
    both_units = sum(dispositions[name] for name in ("different_payment_unit", "missing_amount", "multivalue", "evaluable"))
    unit_count = dispositions["different_payment_unit"]
    unit_qualifies = unit_count >= 10 and 4 * unit_count >= len(hospital) and 5 * unit_count >= 4 * both_units
    dominant, paired_flat = [], []
    for (kind, parameter), codes in sorted(evidence.items()):
        count = len(codes)
        if not sufficient or count < 10 or (kind != "exact" and len(hospital_amounts[kind, parameter]) < 2):
            continue
        candidate = {"kind": kind, "supporting_codes": count}
        if kind != "exact":
            candidate["parameter"] = str(parameter)
        if kind == "flat_payer":
            paired_flat.append({"parameter": str(parameter), "supporting_codes": count})
        if 5 * count >= 4 * evaluable:
            dominant.append(candidate)

    exact = next((candidate for candidate in dominant if candidate["kind"] == "exact"), None)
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

    payer_levels = Counter(next(iter(amounts)) for amounts in payer.values() if len(amounts) == 1)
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
    if relationship == "insufficient":
        relation["reason"] = outside_scope or "insufficient_evaluable_coverage"
    if prediction is not None:
        kind, value = validate_prediction(prediction)
        count = sum(observed[kind] == value for observed in assessed.values())
        relation["prediction"] = prediction | {"supporting_codes": count, "evaluable_codes": evaluable}
        if relationship != "ambiguous":
            relation["unexplained_codes"] = evaluable - count
    return relation
