"""Qualify structured Draft 3 findings for review from bound source evidence."""

from collections.abc import Mapping
from dataclasses import dataclass, field
from itertools import combinations, product
import re
from urllib.parse import urlsplit

from payer_index import unsigned_url
from schedule_world_io import iso_date, sha256_string, source_url, text
from schedule_world_measurement import (
    CASE_SCOPE, DOLLAR_TOLERANCE, RULE, Schedule, canonical_bytes, cms_relation,
    exact_number, fingerprint, fixed_difference_claim, measure, measured_pair_verdict,
    same_schedule_claim, schedule_partition,
)


CONFIRMED = {"confirmed_file", "confirmed_set"}
CLAIM_FIELDS = {
    "same_schedule": {"identity"},
    "shared_method": {"base"},
    "fixed_difference": {"gap"},
    "disagreement": set(),
}
EVIDENCE_FIELDS = {
    "hospital": {"url", "sha256", "payer_name", "plan_name", "site_id", "site_ids"},
    "snapshot": {"url", "sha256", "issuer"},
    "payer_files": {"url", "sha256", "posted_on", "network", "provider_group_id",
                    "provider_pointer", "network_pointer"},
    "scope_sources": {"url", "locator", "sha256"},
}
DIGEST = re.compile(r"[0-9a-f]{64}")
DOLLARS = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?")


@dataclass(frozen=True)
class ResolvedLabel:
    """A schedule scope assembled by the index, roster and source receipt checks."""

    hospital: Schedule
    payers: tuple[Schedule, ...]
    hospital_date: str
    snapshot_date: str
    assignment: str
    evidence: Mapping[str, object]
    payer_versions: Mapping[tuple[str, ...], str | None] = field(default_factory=dict)
    # Files confirmed by §3 assignment, and files added by a documented comparison.
    # Every claim must hold across both.
    assigned_files: tuple[str, ...] = ()
    documented_files: tuple[str, ...] = ()

    def assigned_payers(self):
        if not self.documented_files:
            return self.payers
        return tuple(schedule for schedule in self.payers
                     if schedule.owner[0] == "payer" and schedule.owner[1] in self.assigned_files)


def _citation_url(value, *, documentary):
    validated = source_url(value, allow_fragment=documentary)
    public_url = unsigned_url(validated)
    if public_url is None:
        raise ValueError("Publication citations require a published HTTPS source URL")
    if documentary:
        return urlsplit(public_url)._replace(fragment=urlsplit(validated).fragment).geturl()
    return public_url


def _citation(row, fields, *, documentary=False):
    if not isinstance(row, dict) or not row.keys() <= fields:
        raise ValueError("Publication citation contains an unsupported field")
    citation = dict(row)
    for key, value in row.items():
        if key == "provider_group_id" and type(value) is int and 0 <= value < 2**53:
            continue
        if key == "posted_on" and value is None:
            continue
        if key in {"payer_name", "plan_name"}:
            if not isinstance(value, str):
                raise ValueError("Hospital label citations require literal text")
            continue
        if key == "site_ids":
            if not isinstance(value, (tuple, list)) or not value:
                raise ValueError("Publication requires an identified site scope")
            citation[key] = sorted({text(site_id) for site_id in value})
            continue
        text(value)
        if key == "url":
            citation[key] = _citation_url(value, documentary=documentary)
        if key == "sha256":
            sha256_string(value)
        if key == "posted_on":
            iso_date(value)
        if key in {"provider_pointer", "network_pointer"} and not value.startswith("/"):
            raise ValueError("Provider citations require JSON pointers")
    return citation


def _citations(evidence):
    if not evidence.keys() <= EVIDENCE_FIELDS.keys() | {"plan_occurrence_pointers"}:
        raise ValueError("Publication evidence contains an unsupported field")
    citations = {}
    for key, fields in EVIDENCE_FIELDS.items():
        if key not in evidence:
            continue
        references = evidence[key]
        if key in {"payer_files", "scope_sources"}:
            if not isinstance(references, (list, tuple)):
                raise ValueError("Publication citations require a reference list")
            citations[key] = sorted(
                (_citation(row, fields, documentary=key == "scope_sources") for row in references),
                key=canonical_bytes,
            )
        else:
            citations[key] = _citation(references, fields)
    if "plan_occurrence_pointers" in evidence:
        pointers = evidence["plan_occurrence_pointers"]
        if (not isinstance(pointers, (list, tuple))
                or any(not isinstance(pointer, str) or not pointer.startswith("/") for pointer in pointers)):
            raise ValueError("Plan citations require JSON pointers")
        citations["plan_occurrence_pointers"] = sorted(set(pointers))
    for key in ("hospital", "snapshot"):
        if not {"url", "sha256"} <= citations.get(key, {}).keys():
            raise ValueError("Publication must pin hospital and index citations")
    hospital = citations["hospital"]
    literal_names = [hospital[key] for key in ("payer_name", "plan_name") if key in hospital]
    if literal_names and not any(name.strip() for name in literal_names):
        raise ValueError("Hospital label citation requires a nonblank payer or plan name")
    payer_files = citations.get("payer_files", [])
    if not payer_files or any(
        not {"url", "sha256", "network", "provider_group_id", "provider_pointer"} <= row.keys()
        for row in payer_files
    ):
        raise ValueError("Publication must pin each payer file, network and provider group")
    if not citations.get("scope_sources") or any("url" not in row for row in citations["scope_sources"]):
        raise ValueError("Publication must cite the documentary schedule scope")
    return citations


def _source(label, resolved):
    evidence = _citations(resolved.evidence)
    payer_rows = {
        (row["url"], row["sha256"], row["network"], str(row["provider_group_id"]))
        for row in evidence["payer_files"]
    }
    if len(payer_rows) != len(resolved.payers):
        raise ValueError("Publication citations must identify every eligible payer schedule")
    return {
        "label": label,
        "hospital_file_date": iso_date(resolved.hospital_date),
        "index_snapshot_date": iso_date(resolved.snapshot_date),
        "hospital_schedule_sha256": resolved.hospital.digest(),
        "payer_schedule_sha256s": sorted(schedule.digest() for schedule in resolved.payers),
        "basis": {"assignment": resolved.assignment,
                  "assigned_files": sorted(resolved.assigned_files),
                  "documented_comparison_files": sorted(resolved.documented_files)},
        "evidence": evidence,
    }


def fixed_difference_scope(resolved):
    """Hash the complete cited scope; retain no private amounts in the approval."""
    source = _source(None, resolved)
    del source["label"]
    return fingerprint({"rule": RULE, "form": "fixed_difference", "source": source})


def _dollars(value):
    if not isinstance(value, str) or not DOLLARS.fullmatch(value):
        raise ValueError("Gap must be an exact decimal dollar string")
    amount = exact_number(value)
    if not amount:
        raise ValueError("A fixed difference requires a nonzero gap")
    return amount


def _approval(resolved, gap, approvals):
    scope = fixed_difference_scope(resolved)
    matching = []
    for approval in approvals:
        if (not isinstance(approval, dict) or approval.keys() !=
                {"rule", "form", "scope_sha256", "gap", "approval_ref"}
                or approval["rule"] != RULE or approval["form"] != "fixed_difference"
                or not isinstance(approval["scope_sha256"], str) or not DIGEST.fullmatch(approval["scope_sha256"])
                or not isinstance(approval["approval_ref"], str) or not approval["approval_ref"].strip()):
            raise ValueError("Invalid fixed-difference approval")
        amount = _dollars(approval["gap"])
        if approval["scope_sha256"] == scope and amount == gap:
            matching.append(approval)
    return min(matching, key=fingerprint) if matching else None


def _request(request):
    if not isinstance(request, dict) or not isinstance(request.get("form"), str):
        raise ValueError("A claim request must name a supported form")
    form = request["form"]
    if form not in CLAIM_FIELDS or not request.keys() <= {"form", "labels"} | CLAIM_FIELDS[form]:
        raise ValueError("Unsupported publication claim fields")
    labels = request.get("labels")
    if (not isinstance(labels, list) or any(not isinstance(name, str) or not name.strip() for name in labels)
            or len(set(labels)) != len(labels)):
        raise ValueError("Claim must identify distinct labels")
    if (len(labels) < 2 if form == "disagreement" else len(labels) != 1):
        raise ValueError("Claim uses the wrong number of labels")
    if form == "same_schedule" and request.get("identity", "tolerant") not in ("exact", "tolerant"):
        raise ValueError("Unknown same-schedule identity test")
    if form == "shared_method" and request.get("base", "fit_only") not in (
        "fit_only", "equal_base", "scaled_base",
    ):
        raise ValueError("Unknown shared-method base test")
    if form == "fixed_difference":
        _dollars(request.get("gap"))
    return form, sorted(labels)


def _pair(left, right):
    receipt = measure(left, right, bilateral=True)
    return {
        "verdict": measured_pair_verdict(receipt),
        "support": receipt["families"]["equality"]["support"],
        "comparable": len(receipt["codes"]),
        "left_eligible": receipt["source_eligible"],
        "right_eligible": receipt["target_eligible"],
    }


def _common(results):
    return results[0] if results and results[0] is not None and all(
        result == results[0] for result in results
    ) else None


def _scope_available(resolved):
    return (
        bool(resolved.payers)
        and resolved.hospital.scope == CASE_SCOPE
        and all(schedule.scope == CASE_SCOPE for schedule in resolved.payers)
        and len({schedule.owner for schedule in resolved.payers}) == len(resolved.payers)
        and (resolved.assignment != "confirmed_set"
             or (len(resolved.assigned_payers()) > 1
                 and all(_pair(a, b)["verdict"] == "agree"
                         for a, b in combinations(resolved.assigned_payers(), 2))))
    )


def _same(resolved, identity):
    results = []
    for payer in resolved.payers:
        observation = same_schedule_claim(measure(resolved.hospital, payer))
        if observation is None or (identity == "exact" and not observation["full_domain_exact"]):
            return None
        results.append({key: value for key, value in observation.items() if key != "full_domain_exact"})
    finding = _common(results)
    return {"identity": identity, **finding} if finding is not None else None


def _method(resolved, tables, base):
    results = []
    for payer in resolved.payers:
        receipt = cms_relation(resolved.hospital, payer, tables, resolved.payer_versions.get(payer.owner))
        hospital_fit, payer_fit = receipt["hospital_fit"], receipt["payer_fit"]
        if hospital_fit is None or payer_fit is None:
            return None
        finding = {
            "relative_tolerance_percent": 1,
            "hospital_fit": {"version": hospital_fit["version"], "basis": "inferred",
                             "support": len(hospital_fit["hits"]), "eligible": hospital_fit["eligible"]},
            "payer_fit": {"version": payer_fit["version"], "basis": "stated",
                          "support": len(payer_fit["hits"]), "eligible": payer_fit["eligible"]},
        }
        if base != "fit_only":
            joint = receipt["joint_base"]
            if joint is None or joint["class"] != base:
                return None
            finding["common_base"] = {"comparison": base, "support": len(joint["hits"]),
                                      "comparable": len(joint["codes"])}
        results.append(finding)
    return _common(results)


def _difference(resolved, gap, approval):
    results = []
    for payer in resolved.payers:
        receipt = measure(resolved.hospital, payer)
        fit = fixed_difference_claim(resolved.hospital, receipt, approved_gap=str(gap))
        if fit is None:
            return None
        results.append({"support": fit["support"], "comparable": fit["denominator"],
                        "hospital_eligible": receipt["source_eligible"],
                        "payer_eligible": receipt["target_eligible"]})
    finding = _common(results)
    if finding is None:
        return None
    return {**finding, "gap_dollars": approval["gap"], "tolerance_dollars": DOLLAR_TOLERANCE,
            "approval_ref_sha256": fingerprint(approval)}


def _grouping_scope(source):
    hospital, snapshot = (source["evidence"][key] for key in ("hospital", "snapshot"))
    site_ids = hospital.get("site_ids", [])
    if "site_id" in hospital:
        site_ids = sorted(set(site_ids) | {hospital["site_id"]})
    if len(site_ids) > 1:
        return None
    return (
        tuple(site_ids), hospital["url"], hospital["sha256"], source["hospital_file_date"],
        snapshot["url"], snapshot["sha256"], snapshot.get("issuer"), source["index_snapshot_date"],
    )


def _payer_pair(left_scopes, right_scopes):
    scoped = [(left.digest(), right.digest(), _pair(left, right))
              for left, right in product(left_scopes, right_scopes)]
    verdict = _common([comparison["verdict"] for _, _, comparison in scoped])
    if verdict in (None, "unevaluable"):
        return None
    comparison = _common([comparison for _, _, comparison in scoped])
    if comparison is not None:
        return comparison
    return {"verdict": verdict, "scoped_comparisons": [
        {"left_schedule_sha256": left, "right_schedule_sha256": right, **comparison}
        for left, right, comparison in sorted(scoped)
    ]}


def _disagreement(entries, *, complete):
    hospital_verdicts, payer_verdicts, pairs, supported = {}, {}, [], []
    for left, right in combinations(entries, 2):
        left_key, a = left
        right_key, b = right
        keys = frozenset((left_key, right_key))
        h = _pair(a.hospital, b.hospital)
        p = _payer_pair(a.payers, b.payers)
        hospital_verdicts[keys] = h["verdict"]
        payer_verdicts[keys] = p["verdict"] if p is not None else "unevaluable"
        if p is not None and h["verdict"] != "unevaluable" and p["verdict"] != "unevaluable":
            pair = {"labels": [left_key, right_key], "hospital": h, "payer": p}
            pairs.append(pair)
            if h["verdict"] != p["verdict"]:
                supported.append(pair)
    label_ids = [key for key, _ in entries]
    hospital = schedule_partition(label_ids, hospital_verdicts)
    payer = schedule_partition(label_ids, payer_verdicts)
    threshold = {"tolerance_dollars": DOLLAR_TOLERANCE, "minimum_agreement_percent": 90,
                 "minimum_bilateral_coverage_percent": 25, "minimum_comparable_codes": 10}
    if complete and hospital is not None and payer is not None:
        if hospital == payer:
            return "set_aside", None, "no_disagreement"
        return "eligible", {**threshold, "hospital_groups": hospital, "payer_groups": payer, "pairs": pairs}, None
    if supported:
        return "pair_findings", {**threshold, "pairs": supported}, "grouping_unresolved"
    return "set_aside", None, "grouping_unresolved"


def qualify_claim(request, labels, *, tables=None, approvals=()):
    """Return a review disposition. The caller owns source binding and approval custody."""
    form, names = _request(request)
    result = {"form": form, "status": "set_aside", "sources": [], "finding": None, "reason": None}
    allowed = CONFIRMED if form in {"same_schedule", "disagreement"} else CONFIRMED | {"documented_comparison"}
    assignments = [(name, labels[name]) for name in names if name in labels and labels[name].assignment in allowed]
    entries = [(name, resolved) for name, resolved in assignments if _scope_available(resolved)]
    minimum = 2 if form == "disagreement" else 1
    if len(entries) < minimum:
        reason = "assignment_unresolved" if len(assignments) < minimum else "schedule_scope_unresolved"
        return {**result, "reason": reason}
    result["sources"] = [_source(name, resolved) for name, resolved in entries]
    if form == "disagreement":
        scopes = {_grouping_scope(source) for source in result["sources"]}
        if None in scopes or len(scopes) != 1:
            return {**result, "reason": "disagreement_scope_mismatch"}
        status, finding, reason = _disagreement(entries, complete=len(entries) == len(names))
        if len(entries) != len(names) and finding is not None:
            finding["unresolved_labels"] = sorted(set(names) - {name for name, _ in entries})
        return {**result, "status": status, "finding": finding, "reason": reason}
    _, resolved = entries[0]
    if form == "same_schedule":
        finding = _same(resolved, request.get("identity", "tolerant"))
    elif form == "shared_method":
        finding = _method(resolved, tables or {}, request.get("base", "fit_only"))
    else:
        gap = _dollars(request["gap"])
        approval = _approval(resolved, gap, approvals)
        if approval is None:
            return {**result, "reason": "gap_approval_missing"}
        finding = _difference(resolved, gap, approval)
    if finding is None:
        return {**result, "reason": "finding_not_established"}
    return {**result, "status": "eligible", "finding": finding}
