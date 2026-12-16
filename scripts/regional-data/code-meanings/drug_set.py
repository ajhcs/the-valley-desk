"""Write drugs/drug-set.json: the Part B drugs with the most 2024 Medicare spending.

Usage: python3 -B drug_set.py RAW_ROOT [--top 113] [--check]

The rule is mechanical: rank HCPCS codes in the pinned Part B Spending by Drug
file by Tot_Spndng_2024 and keep the top N. Ties are broken by code.

Two ranked codes were retired before the price files' window. Their
replacements are listed in SUCCESSORS and checked here against the pinned
HCPCS file. The new code must start the day after the old code ends, and its
public Level II descriptor must name the generic drug from the Part B file. The `brand` of a Level II Q-code is its public HCPCS
description, because CMS fills that column with it.
"""

import argparse
import csv
from datetime import date, timedelta
from decimal import Decimal
import json
from pathlib import Path
import re

import vocab

HERE = Path(__file__).resolve().parent
TARGET = HERE / "drugs" / "drug-set.json"


SUCCESSORS = {"J1300": "J1299", "J2796": "J2802"}  # eculizumab 10 mg → 2 mg; romiplostim 10 mcg → 1 mcg


def successor_evidence(raw, generics):
    """{old: {successor, old_terminated, new_added}} from the latest pinned HCPCS file; fails if unsupported."""
    sources = vocab.load_sources()["sources"]
    latest = max((s for s in sources if s["kind"] == "hcpcs"), key=lambda s: s["effective_from"])
    hcpcs = vocab.read_hcpcs(raw, latest)
    out = {}
    for old, new in sorted(SUCCESSORS.items()):
        ended, rec = hcpcs.get(old, {}).get("terminated"), hcpcs.get(new)
        generic = re.sub(r"[^a-z]+", " ", generics[old].lower()).split()[0]
        follows = ended and rec and rec["added"] == (date.fromisoformat(ended) + timedelta(days=1)).isoformat()
        if not follows or rec["terminated"] or generic not in rec["long"].lower():
            raise ValueError(f"successor {old} → {new} is not supported by the pinned HCPCS file")
        out[old] = {"successor": new, "old_terminated": ended, "new_added": rec["added"], "source": latest["id"]}
    return out


def generics(raw, source):
    with open(vocab.checked(raw, source), newline="", encoding="latin-1") as fh:
        return {r["HCPCS_Cd"].strip().upper(): r["Gnrc_Name"] for r in csv.DictReader(fh)}


def drug_set(raw, top):
    source = next(s for s in vocab.load_sources()["sources"] if s["kind"] == "partb_spending")
    successors = successor_evidence(raw, {c: g for c, g in generics(raw, source).items() if c in SUCCESSORS})
    path = vocab.checked(raw, source)
    with open(path, newline="", encoding="latin-1") as fh:
        rows = list(csv.DictReader(fh))
    codes = [r["HCPCS_Cd"].strip().upper() for r in rows]
    if len(codes) != len(set(codes)):
        raise ValueError("Part B spending file repeats a HCPCS code")
    spend = {r["HCPCS_Cd"].strip().upper(): Decimal(r["Tot_Spndng_2024"] or "0") for r in rows}
    total = sum(spend.values())
    ranked = sorted(rows, key=lambda r: (-spend[r["HCPCS_Cd"].strip().upper()], r["HCPCS_Cd"]))[:top]
    out, running = [], Decimal(0)
    for rank, r in enumerate(ranked, 1):
        code = r["HCPCS_Cd"].strip().upper()
        running += spend[code]
        out.append({"rank": rank, "code": code, "billing_codes": [code] + ([successors[code]["successor"]] if code in successors else []),
                    "successor_evidence": successors.get(code), "brand": r["Brnd_Name"].strip() or None,
                    "generic": r["Gnrc_Name"].strip() or None, "spending_2024": str(spend[code]),
                    "cumulative_share": str((running / total).quantize(Decimal("0.0001")))})
    return {"source": source["id"], "rule": f"Top {top} HCPCS codes by Tot_Spndng_2024", "total_spending_2024": str(total),
            "drugs": out}


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("--top", type=int, default=113)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    text = json.dumps(drug_set(args.raw, args.top), indent=2, ensure_ascii=False) + "\n"
    if args.check:
        if TARGET.read_text() != text:
            raise SystemExit("drug-set.json differs")
        print("drug-set.json matches")
    else:
        TARGET.parent.mkdir(exist_ok=True)
        TARGET.write_text(text)
        print("wrote", TARGET.name)


if __name__ == "__main__":
    main()
