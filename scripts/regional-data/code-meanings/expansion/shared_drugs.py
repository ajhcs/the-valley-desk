"""drugs/shared-drugs.json: for each plan group and drug, which price files list a negotiated rate.

A page comparing hospitals in one plan group rests on the drugs they all list. Each drug has a bit mask over
the sorted 'files' list (bit i = file i lists the drug for that group), so the drugs shared by any set of
files are the AND of their masks.

    python3 -B shared_drugs.py DRUGS_DIR PRICE_FILES_JSON
"""
import json
import sys
from collections import defaultdict
from pathlib import Path


def build(ratio_lines, price_files):
    files = sorted(f["id"] for f in price_files)
    publisher = {f["id"]: f["publisher"] for f in price_files}
    bit = {f: i for i, f in enumerate(files)}
    masks = defaultdict(lambda: defaultdict(int))
    for line in ratio_lines:
        if line["kind"] != "negotiated" or line["plan_group"] == "self_pay_supplemental":
            continue
        for group in (line["plan_group"], "all"):
            masks[group][line["drug"]] |= 1 << bit[line["file"]]
    groups = {}
    for group, drugs in sorted(masks.items()):
        groups[group] = {drug: {"files": bin(m).count("1"),
                                "publishers": len({publisher[files[i]] for i in range(len(files)) if m >> i & 1}),
                                "mask": format(m, "x")} for drug, m in sorted(drugs.items())}
    return {"about": "Which price files list a negotiated rate for each drug, by plan group ('all' = any plan "
                     "group except self-pay, Medigap, military, VA and other federal programs). mask: hexadecimal bit i = files[i]. The drugs "
                     "two or more files share are the AND of their masks.",
            "files": files, "groups": groups}


def main():
    drugs_dir, listing = Path(sys.argv[1]), Path(sys.argv[2])
    with (drugs_dir / "hospital-drug-ratios.jsonl").open(encoding="utf-8") as handle:
        lines = [json.loads(x) for x in handle if x.strip()]
    table = build(lines, json.loads(listing.read_text())["files"])
    (drugs_dir / "shared-drugs.json").write_text(json.dumps(table, separators=(",", ":"), sort_keys=True) + "\n")
    print({g: len(d) for g, d in table["groups"].items()}, (drugs_dir / "shared-drugs.json").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
