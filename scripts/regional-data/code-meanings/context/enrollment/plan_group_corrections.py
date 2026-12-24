"""Write ../../plan-group-corrections.json from out/payer-map.json (reviewed 2026-12-23).

The ratio build names a negotiated line's plan type from words in the payer and plan names. The payer map
reads the same names with a broader roster. Where the map places a name in another line of business, the map
wins. A name the map cannot match to an enrollment table keeps the plan type its text states, and goes to 'unknown' only when the text states none. Names whose map line is 'other' keep their
name-word plan type (the plan text already says Medicaid or Medicare). Self-pay, Medigap and military lines are
never changed.

    python3 -B plan_group_corrections.py [PAYER_MAP.json]   # add any new differences found in a payer map
"""
import json
import sys
from pathlib import Path

import payer_rules as rules

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / "plan-group-corrections.json"
LINE_TO_TYPE = {"commercial": "other", "medicaid": "medicaid", "medicare_advantage": "medicare",
                "medicare_ffs": "medicare", "pace": "medicare"}
KEPT = {"self_pay", "supplement", "military"}


def table(payer_map, existing=()):
    """Specific entries stay (a corrected name no longer differs in the map). Every unclear name, now or before,
    gets the plan type its own text states, and 'unknown' only when the text states none."""
    unclear = {(u["payer"], u["plan"]) for u in payer_map["unclear"]}
    entries = {(e["payer"], e["plan"], e["from"]): e["to"] for e in existing}
    unclear |= {(p, pl) for p, pl, f in entries if f == "*"}
    for key in [k for k in entries if k[2] == "*"]:
        del entries[key]
    for p, pl in unclear:
        kind, _ = rules.stated_type(p, pl)
        entries[(p, pl, "*")] = kind or "unknown"
    for n in payer_map["names"]:
        ptype = n["ratios_plan_type"]
        if ptype in KEPT or n["line"] == "self_pay_supplemental" or (n["payer"], n["plan"]) in unclear:
            continue
        if n["line_differs_from_ratios"] and n["line"] in LINE_TO_TYPE:
            entries[(n["payer"], n["plan"], ptype)] = LINE_TO_TYPE[n["line"]]
    return [{"payer": p, "plan": pl, "from": f, "to": t} for (p, pl, f), t in sorted(entries.items())]


def main():
    payer_map = json.loads((HERE / (sys.argv[1] if len(sys.argv) > 1 else "out/payer-map.json")).read_text())
    existing = json.loads(OUT.read_text())["entries"] if OUT.exists() else ()
    rows = table(payer_map, existing)
    OUT.write_text(json.dumps({"about": "Plan type corrections from the payer map: its line of business replaces the "
                               "name-word plan type. A name the map cannot match to an enrollment table keeps the plan type its text "
                               "states (Medicare, Medicaid, PACE/LIFE, commercial) and is 'unknown' only when it states none. "
                               "'from' is the plan type the name words give ('*' = any except self-pay, Medigap, military).",
                               "entries": rows}, indent=1, ensure_ascii=False) + "\n")
    print(len(rows), "corrections")


if __name__ == "__main__":
    main()
