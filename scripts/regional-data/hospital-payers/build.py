"""Classify each observed hospital payer and plan name by payer, line of business and product."""
import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATUSES = ("matched", "reviewed", "conflict", "unmatched")
# Lines that the Transparency in Coverage rule covers. Other lines have no payer-posted file.
PAYER_FILE_LINES = {"commercial", "exchange"}


def normalize(text):
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def read_lines(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def load_rules(path=HERE / "rules.json", payers_path=HERE / "payers.json"):
    rules = json.loads(path.read_text(encoding="utf-8"))
    payers = {payer["id"]: payer for payer in json.loads(payers_path.read_text(encoding="utf-8"))}
    for rule in rules["payer_rules"]:
        if rule["payer"] not in payers or rule["tier"] not in ("specific", "generic"):
            raise ValueError(f"Invalid payer rule {rule}")
    for rule in rules["line_rules"]:
        if rule["line"] not in rules["line_precedence"]:
            raise ValueError(f"Line rule without a precedence: {rule}")
    for group in ("payer_rules", "line_rules", "product_rules"):
        for rule in rules[group]:
            rule["regex"] = re.compile(rule["pattern"])
    return rules, payers


def match_payer(rules, payer, plan):
    """Return (payer ids, field). Specific rules outrank generic ones and the payer name outranks the plan name.

    Every rule in a tier is tried, so the result does not depend on rule order.
    """
    for tier in ("specific", "generic"):
        for field, text in (("payer_name", payer), ("plan_name", plan)):
            found = {rule["payer"] for rule in rules["payer_rules"]
                     if rule["tier"] == tier and rule.get("field", field) == field and rule["regex"].search(text)}
            if found:
                return found, field
    return set(), None


def match_line(rules, text):
    found = {rule["line"] for rule in rules["line_rules"] if rule["regex"].search(text)}
    if {"medicare-advantage", "medicaid-managed"} <= found:
        found.add("dual-eligible")
    return next((line for line in rules["line_precedence"] if line in found), "unspecified")


def payer_file_scope(line):
    """True or False when the line settles it; None when the name gives no line."""
    return None if line == "unspecified" else line in PAYER_FILE_LINES


def classify(rules, payer_name, plan_name):
    payer, plan = normalize(payer_name), normalize(plan_name)
    ids, field = match_payer(rules, payer, plan)
    # A plan name can cite another organization, such as the local Blue plan
    # whose contract prices an out-of-area member. Keep that reference visible.
    cited = {rule["payer"] for rule in rules["payer_rules"]
             if rule["tier"] == "specific" and "field" not in rule and rule["regex"].search(plan)} - ids
    text = f"{payer} | {plan}"
    row = {
        "payer_name": payer_name, "plan_name": plan_name,
        "status": "matched" if len(ids) == 1 else "conflict" if ids else "unmatched",
        "payer": next(iter(ids)) if len(ids) == 1 else None,
        "candidates": sorted(ids) if len(ids) > 1 else [],
        "matched_on": field,
        "plan_cites": sorted(cited) if field == "payer_name" else [],
        "line": match_line(rules, text),
        "products": sorted({rule["product"] for rule in rules["product_rules"] if rule["regex"].search(text)}),
    }
    row["in_payer_file_scope"] = payer_file_scope(row["line"])
    return row


def build(observed, rules, payers, reviewed):
    decisions = {}
    for row in reviewed:
        key = row["payer_name"], row["plan_name"]
        if key in decisions or row["payer"] not in payers or not row["source_url"].startswith("https://") or not row["basis"]:
            raise ValueError(f"Invalid reviewed decision {row}")
        decisions[key] = row
    files, records = defaultdict(set), Counter()
    for row in observed:
        key = row["payer_name"], row["plan_name"]
        files[key].add(row["source_sha256"])
        records[key] += row["records"]
    unused = decisions.keys() - files.keys()
    if unused:
        raise ValueError(f"Reviewed decisions for names no file uses: {sorted(unused)}")
    aliases = []
    for key in sorted(files):
        row = classify(rules, *key)
        if key in decisions:
            decision = decisions[key]
            row.update(status="reviewed", payer=decision["payer"], candidates=[], matched_on=None,
                       line=decision.get("line", row["line"]))
            comparison = decision.get("rate_comparison")
            if comparison and comparison["hospital_source_sha256"] in files[key]:
                row["rate_comparison"] = {
                    **comparison, "source_url": decision["source_url"], "basis": decision["basis"],
                }
        row["in_payer_file_scope"] = payer_file_scope(row["line"])
        row["files"], row["records"] = len(files[key]), records[key]
        aliases.append(row)
    return aliases


def summarize(aliases, observed):
    summary = {"pairs": len(aliases), "file_pairs": len(observed), "records": sum(r["records"] for r in observed)}
    for field in ("status", "line"):
        summary[field] = {
            value: {"pairs": sum(a[field] == value for a in aliases),
                    "file_pairs": sum(a["files"] for a in aliases if a[field] == value),
                    "records": sum(a["records"] for a in aliases if a[field] == value)}
            for value in sorted({a[field] for a in aliases})
        }
    summary["payer"] = {
        payer: {"pairs": sum(a["payer"] == payer for a in aliases),
                "file_pairs": sum(a["files"] for a in aliases if a["payer"] == payer)}
        for payer in sorted({a["payer"] for a in aliases if a["payer"]})
    }
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail when the checked-in outputs are stale.")
    args = parser.parse_args()
    rules, payers = load_rules()
    observed = read_lines(HERE / "observed.jsonl")
    aliases = build(observed, rules, payers, read_lines(HERE / "reviewed.jsonl"))
    outputs = {
        "aliases.jsonl": "".join(json.dumps(a, ensure_ascii=False, separators=(",", ":")) + "\n" for a in aliases),
        "summary.json": json.dumps(summarize(aliases, observed), ensure_ascii=False, indent=1) + "\n",
    }
    for name, text in outputs.items():
        path = HERE / name
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"{name} is stale; run build.py")
        else:
            path.write_text(text, encoding="utf-8")
    status = Counter(a["status"] for a in aliases)
    print(f"{len(aliases)} pairs: " + ", ".join(f"{status[s]} {s}" for s in STATUSES))


if __name__ == "__main__":
    main()
