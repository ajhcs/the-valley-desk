#!/usr/bin/env python3
"""Rebuild hospital-names.json: one display name and one closed date per Medicare number.

    python3 -B build_hospital_names.py NAMES_JSON [OUT]

NAMES_JSON is the reviewed names file kept with the owner's naming rulings (names.json, entities with
"ccn:<number>" identifiers). The CMS name, status and termination date come from
../code-meanings/context/hospital_status/out/hospital-status.json. The output is read by
ops/unified_hospitals.py (card name, "filed as", closed label) and by src/data/hospital-names.ts, so the
finance, infection, 340B and price pages print the same name for one Medicare number.

Rules, in order:
1. A reviewed name for the Medicare number in the names file, without the "(closed)" suffix. A transplant
   program number takes "<hospital> – Transplant Program".
2. OVERRIDES below, where the names entity covers a group or a different building than the Medicare number.
3. The CMS name in title case (ST -> St.), when neither applies.
Closed: the reviewed date from the names file's closing list when one exists, else the Medicare agreement's
termination date, labelled as that (D029: the termination date can differ from the closing by years).
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATUS = HERE.parent / "code-meanings/context/hospital_status/out/hospital-status.json"
OUT = HERE / "hospital-names.json"

# Where the names entity is a group or a different building than the Medicare number.
OVERRIDES = {
    "310022": ("Virtua Voorhees Hospital", "Voorhees", "names entity covers Voorhees and Marlton; the number is Voorhees"),
    "310081": ("Inspira Medical Center Woodbury", "Inspira Woodbury", "closed hospital keeps the name Medicare filed it under; the entity names the later health center"),
    "310086": ("Jefferson Stratford Hospital", "Jefferson Stratford", "names entity is the three-hospital Jefferson New Jersey group; the number files as Stratford"),
    "390035": ("St. Luke's Hospital – Upper Bucks Campus", "St. Luke's Upper Bucks", "names entity also covers the Quakertown campus"),
    "390080": ("Jeanes Hospital", "Jeanes", "closed hospital keeps the name Medicare filed it under; the entity names the Temple campus"),
}
SMALL = {"of", "the", "and", "at", "for", "in", "on"}
KEEP = {"VA", "UPMC", "CHOP", "LLC", "INC", "PA", "NJ", "II", "III", "MCES", "ICU"}


def title(name):
    """CMS capitals as title case, the same rule as displayName() in src/data/commons-hospital-directory.ts."""
    if name != name.upper():
        return name
    out = []
    for i, word in enumerate(re.split(r"(\s+|-|/)", name.lower())):
        if word.upper() in KEEP:
            out.append(word.upper())
        elif i > 0 and word in SMALL:
            out.append(word)
        else:
            out.append(re.sub(r"^([a-z])", lambda m: m.group(1).upper(), word))
    return re.sub(r"\bSt\b(?!\.)", "St.", "".join(out))


def date_label(value):
    months = "January February March April May June July August September October November December".split()
    parts = value.split("-")
    if len(parts) == 3:
        return f"{months[int(parts[1]) - 1]} {int(parts[2])}, {parts[0]}"
    if len(parts) == 2:
        return f"{months[int(parts[1]) - 1]} {parts[0]}"
    return value


def main(argv):
    names = json.load(open(argv[1], encoding="utf-8"))["entities"]
    out_path = Path(argv[2]) if len(argv) > 2 else OUT
    status = {h["ccn"]: h for h in json.load(open(STATUS, encoding="utf-8"))["hospitals"]}
    by_ccn = {}
    for entity in names:
        ccns = [i[4:] for i in entity["ids"] if i.startswith("ccn:")]
        for position, ccn in enumerate(ccns):
            by_ccn[ccn] = (entity, position)
    rows = {}
    for ccn, cms in sorted(status.items()):
        entity, position = by_ccn.get(ccn, (None, 0))
        plain = None
        if entity:
            plain = re.sub(r" \((?:[A-Za-z. ,]*, )?closed\)$", "", entity["name"])
        if ccn in OVERRIDES:
            name, short, why = OVERRIDES[ccn]
            basis = "override: " + why
        elif entity and cms["type"] == "transplant":
            name, short, basis = f"{plain} – Transplant Program", entity["short"], "names entity, transplant program"
        elif entity and entity["kind"] in ("hospital", "campus") and not re.search(r"hospitals$| campuses$", plain):
            name, short, basis = plain, entity["short"], "names entity " + entity["id"]
        else:
            name, short, basis = title(cms["name"]), None, "CMS name in title case"
        row = {"name": name, "short": short, "basis": basis, "cms_name": cms["name"]}
        if cms["status"] == "closed":
            state = (entity or {}).get("state") if position == 0 and cms["type"] != "transplant" else None
            if state and state.get("on"):
                row["closed"] = {"on": state["on"], "label": date_label(state["on"]), "basis": "closed", "source": state["source"]}
            elif cms.get("terminated_on"):
                row["closed"] = {"on": cms["terminated_on"], "label": date_label(cms["terminated_on"]),
                                 "basis": "medicare_ended", "source": "cms-pos-hospitals-2026q3"}
            else:
                row["closed"] = {"on": None, "label": None, "basis": "closed", "source": "cms-pos-hospitals-2026q3"}
        rows[ccn] = row
    doc = {
        "about": "One display name and one closed date per Medicare number. The filed names stay on each source's own line. "
                 "closed.basis 'closed' is a reviewed closing date; 'medicare_ended' is the date the Medicare agreement ended, "
                 "which can differ from the closing by years.",
        "hospitals": rows,
    }
    out_path.write_text(json.dumps(doc, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(len(rows), "Medicare numbers;", sum("closed" in r for r in rows.values()), "closed")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv)
