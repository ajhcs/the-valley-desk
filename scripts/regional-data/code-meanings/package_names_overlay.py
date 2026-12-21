"""Build the HTML name fallback from the reviewed, exact NDC evidence ledger.

The private ledger retains the request and archive hashes and proof records.
This projection carries display names and source pointers only. It does not
add NDCs or change the price, approval or validity data.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

NDC = re.compile(r"[0-9]{11}")
GUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")


def exact_package(raw):
    if NDC.fullmatch(raw):
        return raw
    parts = raw.split("-")
    if tuple(map(len, parts)) not in ((4, 4, 2), (5, 3, 2), (5, 4, 1), (5, 4, 2)):
        return None
    if not all(re.fullmatch(r"[0-9]+", part) for part in parts):
        return None
    return "".join(part.zfill(width) for part, width in zip(parts, (5, 4, 2)))


def source_parts(evidence):
    basis = evidence["basis"]
    url = evidence["url"]
    if basis == "NLM RxNorm exact NDC history":
        first, last = evidence["first_rxnorm_release"], evidence["last_rxnorm_release"]
        if not re.fullmatch(r"[0-9]{6}", first) or not re.fullmatch(r"[0-9]{6}", last) or first > last:
            raise ValueError("Invalid RxNorm history interval")
        return ("rxnorm", "NLM RxNorm history", "https://rxnav.nlm.nih.gov/REST/ndcstatus.json"), first + last, ""
    if basis == "RxNorm Current Prescribable Content exact NDC":
        rxcui = evidence["rxcui"]
        if not re.fullmatch(r"[0-9]+", rxcui):
            raise ValueError("Invalid RxNorm concept")
        return ("rxnormCurrent", "NLM RxNorm", "https://mor.nlm.nih.gov/RxNav/#!id="), evidence["release"], rxcui
    if basis == "DailyMed exact SPL package":
        set_id, version, effective = evidence["set_id"], evidence["spl_version"], evidence["effective"]
        if not GUID.fullmatch(set_id) or not re.fullmatch(r"[0-9]+", version) or not re.fullmatch(r"[0-9]{8}", effective):
            raise ValueError("Invalid DailyMed version")
        return ("spl", "DailyMed prescribing label", "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm"), effective, f"{set_id}/{version}"
    if basis in ("FDA NDC Directory exact package", "FDA compounded drugs exact package report"):
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.hostname != "www.accessdata.fda.gov" or not re.fullmatch(r"/cder/[a-z0-9_]+\.zip", parts.path) or parts.query:
            raise ValueError("Invalid FDA archive address")
        if basis == "FDA compounded drugs exact package report":
            return ("compound", "FDA compounded-drug reports", url), evidence["reporting_period"], ""
        return ("fda", "FDA National Drug Code Directory archive", url), evidence["release"], ""
    if basis == "FDA device recall exact package":
        if not re.fullmatch(r"https://www\.accessdata\.fda\.gov/scripts/cdrh/cfdocs/cfres/res\.cfm\?id=[0-9]+", url, re.I):
            raise ValueError("Invalid FDA device record address")
        return ("device", "FDA historical device record", url), evidence["release"], ""
    raise ValueError(f"Unhandled exact NDC source {basis!r}")


def packed(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def build(raw):
    sources = []
    codes = {}
    for line in raw.splitlines():
        row = json.loads(line)
        code, name, evidence = row["ndc11"], row["name"], row["source"]
        if (not NDC.fullmatch(code) or code in codes or exact_package(evidence["public_package"]) != code
                or not any(exact_package(p) == code for p in row["reported_exact_packages"])):
            raise ValueError(f"Missing or conflicting exact package match for {code}")
        # Keep the explicit brand from a title whose full component list would
        # be too long to use as a heading. The source still has the full title.
        if len(name) > 950 and evidence["basis"] == "NLM RxNorm exact NDC history":
            brand = re.search(r"\[([^\[\]]{1,100})\]$", name)
            if brand:
                name = brand[1]
        if evidence["basis"] == "FDA compounded drugs exact package report":
            for detail in (row.get("strength", ""), row.get("dosage_form", "").lower()):
                if detail and len(detail) <= 70 and detail.casefold() not in name.casefold():
                    name += " " + detail
        if not name.strip() or len(name) > 950 or any(ord(c) < 32 for c in name):
            raise ValueError(f"Invalid display name for {code}")
        source, stamp, pointer = source_parts(evidence)
        marker = row["status"] if source[0] in ("fda", "rxnorm", "spl") else ""
        if source not in sources:
            sources.append(source)
        value = [name, sources.index(source), stamp, pointer, marker]
        while len(value) > 2 and value[-1] == "":
            value.pop()
        codes[code] = value
    return {"version": 1, "sources": sources, "codes": codes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = args.ledger.read_bytes()
    overlay = build(raw)
    result = packed(overlay)
    receipt = {
        "version": 1, "codes": len(overlay["codes"]), "bytes": len(result),
        "ledger_sha256": sha256(raw).hexdigest(), "overlay_sha256": sha256(result).hexdigest(),
    }
    proof = (json.dumps(receipt, sort_keys=True, indent=2) + "\n").encode()
    if args.check:
        if result != args.output.read_bytes() or proof != args.receipt.read_bytes():
            parser.error("overlay or receipt differs from the reviewed ledger")
    else:
        args.output.write_bytes(result)
        args.receipt.write_bytes(proof)


if __name__ == "__main__":
    main()
