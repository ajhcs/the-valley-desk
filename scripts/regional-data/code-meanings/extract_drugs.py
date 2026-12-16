"""Extract every price line for the drug set from the private archive.

Usage:
  python3 -B extract_drugs.py RAW_ROOT ARCHIVE OUTPUT.jsonl.gz [--jobs N]

A row is selected when it reports a billing code of exactly one drug-set drug
(its ranked code or that code's successor) under CPT or HCPCS. A row with no
such code is selected when its NDCs pair, in the ASP crosswalk, with billing
codes of exactly one drug. Each output
line names the file, the row locator `n`, the ranked drug code, how it was
found (`code` or `ndc`), the billing codes that matched, the NDCs on the row, and the parsed line from
drug_lines.py. The output stays private.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
import gzip
from hashlib import sha256
import json
from pathlib import Path

from build import Vocabulary
from drug_lines import lines_for
from normalize import HCPCS_SYSTEMS, hcpcs_shape, resolve_ndc, system_key

HERE = Path(__file__).resolve().parent
STATE = {}


def init(codes, ndc_map, listed):
    STATE.update(codes=codes, ndc_map=ndc_map, listed=listed)


# Unclassified drug codes say nothing about which drug a row is, so its NDC may still decide.
NOT_OTHERWISE_CLASSIFIED = frozenset({"J3490", "J3590", "J3591", "J7599", "J7699", "J7799", "J7999", "J8499",
                                      "J8597", "J8999", "J9999", "C9399", "A9698", "A9699"})


def match(row_codes):
    """(drug, via, billing codes, NDCs) for a row's reported codes, or None.

    STATE["codes"] maps each billing code (a ranked code or its successor) to its ranked drug.
    """
    explicit, ndcs, via_ndc, other_code = set(), [], set(), False
    for code, system in row_codes:
        system = system_key(system)
        if system in HCPCS_SYSTEMS:
            kind, text = hcpcs_shape(code)
            if kind in ("level1", "level2", "level1_padded") and text in STATE["codes"]:
                explicit.add(text)
            elif kind == "level2" and text not in NOT_OTHERWISE_CLASSIFIED:
                other_code = True  # e.g. J0882 (darbepoetin for dialysis) or C9257 (intravitreal bevacizumab)
        elif system == "NDC":
            outcome, ndc, _ = resolve_ndc(code, STATE["listed"])
            if ndc:
                ndcs.append(ndc)
                via_ndc |= STATE["ndc_map"].get(ndc, set()) & STATE["codes"].keys()
    if explicit:
        drugs = {STATE["codes"][c] for c in explicit}
        return (drugs.pop(), "code", sorted(explicit), ndcs) if len(drugs) == 1 else None
    if other_code:
        return None  # the row names a specific code outside the set: its NDC does not make it this drug
    drugs = {STATE["codes"][c] for c in via_ndc}
    return (drugs.pop(), "ndc", sorted(via_ndc), ndcs) if len(drugs) == 1 else None


def scan(job):
    file_id, folder = job
    meta = json.loads(gzip.decompress((folder / "meta.json.gz").read_bytes()))
    out = []
    for shard in sorted((folder / "rows").iterdir()):
        for row in json.loads(gzip.decompress(shard.read_bytes()))["rows"]:
            codes = [(c, "") if isinstance(c, str) else (c[0], c[1] if len(c) > 1 else "") for c in row.get("c") or ()]
            hit = match(codes)
            if hit is None:
                continue
            drug, via, billing_codes, ndcs = hit
            for i, line in enumerate(lines_for(meta, row)):
                out.append(json.dumps({"file": file_id, "n": row["n"], "part": i, "drug": drug, "via": via,
                                       "billing_codes": billing_codes, "ndcs": ndcs, **line}, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
    return out


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("archive", type=Path)
    cli.add_argument("--extra-archive", type=Path, action="append", default=[],
                     help="another archive root; a file is read from the first root that holds it")
    cli.add_argument("output", type=Path)
    cli.add_argument("--jobs", type=int, default=4)
    args = cli.parse_args()
    if args.output.exists():
        raise SystemExit("output exists; choose a new path")
    v = Vocabulary(args.raw)
    drugs = json.loads((HERE / "drugs" / "drug-set.json").read_text())
    codes = {code: d["code"] for d in drugs["drugs"] for code in d["billing_codes"]}
    ndc_map = {ndc: hcpcs for ndc, hcpcs in v.crosswalk_ndc.items()}
    listing = json.loads((HERE / "price-files.json").read_text())["files"]
    roots = [args.archive, *args.extra_archive]
    jobs = []
    for f in listing:
        folder = next((r / "files" / f["sha256"] for r in roots if (r / "files" / f["sha256"]).is_dir()), None)
        if folder:
            jobs.append((f["id"], folder))
    with ProcessPoolExecutor(args.jobs, initializer=init, initargs=(codes, ndc_map, v.listed_ndc)) as pool:
        results = list(pool.map(scan, jobs))
    lines = [line for chunk in results for line in chunk]
    body = ("\n".join(lines) + "\n").encode()
    args.output.write_bytes(gzip.compress(body, mtime=0))
    receipt = {"files": len(jobs), "lines": len(lines), "output_sha256": sha256(body).hexdigest(),
               "drug_set_sha256": sha256((HERE / "drugs" / "drug-set.json").read_bytes()).hexdigest()}
    args.output.with_suffix(".receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt))


if __name__ == "__main__":
    main()
