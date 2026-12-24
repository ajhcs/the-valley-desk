#!/usr/bin/env python3
"""340B status of the hospital behind each indexed price file.

    python3 -B build_program_340b.py            # write out/file-status.json
    python3 -B build_program_340b.py --check    # compare with a fresh build

Each price file in ../../drugs/price-files.json (the 77 files the drug ratios are built from) gets the 340B status
of the CCN it maps to, read from the OPAIS registrations in the committed 340B waves. The file-to-CCN link and
the CCN's status are the ones the unified Commons loader serves, so a drug page and a hospital card always
agree: this script calls ops/unified_hospitals.py (hand-reviewed cost-report crosswalk, new-CCN files, reviewed
file headers and roster identities) and ops/unified_340b.py (registrations by CCN). Both read only committed
files.

program_340b:
- participating: the CCN has at least one participating OPAIS registration on the export date.
- future: no participating registration, but one that starts after the export date (not yet started).
- ended: the CCN's registrations have all ended.
- none: the CCN is in the nine counties and has no OPAIS registration in the export.
- outside_region: the CCN is outside the nine counties. The waves hold only registrations at addresses in
  the nine counties, so no status is claimed.
- unmapped: the file has no CCN.

A missing DSH percentage never decides a status. dsh_pct is carried beside the status for the record only.
No contact names, telephone numbers or street addresses are read or written.
"""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CODE = HERE.parent.parent                       # scripts/regional-data/code-meanings
ROOT = CODE.parent.parent.parent                # repository root
OUT = HERE / "out" / "file-status.json"
OPS = ROOT / "ops"

NO_SITES = {"participating": 0, "ended": 0, "future": 0, "total": 0}
STATUSES = ("participating", "future", "ended", "none", "outside_region", "unmapped")
INPUTS = (
    "scripts/regional-data/code-meanings/drugs/price-files.json",
    "scripts/regional-data/code-meanings/context/hcris/ccn-crosswalk.json",
    "scripts/regional-data/hospital-coverage/roster/identities.jsonl",
    "scripts/regional-data/waves/drug-pricing-340b/records.jsonl",
    "scripts/regional-data/waves/drug-pricing-340b-dsh/records.jsonl",
    "ops/unified_hospitals.py",
    "ops/unified_340b.py",
)


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def load_builders():
    if str(OPS) not in sys.path:
        sys.path.insert(0, str(OPS))
    import unified_340b  # noqa: E402
    import unified_hospitals  # noqa: E402
    return unified_hospitals, unified_340b


def status_of(ccn, in_region, by_ccn):
    """The program_340b value for a file's CCN (None when the file has no CCN)."""
    if not ccn:
        return "unmapped"
    summary = by_ccn.get(ccn)
    if summary and summary["status"] in ("participating", "future", "ended"):
        return summary["status"]
    if not in_region:
        return "outside_region"
    return "none"


def build(hospital_entities, p340b, listing, drug_files):
    cards = {i: b for k, i, b in hospital_entities if k == "price-file"}
    by_ccn = p340b["by_ccn"]
    missing = [f["id"] for f in listing if f["id"] not in cards]
    if missing:
        raise SystemExit(f"price files without a unified card: {missing}")
    files = []
    for entry in sorted(listing, key=lambda f: f["id"]):
        card = cards[entry["id"]]
        ccn = card["ccn"]
        hospital = card["hospital"] or {}
        in_region = bool(hospital.get("in_region")) if ccn else None
        status = status_of(ccn, in_region, by_ccn)
        summary = by_ccn.get(ccn) if status in ("participating", "future", "ended", "none") else None
        files.append({
            "file": entry["id"],
            "name": entry["name"],
            "publisher": entry["publisher"],
            "ccn": ccn,
            "ccn_basis": hospital.get("basis") if ccn else (card.get("crosswalk") or {}).get("basis"),
            "in_region": in_region,
            "drug_lines": entry["id"] in drug_files,
            "program_340b": status,
            "entity_id": (summary or {}).get("entity_id"),
            "id_340b": sorted(r["id_340b"] for r in (summary or {}).get("registrations", [])),
            "sites": (summary or {}).get("sites") or (NO_SITES if status == "none" else None),
            "dsh_pct": (summary or {}).get("dsh_pct"),
            "dsh_period_end": (summary or {}).get("dsh_period_end"),
        })
    as_of = {s["as_of"] for s in by_ccn.values()}
    if len(as_of) != 1:
        raise SystemExit(f"340B summaries come from {len(as_of)} export dates")

    def counts(rows):
        return {s: sum(1 for r in rows if r["program_340b"] == s) for s in STATUSES}

    return {
        "about": ("340B status of the hospital behind each indexed price file, from the OPAIS registrations of the "
                  "CCN the file maps to. The file-to-CCN link and the CCN status are the unified Commons loader's "
                  "(ops/unified_hospitals.py, ops/unified_340b.py)."),
        "as_of": as_of.pop(),
        "statuses": {
            "participating": "At least one participating OPAIS registration under the CCN on the export date",
            "future": "No participating registration; one starts after the export date (not yet started)",
            "ended": "Every OPAIS registration under the CCN has ended",
            "none": "In the nine counties, with no OPAIS registration under the CCN in the export",
            "outside_region": "CCN outside the nine counties; the 340B waves hold only regional registrations, so no status is claimed",
            "unmapped": "The price file has no CCN",
        },
        "rules": [
            "Status comes only from OPAIS registrations. A missing DSH percentage never decides it; dsh_pct is carried for the record.",
            "Several files can share one CCN (campuses and department files); each takes the CCN's status.",
            "No contact names, telephone numbers or street addresses are read or written.",
        ],
        "counts": {"files": len(files), "by_status": counts(files),
                   "files_with_drug_lines": sum(1 for f in files if f["drug_lines"]),
                   "drug_files_by_status": counts([f for f in files if f["drug_lines"]])},
        "inputs": {path: sha256(ROOT / path) for path in INPUTS},
        "files": files,
    }


def render(obj):
    return json.dumps(obj, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv):
    unified_hospitals, unified_340b = load_builders()
    hospitals = unified_hospitals.build(ROOT)
    p340b = unified_340b.build(ROOT)
    listing = json.loads((CODE / "drugs" / "price-files.json").read_text(encoding="utf-8"))["files"]
    drug_files = set()
    with open(CODE / "drugs" / "hospital-drug-ratios.jsonl", encoding="utf-8") as handle:
        for line in handle:
            drug_files.add(json.loads(line)["file"])
    text = render(build(hospitals["entities"], p340b, listing, drug_files))
    if "--check" in argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            raise SystemExit("out/file-status.json is out of date")
        print("check ok: out/file-status.json")
        return
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote out/file-status.json ({len(text.encode())} bytes)")


if __name__ == "__main__":
    main(sys.argv[1:])
