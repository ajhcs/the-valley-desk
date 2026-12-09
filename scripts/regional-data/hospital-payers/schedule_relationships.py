"""Account for code relationships without retaining either source's prices."""

from collections import Counter
from decimal import Decimal, ROUND_HALF_UP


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
