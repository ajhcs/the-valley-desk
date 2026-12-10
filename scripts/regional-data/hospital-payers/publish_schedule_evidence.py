"""Project the one reviewed Commons schedule from a private comparison run."""

import argparse
import json
import re
from collections import Counter
from pathlib import Path


HERE = Path(__file__).resolve().parent
OUTPUT = HERE / "published-schedules.json"
KINDS = ("exact", "fixed_offset", "fixed_ratio", "flat_rate", "unexplained")
RATIO_BASES = ("exact_source_precision", "posted_case_three_decimals")
REASONS = ("different_payment_units", "multiple_posted_amounts", "other_difference")
TOTALS = ("hospital_codes", "payer_codes", "shared_codes", "hospital_only_codes", "payer_only_codes")
PUBLIC_FIELDS = (*TOTALS, "relationships", "exceptions")
OFFSET_FIELDS = ("offset_dollars", "offset_within_ten_cents")
HEADER_FIELDS = {"id", "site_id", "hospital", "payer", "hospital_plan", "hospital_source", "payer_source"}
HOSPITAL_FIELDS = {"source_id", "record_id", "date", "sha256", "url", "publisher_page"}
PAYER_FIELDS = {"date", "sha256", "index_url", "file", "group_id", "provider_pointer", "network_label", "publication_scope"}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def release():
    review = load(HERE / "schedule-release.json")
    hospital = review["hospital_source"]
    status = load(HERE.parent / "hospital-full-prices/file-status.json").get(hospital["url"], {})
    if status.get("full_price_status") != "indexed" or status.get("source_sha256") != hospital["sha256"]:
        raise ValueError("The reviewed hospital file and revision must be cleared")
    return review


def source_group(record):
    source = record.get("payer_source")
    group = source.get("group_id") if isinstance(source, dict) else None
    if type(group) is int and 0 <= group < 2**53:
        return str(group)
    if isinstance(group, str) and re.fullmatch(r"0|[1-9][0-9]*", group):
        return group
    raise ValueError("Schedule must identify a valid file-local provider group")


def public_fields(review):
    return (*PUBLIC_FIELDS, *(key for key in OFFSET_FIELDS if key in review["expected"]))


def validate(payload, review):
    source_group(review)
    source_group(payload)
    expected = review["expected"]
    header = {key: value for key, value in review.items() if key != "expected"}
    payer = header["payer_source"]
    hospital = header.get("hospital_source", {})
    if (not isinstance(hospital, dict) or set(header) - HEADER_FIELDS
            or set(payer) - PAYER_FIELDS or set(hospital) - HOSPITAL_FIELDS):
        raise ValueError("Unsupported fields in reviewed source metadata")
    labels = (header.keys() - {"hospital_source", "payer_source"})
    if (any(not isinstance(header[key], str) for key in labels)
            or any(not isinstance(value, str) for value in hospital.values())
            or any(not isinstance(value, str) for key, value in payer.items() if key != "group_id")):
        raise ValueError("Invalid reviewed source metadata")
    if not payer.get("file", "").strip() or not re.fullmatch(r"[0-9a-f]{64}", payer.get("sha256", "")):
        raise ValueError("Reviewed provider group requires a pinned payer file and digest")
    if set(payload) != set(header) | set(public_fields(review)) or any(payload[k] != v for k, v in header.items()):
        raise ValueError("Schedule has unreviewed metadata or extra fields")
    within = payload.get("offset_within_ten_cents", 0)
    code_counts = [payload[key] for key in TOTALS] + [within]
    if any(type(value) is not int or value < 0 for value in code_counts):
        raise ValueError("Invalid code count")
    if any(payload[f"{side}_codes"] != payload["shared_codes"] + payload[f"{side}_only_codes"]
           for side in ("hospital", "payer")):
        raise ValueError("Source totals and overlap do not reconcile")
    groups = payload["relationships"]
    kinds = [group["kind"] for group in groups]
    if kinds != [kind for kind in KINDS if kind != "fixed_ratio" or kind in kinds]:
        raise ValueError("Missing or reordered relationship groups")
    if ("fixed_ratio" in kinds) != ("ratio_basis" in expected):
        raise ValueError("Schedule must pin the reviewed ratio basis")
    seen, counts, reasons = set(), {}, Counter()
    ratio_basis = None
    for group in groups:
        kind = group["kind"]
        keys = {"kind", "count", "codes"}
        if kind == "fixed_ratio":
            keys.add("ratio_basis")
            ratio_basis = group.get("ratio_basis")
            if ratio_basis not in RATIO_BASES or ratio_basis != expected["ratio_basis"]:
                raise ValueError("Invalid or unreviewed ratio basis")
        if set(group) != keys or type(group["count"]) is not int or group["count"] != len(group["codes"]):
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
    if len(seen) != payload["shared_codes"] or payload["exceptions"] != reasons or within > counts["fixed_offset"]:
        raise ValueError("Relationship and exception counts do not account for all shared codes")
    if "offset_dollars" in payload and (
        type(payload["offset_dollars"]) is not int or not payload["offset_dollars"] or not counts["fixed_offset"]
    ):
        raise ValueError("A reviewed derived offset requires a nonzero dollar gap and supporting codes")
    actual = {**payload, **counts, **dict.fromkeys(REASONS, 0), **reasons}
    actual["ratio_basis"] = ratio_basis
    if any(key not in actual or actual[key] != value for key, value in expected.items()):
        raise ValueError("Results differ from the reviewed comparison")


def project(run, review):
    from compare_rates import PPO_FILE

    summary = load(run / "summary.json")
    pattern = summary["target_patterns"]["jefferson"]
    hospital, payer = review["hospital_source"], review["payer_source"]
    # The historical target receipt uses the file pinned in the analyzer.
    if (payer["file"] != PPO_FILE or pattern["hospital_file"] != hospital["sha256"]
            or str(pattern["payer_group"]) != source_group(review)):
        raise ValueError("Private run does not contain the reviewed payer file, provider group and hospital revision")
    source, = [row for row in load(run / "source-inventory.json") if row["source_sha256"] == hospital["sha256"]]
    if source["date"] != hospital["date"] or source["source_url"] != hospital["url"] or review["site_id"] not in source["site_ids"]:
        raise ValueError("Hospital source evidence differs from the review")
    payer_row, = [row for row in summary["payer_profile"] if row["file"] == payer["file"]]
    if payer_row["compressed_sha256"] != payer["sha256"] or payer_row["date"] != payer["date"] or not payer_row["hash_checked"]:
        raise ValueError("Payer file evidence differs from the review")
    relationships = pattern["rate_relationships"]
    payload = {**{key: value for key, value in review.items() if key != "expected"},
               **{key: relationships[key] for key in public_fields(review)}}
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
