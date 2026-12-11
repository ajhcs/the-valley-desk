#!/usr/bin/env python3
"""Build or independently check private Draft 3 schedule evidence from retained files."""

import argparse
from collections import defaultdict
from hashlib import sha256
from itertools import combinations, product
from pathlib import Path
import re
from urllib.parse import urlsplit

from cms_weight_tables import SOURCES, WEIGHTS, load_weight_tables
from payer_index import unsigned_url
from payer_network_membership import load_roster
from schedule_world_assignment import (
    assign, check_candidate_scope, documented_membership, read_provider_file, read_snapshot,
)
from schedule_world_io import (
    Inputs, account, check_receipt, fields, iso_date, json_value, receipt_bytes,
    rows, sha256_string, source_url, text, unique_by, write_receipt,
)
from schedule_world_measurement import cms_relation, measure, pair_verdict
from schedule_world_publication import ResolvedLabel, fixed_difference_scope, qualify_claim
from schedule_world_sources import read_hospital_schedule, read_payer_schedules


RULE = "schedule-world-draft-3"
CONFIRMED = {"confirmed_file", "confirmed_set"}


def file_url(value):
    url = unsigned_url(source_url(value))
    if not url:
        raise ValueError("Payer source URL cannot be normalized")
    return url


def check_snapshot_date(source, snapshot, inputs):
    """Separate the posted snapshot date from the publisher's update date."""
    observed = source["posted_on"]
    filename = urlsplit(source["url"]).path.rsplit("/", 1)[-1]
    dates = set(re.findall(r"(?<![0-9])[0-9]{4}-[0-9]{2}-[0-9]{2}(?![0-9])", filename))
    if "posting_receipt" in source:
        receipt = inputs.document(source["posting_receipt"])
        fields(receipt, ("url", "sha256", "posted_on"))
        if (receipt["url"], receipt["sha256"], receipt["posted_on"]) == (
            snapshot.url, snapshot.sha256, observed
        ):
            return
        raise ValueError("Snapshot posting receipt differs from the pinned index")
    if dates == {observed} or not dates and snapshot.publisher_updated_on == observed:
        return
    raise ValueError("Snapshot date needs the dated index URL, publisher date or a pinned posting receipt")


def hospital_inputs(manifest, inputs):
    inventory = unique_by(rows(inputs.document(manifest["hospital_inventory"])),
                          lambda row: sha256_string(row["source_sha256"]))
    labelled = {}
    used = set()
    for hospital in rows(manifest["hospitals"]):
        fields(hospital, ("sha256", "meta", "archive_receipt", "labels"))
        fingerprint = sha256_string(hospital["sha256"])
        evidence = inventory.get(fingerprint)
        if evidence is None or fingerprint in used:
            raise ValueError("Missing or duplicate hospital revision in source inventory")
        used.add(fingerprint)
        url, posted_on = source_url(evidence["source_url"]), iso_date(evidence["date"])
        sites = [text(site) for site in rows(evidence["site_ids"])]
        if not sites or len(sites) != len(set(sites)):
            raise ValueError("Hospital source inventory must bind a revision to roster sites")
        billing_pairs = [
            [item["ein"], item["npi"]] for item in rows(evidence["identifiers"])
            if set(sites).intersection(rows(item["site_ids"]))
        ]
        meta = inputs.pinned(hospital["meta"])
        if meta.name != "meta.json.gz":
            raise ValueError("The archive metadata filename must be meta.json.gz")
        archive_receipt = inputs.document(hospital["archive_receipt"])
        specs = rows(hospital["labels"])
        if not specs:
            raise ValueError("Every hospital revision needs at least one literal label")
        for label in specs:
            fields(label, ("id", "payer_name", "plan_name"))
            label_id = text(label["id"])
            if label_id in labelled:
                raise ValueError("Duplicate hospital label ID")
            if not isinstance(label["payer_name"], str) or not isinstance(label["plan_name"], str):
                raise ValueError("Hospital labels must be literal text")
            if not label["payer_name"] and not label["plan_name"]:
                raise ValueError("Hospital label cannot be empty")
            assignment = {
                "hospital_sha256": fingerprint, "hospital_posted_on": posted_on, "source_url": url,
                "site_ids": sorted(sites), "billing_pairs": sorted(billing_pairs),
                "payer_name": label["payer_name"], "plan_name": label["plan_name"],
            }
            labelled[label_id] = (assignment, meta, hospital["meta"]["sha256"], archive_receipt)
    if not labelled:
        raise ValueError("The manifest must name at least one hospital label")
    return labelled


def provider_inputs(manifest, inputs, roster):
    files = {}
    for spec in rows(manifest["providers"]):
        fields(spec, ("url", "payload"))
        url = file_url(spec["url"])
        if url in files:
            raise ValueError("Duplicate provider source URL")
        path = inputs.pinned(spec["payload"])
        receipt = read_provider_file(path, url=url, issuer=manifest["snapshot"]["issuer"],
                                     sha256=spec["payload"]["sha256"], roster=roster)
        files[url] = (path, spec["payload"]["sha256"], receipt)
    return files


def scope_inputs(manifest, inputs, labelled):
    grouped = defaultdict(dict)
    for scope in rows(inputs.document(manifest["scope_documents"])) if "scope_documents" in manifest else ():
        fields(scope, ("label", "hospital_sha256", "snapshot_sha256", "file_url", "file_sha256", "source"),
               ("networks", "provider_pointers", "case_units", "documented_comparison"))
        label, url = text(scope["label"]), file_url(scope["file_url"])
        if (label not in labelled or url in grouped[label]
                or scope["hospital_sha256"] != labelled[label][0]["hospital_sha256"]
                or scope["snapshot_sha256"] != manifest["snapshot"]["document"]["sha256"]):
            raise ValueError("Scope document must name one pinned hospital label, payer file and snapshot")
        sha256_string(scope["file_sha256"])
        proof = scope["source"]
        fields(proof, ("url", "locator", "document"))
        source_url(proof["url"], allow_fragment=True)
        text(proof["locator"])
        inputs.pinned(proof["document"])
        for key in ("networks", "provider_pointers"):
            if key in scope:
                values = [text(item) for item in rows(scope[key])]
                if not values or len(set(values)) != len(values):
                    raise ValueError("Documentary scope selector is empty or repeated")
        if "documented_comparison" in scope and scope["documented_comparison"] is not True:
            raise ValueError("Invalid documented comparison flag")
        if scope.get("documented_comparison") and not {"networks", "provider_pointers"} <= scope.keys():
            raise ValueError("A separately documented comparison must cite its exact network and group scope")
        entries = []
        for unit in rows(scope.get("case_units", [])):
            fields(unit, ("group_id", "network"), ("price_pointer",))
            entries.append({
                **unit, "file_sha256": scope["file_sha256"], "unit": "case",
                "source_url": proof["url"], "source_locator": proof["locator"],
                "source_sha256": proof["document"]["sha256"],
            })
        grouped[label][url] = {**scope, "case_units": entries}
    return grouped


def group_references(candidate, document):
    """Resolve file occurrences using group-level network evidence and document scope."""
    matched = candidate["matched_groups"]
    refs = []
    for group in matched:
        if document and "provider_pointers" in document and group["provider_pointer"] not in document["provider_pointers"]:
            continue
        for network, pointer in group["networks"].items():
            if document and "networks" in document and network not in document["networks"]:
                continue
            refs.append({
                "group_id": str(group["group_id"]), "provider_pointer": group["provider_pointer"],
                "network": network, "network_pointer": pointer,
            })
    networks = {ref["network"] for ref in refs}
    pointers = {ref["provider_pointer"] for ref in refs}
    if document and ("networks" in document and networks != set(document["networks"])
                     or "provider_pointers" in document and pointers != set(document["provider_pointers"])):
        return []
    if len(networks) != 1 and (document is None or "networks" not in document):
        return []
    if document is None or "provider_pointers" not in document:
        if any(not group["networks"] for group in matched):
            return []
    ordered = {tuple(sorted(ref.items())): ref for ref in refs}
    return [ordered[key] for key in sorted(ordered)]


def resolve_schedules(hospital, assignment, provider_files, scopes, *, snapshot, hospital_source, roster):
    """Return the complete set of applicable schedules or a named set-aside reason."""
    status = assignment["status"]
    candidates = {row["url"]: row for row in assignment["candidates"]}
    for url, document in scopes.items():
        if url not in provider_files or provider_files[url][1] != document["file_sha256"]:
            raise ValueError("Documentary scope must reference a pinned payer file version")
        if url not in candidates and not document.get("documented_comparison"):
            raise ValueError("Assignment scope documents must reference an enumerated candidate")
    assigned = list(assignment["selected_files"]) if status in CONFIRMED else []
    documented = sorted(url for url, scope in scopes.items() if scope.get("documented_comparison"))
    added = [url for url in documented if url not in assigned]
    schedule_receipts = [hospital.receipt]
    selected = assigned
    if added:
        # A documented comparison adds files to the label's confirmed assignment. It never
        # replaces them, so every claim must also hold for the assigned schedules.
        for url in added:
            candidates[url] = documented_membership(snapshot, url, provider_files[url][2], hospital_source, roster)
            schedule_receipts.append({"kind": "documentary_membership", "evidence": candidates[url]})
        selected = sorted(set(assigned) | set(documented))
        if not assigned:
            status = "documented_comparison"
        occurrence_pointers = sorted(
            set(assignment["supporting_plan_pointers"] if assigned else ())
            | {link["plan_pointer"] for url in added for link in candidates[url]["index_links"]}
        )
    else:
        if not selected:
            return None, schedule_receipts, assignment["reason"]
        occurrence_pointers = assignment["supporting_plan_pointers"]
    if not hospital.qualifiable:
        return None, schedule_receipts, "hospital_schedule_unresolved"

    versions, payers, sources, scope_sources = {}, [], [], []
    for url in selected:
        candidate = candidates[url]
        document = scopes.get(url)
        if candidate["membership"] != "true" or url not in provider_files:
            return None, schedule_receipts, "payer_membership_or_payload_unavailable"
        path, digest, _ = provider_files[url]
        if digest != candidate["file_version"]["compressed_sha256"]:
            raise ValueError("Assignment and schedule reference different payer file versions")
        refs = group_references(candidate, document)
        if not refs:
            return None, schedule_receipts, "provider_group_network_scope_unresolved"
        posted_on = candidate["file_version"].get("payload_updated_on")
        estimates = read_payer_schedules(
            path, file_url=url, file_sha256=digest, groups=refs, source_date=posted_on,
            unit_evidence=document["case_units"] if document else (),
        )
        if estimates.keys() != {(ref["group_id"], ref["network"]) for ref in refs}:
            raise ValueError("E7 admitted provider groups did not all receive extraction results")
        schedule_receipts.extend(result.receipt for result in estimates.values())
        if any(not result.qualifiable for result in estimates.values()):
            return None, schedule_receipts, "payer_case_rate_scope_unresolved"
        for _, result in sorted(estimates.items()):
            payers.append(result.schedule)
            versions[result.schedule.owner] = result.payer_version
        sources.extend({
            "url": url, "sha256": digest, "posted_on": posted_on, "network": ref["network"],
            "provider_group_id": ref["group_id"], "provider_pointer": ref["provider_pointer"],
            "network_pointer": ref["network_pointer"],
        } for ref in refs)
        if document:
            scope_sources.append({"url": document["source"]["url"], "locator": document["source"]["locator"],
                                  "sha256": document["source"]["document"]["sha256"]})
    if not payers:
        return None, schedule_receipts, "no_eligible_payer_schedules"

    h = assignment["hospital"]
    index = assignment["snapshot"]
    terminology = assignment["terminology"] or {}
    for source in terminology.get("sources", []):
        citation = {"url": source["url"]}
        if source.get("locator"):
            citation["locator"] = source["locator"]
        scope_sources.append(citation)
    label = ResolvedLabel(
        hospital=hospital.schedule, payers=tuple(payers), hospital_date=h["posted_on"],
        snapshot_date=index["posted_on"], assignment=status, payer_versions=versions,
        assigned_files=tuple(assigned), documented_files=tuple(documented),
        evidence={
            "hospital": {"url": h["url"], "sha256": assignment["hospital_sha256"],
                         "payer_name": assignment["payer_name"], "plan_name": assignment["plan_name"],
                         "site_ids": h["site_ids"]},
            "snapshot": {key: index[key] for key in ("url", "sha256", "issuer")},
            "payer_files": sources,
            "plan_occurrence_pointers": occurrence_pointers,
            "scope_sources": scope_sources,
        },
    )
    return label, schedule_receipts, None


def relations_for(label_id, label, tables):
    result = []
    for payer in label.payers:
        result.append({"labels": [label_id], "kind": "direct", "receipt": measure(label.hospital, payer)})
        if tables is not None:
            result.append({"labels": [label_id], "kind": "cms",
                           "receipt": cms_relation(label.hospital, payer, tables, label.payer_versions[payer.owner])})
    if label.assignment == "confirmed_set":
        for left, right in combinations(label.assigned_payers(), 2):
            result.append({"labels": [label_id], "kind": "confirmed_set_pair",
                           "receipt": measure(left, right, bilateral=True)})
    return result


def request_pairs(requests, labels):
    named_pairs = {
        tuple(sorted((a, b))) for request in requests.values() if request["form"] == "disagreement"
        for a, b in combinations(request["labels"], 2) if a in labels and b in labels
    }
    for a, b in sorted(named_pairs):
        left, right = labels[a], labels[b]
        yield {"labels": [a, b], "kind": "hospital_pair",
               "receipt": measure(left.hospital, right.hospital, bilateral=True)}
        for source, target in product(left.payers, right.payers):
            yield {"labels": [a, b], "kind": "payer_pair", "receipt": measure(source, target, bilateral=True)}


def _label_key(label):
    return (label["hospital_sha256"], label["payer_name"], label["plan_name"])


def derive(manifest_path):
    raw_manifest = manifest_path.read_bytes()
    manifest = json_value(raw_manifest)
    fields(manifest, ("version", "snapshot", "roster", "terminology", "hospital_inventory", "hospitals",
                      "providers", "requests"), ("scope_documents", "approvals"))
    if type(manifest["version"]) is not int or manifest["version"] != 1:
        raise ValueError("Unsupported Schedule World manifest version")
    inputs = Inputs(manifest_path)
    source = manifest["snapshot"]
    fields(source, ("issuer", "url", "posted_on", "document"), ("posting_receipt",))
    snapshot = read_snapshot(
        inputs.pinned(source["document"]).read_bytes(), issuer=text(source["issuer"]), url=source_url(source["url"]),
        sha256=source["document"]["sha256"], posted_on=iso_date(source["posted_on"]),
    )
    check_snapshot_date(source, snapshot, inputs)
    roster_files = manifest["roster"]
    fields(roster_files, ("sites", "identifiers"))
    roster = load_roster(inputs.pinned(roster_files["sites"]), inputs.pinned(roster_files["identifiers"]))
    if roster.source_hashes != {"roster_sites_sha256": roster_files["sites"]["sha256"],
                                "roster_identifiers_sha256": roster_files["identifiers"]["sha256"]}:
        raise ValueError("Roster bytes differ from the pinned roster")
    terminology = inputs.jsonl(manifest["terminology"])
    labelled = hospital_inputs(manifest, inputs)
    provider_files = provider_inputs(manifest, inputs, roster)
    indexed_files = {url for plan in snapshot.plans for url, _ in plan.links}
    if provider_files.keys() - indexed_files:
        raise ValueError("Provider archive URL is outside the snapshot's published file links")
    scopes = scope_inputs(manifest, inputs, labelled)
    decoded_requests = rows(manifest["requests"])
    for request in decoded_requests:
        fields(request, ("id", "form", "labels"), ("identity", "base", "gap"))
        text(request["form"])
        if any(text(label) not in labelled for label in rows(request["labels"])):
            raise ValueError("A request cites an unknown literal hospital label")
    requests = unique_by(decoded_requests, lambda row: text(row["id"]))
    approvals = rows(inputs.document(manifest["approvals"])) if "approvals" in manifest else []
    tables, weight_digests = None, None
    if any(req["form"] == "shared_method" for req in requests.values()):
        weight_digests = {path.name: sha256(path.read_bytes()).hexdigest() for path in (WEIGHTS, SOURCES)}
        paths = [inputs.pinned({"path": str(path), "sha256": weight_digests[path.name]}) for path in (WEIGHTS, SOURCES)]
        tables = load_weight_tables(weights=paths[0], sources=paths[1])

    source_labels = [labelled[key][0] for key in sorted(labelled)]
    assignments = assign(snapshot, source_labels, terminology, {url: f[2] for url, f in provider_files.items()}, roster)
    for row in assignments:
        check_candidate_scope(row, snapshot)
    by_key = unique_by(assignments, _label_key)
    expected_keys = unique_by(source_labels, _label_key)
    if by_key.keys() != expected_keys.keys():
        raise ValueError("E3/E7 assignment keys do not match enumerated input labels")

    assigned, assigned_aside = [], {}
    resolved, schedule_aside, extracts, assignment_table, relation_table = {}, {}, [], [], []
    scope_table = []
    for label_id, (evidence, meta, meta_hash, receipt) in sorted(labelled.items()):
        assignment = by_key[_label_key(evidence)]
        assignment_table.append({"id": label_id, **assignment})
        if assignment["status"] in CONFIRMED:
            assigned.append(label_id)
        else:
            assigned_aside[label_id] = assignment["reason"]
        hospital = read_hospital_schedule(
            meta.parent, meta_sha256=meta_hash, archive_receipt=receipt, source_sha256=evidence["hospital_sha256"],
            posting_date=evidence["hospital_posted_on"], payer_name=evidence["payer_name"], plan_name=evidence["plan_name"],
        )
        label, extraction, reason = resolve_schedules(
            hospital, assignment, provider_files, scopes[label_id], snapshot=snapshot,
            hospital_source=evidence, roster=roster,
        )
        extracts.extend({"id": label_id, "receipt": row} for row in extraction)
        if label is None:
            schedule_aside[label_id] = reason
            continue
        if label.assignment == "confirmed_set" and any(
            pair_verdict(a, b) != "agree" for a, b in combinations(label.assigned_payers(), 2)
        ):
            schedule_aside[label_id] = "confirmed_set_schedules_disagree_or_cannot_be_compared"
            relation_table.extend(relations_for(label_id, label, tables))
            continue
        resolved[label_id] = label
        scope_table.append({"id": label_id, "fixed_difference_scope_sha256": fixed_difference_scope(label)})
        relation_table.extend(relations_for(label_id, label, tables))

    relation_table.extend(request_pairs(requests, resolved))
    claim_table, completed, claims_aside = [], [], {}
    for request_id, request in sorted(requests.items()):
        result = qualify_claim({key: value for key, value in request.items() if key != "id"},
                               resolved, tables=tables, approvals=approvals)
        claim_table.append({"id": request_id, **result})
        if result["status"] == "set_aside":
            claims_aside[request_id] = result["reason"]
        else:
            completed.append(request_id)
    providers_aside = {url: "provider_scan_incomplete" for url, (_, _, receipt) in provider_files.items()
                       if not receipt.evidence["read_complete"]}
    accounting = [
        account("provider_artifact", provider_files, provider_files.keys() - providers_aside.keys(), providers_aside),
        account("assignment", labelled, assigned, assigned_aside),
        account("schedule_resolution", labelled, resolved, schedule_aside),
        account("claim", requests, completed, claims_aside),
    ]
    inputs.check_unchanged()
    if manifest_path.read_bytes() != raw_manifest:
        raise ValueError("The run manifest changed during recomputation")
    metadata = {
        "version": 1, "rule": RULE, "manifest_sha256": sha256(raw_manifest).hexdigest(),
        "snapshot_sha256": source["document"]["sha256"],
        "cms_tables": weight_digests,
    }
    return {
        "run.json": receipt_bytes(metadata), "accounting.json": receipt_bytes(accounting),
        "assignments.jsonl": b"".join(map(receipt_bytes, assignment_table)),
        "extractions.jsonl": b"".join(map(receipt_bytes, extracts)),
        "relations.jsonl": b"".join(map(receipt_bytes, relation_table)),
        "scopes.jsonl": b"".join(map(receipt_bytes, scope_table)),
        "claims.jsonl": b"".join(map(receipt_bytes, claim_table)),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "check"))
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        tables = derive(args.manifest)
        if args.command == "build":
            write_receipt(args.output, tables)
        else:
            check_receipt(args.output, tables)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        parser.exit(1, f"Schedule World check failed: {exc}\n")
    print(f"Schedule World {args.command} passed. Evidence is private and eligible claims require publication review.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
