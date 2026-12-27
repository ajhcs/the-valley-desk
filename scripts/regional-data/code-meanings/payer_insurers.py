#!/usr/bin/env python3
"""The insurer behind each payer name the hospitals filed (D148), for the drug price pages.

    python3 -B payer_insurers.py [--check]     writes src/data/drug-payer-insurers.json

Input: context/enrollment/out/payer-map.json (each filed payer, plan and plan type with a payer_id), and the owner's
payer names in the interface lab's docs/names/names.json (only to name an insurer the map cannot: an exact spelling the
names file lists for one payer). Output: for every filed name, the insurer's display name and what kind of thing it is:
  i  insurer          a company or public programme that pays claims
  g  group            a bucket that is not one insurer (rental network, workers' compensation, another state's Blue plan...)
  c  cannot tell      the name does not identify an insurer; no guess is made
Standard library only; same input, same bytes.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent.parent
MAP = HERE / "context/enrollment/out/payer-map.json"
OUT = ROOT / "src/data/drug-payer-insurers.json"

# Display names. Insurers use the owner's name in docs/names/names.json where it has one.
INSURERS = {
    "aetna": "Aetna", "amerihealth": "AmeriHealth", "amerihealth-caritas": "AmeriHealth Caritas", "capital-blue-cross": "Capital Blue Cross",
    "centene": "Centene", "cigna": "Cigna", "clover": "Clover Health",
    "community-behavioral-health": "Community Behavioral Health", "devoted": "Devoted Health", "elevance": "Wellpoint",
    "emblem": "EmblemHealth", "highmark": "Highmark", "horizon": "Horizon Blue Cross Blue Shield of New Jersey", "humana": "Humana",
    "independence": "Independence Blue Cross", "jefferson-health-plans": "Jefferson Health Plans", "kaiser": "Kaiser Permanente",
    "longevity": "Longevity Health Plan", "oscar": "Oscar Health", "perennial": "Perennial", "provider-partners": "Provider Partners Health Plan",
    "unitedhealthcare": "UnitedHealthcare", "geisinger": "Geisinger Health Plan", "upmc": "UPMC Health Plan", "innovage-life": "InnovAge",
    "todays-options": "Today's Options",
    "inspira-life": "Inspira LIFE (PACE)", "trinity-life": "Trinity Health LIFE (PACE)",
    # The owner's names file, for a payer the map leaves without an id (exact spelling only).
    "align-senior-care": "Align Senior Care",
}
GROUPS = {
    "behavioral-health": "Behavioral health network", "blue-plan-out-of-area": "Blue Cross plan in another state",
    "blue-plan-unspecified": "Blue Cross plan, state not named", "correctional-or-program": "Correctional or program contract",
    "international-patients": "International patients", "medicaid-generic": "Medicaid, plan not named",
    "medicare-generic": "Medicare, plan not named", "military-va": "Military, VA and other federal programs", "other": "Other payer",
    "pace-other": "PACE program, sponsor not named", "rental-network": "Rental network", "specialty-network": "Specialty network",
    "tpa-or-employer": "Administrator or employer plan", "workers-comp-auto": "Workers' compensation or auto",
}
# Exact spellings the owner's names file ties to one payer for names the map has no id for.
BY_SPELLING = {"ALIGN SENIOR CARE": "align-senior-care"}
KEY = "\u001f"


def build():
    data = json.loads(MAP.read_text(encoding="utf-8"))
    names = {}
    for row in data["names"]:
        pid = row["payer_id"] or BY_SPELLING.get(row["payer"])
        if pid in INSURERS:
            value = [INSURERS[pid], "i"]
        elif pid in GROUPS:
            value = [GROUPS[pid], "g"]
        elif pid is None:
            value = ["", "c"]
        else:
            raise SystemExit(f"payer id {pid!r} has no display name: add it to INSURERS or GROUPS")
        key = row["payer"] + KEY + row["plan"]
        if names.get(key, value) != value:
            raise SystemExit(f"{row['payer']!r} / {row['plan']!r} maps to two insurers")
        names[key] = value
    return {"about": "Insurer behind each filed payer and plan name (payer-map.json): i insurer, g a group that is not one insurer, c cannot tell. "
                     "Built by scripts/regional-data/code-meanings/payer_insurers.py; the key is payer, U+001F, plan.",
            "names": dict(sorted(names.items()))}


def main(argv):
    text = json.dumps(build(), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    if "--check" in argv:
        return 0 if OUT.exists() and OUT.read_text(encoding="utf-8") == text else 1
    OUT.write_text(text, encoding="utf-8")
    kinds = {}
    for _, k in build()["names"].values():
        kinds[k] = kinds.get(k, 0) + 1
    print(len(build()["names"]), "names", kinds)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
