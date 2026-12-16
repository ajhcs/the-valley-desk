"""Read drug price lines from archived price-file rows.

A line is one row of a tall CSV file, one row of a wide CSV file, or one
standard_charges entry of a JSON item. Each line keeps the reported codes,
setting, billing class, drug unit and type, and every dollar amount, with the
payer and plan for negotiated amounts. Amounts stay decimal strings.
"""

from decimal import Decimal, InvalidOperation
import json
import re


def dollar(text):
    """A finite non-negative Decimal from a reported amount, else None. '$1,234.50' is accepted."""
    if text is None:
        return None
    if isinstance(text, (int, float)):
        text = repr(text)
    text = str(text).strip().replace(",", "").removeprefix("$").strip()
    if not text:
        return None
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    return value if value.is_finite() and value >= 0 else None


def _lower(columns):
    return [c.strip().lower() for c in columns]


def csv_lines(columns, values):
    """Lines from one CSV row. Wide files put payer and plan inside column names."""
    cols = _lower(columns)
    row = dict(zip(cols, values))
    codes = []
    i = 1
    while f"code|{i}" in row or f"code|{i}|type" in row:
        code, kind = row.get(f"code|{i}", ""), row.get(f"code|{i}|type", "")
        if code.strip():
            codes.append((code, kind))
        i += 1
    base = {"codes": codes, "setting": row.get("setting", "").strip().lower() or None,
            "billing_class": row.get("billing_class", "").strip().lower() or None,
            "modifiers": row.get("modifiers", "").strip() or None,
            "drug_unit": row.get("drug_unit_of_measurement", "").strip() or None,
            "drug_type": row.get("drug_type_of_measurement", "").strip().upper() or None}
    amounts = []
    for kind, col in (("gross", "standard_charge|gross"), ("cash", "standard_charge|discounted_cash"),
                      ("min", "standard_charge|min"), ("max", "standard_charge|max")):
        value = dollar(row.get(col))
        if value is not None:
            amounts.append({"kind": kind, "amount": str(value)})
    if "payer_name" in row:
        value = dollar(row.get("standard_charge|negotiated_dollar"))
        if value is not None:
            amounts.append({"kind": "negotiated", "amount": str(value), "payer": row.get("payer_name", "").strip(),
                            "plan": row.get("plan_name", "").strip(),
                            "methodology": row.get("standard_charge|methodology", "").strip().lower() or None})
    else:
        for col, text in row.items():
            m = re.fullmatch(r"standard_charge\|(.+)\|(.+)\|negotiated_dollar", col)
            if not m:
                continue
            value = dollar(text)
            if value is None:
                continue
            payer, plan = (columns[cols.index(col)].split("|")[1:3])
            amounts.append({"kind": "negotiated", "amount": str(value), "payer": payer.strip(), "plan": plan.strip(),
                            "methodology": row.get(f"standard_charge|{m[1]}|{m[2]}|methodology", "").strip().lower() or None})
    return [base | {"amounts": amounts}]


def json_lines(item):
    """Lines from one JSON standard-charge item (CMS template version 2 layout)."""
    if isinstance(item, str):
        item = json.loads(item)
    codes = [(c.get("code", ""), c.get("type", "")) for c in item.get("code_information") or [] if str(c.get("code", "")).strip()]
    drug = item.get("drug_information") or {}
    unit = drug.get("unit")
    base = {"codes": codes, "modifiers": None,
            "drug_unit": None if unit is None else str(dollar(unit) if dollar(unit) is not None else unit),
            "drug_type": (drug.get("type") or "").strip().upper() or None}
    out = []
    for charge in item.get("standard_charges") or []:
        amounts = []
        for kind, key in (("gross", "gross_charge"), ("cash", "discounted_cash"), ("min", "minimum"), ("max", "maximum")):
            value = dollar(charge.get(key))
            if value is not None:
                amounts.append({"kind": kind, "amount": str(value)})
        for p in charge.get("payers_information") or []:
            value = dollar(p.get("standard_charge_dollar"))
            if value is not None:
                amounts.append({"kind": "negotiated", "amount": str(value), "payer": (p.get("payer_name") or "").strip(),
                                "plan": (p.get("plan_name") or "").strip(),
                                "methodology": (p.get("methodology") or "").strip().lower() or None})
        out.append(base | {"setting": (charge.get("setting") or "").strip().lower() or None,
                           "billing_class": (charge.get("billing_class") or "").strip().lower() or None,
                           "amounts": amounts})
    return out


def lines_for(meta, row):
    """All lines for one archived row, given its file's metadata."""
    if meta["format"] == "json":
        return json_lines(row["v"])
    return csv_lines(meta["columns"], row["v"])
