"""Draft 3 assignment from pinned TOC bytes, documentary text and provider archives."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from hashlib import file_digest, sha256 as sha256_digest
import json
import re
from urllib.parse import urldefrag, urlsplit

from index_network_joins import HIGHMARK_PLAN_CODE, HORIZON_HOST, filename, horizon_file_identity
from payer_file_evidence import scan_gzip
from payer_index import PLAN_FIELDS, index_tables, object_with_unique_keys, unsigned_url
from payer_metadata import scan
from payer_network_membership import read_file_memberships, valid_sha256


IDENTITY_FIELDS = PLAN_FIELDS[1:]
HORIZON_FILE_FAMILIES = {
    "TRAD:INDEMNITY": {"indemnity"},
    "TRAD:PPO": {"ppo"},
    "TRAD": {"indemnity", "ppo"},
    "OMT1": {"omnia"},
    "OMT2": {"omnia"},
    "AEPO": {"managed_care"},
    "MCEX": {"managed_care"},
    "MGCN": {"managed_care"},
    "OEX1": {"managed_care"},
    "OEX2": {"managed_care"},
}
HORIZON_HMO_TITLES = {"hmo", "hmo njpa", "horizon hmo"}
HORIZON_UNRESOLVED_TITLE_FAMILIES = {
    "omnia": re.compile(r"\bomnia\b"),
    "indemnity": re.compile(r"\bindemnity\b"),
    "ppo": re.compile(r"\bppo\b"),
    "managed_care": re.compile(r"\b(?:managed care|advantage epo|direct access)\b"),
}
INDEPENDENCE_PLAN_TITLES = {
    "commercial ppo": "personal_choice_ppo",
    "personal choice ppo": "personal_choice_ppo",
    "keystone hmo": "keystone_hmo",
    "keystone hmo proactive": "keystone_hmo_proactive",
}


@dataclass(frozen=True)
class PlanOccurrence:
    pointer: str
    name: str
    identity: tuple[str, ...] | None
    partial_identity: tuple[str, ...] | None
    families: frozenset[str]
    family_recognized: bool
    links: tuple[tuple[str, str], ...]
    unusable_file_pointers: tuple[str, ...]


@dataclass(frozen=True)
class Snapshot:
    issuer: str
    url: str
    sha256: str
    posted_on: str
    publisher: str
    publisher_updated_on: str | None
    schema_version: str | None
    plans: tuple[PlanOccurrence, ...]

    def metadata(self):
        return {
            "issuer": self.issuer, "url": self.url, "sha256": self.sha256,
            "posted_on": self.posted_on, "publisher": self.publisher,
            "publisher_updated_on": self.publisher_updated_on,
            "schema_version": self.schema_version,
        }


@dataclass(frozen=True)
class ProviderFile:
    issuer: str
    url: str
    sha256: str
    roster_hashes: dict
    evidence: dict


def _source_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Source date must be an ISO calendar date")
    return date.fromisoformat(value).isoformat()


def _source_url(value):
    if not isinstance(value, str) or unsigned_url(value) != value or any(c.isspace() for c in value):
        raise ValueError("Expected an exact unsigned HTTPS source URL")
    return value


def _citation_url(value):
    if not isinstance(value, str) or any(c.isspace() for c in value):
        raise ValueError("Expected an HTTPS documentary citation")
    _source_url(urldefrag(value).url)


def _plan_families(issuer, name, links):
    """Return the plan's families and whether they come from a recognized issuer mapping.

    An empty family set means the index does not say which family the occurrence
    belongs to, so family scope keeps it as a possible member.
    """
    title = " ".join(name.casefold().split())
    if issuer == "horizon":
        result = {"hmo"} if title in HORIZON_HMO_TITLES else set()
        for url, _ in links:
            if urlsplit(url).hostname == HORIZON_HOST:
                for code in horizon_file_identity(filename(url))["file_set_keys"]:
                    result.update(HORIZON_FILE_FAMILIES.get(code, ()))
        if not result:
            # Without a coded file name, the published title is the only family clue.
            result = {family for family, pattern in HORIZON_UNRESOLVED_TITLE_FAMILIES.items()
                      if pattern.search(title)}
        return frozenset(result), bool(result)
    if issuer == "highmark":
        matched = HIGHMARK_PLAN_CODE.fullmatch(name)
        return frozenset({matched["product"].strip()} if matched else ()), bool(matched)
    if issuer == "independence" and title in INDEPENDENCE_PLAN_TITLES:
        return frozenset({INDEPENDENCE_PLAN_TITLES[title]}), True
    # Other publishers can cite an exact plan identity or use the published literal title
    # in the terminology row. Treat spelling variants as distinct documentary scope.
    return frozenset({name} if name else ()), False


def read_snapshot(raw, *, issuer, url, sha256, posted_on):
    """Derive plan occurrences and complete TOC link sets from pinned source bytes."""
    _source_url(url)
    _source_date(posted_on)
    if not issuer or not valid_sha256(sha256) or sha256_digest(raw).hexdigest() != sha256:
        raise ValueError("Index bytes do not match the pinned snapshot")
    document = json.loads(raw, object_pairs_hook=object_with_unique_keys)
    metadata = {"sha256": sha256}
    # QCC publishes the same reporting structure without a declared schema version.
    tables = index_tables(document, metadata, {}, allow_unversioned=True)
    plan_by_pointer = {pointer: plan for plan in tables["plans"] for pointer in plan["source_pointers"]}
    by_plan = defaultdict(list)
    for link in tables["links"]:
        for plan_pointer, file_pointer in link["locator_pairs"]:
            by_plan[plan_pointer].append((link["unsigned_url"], file_pointer))
    plans = []
    for entry_index, entry in enumerate(document["reporting_structure"]):
        root = f"/reporting_structure/{entry_index}"
        raw_links = entry.get("in_network_files", [])
        expected_pointers = {f"{root}/in_network_files/{index}" for index in range(len(raw_links))}
        for index, _ in enumerate(entry["reporting_plans"]):
            pointer = f"{root}/reporting_plans/{index}"
            plan = plan_by_pointer[pointer]
            links = tuple(sorted(by_plan[pointer]))
            usable = {file_pointer for url, file_pointer in links if not any(c.isspace() for c in url)}
            raw_identity = tuple(plan[field] for field in IDENTITY_FIELDS)
            complete = plan["identity_status"] == "complete"
            unusable = tuple(sorted(expected_pointers - usable))
            plans.append(PlanOccurrence(
                pointer, plan["plan_name"], raw_identity if complete else None,
                None if complete else raw_identity,
                *_plan_families(issuer, plan["plan_name"], links),
                tuple((url, file_pointer) for url, file_pointer in links if file_pointer in usable),
                unusable,
            ))
    updated_on = document.get("last_updated_on")
    if updated_on is not None:
        _source_date(updated_on)
    return Snapshot(
        issuer, url, sha256, posted_on, document["reporting_entity_name"], updated_on,
        document.get("version"), tuple(plans),
    )


def read_provider_file(path, *, url, issuer, sha256, roster):
    """Scan pinned compressed bytes to prove the provider directory and in-file network labels."""
    _source_url(url)
    if not valid_sha256(sha256):
        raise ValueError("Expected a complete compressed payer file SHA-256")
    roster_hashes = roster.source_hashes or {}
    if not all(valid_sha256(roster_hashes.get(field))
               for field in ("roster_sites_sha256", "roster_identifiers_sha256")):
        raise ValueError("Provider scan requires a pinned roster")
    size = path.stat().st_size
    with path.open("rb") as stream:
        evidence = scan_gzip(stream, lambda decoded: scan(
            decoded, roster.ein_sites, roster.pair_sites,
            institution_mode="full", retain_reference_networks=True,
        ), expected_size=size)
        digest = evidence.get("compressed_sha256")
        if digest is None:
            stream.seek(0)
            digest = file_digest(stream, "sha256").hexdigest()
    if digest != sha256:
        raise ValueError("Provider bytes do not match the pinned compressed file")
    return ProviderFile(issuer, url, sha256, dict(roster_hashes), evidence)


def _require_pinned_label(label, roster):
    if not valid_sha256(label["hospital_sha256"]):
        raise ValueError("Assignment requires a pinned hospital revision")
    _source_date(label["hospital_posted_on"])
    _source_url(label["source_url"])
    for key in ("payer_name", "plan_name"):
        if not isinstance(label[key], str):
            raise ValueError("Hospital payer and plan labels must retain literal strings")
    sites = set(label["site_ids"])
    if not sites <= roster.sites.keys():
        raise ValueError("Hospital label names an unadmitted site")
    pairs = {tuple(pair) for pair in label["billing_pairs"]}
    if any(not sites.intersection(roster.pair_sites.get(pair, ())) for pair in pairs):
        raise ValueError("Hospital label names a pair outside its admitted roster scope")
    if len(pairs) != len(label["billing_pairs"]) or len(sites) != len(label["site_ids"]):
        raise ValueError("Duplicate hospital billing scope")
    return sites, pairs


def _selected_occurrences(snapshot, term):
    family, = term["families"]
    name = term.get("index_plan_name")
    identity = term.get("index_plan_identity")
    if identity is not None:
        if (not isinstance(identity, dict) or set(identity) != set(IDENTITY_FIELDS)
                or any(not isinstance(value, str) for value in identity.values())
                or any(not identity[field].strip() for field in IDENTITY_FIELDS[:-1])):
            raise ValueError("Exact plan identity needs the complete documented identity fields")
        target = tuple(identity[field] for field in IDENTITY_FIELDS)
        # The exact identity applies within the documented family. An occurrence whose
        # issuer mapping places it in another family is outside scope.
        named = [plan for plan in snapshot.plans
                 if (not name or plan.name in {"", name})
                 and (not plan.family_recognized or family in plan.families)]
        scoped = [plan for plan in named if plan.identity == target]
        possible_incomplete = [
            plan for plan in named
            if (plan.partial_identity is not None
                and all(not observed or observed == expected
                        for observed, expected in zip(plan.partial_identity, target)))
        ]
        if possible_incomplete:
            return scoped + possible_incomplete, "incomplete_index_identity_could_be_in_scope"
        return scoped, None
    if name is not None:
        if not isinstance(name, str) or not name.strip():
            raise ValueError("Documented plan name must retain literal wording")
        scoped = [plan for plan in snapshot.plans
                  if plan.name == name and (family in plan.families or not plan.families)]
        scopes = {plan.identity for plan in scoped}
        if len(scopes) > 1 or None in scopes:
            return scoped, "documented_plan_name_does_not_resolve_one_identity"
        return scoped, None
    # The world is open: keep an occurrence whose family neither a coded URL nor a
    # published title determines, whether or not its links are usable.
    return [plan for plan in snapshot.plans if family in plan.families or not plan.families], None


def _provider_membership(snapshot, url, provider, sites, pairs, roster):
    candidate = {"url": url, "membership": "unknown", "reason": "no_provider_archive",
                 "file_version": None, "matched_groups": [], "network_labels": {}}
    if provider is None:
        return candidate
    if not isinstance(provider, ProviderFile) or provider.url != url or provider.issuer != snapshot.issuer:
        raise ValueError("Provider evidence must come from the exact indexed payer source")
    if provider.roster_hashes != roster.source_hashes:
        raise ValueError("Provider archive was scanned against a different roster")
    evidence = provider.evidence
    candidate["file_version"] = {"compressed_sha256": provider.sha256,
                                 "payload_updated_on": evidence["payload_updated_on"]}
    ein_hits, _, groups, completeness = read_file_memberships(roster, url, evidence)
    if (not evidence["read_complete"] or completeness != "complete_provider_groups"
            or evidence["stop_reason"] != "eof"):
        return candidate | {"reason": "unverified_provider_section"}
    if not pairs:
        return candidate | {"reason": "no_admitted_hospital_billing_pair"}
    group_networks = {match["provider_pointer"]: match["networks"] for match in evidence["matched_groups"]}
    matched = [group | {"networks": group_networks[group["provider_pointer"]]}
               for group in groups if (group["ein"], group["npi"]) in pairs and sites.intersection(group["site_ids"])]
    labels = evidence["network_labels"]
    if matched:
        return candidate | {"membership": "true", "reason": "admitted_pair_witness",
                            "matched_groups": matched, "network_labels": labels}
    admitted_eins = {ein for site in sites for ein in roster.identities[site]["ein"]}
    if admitted_eins.intersection(ein_hits):
        return candidate | {"reason": "listed_ein_without_admitted_pair", "network_labels": labels}
    if evidence["inline_provider_groups"] or evidence["unreadable_provider_tins"]:
        # Absence needs every provider group read. Inline rate groups are not read and an
        # unreadable tax ID could name the hospital.
        return candidate | {"reason": "provider_groups_not_fully_read", "network_labels": labels}
    return candidate | {"membership": "false", "reason": "complete_section_without_admitted_ein",
                        "network_labels": labels}


def documented_membership(snapshot, url, provider, label, roster):
    """Rebuild membership for a direct comparison anchored to an indexed file."""
    _source_url(url)
    links = [
        {"plan_pointer": plan.pointer, "file_pointer": pointer}
        for plan in snapshot.plans for linked_url, pointer in plan.links if linked_url == url
    ]
    if not links:
        raise ValueError("Documented comparison file is absent from the pinned snapshot")
    sites, pairs = _require_pinned_label(label, roster)
    return _provider_membership(snapshot, url, provider, sites, pairs, roster) | {"index_links": links}


def assign(snapshot, labels, terminology, providers, roster):
    """Enumerate assignments without consulting any negotiated price values."""
    by_label = {}
    for term in terminology:
        if term["payer"] != snapshot.issuer:
            continue
        key = term["payer_name"], term["plan_name"]
        sources = term.get("sources")
        families = term.get("families")
        if not isinstance(sources, list) or not sources or not isinstance(families, list):
            raise ValueError("Terminology requires documentary sources and an explicit family disposition")
        for source in sources:
            _citation_url(source["url"])
        if any(not isinstance(name, str) or not name.strip() for name in families):
            raise ValueError("Invalid documented plan family")
        if key in by_label:
            raise ValueError("Duplicate cited literal terminology row")
        by_label[key] = term

    results, keys = [], set()
    for label in labels:
        sites, pairs = _require_pinned_label(label, roster)
        names = label["payer_name"], label["plan_name"]
        key = (label["hospital_sha256"], *names, snapshot.sha256)
        if key in keys:
            raise ValueError("Duplicate hospital revision, literal label and snapshot assignment")
        keys.add(key)
        term = by_label.get(names)
        scoped = None if term is None else {
            field: term[field] for field in ("sources", "families", "index_plan_identity", "index_plan_name")
            if field in term
        }
        result = {
            "hospital_sha256": label["hospital_sha256"], "payer_name": names[0], "plan_name": names[1],
            "snapshot": snapshot.metadata(),
            "hospital": {"posted_on": label["hospital_posted_on"], "url": label["source_url"],
                         "site_ids": sorted(sites), "billing_pairs": [list(pair) for pair in sorted(pairs)]},
            "terminology": scoped, "scoped_plan_occurrences": [], "candidates": [],
            "unusable_file_pointers": [], "selected_files": [], "supporting_plan_pointers": [],
        }
        if term is None or len(term["families"]) != 1:
            results.append(result | {"status": "unmapped", "reason": "no_unique_documented_family"})
            continue
        plans, scope_problem = _selected_occurrences(snapshot, term)
        file_urls = sorted({url for plan in plans for url, _ in plan.links})
        unusable = sorted({pointer for plan in plans for pointer in plan.unusable_file_pointers})
        candidates = [_provider_membership(snapshot, url, providers.get(url), sites, pairs, roster)
                      for url in file_urls]
        result.update(
            scoped_plan_occurrences=[
                {"pointer": plan.pointer, "plan_name": plan.name,
                 "identity": None if plan.identity is None else dict(zip(IDENTITY_FIELDS, plan.identity)),
                 "reported_identity": (None if plan.partial_identity is None
                                       else dict(zip(IDENTITY_FIELDS, plan.partial_identity))),
                 "file_links": [{"url": url, "pointer": pointer} for url, pointer in plan.links]}
                for plan in plans
            ],
            candidates=candidates, unusable_file_pointers=unusable,
        )
        if scope_problem or unusable:
            results.append(result | {"status": "unverified", "reason": scope_problem or "unusable_index_file_link"})
            continue
        if not candidates:
            results.append(result | {"status": "no_candidates", "reason": "no_linked_file_in_documented_scope"})
            continue
        survivors = [candidate["url"] for candidate in candidates if candidate["membership"] != "false"]
        positives = [candidate["url"] for candidate in candidates if candidate["membership"] == "true"]
        if not survivors:
            results.append(result | {"status": "all_excluded", "reason": "complete_sections_exclude_all_candidates"})
            continue
        live = set(survivors)
        if len(live) == 1:
            pointers = [plan.pointer for plan in plans if any(url in live for url, _ in plan.links)]
        else:
            pointers = [plan.pointer for plan in plans if {url for url, _ in plan.links} == live]
        result["supporting_plan_pointers"] = pointers
        if not pointers:
            results.append(result | {"status": "ambiguous", "reason": "survivors_not_listed_as_one_file_set"})
        elif positives != survivors:
            results.append(result | {"status": "unverified", "reason": "surviving_file_membership_unknown"})
        else:
            status = "confirmed_file" if len(survivors) == 1 else "confirmed_set"
            results.append(result | {"status": status, "reason": "documentary_scope_and_provider_witness",
                                     "selected_files": survivors})
    return sorted(results, key=lambda row: (row["hospital_sha256"], row["payer_name"], row["plan_name"]))


def _documented_scope(snapshot, term):
    """Enumerate §3 step 2 directly from the snapshot, separately from assign(), for E4."""
    family, = term["families"]
    identity = term.get("index_plan_identity")
    name = term.get("index_plan_name")
    pointers = set()
    for plan in snapshot.plans:
        possible_member = family in plan.families or not plan.families
        if identity is not None:
            target = tuple(identity[field] for field in IDENTITY_FIELDS)
            reported = plan.identity or plan.partial_identity
            in_scope = (
                (not plan.family_recognized or family in plan.families)
                and (not name or plan.name in {"", name})
                and reported is not None
                and all(observed == expected or plan.identity is None and not observed
                        for observed, expected in zip(reported, target))
            )
        elif name is not None:
            in_scope = plan.name == name and possible_member
        else:
            in_scope = possible_member
        if in_scope:
            pointers.add(plan.pointer)
    return pointers


def check_candidate_scope(row, snapshot):
    """E4: compare a receipt's scope and candidates with a separate enumeration of the snapshot."""
    term = row["terminology"]
    if term is None or len(term["families"]) != 1:
        return
    expected = _documented_scope(snapshot, term)
    if {occurrence["pointer"] for occurrence in row["scoped_plan_occurrences"]} != expected:
        raise ValueError("E4: plan occurrence receipt differs from the documented scope in the snapshot")
    plans = [plan for plan in snapshot.plans if plan.pointer in expected]
    if {candidate["url"] for candidate in row["candidates"]} != {url for plan in plans for url, _ in plan.links}:
        raise ValueError("E4: candidate receipt differs from the scoped snapshot links")
    if set(row["unusable_file_pointers"]) != {p for plan in plans for p in plan.unusable_file_pointers}:
        raise ValueError("E4: unusable link receipt differs from the scoped snapshot links")


def check_assignments(recorded, snapshot, labels, terminology, providers, roster):
    """Rebuild Edges E1–E5, including the candidate set and source dates, and compare receipts."""
    if snapshot.sha256 and any(row["snapshot"]["sha256"] != snapshot.sha256 for row in recorded):
        raise ValueError("E4: assignment receipt names a different snapshot")
    for row in recorded:
        check_candidate_scope(row, snapshot)
    if recorded != assign(snapshot, labels, terminology, providers, roster):
        raise ValueError("Assignment receipt differs from documentary and provider evidence")
