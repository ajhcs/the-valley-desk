#!/usr/bin/env python3
"""Rebuild hospital-ownership.json: each open hospital's ownership checked against two other records.

    python3 -B ownership_review.py [OUT]

Medicare's Care Compare ownership word (hospital_status.quality.ownership) is compared with
1. the CMS Hospital All Owners file, latest release in the repository (waves/hospital-oversight,
   cms-hospital-owner-history): the enrollment's for-profit / nonprofit flag, legal structure and owning organizations;
2. the IRS Form 990 status (irs-990/hospital-return-status.json): whether a return is loaded for the hospital's filer.
The checked value follows the owners file when a return or a missing return agrees with it. Where the records
disagree and cannot be settled from them, the entry is `unresolved` and names the disagreement. JUDGMENTS holds
the cases settled by reading the owner organizations; each says why. Medicare's own word is kept beside it.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
STATUS = ROOT / "scripts/regional-data/code-meanings/context/hospital_status/out/hospital-status.json"
OWNERS = ROOT / "scripts/regional-data/waves/hospital-oversight/records-cms-hospital-owner-history.jsonl"
RETURNS = ROOT / "scripts/regional-data/irs-990/hospital-return-status.json"
OUT = HERE / "hospital-ownership.json"

LABELS = {"nonprofit": "Nonprofit", "for_profit": "For-profit", "government": "Government", "federal": "Federal (Veterans Affairs)",
          "physician": "Physician-owned", "venture": "Joint venture", "unresolved": "Not settled"}

JUDGMENTS = {
    "390127": ("nonprofit", "The enrollment is an LLC flagged for-profit, but its only owning organization is Reading Hospital, a Tower Health member; Tower Health files the Form 990."),
    "393307": ("nonprofit", "The enrollment's owners are Drexel University and Reading Hospital (Tower Health), both nonprofits, through an operating LLC that files no return; Medicare's word is Proprietary."),
    "390431": ("venture", "A joint venture of Christiana Care Health System (nonprofit) and Emerus (for-profit), enrolled as an LLC flagged for-profit; Medicare says Proprietary."),
    "393055": ("venture", "An LLP owned by LifePoint (for-profit) with St. Mary Medical Center; flagged for-profit; Care Compare gives no ownership word."),
    "392050": ("venture", "An LLC owned by Good Shepherd Rehabilitation Network and the Trustees of the University of Pennsylvania, flagged nonprofit; Care Compare gives no ownership word."),
    "390322": ("physician", "Physician-owned LLC with hospital-system co-owners; flagged for-profit; Medicare says Physician."),
    "390324": ("physician", "Physician-owned partnership with hospital-system co-owners; flagged for-profit; Medicare says Physician."),
    "390070": ("unresolved", "Medicare says nonprofit; the owners file lists Prime Healthcare Services Inc. (for-profit); the Form 990 loaded is Prime Healthcare Foundation's. The records do not settle which owns the hospital."),
    "390304": ("unresolved", "Medicare says Proprietary; the owners file lists Prime Healthcare Services Inc. (for-profit); the Form 990 loaded is Prime Healthcare Foundation's. The records do not settle which owns the hospital."),
}


def med_class(word):
    if not word:
        return None
    word = word.lower()
    if word.startswith("voluntary non-profit"):
        return "nonprofit"
    return {"proprietary": "for_profit", "physician": "physician", "veterans health administration": "federal"}.get(word) or \
        ("government" if word.startswith("government") else None)


STRUCTURES = {"CORPORATION": "a corporation", "LLC": "a limited liability company", "PARTNERSHIP": "a partnership",
              "GOVERNMENT": "a government body"}
KEEP = {"LLC", "LP", "LLP", "UPMC", "CHOP", "VA", "II", "III", "IV", "PA", "NJ", "UPHS", "HCA", "USA", "UMC", "RWJ", "CHS", "DE"}
SMALL = {"of", "the", "and", "at", "for", "in", "on", "d/b/a", "dba"}


def title_name(name):
    """Capitals become title case (LLC, LP and similar stay); names that already mix cases are kept."""
    name = name.strip()
    if name != name.upper():
        return name
    words = re.split(r"(\s+|-|/)", name.lower())
    out = []
    for i, w in enumerate(words):
        bare = w.strip(",.")
        if bare.upper() in KEEP:
            out.append(w.upper())
        elif i and w in SMALL:
            out.append(w)
        else:
            out.append(re.sub(r"^([a-z])", lambda m: m.group(1).upper(), w))
    return "".join(out)


def join_names(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def month_name(iso):
    months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
              "November", "December"]
    return f"{months[int(iso[5:7]) - 1]} {iso[:4]}"


def owner_class(flag, structure):
    if structure == "GOVERNMENT":
        return "government"
    return {"N": "nonprofit", "P": "for_profit"}.get(flag)


def main(out_path):
    status = {h["ccn"]: h for h in json.load(open(STATUS, encoding="utf-8"))["hospitals"]}
    returns = {r["ccn"]: r for r in json.load(open(RETURNS, encoding="utf-8"))}
    owners = {}
    for line in open(OWNERS, encoding="utf-8"):
        rec = json.loads(line)
        ccn = rec["subject_id"].removeprefix("facility:")
        if ccn not in owners or rec["period_end"] > owners[ccn]["period_end"]:
            owners[ccn] = rec
    rows = {}
    for ccn, h in sorted(status.items()):
        if h["status"] not in ("open", "listed") or h["type"] == "transplant":
            continue
        medicare = ((h.get("quality") or {}).get("ownership"))
        mclass = med_class(medicare)
        rec = owners.get(ccn)
        f = rec["fields"] if rec else {}
        oclass = owner_class(f.get("proprietary_or_nonprofit_flag"), f.get("organization_structure"))
        ret = returns.get(ccn, {})
        owning = sorted({o if isinstance(o, str) else (o.get("name") or "") for o in f.get("organizational_owners", [])} - {""})
        evidence = []
        if rec:
            flag = {"P": "flagged for-profit", "N": "flagged nonprofit"}.get(f.get("proprietary_or_nonprofit_flag"))
            structure = STRUCTURES.get(f["organization_structure"], "")
            sentence = f"The CMS Hospital All Owners file for {month_name(rec['period_end'])} lists it as enrolled under {title_name(f['enrolled_organization'])}"
            sentence += f", {structure}" if structure else ""
            sentence += f", {flag}" if flag else ""  # other flag letters are not decoded here, so they are not printed
            if owning:
                sentence += f", owned by {join_names([title_name(o) for o in owning[:3]])}"
            evidence.append(sentence if sentence.endswith(".") else sentence + ".")
        if ret:
            filers = ", ".join(title_name(x["name"]) for x in ret["filers"][:2])
            label = ret["label"][0].upper() + ret["label"][1:]
            evidence.append("IRS Form 990 check: " + label.rstrip(".") + (f" ({filers})" if filers else "") + ".")
        if ccn in JUDGMENTS:
            checked, why = JUDGMENTS[ccn]
        elif mclass == "federal":
            checked, why = "federal", "Veterans Health Administration hospital; files no Medicare cost report or Form 990."
        elif oclass == "government" or f.get("owner_status") == "government":
            oclass = "government"
            checked, why = "government", "The owners file lists it as government (legal structure or owner status); no Form 990 is filed."
        elif oclass == "nonprofit" and ret.get("status") == "return_loaded":
            checked, why = "nonprofit", "The owners file flags it nonprofit and a Form 990 return is loaded."
        elif oclass == "for_profit" and ret.get("status") == "does_not_file":
            checked, why = "for_profit", "The owners file flags it for-profit and no Form 990 is filed."
        elif oclass == "nonprofit" and ret.get("status") == "does_not_file":
            checked, why = "nonprofit", "The owners file flags it nonprofit; it is operated under a company and files no return of its own."
        elif oclass is None and ret.get("status") == "does_not_file" and "for-profit" in ret.get("label", ""):
            checked, why = "for_profit", "The owners file gives no for-profit or nonprofit flag; the return check finds it operated by a for-profit company, with no Form 990."
        elif oclass is None and mclass:
            checked, why = mclass, "Only Medicare's word is available."
        else:
            checked, why = "unresolved", "The records disagree."
        state = ("not_checked" if not (oclass or ret) else "unresolved" if checked == "unresolved" else
                 "filled" if mclass is None else "agrees" if mclass == checked else "corrected")
        rows[ccn] = {"medicare": medicare, "checked": checked, "checked_label": LABELS[checked], "status": state,
                     "basis": why, "evidence": evidence}
    doc = {"about": "Each open hospital's ownership as Medicare words it (Care Compare) and as checked against the CMS owners file and "
                    "Form 990 status. status: agrees, corrected (Medicare's word differs), filled (Medicare gives none), unresolved.",
           "hospitals": rows}
    Path(out_path).write_text(json.dumps(doc, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    counts = {}
    for r in rows.values():
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    print(len(rows), "open hospitals", counts)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else OUT)
