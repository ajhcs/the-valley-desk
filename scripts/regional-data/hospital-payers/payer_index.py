"""Extract private CMS v2 payer-index tables and compare published and embedded labels."""

import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote_plus, urlsplit

from payer_payload import read_payer_payload


PLAN_FIELDS = (
    "plan_name", "issuer_name", "plan_id_type", "plan_id", "plan_market_type", "plan_sponsor_name",
)
SOURCE_PATHS = {
    "highmark": (
        "highmark-pa-index.json", "2026-12-01",
        "https://mrfdata.hmhs.com/files/378/pa/inbound/local/2026-12-01_Highmark_Blue_Shield_of_Pennsylvania_index.json",
        "2c11af767c7cca1c58dcfe10fe8f7b0b8dfbc47b52b25062dde15c99efab772d",
    ),
    "horizon": (
        "horizon-index.json", "2026-12-01",
        "https://horizonblue.sapphiremrfhub.com/tocs/202612/2026-12-01_horizon-healthcare-services_index.json",
        "5ad344b3ca541eabba3c2875c5de372059566630a956bb8b98be99f01a905b93",
    ),
}
NETWORK_EXAMPLE = "Blue High Performance Network EPO"
NETWORK_EXAMPLE_TITLES = {
    NETWORK_EXAMPLE + ":Highmark, Inc." + suffix
    for suffix in ("", ":378000000328", ":378000002158", ":378000008010")
}
NETWORK_EXAMPLE_LABELS_BY_FAMILY = {
    "highmark-pa": {"Keystone Health Plan West", "PA National Performance Blue", "PremierBlue Shield"},
    "independence": {"Independence Behavioral Health PPO", "Independence PPO", "Independence PPO Limited"},
}


def normalized(label):
    return " ".join(label.split()).casefold()


def canonical_json(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def object_with_unique_keys(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON object keys in payer index")
    return obj


def ledger(total, emitted, aside=None):
    aside = dict(sorted((key, count) for key, count in (aside or {}).items() if count))
    if min([total, emitted, *aside.values()]) < 0 or emitted + sum(aside.values()) != total:
        raise ValueError("Payer index accounting does not reconcile")
    return {"input": total, "emitted": emitted, "set_aside": aside}


def unsigned_url(url):
    if not isinstance(url, str) or not url:
        return None
    try:
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname or parts.username is not None:
            return None
    except ValueError:
        return None
    segments = parts.query.split("&") if parts.query else []
    keys = [unquote_plus(segment.partition("=")[0]).casefold() for segment in segments]
    signing = {key for key in keys if key.startswith(("x-amz-", "x-goog-"))}
    if {"signature", "key-pair-id"} <= set(keys):
        signing.update(("signature", "key-pair-id", "expires", "policy"))
    if {"sig", "sv"} <= set(keys):
        signing.update(("sig", "sv", "sr", "sp", "se", "st", "spr", "sip", "si", "ss", "srt",
                        "skoid", "sktid", "skt", "ske", "sks", "skv", "saoid", "suoid", "scid"))
    query = "&".join(segment for key, segment in zip(keys, segments) if key not in signing)
    return parts._replace(query=query, fragment="").geturl()


def payload_labels(payload):
    doc = json.loads(payload)
    refs = doc["provider_references"]
    labels = {}
    counters = Counter()
    for i, reference in enumerate(refs):
        if "location" in reference:
            counters["external_reference"] += 1
            continue
        names = reference.get("network_name", [])
        if not isinstance(names, list):
            counters["invalid_label_container"] += 1
            continue
        counters["label_occurrences"] += len(names)
        for j, name in enumerate(names):
            if not isinstance(name, str) or not normalized(name):
                counters["empty_or_invalid_label"] += 1
                continue
            labels.setdefault(name, f"/provider_references/{i}/network_name/{j}")
        counters["embedded_reference"] += 1
    accounting = {
        "references": ledger(len(refs), counters["embedded_reference"], {
            reason: counters[reason] for reason in ("external_reference", "invalid_label_container")
        }),
        "literal_labels": ledger(counters["label_occurrences"], len(labels), {
            "empty_or_invalid_label": counters["empty_or_invalid_label"],
            "repeated_label": counters["label_occurrences"] - counters["empty_or_invalid_label"] - len(labels),
        }),
    }
    return {"payload_updated_on": doc.get("last_updated_on"), "embedded_labels": labels, "accounting": accounting}


def retained_payloads(snapshot, receipts):
    by_url, by_digest = {}, {}
    duplicates = 0
    for part in sorted(receipts, key=lambda row: row["file"]):
        url = unsigned_url(part["source_url"])
        if url is None or any(char.isspace() for char in url):
            raise ValueError("Invalid acquisition URL")
        raw = read_payer_payload(snapshot, part)
        digest = part["json_sha256"]
        if digest not in by_digest:
            by_digest[digest] = payload_labels(raw)
        row = {
            **by_digest[digest],
            "file": part["file"], "family": part["family"], "payload_sha256": digest,
            "compressed_sha256": part["compressed_sha256"], "acquisition_url": url,
            "provenance": (
                "independence_interplan_other_blue_index" if part["family"] == "independence"
                else "highmark_local"
            ),
        }
        if url in by_url:
            if any(by_url[url][key] != row[key] for key in ("payload_sha256", "family")):
                raise ValueError("Conflicting retained payloads at an unsigned URL")
            duplicates += 1
        else:
            by_url[url] = row
    return by_url, ledger(len(receipts), len(by_url), {"duplicate_acquisition_url": duplicates})


def plan_record(value):
    return tuple(value.get(key) if isinstance(value.get(key), str) and value[key].strip() else ""
                 for key in PLAN_FIELDS)


def compare_label(plan_name, embedded):
    if embedded is None:
        return "unverified_not_acquired", False
    names = {normalized(label) for label in embedded["embedded_labels"]}
    if not names:
        return "unverified_no_embedded_label", False
    label = normalized(plan_name)
    return ("match", bool(names - {label})) if label in names else ("mismatch", False)


def label_counts(results):
    counts = Counter(status for status, _ in results)
    flags = sum(flag for _, flag in results)
    total = sum(counts.values())
    if flags > counts["match"]:
        raise ValueError("Discordant label counter does not reconcile")
    return {
        "input": total,
        "match": counts["match"],
        "mismatch": counts["mismatch"],
        "unverified": counts["unverified_not_acquired"] + counts["unverified_no_embedded_label"],
        "unverified_reasons": {
            "not_acquired": counts["unverified_not_acquired"],
            "no_embedded_label": counts["unverified_no_embedded_label"],
        },
        "matches_with_discordant_co_label": flags,
    }


def index_tables(document, index, payloads, *, allow_unversioned=False):
    if not str(document.get("version", "")).startswith("2.") and not (
        allow_unversioned and "version" not in document
    ):
        raise ValueError("Expected CMS v2 payer TOC")
    entries = document["reporting_structure"]
    plans, files, links = {}, {}, {}
    entry_disposition, ref_aside, edge_aside, url_warnings = Counter(), Counter(), Counter(), Counter()
    plan_in = file_in = edge_in = plan_duplicates = file_duplicates = link_duplicates = 0
    for i, entry in enumerate(entries):
        entry_plans, entry_files = [], []
        root = f"/reporting_structure/{i}"
        for j, raw_plan in enumerate(entry["reporting_plans"]):
            plan_in += 1
            pointer = f"{root}/reporting_plans/{j}"
            values = plan_record(raw_plan)
            missing = [field for field, value in zip(PLAN_FIELDS[:-1], values) if not value]
            # A plan with missing identity stays an occurrence with its source locator as a key.
            identity = [index["sha256"], values, pointer if missing else None]
            plan_key = sha256(canonical_json(identity).encode("utf-8")).hexdigest()
            if plan_key in plans:
                plan_duplicates += 1
                plans[plan_key]["source_pointers"].append(pointer)
            else:
                plans[plan_key] = {
                    "plan_key": plan_key, "index_sha256": index["sha256"],
                    **dict(zip(PLAN_FIELDS, values)),
                    "identity_status": "incomplete" if missing else "complete",
                    "missing_identity_fields": missing, "source_pointers": [pointer],
                }
            entry_plans.append((plan_key, pointer, missing))
        for j, raw_file in enumerate(entry.get("in_network_files", [])):
            file_in += 1
            pointer = f"{root}/in_network_files/{j}"
            location = raw_file.get("location")
            url = unsigned_url(location)
            entry_files.append((url, pointer))
            if not url:
                ref_aside["invalid_location"] += 1
                continue
            if any(char.isspace() for char in location):
                url_warnings["source_url_contains_literal_whitespace"] += 1
            if url in files:
                file_duplicates += 1
                files[url]["source_pointers"].append(pointer)
                continue
            files[url] = {
                "index_sha256": index["sha256"], "unsigned_url": url, "source_pointers": [pointer],
                "retained_payload": payloads.get(url),
            }
        if any(url for url, _ in entry_files) and any(not missing for _, _, missing in entry_plans):
            entry_disposition["emitted"] += 1
        elif not entry_files and "allowed_amount_file" in entry:
            entry_disposition["allowed_amount_only"] += 1
        elif not any(url for url, _ in entry_files):
            entry_disposition["no_usable_in_network_files"] += 1
        else:
            entry_disposition["no_complete_plans"] += 1
        edge_in += len(entry_plans) * len(entry_files)
        for plan_key, plan_pointer, missing in entry_plans:
            for url, file_pointer in entry_files:
                if not url:
                    edge_aside["invalid_location"] += 1
                    continue
                if missing:
                    edge_aside["incomplete_plan"] += 1
                pair = plan_key, url
                if pair in links:
                    if not missing:
                        link_duplicates += 1
                    links[pair]["locator_pairs"].append([plan_pointer, file_pointer])
                    continue
                status, flag = compare_label(plans[plan_key]["plan_name"], payloads.get(url))
                links[pair] = {
                    "index_sha256": index["sha256"], "plan_key": plan_key, "unsigned_url": url,
                    "identity_status": "incomplete" if missing else "complete",
                    "label_comparison": None if missing else status,
                    "matching_link_with_discordant_co_label": flag if not missing else False,
                    "locator_pairs": [[plan_pointer, file_pointer]],
                }

    complete_links = [row for row in links.values() if row["identity_status"] == "complete"]
    qualified = {(plans[row["plan_key"]]["plan_name"], row["unsigned_url"]) for row in complete_links}
    primary = label_counts([
        (row["label_comparison"], row["matching_link_with_discordant_co_label"]) for row in complete_links
    ])
    secondary = label_counts([compare_label(name, payloads.get(url)) for name, url in qualified])
    urls_by_plan = defaultdict(set)
    plans_by_url = defaultdict(set)
    for row in complete_links:
        url, plan = row["unsigned_url"], row["plan_key"]
        urls_by_plan[plan].add(url)
        plans_by_url[url].add(plan)
    if sum(map(len, urls_by_plan.values())) != primary["input"] or sum(map(len, plans_by_url.values())) != primary["input"]:
        raise ValueError("Payer index link counts disagree between groupings")
    example_titles = {name for name, _ in qualified if name in NETWORK_EXAMPLE_TITLES}
    example_labels = defaultdict(set)
    for name, url in qualified:
        acquired = payloads.get(url)
        if name in example_titles and acquired:
            example_labels[acquired["family"]].update(acquired["embedded_labels"])
    primary_by_family, secondary_by_family = defaultdict(list), defaultdict(list)
    for row in complete_links:
        acquired = payloads.get(row["unsigned_url"])
        if acquired:
            primary_by_family[acquired["family"]].append(
                (row["label_comparison"], row["matching_link_with_discordant_co_label"])
            )
    for name, url in qualified:
        if acquired := payloads.get(url):
            secondary_by_family[acquired["family"]].append(compare_label(name, acquired))
    counts = {
        "entries": ledger(len(entries), entry_disposition.pop("emitted", 0), entry_disposition),
        "plan_records": ledger(plan_in, len(plans), {"duplicate_complete_plan": plan_duplicates}),
        "incomplete_plan_occurrences": sum(row["identity_status"] == "incomplete" for row in plans.values()),
        "file_records": ledger(file_in, len(files), {"duplicate_unsigned_url": file_duplicates, **ref_aside}),
        "url_format_warnings": dict(url_warnings),
        "acquired_file_urls": sum(bool(row["retained_payload"]) for row in files.values()),
        "plan_file_link_occurrences": ledger(
            edge_in, len(complete_links), {"duplicate_complete_link": link_duplicates, **edge_aside}
        ),
        "distinct_incomplete_plan_file_links": len(links) - len(complete_links),
        "qualified_plan_name_url_projection": ledger(
            len(complete_links), len(qualified), {"repeated_label_url": len(complete_links) - len(qualified)}
        ),
        "file_plan_count_distribution": dict(sorted(Counter(len(plans_by_url[url]) for url in files).items())),
        "primary_label_comparison": primary,
        "secondary_label_comparison": secondary,
        "label_comparison_by_acquired_family": {
            family: {"primary": label_counts(rows), "secondary": label_counts(secondary_by_family[family])}
            for family, rows in primary_by_family.items()
        },
        "highmark_example": {
            "unsuffixed_title_count": sum(plan["plan_name"] == NETWORK_EXAMPLE for plan in plans.values()),
            "qualified_titles": sorted(example_titles),
            "embedded_labels_by_family": {family: sorted(labels) for family, labels in example_labels.items()},
        },
    }
    return {
        "index": index, "plans": [plans[key] for key in sorted(plans)],
        "files": [files[key] for key in sorted(files)],
        "links": [links[key] for key in sorted(links)], "counts": counts,
    }


def verify_frozen_populations(tables):
    expected = {"highmark": (34, 5640, 838, 209792, 0), "horizon": (41, 98, 568, 600, 289)}
    for table in tables:
        name = table["index"]["index_id"]
        counts = table["counts"]
        edges = counts["plan_file_link_occurrences"]
        actual = (
            counts["entries"]["input"], counts["plan_records"]["input"], counts["file_records"]["emitted"],
            edges["emitted"], edges["set_aside"].get("incomplete_plan", 0),
        )
        if actual != expected[name]:
            raise ValueError(f"Frozen phase-one population differs for {name}")
        if name == "highmark":
            example = counts["highmark_example"]
            if example["unsuffixed_title_count"] or set(example["qualified_titles"]) != NETWORK_EXAMPLE_TITLES:
                raise ValueError("Highmark example source titles differ")
            if {family: set(labels) for family, labels in example["embedded_labels_by_family"].items()} != NETWORK_EXAMPLE_LABELS_BY_FAMILY:
                raise ValueError("Previously reported Highmark-local and inter-plan examples differ")


@contextmanager
def private_output(path):
    output = path.resolve()
    checkout = Path(__file__).resolve().parents[3]
    if output.is_relative_to(checkout):
        raise ValueError("Private payer index output must be outside the checkout")
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError("Private payer index output directory must be empty")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".payer-index-", dir=output.parent) as directory:
        staging = Path(directory)
        yield staging
        # Replacing an empty directory is atomic; an existing nonempty directory is preserved.
        staging.rename(output)


def write_outputs(output, tables, acquisition):
    for table_key in ("plans", "files", "links"):
        with (output / f"{table_key}.jsonl").open("w", encoding="utf-8") as stream:
            for table in tables:
                for row in table[table_key]:
                    stream.write(canonical_json(row) + "\n")
    summary = {
        "acquisitions": acquisition,
        "indexes": [{"source": table["index"], **table["counts"]} for table in tables],
    }
    (output / "index-counts.json").write_text(canonical_json(summary) + "\n", encoding="utf-8")


def main():
    from index_network_joins import write_network_joins

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--file-evidence", type=Path, action="append", default=[],
                        help="Private structural scan receipts bound to exact TOC URLs. Repeat per payer.")
    args = parser.parse_args()
    receipts = json.loads((args.pilot / "files.json").read_bytes(), object_pairs_hook=object_with_unique_keys)
    payloads, acquisition = retained_payloads(args.pilot, receipts)
    tables, documents = [], {}
    for index_id, (filename, posted_on, url, expected_sha) in sorted(SOURCE_PATHS.items()):
        raw = (args.pilot / "raw" / filename).read_bytes()
        if sha256(raw).hexdigest() != expected_sha:
            raise ValueError(f"Frozen index input differs for {filename}")
        document = json.loads(raw, object_pairs_hook=object_with_unique_keys)
        metadata = {
            "index_id": index_id, "sha256": expected_sha, "source_url": url, "posted_on": posted_on,
            "publisher_updated_on": document["last_updated_on"], "publisher": document["reporting_entity_name"],
            "schema_version": document["version"],
        }
        documents[index_id] = document
        tables.append(index_tables(document, metadata, payloads))
    verify_frozen_populations(tables)
    file_evidence = []
    for evidence_path in args.file_evidence:
        with evidence_path.open(encoding="utf-8") as source:
            file_evidence.extend(json.loads(line, object_pairs_hook=object_with_unique_keys) for line in source if line.strip())
    with private_output(args.output) as output:
        write_outputs(output, tables, acquisition)
        write_network_joins(output, documents, tables, file_evidence)


if __name__ == "__main__":
    main()
