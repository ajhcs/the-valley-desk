"""Map reviewed hospital aliases to payer-index and embedded-label leads."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re

from payer_index import canonical_json, ledger, normalized, private_output


HERE = Path(__file__).resolve().parent
FAMILY = {"highmark": "highmark-pa", "independence": "independence"}
JOIN_PAYERS = {"highmark", "horizon"}
GENERIC_PLAN_LABELS = {
    "", "all", "all plans", "any", "any plan", "commercial", "commercial plan", "epo",
    "hmo", "indemnity", "other", "plan", "pos", "ppo", "unknown",
}
PERSONAL_CHOICE_SOURCE = "https://www.ibx.com/find-a-plan/individuals-and-families/ibx-health-plans/health-plans/personal-choice-ppo-plans.html"
KEYSTONE_PROACTIVE_SOURCE = "https://www.ibx.com/resources/for-providers/tools-and-resources/tiered-and-defined-network-products/keystone-hmo-proactive.html"
AFFILIATE_SOURCES = [
    "https://www.mainlinehealth.org/employees",
    "https://www.jefferson.edu/content/dam/academic/skmc/documents/skmc-benefits-2026-bargaining-residents.pdf",
]
HISTORICAL_FIXED_OFFSET_ALIAS = ("IBC", "JCC001 PPO")
HIGHMARK_PREFIX = re.compile(r"^highmark(?: blue (?:cross blue shield|shield)(?: of pennsylvania)?)? ")
HORIZON_TERMINOLOGY = (
    ("omnia", r"\bomnia\b", ("OMT1", "OMT2")),
    ("blue_hpn", r"\b(?:hpn|blue high performance network|garden state plan)\b", ("OEX1", "OEX2")),
    ("indemnity", r"\bindemnity\b", ("TRAD:INDEMNITY",)),
    ("traditional", r"\btraditional\b", ("TRAD:INDEMNITY", "TRAD:PPO")),
    ("advantage_epo", r"\b(?:advantage epo|epo advantage)\b", ("AEPO",)),
    ("managed", r"\b(?:managed|pos|direct access|nj ?direct|shbp|hmo)\b", ("AEPO", "MCEX", "MGCN")),
    ("ppo_or_epo", r"\b(?:ppo|epo)\b", ("TRAD:PPO",)),
)


def jsonl(path):
    with path.open(encoding="utf-8") as src:
        yield from map(json.loads, src)


def alias_key(row):
    return row["payer_name"], row["plan_name"]


def document_lead(alias):
    if alias["payer"] != "independence":
        return None
    text = normalized(" ".join(alias_key(alias))).replace("-", " ")
    if re.search(r"\bkeystone (?:hmo|health plan east)\b", text) and re.search(r"\bproactive\b", text):
        return {
            "source_url": KEYSTONE_PROACTIVE_SOURCE,
            "basis": "Issuer documents three benefit tiers; the retained inter-plan files label two",
            "labels": ("Independence HMO Proactive Preferred", "Independence HMO Proactive Enhanced"),
            "documented_tiers_without_matching_retained_label": ["Standard"],
        }
    if re.search(r"\bpersonal +choice\b", text) and re.search(r"\bppo\b", text):
        return {
            "source_url": PERSONAL_CHOICE_SOURCE,
            "basis": "Issuer documents the branded PPO product family",
            "labels": ("Independence PPO", "Independence PPO Limited"),
        }
    return None


def candidate_inputs(plans, files, links):
    plan_by_key = {row["plan_key"]: row for row in plans if row["identity_status"] == "complete"}
    indexed_files = {(row["index_sha256"], row["unsigned_url"]): row for row in files}
    file_by_network = defaultdict(set)
    file_by_plan_label = defaultdict(set)
    plan_keys_by_label = defaultdict(set)
    plan_keys_by_file = defaultdict(set)
    file_families = {}
    for key, file in indexed_files.items():
        if retained := file["retained_payload"]:
            file_families[key] = retained["family"]
            for label in retained["embedded_labels"]:
                file_by_network[retained["family"], normalized(label)].add(key)
    for link in links:
        plan_key = link["plan_key"]
        if plan_key not in plan_by_key:
            continue
        file_key = link["index_sha256"], link["unsigned_url"]
        if file_key not in indexed_files:
            raise ValueError("Index link references a missing file")
        plan_keys_by_file[file_key].add(plan_key)
        if file_key in file_families:
            label_key = file_families[file_key], normalized(plan_by_key[plan_key]["plan_name"])
            file_by_plan_label[label_key].add(file_key)
            plan_keys_by_label[label_key].add(plan_key)
    return (
        plan_by_key, indexed_files, file_by_network, file_by_plan_label,
        plan_keys_by_label, plan_keys_by_file,
    )


def network_leads(alias, indexes):
    plans, files, by_network, by_plan_label, plan_keys_by_label, plan_keys_by_file = indexes
    family = FAMILY[alias["payer"]]
    label = normalized(alias["plan_name"])
    evidence = defaultdict(set)
    exact_plans = plan_keys_by_label.get((family, label), ()) if label not in GENERIC_PLAN_LABELS else ()
    if label not in GENERIC_PLAN_LABELS:
        for key in by_network.get((family, label), ()):
            for network in files[key]["retained_payload"]["embedded_labels"]:
                if normalized(network) == label:
                    evidence[network].add(("exact_embedded_network_text", key, ""))
        for key in by_plan_label.get((family, label), ()):
            for network in files[key]["retained_payload"]["embedded_labels"]:
                evidence[network].add(("co_listed_file_after_exact_index_plan_text", key, ""))
    if lead := document_lead(alias):
        for candidate in lead["labels"]:
            name = normalized(candidate)
            for key in by_network.get((family, name), ()):
                for network in files[key]["retained_payload"]["embedded_labels"]:
                    if normalized(network) == name:
                        evidence[network].add(("issuer_document_product_family", key, lead["source_url"]))

    candidates = []
    for network, witnesses in sorted(evidence.items()):
        files_for_network = sorted({key for _, key, _ in witnesses})
        candidates.append({
            "network_label": network,
            "status": "candidate",
            "evidence": [
                {
                    "kind": reason, "index_sha256": key[0], "unsigned_url": key[1],
                    "payload_sha256": files[key]["retained_payload"]["payload_sha256"],
                    "provider_label_pointer": files[key]["retained_payload"]["embedded_labels"].get(network),
                    **({"document_url": source} if source else {}),
                }
                for reason, key, source in sorted(witnesses)
            ],
            "source_file_count": len(files_for_network),
            "index_plan_records_on_evidence_files": len({
                plan_key for key in files_for_network for plan_key in plan_keys_by_file[key]
            }),
        })
    return candidates, [
        {
            "plan_key": key, "index_sha256": plans[key]["index_sha256"],
            "plan_name": plans[key]["plan_name"], "issuer_name": plans[key]["issuer_name"],
            "status": "candidate", "evidence": "exact_index_plan_text_on_retained_payer_file",
        }
        for key in sorted(exact_plans)
    ]


def product_text(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.casefold()))


def joined_network_inputs(joins):
    """Keep Highmark product titles and Horizon's exact linked file-set families."""
    products, families = defaultdict(list), defaultdict(list)
    seen = set()
    for row in joins:
        occurrence = row["index_sha256"], row["plan_pointer"]
        if occurrence in seen:
            raise ValueError("Duplicate payer join plan occurrence")
        seen.add(occurrence)
        if row["payer"] == "highmark":
            products[product_text(row["product_name"])].append(row)
        elif row["payer"] == "horizon":
            sets = tuple(sorted({
                key for file in row["files"] if file["current"] for key in file["file_set_keys"]
            }))
            families[sets].append(row)
        else:
            raise ValueError("Unknown payer in code and file join receipts")
    return products, families


def horizon_terminology(alias):
    """Use hospital wording as a lead onto file-set keys defined in the pilot."""
    for field in ("plan_name", "payer_name"):
        text = product_text(alias[field])
        for term, pattern, file_sets in HORIZON_TERMINOLOGY:
            if not re.search(pattern, text):
                continue
            ambiguity = "broad"
            if term == "omnia":
                tier = re.search(r"\btier ?([12])\b", text)
                if tier:
                    file_sets, ambiguity = (f"OMT{tier[1]}",), "named_tier"
                else:
                    ambiguity = "tier_unspecified"
            return {"term": term, "hospital_field": field, "file_set_keys": file_sets, "ambiguity": ambiguity}
    return None


def horizon_leads(alias, families, terminology):
    label = normalized(alias["plan_name"])
    exact = [
        (family, row) for family, plans in families.items() for row in plans
        if label not in GENERIC_PLAN_LABELS and label == normalized(row["plan_name"])
    ]
    if exact or not terminology:
        return exact
    wanted = set(terminology["file_set_keys"])
    return [(family, row) for family, plans in families.items() if wanted.intersection(family) for row in plans]


def in_joined_file_scope(payer, row, file, terminology):
    if payer == "highmark":
        if row["status"] != "agreeing_local_code":
            return False
        if not row["network_code"] or file["file_code"] != row["network_code"]:
            raise ValueError("Highmark file code differs in an agreeing join receipt")
        return True
    if terminology and terminology["ambiguity"] == "named_tier":
        if tuple(file["file_set_keys"]) != terminology["file_set_keys"]:
            return False
    return file["current"]


def join_receipt_labels(payer, file):
    if payer == "highmark":
        verified = file["label_status"] in {"single_label", "multiple_labels"} and file.get("payload_sha256")
    else:
        verified = file["label_status"] == "single_label" and file.get("provider_references_complete")
    labels = file["embedded_labels"]
    if not verified:
        return {}
    if payer == "horizon" and len(labels) != 1:
        raise ValueError("Verified Horizon file must carry a single Horizon network label")
    if not labels or any(not pointer for pointer in labels.values()) or not file["index_file_pointer"]:
        raise ValueError("Verified payer join is missing a file or embedded-label pointer")
    return labels


def joined_network_leads(alias, joins):
    products, families = joins
    payer = alias["payer"]
    terminology = horizon_terminology(alias) if payer == "horizon" else None
    if payer == "highmark":
        names = [product_text(name) for name in (alias["plan_name"], alias["payer_name"])]
        plan_leads = []
        for name in names:
            for product in (name, HIGHMARK_PREFIX.sub("", name)):
                if product not in GENERIC_PLAN_LABELS and product in products:
                    plan_leads = [((), row) for row in products[product]]
                    break
            if plan_leads:
                break
    else:
        plan_leads = horizon_leads(alias, families, terminology)

    plans, networks, unresolved = [], defaultdict(list), defaultdict(set)
    lead_kind = "highmark_code_join" if payer == "highmark" else "horizon_file_family_join"
    for family, row in sorted(plan_leads, key=lambda lead: (lead[1]["index_sha256"], lead[1]["plan_pointer"])):
        source_plan = {
            "plan_key": row["plan_key"], "plan_name": row["plan_name"], "index_sha256": row["index_sha256"],
            "identity_status": row["identity_status"], "plan_pointer": row["plan_pointer"],
        }
        path = ({"product_name": row["product_name"], "network_code": row["network_code"]}
                if payer == "highmark" else {"file_family_keys": list(family)})
        plans.append(source_plan | path | {"join_status": row["status"], "status": "candidate"})
        for file in row["files"]:
            if not in_joined_file_scope(payer, row, file, terminology):
                continue
            labels = join_receipt_labels(payer, file)
            if not labels:
                if not file["index_file_pointer"]:
                    raise ValueError("Unresolved payer join is missing a file pointer")
                unresolved_key = (
                    row["index_sha256"], file["unsigned_url"],
                    tuple(sorted(file["file_set_keys"])), file["label_status"],
                )
                unresolved[unresolved_key].add((file["index_file_pointer"], row["plan_pointer"]))
            for network, pointer in labels.items():
                networks[network].append(source_plan | path | {
                    "kind": lead_kind, "index_file_pointer": file["index_file_pointer"],
                    "unsigned_url": file["unsigned_url"], "file_set_keys": file["file_set_keys"],
                    "provider_label_pointer": pointer, "label_status": file["label_status"],
                } | {key: file[key] for key in (
                    "payload_sha256", "compressed_sha256", "payload_updated_on", "filename_date",
                    "acquisition_status", "provider_section_sha256", "compressed_prefix_sha256",
                    "acquired_on", "provider_references_complete", "read_complete",
                ) if file.get(key) is not None})
    candidates = [{
        "network_label": network,
        "status": "candidate",
        "evidence": sorted(witnesses, key=canonical_json),
        "source_file_count": len({(row["index_sha256"], row["unsigned_url"]) for row in witnesses}),
        "supporting_plan_occurrences": len({(row["index_sha256"], row["plan_pointer"]) for row in witnesses}),
    } for network, witnesses in sorted(networks.items())]
    unresolved_files = [{
        "index_sha256": index_sha, "unsigned_url": url,
        "file_set_keys": list(file_sets), "label_status": status,
        "index_file_pointers": sorted({file_pointer for file_pointer, _ in pointers}),
        "plan_pointers": sorted({plan_pointer for _, plan_pointer in pointers}),
    } for (index_sha, url, file_sets, status), pointers in sorted(unresolved.items())]
    context = [{"status": "hospital_terminology_lead", "hospital_terminology": terminology}] if terminology else []
    return candidates, plans, context, unresolved_files


def historical_fixed_offset_context(alias, comparison):
    if (
        "fixed_offset" not in comparison
        or alias_key(alias) != HISTORICAL_FIXED_OFFSET_ALIAS
        or alias["status"] != "reviewed"
        or alias["in_payer_file_scope"] is not True
    ):
        return {}
    for decision in jsonl(HERE / "reviewed.jsonl"):
        if alias_key(decision) != HISTORICAL_FIXED_OFFSET_ALIAS:
            continue
        if (alias["payer"], alias["line"]) != (decision["payer"], decision["line"]):
            return {}
        evidence = decision["rate_comparison"]
        approved = evidence | {"source_url": decision["source_url"], "basis": decision["basis"]}
        if canonical_json(comparison) == canonical_json(approved):
            return {
                "fixed_offset": evidence["fixed_offset"],
                "payer_file_scope": evidence["payer_file_scope"],
                "reviewed_comparison_basis": decision["basis"],
            }
    return {}


def reviewed_context(alias, scopes):
    comparison = alias.get("rate_comparison") or {}
    source_sha = comparison.get("hospital_source_sha256")
    hints = []
    for sha in scopes:
        if sha != source_sha:
            continue
        if alias["payer_name"] in {"IBC Employee Benefit", "IBC Main Line Health"}:
            hints.append({
                "hospital_source_sha256": sha,
                "status": "unconfirmed_document_product_lead",
                "label": "DVACO / Independence Administrators",
                "sources": AFFILIATE_SOURCES,
            })
        else:
            context = {
                "hospital_source_sha256": sha,
                "status": "comparison_context_only",
                "network_label": comparison.get("compared_network") or comparison.get("network"),
                "source_url": comparison["source_url"],
            }
            context.update(historical_fixed_offset_context(alias, comparison))
            hints.append(context)
    return hints


def alias_evidence(aliases, observed, indexes, joins=None):
    scopes, scoped_counts = defaultdict(set), Counter()
    for row in observed:
        key = alias_key(row)
        if row["source_sha256"] in scopes[key]:
            raise ValueError("Duplicate hospital alias source occurrence")
        scopes[key].add(row["source_sha256"])
        scoped_counts[key] += 1
    aliases_by_key = {alias_key(row): row for row in aliases}
    if len(aliases_by_key) != len(aliases) or aliases_by_key.keys() != scopes.keys():
        raise ValueError("Hospital alias inventory and source observations differ")

    managed_payers = set(FAMILY) | JOIN_PAYERS if joins is not None else FAMILY
    rows, conflicts, aside = [], [], Counter()
    outcomes, lines, source_occurrences = defaultdict(Counter), defaultdict(Counter), Counter()
    literal_outcomes = defaultdict(lambda: defaultdict(set))
    for key, alias in sorted(aliases_by_key.items()):
        scope = sorted(scopes[key])
        if len(scope) != alias["files"]:
            raise ValueError("Hospital alias source file count differs")
        payer = alias["payer"]
        if alias["status"] == "conflict":
            conflicts.append({
                "hospital_payer_name": key[0], "hospital_plan_name": key[1], "status": "unresolved_payer",
                "payer_candidates": alias["candidates"], "hospital_source_sha256s": scope,
                "network_candidates": [], "outcome": "none",
            })
            continue
        if payer not in managed_payers:
            aside["other_or_unassigned_payer"] += 1
            continue
        join_context, unresolved_files = [], []
        if alias["in_payer_file_scope"] is False:
            candidates, plan_candidates = [], []
            reason = "explicit_other_line"
        else:
            if joins is not None and payer in JOIN_PAYERS:
                candidates, plan_candidates, join_context, unresolved_files = joined_network_leads(alias, joins)
            else:
                candidates, plan_candidates = network_leads(alias, indexes)
            if candidates:
                reason = "candidate_network_evidence"
            elif joins is not None and payer in JOIN_PAYERS and plan_candidates:
                reason = "plan_lead_without_verified_network"
            elif normalized(key[1]) in GENERIC_PLAN_LABELS:
                reason = "generic_or_blank_plan_without_document_evidence"
            else:
                reason = "no_candidate_in_retained_evidence"
        outcome = "none" if not candidates else "one_unconfirmed" if len(candidates) == 1 else "several_candidates"
        if outcome == "one_unconfirmed" and unresolved_files:
            outcome, reason = "incomplete_candidate_scope", "unresolved_linked_network_files"
        outcomes[payer][outcome] += 1
        literal_outcomes[payer][key[1]].add(outcome)
        lines[payer][reason] += 1
        source_occurrences[payer] += scoped_counts[key]
        context = reviewed_context(alias, scope)
        if alias["in_payer_file_scope"] is not False and (lead := document_lead(alias)):
            context.append({key: value for key, value in lead.items() if key != "labels"}
                           | {"status": "issuer_product_scope_only"})
        context.extend(join_context)
        rows.append({
            "hospital_payer_name": key[0], "hospital_plan_name": key[1], "canonical_payer": payer,
            "hospital_source_sha256s": scope, "line_of_business": alias["line"],
            "scope_classification": alias["in_payer_file_scope"], "status": alias["status"],
            "outcome": outcome, "reason": reason, "network_candidates": candidates,
            "candidate_index_plans": plan_candidates, "context": context,
            "confirmed_networks": [],
            **({"unresolved_network_files": unresolved_files} if unresolved_files else {}),
        })
    counts = {}
    for payer in sorted(managed_payers):
        amount = sum(row["canonical_payer"] == payer for row in rows)
        literal_names = len(literal_outcomes[payer])
        name_dispositions = Counter(
            next(iter(dispositions)) if len(dispositions) == 1 else "mixed_alias_outcomes"
            for dispositions in literal_outcomes[payer].values()
        )
        if sum(name_dispositions.values()) != literal_names:
            raise ValueError("Literal plan-name outcomes do not reconcile")
        counts[payer] = {
            "resolved_aliases": amount, "alias_source_file_occurrences": source_occurrences[payer],
            "outcomes": {"one_confirmed": 0, **dict(sorted(outcomes[payer].items()))},
            "reasons": dict(sorted(lines[payer].items())),
            "unresolved_conflicts_naming_payer": sum(payer in row["payer_candidates"] for row in conflicts),
            "literal_plan_name_rollup": {
                "aliases_to_literal_names": ledger(
                    amount, literal_names, {"additional_alias_same_literal_name": amount - literal_names},
                ),
                "outcomes": dict(sorted(name_dispositions.items())),
            },
        }
        if sum(outcomes[payer].values()) != amount or sum(lines[payer].values()) != amount:
            raise ValueError("Alias outcomes do not reconcile")
    return rows, conflicts, {
        "aliases": ledger(len(aliases), len(rows), {**aside, "unresolved_payer": len(conflicts)}),
        "payers": counts,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tables", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--alias-dir", type=Path, default=HERE)
    parser.add_argument("--join-tables", type=Path, help="Canonical code and file join receipt directory.")
    parser.add_argument("--confirmation-input", type=Path,
                        help="Private dated cohort, indexed plan links, membership receipt and billing scopes.")
    parser.add_argument("--terminology", type=Path, default=HERE / "network-terminology.jsonl",
                        help="Cited literal hospital payer and plan wording.")
    args = parser.parse_args()
    alias_path, observed_path = (args.alias_dir / name for name in ("aliases.jsonl", "observed.jsonl"))
    plans, files, links = (jsonl(args.tables / f"{name}.jsonl") for name in ("plans", "files", "links"))
    join_path = args.join_tables / "network-joins.jsonl" if args.join_tables is not None else None
    joins = joined_network_inputs(jsonl(join_path)) if join_path is not None else None
    rows, conflicts, counts = alias_evidence(
        list(jsonl(alias_path)), jsonl(observed_path), candidate_inputs(plans, files, links), joins,
    )
    if args.confirmation_input is not None:
        from network_confirmation import attach_confirmations

        evidence = json.loads(args.confirmation_input.read_bytes())
        rows, assignment_counts = attach_confirmations(
            rows, list(jsonl(args.terminology)), evidence["index_links"], evidence["membership"],
            evidence["billing_scopes"], cohort=evidence["cohort"],
        )
        counts["network_confirmation"] = assignment_counts | {
            "cohort": evidence["cohort"],
            "source_sha256": sha256(args.confirmation_input.read_bytes()).hexdigest(),
            "terminology_sha256": sha256(args.terminology.read_bytes()).hexdigest(),
        }
    expected = {"independence": 208, "highmark": 85}
    if joins is not None:
        expected["horizon"] = 87
    for payer, total in expected.items():
        if counts["payers"][payer]["resolved_aliases"] != total:
            raise ValueError("Reviewed December alias census differs")
    if len(conflicts) != 4 or counts["payers"]["independence"]["unresolved_conflicts_naming_payer"] != 1:
        raise ValueError("Reviewed December conflict census differs")
    counts["hospital_alias_source_sha256"] = sha256(alias_path.read_bytes()).hexdigest()
    counts["hospital_observed_source_sha256"] = sha256(observed_path.read_bytes()).hexdigest()
    if join_path is not None:
        counts["network_join_source_sha256"] = sha256(join_path.read_bytes()).hexdigest()
    with private_output(args.output) as output:
        for name, result in (("hospital-aliases", rows), ("hospital-alias-conflicts", conflicts)):
            with (output / f"{name}.jsonl").open("w", encoding="utf-8") as stream:
                for row in result:
                    stream.write(canonical_json(row) + "\n")
        (output / "hospital-alias-counts.json").write_text(canonical_json(counts) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
