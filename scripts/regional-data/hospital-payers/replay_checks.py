"""Compare a fresh canonical run with frozen private historical evidence."""

import csv
import gzip
import json
from collections import Counter, defaultdict
from decimal import Decimal


def require(condition, context):
    if not condition:
        raise ValueError(f"Historical replay differs: {context}")


def read_json(path):
    return json.loads(path.read_bytes())


def csv_records(path):
    with path.open(newline="", encoding="utf-8") as stream:
        return list(csv.DictReader(stream))


def check_historical_reports(output, historical):
    legacy_dir = historical["directory"]
    for name in historical["byte_comparisons"]:
        require((output / name).read_bytes() == (legacy_dir / name).read_bytes(), name)
    expected = read_json(legacy_dir / "summary.json")
    actual = read_json(output / "summary.json")
    new_payer_fields = {"compressed_sha256", "json_sha256", "date"}
    for part in actual["payer_profile"]:
        for field in new_payer_fields:
            part.pop(field)
    for target in actual["target_patterns"].values():
        target.pop("rate_relationships")
    require(actual == expected, "summary fields shared with the legacy report")


def check_published_panel(output, historical, spec, target):
    earlier = csv_records(historical["directory"] / spec["file"])
    evidence = {row["code"]: row for row in csv_records(output / "pattern-code-evidence.csv")
                if row["hospital"] == target}
    methods = Counter()
    shared = absent = 0
    for previous in earlier:
        code = f"MS-DRG:{int(previous['ms_drg'])}"
        actual = evidence.get(code)
        if not previous[spec["payer_column"]]:
            require(actual is None, f"{target} retained absence for {code}")
            absent += 1
            continue
        require(actual is not None, f"{target} panel missing {code}")
        for source in ("hospital", "payer"):
            earlier_value = Decimal(previous[spec[f"{source}_column"]])
            result_values = tuple(map(Decimal, actual[f"{source}_amounts"].split("|")))
            require(result_values == (earlier_value,), f"{target} {source} panel amount for {code}")
        methods[actual["hospital_methods"]] += 1
        shared += 1
    require(len(earlier) == shared + absent and shared == spec["shared"] and absent == spec["absent"],
            f"{target} panel membership")
    if "methods" in spec:
        require(dict(methods) == spec["methods"], f"{target} panel method counts and case-rate-only control")
    return {"input": len(earlier), "shared": shared, "absent": absent, "methods": dict(sorted(methods.items()))}


def check_identity_corroboration(expected, observations):
    by_pair = defaultdict(dict)
    for observed in observations:
        key = observed["ein"], observed["npi"]
        group = by_pair[key]
        family = observed["family"]
        group[family] = group.get(family, False) or bool(observed["institutional_blocks"])
    receipt = []
    for pair in expected:
        key = pair["ein"], pair["npi"]
        require(by_pair.get(key) == pair["families"], f"payer identity evidence for {pair['site_id']}")
        receipt.append({"site_id": pair["site_id"], "families": pair["families"]})
    return {"input": len(expected), "corroborated": len(receipt), "set_aside": 0,
            "distinct_eins": len({row["ein"] for row in expected}), "sites": receipt}


def check_pilot_coverage(historical, spec, pilot):
    site_rows = pilot.site_rows()
    expected = csv_records(historical["directory"] / spec["site_matches"])
    require([{key: str(value) for key, value in row.items()} for row in site_rows] == expected,
            "preexisting site-by-payer identity joins")
    pair_counts = pilot.family_pair_counts()
    require(pair_counts == spec["family_pair_counts"], "distinct pilot payer-family EIN–NPI pairs")
    current = [row for row in site_rows if row["current_inpatient"]]
    families = sorted(pair_counts)
    coverage = {}
    for family in (*families, "either"):
        scope = [row for row in current if row["family"] == family or family == "either"]
        has_npi = {row["site_id"] for row in scope if row["roster_npis"]}
        seen_npi = {row["site_id"] for row in scope if row["seen_roster_npis"]}
        paired = {row["site_id"] for row in scope if row["same_group_roster_pairs"]}
        coverage[family] = {"current_sites": len({row["site_id"] for row in scope}),
                            "with_recorded_npi": len(has_npi), "npi_seen": len(seen_npi),
                            "npi_recorded_absent": len(has_npi - seen_npi),
                            "no_admitted_npi": len({row["site_id"] for row in scope} - has_npi),
                            "same_group_ein_npi_seen": len(paired)}
    require(coverage == spec["coverage"], "current-site payer coverage totals")
    return {"site_family_rows": len(site_rows), "family_pair_counts": pair_counts, "coverage": coverage}


def affiliate_numbers(amount, ppo, all_networks, main_case):
    differences = sorted((payer_amount / amount - 1) * 100 for payer_amount in ppo)
    return {
        "jefferson_commercial_case_rate": str(amount),
        "independence_ppo_case_rates": "|".join(map(str, sorted(ppo))),
        "ppo_min_pct_delta": f"{differences[0]:.4f}" if differences else "",
        "ppo_max_pct_delta": f"{differences[-1]:.4f}" if differences else "",
        "any_ppo_exact": str(amount in ppo) if differences else "",
        "any_ppo_within_5pct": str(any(abs(value) <= 5 for value in differences)) if differences else "",
        "any_ppo_within_10pct": str(any(abs(value) <= 10 for value in differences)) if differences else "",
        "all_observed_network_case_rates": "|".join(map(str, sorted(all_networks))),
        "plain_ibc_ppo_case_rate": "|".join(map(str, sorted(main_case))),
    }


def extract_rows(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        yield from map(json.loads, stream)


def check_affiliates(output, historical, spec):
    expected = csv_records(historical["directory"] / spec["file"])
    codes = {f"MS-DRG:{int(row['ms_drg'])}" for row in expected}
    hospital = defaultdict(set)
    plan_keys = {tuple(label) for label in (spec["main"], *spec["affiliates"])}
    hospital_path = output / "hospital-rates" / f'{spec["hospital_sha256"]}.jsonl.gz'
    for row in extract_rows(hospital_path):
        plan = row["payer"], row["plan"]
        if (row["code"] in codes and plan in plan_keys and row["setting"].lower() == "inpatient"
                and row["billing_class"].lower() == "facility" and row["method"].lower() == "case rate"
                and not (row["modifier"] or row["percentage"] or row["algorithm_present"])):
            amount = Decimal(row["amount"])
            if amount > 0:
                hospital[plan, row["code"]].add(amount)
    ppo, networks = defaultdict(set), defaultdict(set)
    for row in extract_rows(output / "payer-rates.jsonl.gz"):
        if (row["code"] in codes and row["carrier"] == spec["family"]
                and (row["ein"], row["npi"]) == (spec["ein"], spec["npi"])
                and row["arrangement"] == "bundle" and row["billing_class"] == "institutional"
                and row["setting"] == "inpatient" and row["method"] == "negotiated" and not row["modifiers"]):
            amount = Decimal(row["amount"])
            if amount > 0:
                networks[row["code"]].add(amount)
                if row["network"] == spec["network"]:
                    ppo[row["code"]].add(amount)
    identical = main_case_rows = 0
    for row in expected:
        code = f"MS-DRG:{int(row['ms_drg'])}"
        left, right = (hospital[tuple(plan), code] for plan in spec["affiliates"])
        require(left == right and len(left) == 1, f"Jefferson affiliate schedules for {code}")
        main_case = hospital[tuple(spec["main"]), code]
        fields = affiliate_numbers(next(iter(left)), ppo[code], networks[code], main_case)
        require(all(row[key] == value for key, value in fields.items()), f"Jefferson historical affiliate panel for {code}")
        identical += 1
        main_case_rows += bool(main_case)
    return {"codes": len(codes), "identical_affiliate_codes": identical, "main_ppo_case_rate_only_codes": main_case_rows}


def verify_historical_replay(output, fixture_file, fixture, observations, target_reports, flat_amount, pilot=None):
    historical = fixture["legacy_reports"] | {"directory": fixture_file.parent / fixture["legacy_reports"]["directory"]}
    check_historical_reports(output, historical)
    panes = {target: check_published_panel(output, historical, spec, target)
             for target, spec in fixture["panels"].items()}
    jefferson = target_reports["jefferson"]["rate_relationships"]
    groups = {bucket["kind"]: bucket["count"] for bucket in jefferson["relationships"]}
    fixture_jefferson = fixture["jefferson"]
    require(groups == fixture_jefferson["relationship_counts"], "Jefferson full-group relationships")
    require(jefferson["shared_codes"] == fixture_jefferson["shared_codes"], "Jefferson full-group denominator")
    require(jefferson["exceptions"] == fixture_jefferson["exceptions"], "Jefferson full-group exception counts")
    require(jefferson["offset_within_ten_cents"] == fixture_jefferson["offset_within_ten_cents"],
            "Jefferson tight-window agreement count")
    hup = target_reports["hup"]
    hup_counts = {"payer_codes": hup["payer_codes"], "shared_codes": hup["shared_codes"],
                  "flat_payer_codes": len(hup[f"payer_{flat_amount}_codes"]),
                  "flat_shared_codes": len(hup[f"payer_{flat_amount}_shared_codes"])}
    require(hup_counts == fixture["hup"], "HUP full-group denominator and flat-payer counts")
    receipt = {"legacy_reports_matched": len(historical["byte_comparisons"]), "panels": panes,
               "jefferson": fixture_jefferson, "hup": hup_counts,
               "identity": check_identity_corroboration(fixture["identity_pairs"], observations)}
    if pilot is not None:
        receipt["pilot_coverage"] = check_pilot_coverage(historical, fixture["pilot_coverage"], pilot)
    if "affiliate_panel" in fixture:
        receipt["jefferson_affiliate_panel"] = check_affiliates(output, historical, fixture["affiliate_panel"])
    return receipt
