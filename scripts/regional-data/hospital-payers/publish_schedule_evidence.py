"""Project the one reviewed Commons schedule from a private comparison run."""

import argparse
import json
import re
from collections import Counter
from pathlib import Path


HERE = Path(__file__).resolve().parent
OUTPUT = HERE / "published-schedules.json"
KINDS = ("exact", "fixed_offset", "flat_rate", "unexplained")
REASONS = ("different_payment_units", "multiple_posted_amounts", "other_difference")
TOTALS = ("hospital_codes", "payer_codes", "shared_codes", "hospital_only_codes", "payer_only_codes")
PUBLIC_FIELDS = (*TOTALS, "relationships", "exceptions", "offset_dollars", "offset_within_ten_cents")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def release():
    review = load(HERE / "schedule-release.json")
    hospital = review["hospital_source"]
    status = load(HERE.parent / "hospital-full-prices/file-status.json").get(hospital["url"], {})
    if status.get("full_price_status") != "indexed" or status.get("source_sha256") != hospital["sha256"]:
        raise ValueError("The reviewed hospital file and revision must be cleared")
    return review


def validate(payload, review):
    header = {key: value for key, value in review.items() if key != "expected"}
    if set(payload) != set(header) | set(PUBLIC_FIELDS) or any(payload[k] != v for k, v in header.items()):
        raise ValueError("Schedule has unreviewed metadata or extra fields")
    if any(type(payload[k]) is not int or payload[k] < 0 for k in (*TOTALS, "offset_dollars", "offset_within_ten_cents")):
        raise ValueError("Invalid code count")
    if any(payload[f"{side}_codes"] != payload["shared_codes"] + payload[f"{side}_only_codes"]
           for side in ("hospital", "payer")):
        raise ValueError("Source totals and overlap do not reconcile")
    groups = payload["relationships"]
    if [group["kind"] for group in groups] != list(KINDS):
        raise ValueError("Missing or reordered relationship groups")
    seen, counts, reasons = set(), {}, Counter()
    for group in groups:
        kind = group["kind"]
        if set(group) != {"kind", "count", "codes"} or group["count"] != len(group["codes"]):
            raise ValueError("Invalid relationship group")
        counts[kind] = group["count"]
        for row in group["codes"]:
            code = row["code"]
            keys = {"code", "reason"} if kind == "unexplained" else {"code"}
            if set(row) != keys or not re.fullmatch(r"MS-DRG:[1-9][0-9]{0,2}", code) or code in seen:
                raise ValueError("Invalid or duplicate DRG or unexpected source price field")
            seen.add(code)
            if kind == "unexplained":
                if row["reason"] not in REASONS:
                    raise ValueError("Invalid exception reason")
                reasons[row["reason"]] += 1
    if (len(seen) != payload["shared_codes"] or payload["exceptions"] != reasons
            or payload["offset_within_ten_cents"] > counts["fixed_offset"]):
        raise ValueError("Relationship and exception counts do not account for all shared codes")
    actual = {**payload, **counts, **dict.fromkeys(REASONS, 0), **reasons}
    if any(actual[key] != value for key, value in review["expected"].items()):
        raise ValueError("Results differ from the reviewed comparison")


def project(run, review):
    summary = load(run / "summary.json")
    pattern = summary["target_patterns"]["jefferson"]
    hospital, payer = review["hospital_source"], review["payer_source"]
    if pattern["hospital_file"] != hospital["sha256"] or pattern["payer_group"] != payer["group_id"]:
        raise ValueError("Private run does not contain the reviewed provider group and hospital revision")
    source, = [row for row in load(run / "source-inventory.json") if row["source_sha256"] == hospital["sha256"]]
    if source["date"] != hospital["date"] or source["source_url"] != hospital["url"] or review["site_id"] not in source["site_ids"]:
        raise ValueError("Hospital source evidence differs from the review")
    payer_row, = [row for row in summary["payer_profile"] if row["file"] == payer["file"]]
    if payer_row["compressed_sha256"] != payer["sha256"] or payer_row["date"] != payer["date"] or not payer_row["hash_checked"]:
        raise ValueError("Payer file evidence differs from the review")
    relationships = pattern["rate_relationships"]
    payload = {**{key: value for key, value in review.items() if key != "expected"},
               **{key: relationships[key] for key in PUBLIC_FIELDS}}
    validate(payload, review)
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, help="Private canonical analyzer output")
    parser.add_argument("--check", action="store_true", help="Verify the committed projection")
    args = parser.parse_args()
    if not args.run and not args.check:
        parser.error("Choose --run or --check")
    review = release()
    if args.check:
        existing = load(OUTPUT)
        if existing.keys() != {"version", "schedules"} or existing["version"] != 1:
            raise ValueError("Unexpected published schedule schema")
        current, = existing["schedules"]
        validate(current, review)
        if args.run and current != project(args.run, review):
            raise ValueError("The committed projection differs from this private run")
    else:
        data = {"version": 1, "schedules": [project(args.run, review)]}
        OUTPUT.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    print("One reviewed public schedule, 239 shared codes, accounting verified")


if __name__ == "__main__":
    main()
