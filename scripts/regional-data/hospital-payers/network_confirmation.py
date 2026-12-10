"""Confirm dated payer file assignments from literal terminology and provider membership."""

from collections import Counter, defaultdict
from datetime import date
import re

from payer_network_membership import file_version, prefix_identity, valid_sha256

HORIZON_FAMILIES = {
    frozenset({"TRAD:INDEMNITY"}): "indemnity",
    frozenset({"TRAD:PPO"}): "ppo",
    frozenset({"OMT1", "OMT2"}): "omnia",
    frozenset({"MGCN"}): "managed_care",
    frozenset({"MCEX"}): "managed_care",
    frozenset({"MCEX", "MGCN"}): "managed_care",
    frozenset({"OEX1", "OEX2"}): "managed_care",
}
CONFIRMED = {"confirmed", "confirmed_set"}
PLAN_POINTER = re.compile(r"/reporting_structure/([0-9]+)/reporting_plans/[0-9]+")
FILE_POINTER = re.compile(r"/reporting_structure/([0-9]+)/in_network_files/[0-9]+")


def _index_link(row, family, files):
    return {
        "payer": row["payer"], "family": family, "index_sha256": row["index_sha256"],
        "plan_pointer": row["plan_pointer"], "plan_name": row["plan_name"],
        "files": sorted(
            ({"file_url": file["unsigned_url"], "pointer": file["index_file_pointer"]} for file in files),
            key=lambda item: (item["file_url"], item["pointer"]),
        ),
    }


def horizon_family_links(rows, dates):
    """Keep the original reporting-plan edges for each dated family."""
    links = []
    for row in rows:
        if row["payer"] != "horizon" or row["identity_status"] != "complete":
            continue
        family = HORIZON_FAMILIES.get(frozenset(row["current_file_set_keys"]))
        files = [file for file in row["files"] if file["current"] and file["filename_date"] in dates]
        if family and files:
            links.append(_index_link(row, family, files))
    return links


def highmark_family_links(rows, dates):
    """Use the product title and retain only its own structurally code-linked files."""
    links = []
    for row in rows:
        if row["payer"] != "highmark" or row["identity_status"] != "complete":
            continue
        code = row["network_code"]
        if row["status"] != "agreeing_local_code" or not code or not row["product_name"]:
            continue
        files = [file for file in row["files"] if file["filename_date"] in dates and file["file_code"] == code]
        if files:
            links.append(_index_link(row, row["product_name"], files) | {"network_code": code})
    return links


def _indexed(rows, key):
    result = {key(row): row for row in rows}
    if len(result) != len(rows):
        raise ValueError("Duplicate key in network confirmation inputs")
    return result


def _dated_version(file):
    version = file_version(file)
    try:
        date.fromisoformat(version.get("payload_updated_on", ""))
    except (TypeError, ValueError):
        return None
    if valid_sha256(version.get("compressed_sha256")) or prefix_identity(version):
        return version
    return None


def _membership_evidence(url, payer, sites, admitted_pairs, files, statuses, groups):
    scope = {"file_url": url, "membership": "unverified"}
    file = files.get(url, {})
    version = _dated_version(file)
    labels = file.get("embedded_labels", {})
    if (file.get("source_payer") != payer or file.get("provider_coverage") != "complete_provider_groups"
            or not version or len(labels) != 1):
        return scope | {"reason": "unverified_file_version_or_directory"}
    label, pointer = next(iter(labels.items()))
    if not label or not pointer:
        return scope | {"reason": "unverified_network_label"}
    scope.update(version, network_label=label, network_label_pointer=pointer,
                 provider_coverage=file["provider_coverage"])
    observed = {site: statuses.get((url, site), {}).get("strict_status") for site in sites}
    matching = [group for group in groups[url] if (group["ein"], group["npi"]) in admitted_pairs
                and any(observed.get(site) == "present" for site in group["site_ids"])]
    if matching:
        return scope | {"membership": "confirmed", "matched_groups": matching}
    if set(observed.values()) == {"absent"} and admitted_pairs:
        return scope | {"membership": "absent", "site_ids": sorted(sites)}
    return scope | {"reason": "no_verified_hospital_billing_membership"}


def _confirm(base, terminology, scope, families, evidence):
    if not terminology:
        return base | {"status": "unmapped", "reason": "no_terminology_row"}
    base = base | {"terminology": terminology}
    names = terminology["families"]
    if not names:
        return base | {"status": "unmapped", "reason": terminology.get("reason", "no_documented_family")}
    if len(names) != 1:
        return base | {"status": "ambiguous", "reason": "ambiguous_terminology"}
    family = names[0]
    base["family"] = family
    paths = families[base["payer"], family]
    if not paths:
        return base | {"status": "unverified", "reason": "no_applicable_index_links"}
    if not scope or not scope.get("site_ids") or not scope.get("pairs"):
        return base | {"status": "unverified", "reason": "no_admitted_hospital_billing_scope"}
    sites, admitted = set(scope["site_ids"]), {tuple(pair) for pair in scope["pairs"]}

    indexed_sets = [{file["file_url"] for file in path["files"]} for path in paths]
    endpoints = sorted(set().union(*indexed_sets))
    observed = [_membership_evidence(url, base["payer"], sites, admitted, *evidence) for url in endpoints]
    base.update(index_paths=paths, file_evidence=observed)
    if any(row["membership"] == "unverified" for row in observed):
        return base | {"status": "unverified", "reason": "unverified_candidate_membership"}
    selected = [row for row in observed if row["membership"] == "confirmed"]
    if not selected:
        return base | {"status": "absent", "reason": "no_confirmed_provider_group"}
    urls = {row["file_url"] for row in selected}
    eligible_sets = [path for path, members in zip(paths, indexed_sets) if urls <= members]
    if not eligible_sets:
        return base | {"status": "ambiguous", "reason": "remaining_files_not_colisted"}
    return base | {
        "status": "confirmed" if len(selected) == 1 else "confirmed_set",
        "files": selected,
        "supporting_plan_paths": [{"index_sha256": path["index_sha256"], "plan_pointer": path["plan_pointer"]}
                                  for path in eligible_sets],
    }


def attach_confirmations(rows, terminology, index_links, membership, billing_scopes, *, cohort):
    """Add revision-scoped assignments to canonical alias rows without reading prices."""
    terms = _indexed(terminology, lambda row: (row["payer"], row["payer_name"], row["plan_name"]))
    if any(not row.get("sources") or not isinstance(row.get("families"), list) for row in terms.values()):
        raise ValueError("Literal terminology needs a source and explicit plan family disposition")
    families = defaultdict(list)
    files_at_pointer = {}
    for item in index_links:
        index_sha = item["index_sha256"]
        plan = PLAN_POINTER.fullmatch(item["plan_pointer"])
        if not valid_sha256(index_sha) or plan is None or not item["files"]:
            raise ValueError("Network confirmation requires exact indexed plan-to-file evidence")
        for row in item["files"]:
            pointer = FILE_POINTER.fullmatch(row["pointer"])
            if pointer is None or pointer.group(1) != plan.group(1):
                raise ValueError("An indexed plan and file must be in the same reporting structure")
            key = (index_sha, row["pointer"])
            if files_at_pointer.setdefault(key, row["file_url"]) != row["file_url"]:
                raise ValueError("One index file pointer has a conflicting file URL")
        families[item["payer"], item["family"]].append(item)
    files = _indexed(membership["files"], lambda row: row["file_url"])
    statuses = _indexed(membership["site_file_membership"], lambda row: (row["file_url"], row["site_id"]))
    matches = defaultdict(list)
    for row in membership["matched_memberships"]:
        matches[row["file_url"]].append(row)
    evidence = files, statuses, matches
    result, statuses_count = [], Counter()
    input_count = 0
    for row in rows:
        payer, name, plan = (row[k] for k in ("canonical_payer", "hospital_payer_name", "hospital_plan_name"))
        assignments = []
        for revision in row["hospital_source_sha256s"]:
            input_count += 1
            base = {"hospital_source_sha256": revision, "payer": payer, "cohort": cohort}
            assignment = (_confirm(base, terms.get((payer, name, plan)), billing_scopes.get(revision), families, evidence)
                          if row["scope_classification"] is not False else
                          base | {"status": "unmapped", "reason": "outside_payer_file_scope"})
            assignments.append(assignment)
            statuses_count[assignment["status"]] += 1
        result.append(row | {"network_assignments": assignments,
                             "confirmed_networks": [match for match in assignments if match["status"] in CONFIRMED]})
    if sum(statuses_count.values()) != input_count:
        raise ValueError("Network confirmation counts do not close")
    return result, {"input": input_count, "outcomes": dict(sorted(statuses_count.items()))}
