"""Relate published plan occurrences to network files through codes and exact URLs."""

from collections import Counter, defaultdict
import re
from urllib.parse import unquote, urlsplit

from payer_index import canonical_json, ledger, unsigned_url


HIGHMARK_PLAN_CODE = re.compile(r"(?P<product>[^:]+):[^:]+:378(?P<code>[0-9]{9})\Z")
HIGHMARK_LOCAL_CODE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}_([0-9]{9})_in-network-rates_")
HIGHMARK_LOCAL_DESCRIPTION = "Local In-Network Negotiated Rates File"
HIGHMARK_LOCAL_HOST = "mrfdata.hmhs.com"
HORIZON_HOST = "horizonblue.sapphiremrfhub.com"
HORIZON_CURRENT_MONTH = "2026-11"
HORIZON_FILENAME_CODE = re.compile(
    r"[-_](AEPO|MCEX|MGCN|OEX[12]|OMT1-2|OMT[12]|TRAD)(?:-NJED)?(?:_Bundled)?_in-network-rates"
    r"(?:_[0-9]+_of_[0-9]+)?\.json\.gz\Z"
)


def filename(url):
    return unquote(urlsplit(url).path.rsplit("/", 1)[-1])


def plan_occurrences(table):
    return {pointer: row for row in table["plans"] for pointer in row["source_pointers"]}


def occurrence_fields(payer, index, plan, pointer):
    return {
        "payer": payer,
        "index_sha256": index["sha256"],
        "plan_key": plan["plan_key"],
        "plan_name": plan["plan_name"],
        "identity_status": plan["identity_status"],
        "plan_pointer": pointer,
    }


def embedded_status(labels):
    if not labels:
        return "no_labels"
    return "single_label" if len(labels) == 1 else "multiple_labels"


def highmark_joins(document, table, receipts=()):
    plans = plan_occurrences(table)
    payloads = {row["unsigned_url"]: row["retained_payload"] for row in table["files"]}
    rows, local_files, results = [], [], Counter()
    receipt_by_url = {}
    for receipt in receipts:
        url = receipt["source_url"]
        if (url not in payloads or url in receipt_by_url or receipt.get("acquisition_url", url) != url
                or urlsplit(url).hostname != HIGHMARK_LOCAL_HOST or not HIGHMARK_LOCAL_CODE.match(filename(url))):
            raise ValueError("Highmark receipt URL was not uniquely admitted by the retained index")
        receipt_by_url[url] = horizon_label_evidence(receipt)
    for i, entry in enumerate(document["reporting_structure"]):
        root = f"/reporting_structure/{i}"
        files = []
        for j, file in enumerate(entry.get("in_network_files", ())):
            if file.get("description") != HIGHMARK_LOCAL_DESCRIPTION:
                continue
            url = unsigned_url(file.get("location"))
            match = HIGHMARK_LOCAL_CODE.match(filename(url)) if url and urlsplit(url).hostname == HIGHMARK_LOCAL_HOST else None
            code = match[1] if match else None
            pointer = f"{root}/in_network_files/{j}"
            retained = payloads.get(url)
            acquired = retained if retained and retained["family"] == "highmark-pa" else None
            labels = acquired["embedded_labels"] if acquired else {}
            current_evidence = receipt_by_url.get(url)
            supplemental_labels = current_evidence["embedded_labels"] if current_evidence else {}
            files.append({
                "unsigned_url": url, "index_file_pointer": pointer, "file_code": code,
                "file_codes": [code] if code else [], "file_set_key": code,
                "file_set_keys": [code] if code else [],
                "current": True, "embedded_labels": labels,
                "label_status": embedded_status(labels) if acquired else "unread",
                "payload_sha256": acquired["payload_sha256"] if acquired else None,
                "compressed_sha256": acquired["compressed_sha256"] if acquired else None,
                "payload_updated_on": acquired["payload_updated_on"] if acquired else None,
                "supplemental_label_disagreement": bool(labels and supplemental_labels and labels.keys() != supplemental_labels.keys()),
                **({"supplemental_acquisition": current_evidence} if current_evidence else {}),
            })
        local_files.extend(files)
        local_codes = sorted({row["file_code"] for row in files if row["file_code"]})
        for j, _ in enumerate(entry["reporting_plans"]):
            pointer = f"{root}/reporting_plans/{j}"
            plan = plans[pointer]
            title = plan["plan_name"]
            match = HIGHMARK_PLAN_CODE.fullmatch(title)
            code = match["code"] if match else None
            if code is None:
                outcome = "no_code_suffix"
            elif not files:
                outcome = "coded_without_local_file"
            elif any(file["file_code"] is None for file in files):
                outcome = "unparsed_local_file_code"
            elif len(local_codes) != 1:
                outcome = "multiple_local_file_codes"
            elif local_codes != [code]:
                outcome = "different_local_file_code"
            else:
                outcome = "agreeing_local_code"
            results[outcome] += 1
            rows.append({
                **occurrence_fields("highmark", table["index"], plan, pointer),
                "product_name": match["product"].strip() if match else title.partition(":")[0].strip(),
                "network_code": code, "local_file_set_codes": local_codes,
                "status": outcome, "files": files,
            })
    total = table["counts"]["plan_records"]["input"]
    agreeing = results["agreeing_local_code"]
    product_codes = defaultdict(set)
    for row in rows:
        if row["network_code"]:
            product_codes[row["product_name"]].add(row["network_code"])
    summary = {
        "plan_occurrences": ledger(total, agreeing, {key: value for key, value in results.items() if key != "agreeing_local_code"}),
        "coded_occurrences": total - results["no_code_suffix"],
        "distinct_product_names": len({row["product_name"] for row in rows if row["product_name"]}),
        "products_with_one_coded_network": sum(len(codes) == 1 for codes in product_codes.values()),
        "coded_networks_by_product": {product: sorted(codes) for product, codes in product_codes.items()},
        "local_file_references": len(local_files),
        "local_file_references_with_observed_labels": sum(bool(file["embedded_labels"]) for file in local_files),
        "local_file_references_with_supplemental_label_disagreement": sum(
            file["supplemental_label_disagreement"] for file in local_files),
        "conflicting_plan_occurrences": sum(results[key] for key in (
            "unparsed_local_file_code", "multiple_local_file_codes", "different_local_file_code"
        )),
    }
    return rows, summary


def horizon_file_identity(basename):
    date = basename.split("_", 1)[0]
    published_on = date if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", date) else None
    match = HORIZON_FILENAME_CODE.search(basename)
    code = match[1] if match else None
    if code == "TRAD":
        file_subtype = re.search(r"_((?:PPO)|(?:INDEMNITY))-Horizon-Healthcare-Services-Inc_TRAD", basename)
        keys = [f"TRAD:{file_subtype[1]}"] if file_subtype else ["TRAD"]
    elif code == "OMT1-2":
        keys = ["OMT1", "OMT2"]
    else:
        keys = [code] if code else []
    return {
        "file_name": basename, "filename_date": published_on,
        "current": bool(published_on and published_on.startswith(HORIZON_CURRENT_MONTH + "-")),
        "file_code": code, "file_codes": ["OMT1", "OMT2"] if code == "OMT1-2" else [code] if code else [],
        "file_set_key": "+".join(keys) if keys else None, "file_set_keys": keys,
    }


def horizon_label_evidence(receipt):
    info = receipt or {}
    complete = info.get("provider_references_complete") is True
    admitted = not receipt or info.get("acquisition_status") == "accepted"
    scope_known = info.get("network_status") != "unknown"
    exact_source = info.get("set_aside_reason") != "acquisition_url_not_exact"
    names = info.get("network_labels", {})
    if not isinstance(names, dict) or any(
        not isinstance(label, str) or not label.strip() or not isinstance(pointer, str)
        or not pointer.startswith("/provider_references/")
        for label, pointer in names.items()
    ):
        raise ValueError("Invalid Horizon network label receipt")
    if not receipt:
        status = "unread"
    elif not admitted:
        status = "acquisition_set_aside"
    elif not complete:
        status = "provider_section_incomplete"
    elif not scope_known:
        status = "provider_scope_unresolved"
    else:
        status = embedded_status(names)
    return {
        "label_status": status,
        "embedded_labels": names if status == "single_label" else {},
        "withheld_detected_labels": names if complete and exact_source and len(names) > 1 else {},
        "observed_label_count": len(names) if complete and scope_known and exact_source else None,
        "provider_references_complete": complete,
        "read_complete": info.get("read_complete") is True,
        "compressed_sha256": info.get("compressed_sha256") if info.get("read_complete") is True else None,
        "compressed_prefix_sha256": info.get("compressed_prefix_sha256") if info.get("read_complete") is not True else None,
        "compressed_bytes_read": info.get("compressed_bytes_read"),
        "payload_updated_on": info.get("payload_updated_on"),
        "acquired_on": info.get("acquired_on"),
        "acquisition_url": info.get("acquisition_url", info.get("source_url")),
        "acquisition_status": info.get("acquisition_status"),
        "acquisition_set_aside_reason": info.get("set_aside_reason", info.get("reason")),
        "network_scan_status": info.get("network_status"),
        "scan_stop_reason": info.get("stop_reason"),
    }


def horizon_inventory(table, receipts):
    hosted = {
        row["unsigned_url"]: row for row in table["files"]
        if urlsplit(row["unsigned_url"]).hostname == HORIZON_HOST
    }
    files, skipped = {}, []
    for url, row in hosted.items():
        base = filename(url)
        if not base.endswith(".json.gz") or "in-network-rates" not in base or urlsplit(url).query:
            skipped.append({"unsigned_url": url, "source_pointers": row["source_pointers"],
                            "reason": "not_an_exact_hosted_network_file"})
            continue
        files[url] = {
            "index_sha256": table["index"]["sha256"], "unsigned_url": url,
            "source_pointers": row["source_pointers"], **horizon_file_identity(base),
        }
    accepted = {}
    for receipt in receipts:
        url = receipt["source_url"]
        if url not in files or url in accepted:
            raise ValueError("Horizon receipt URL was not uniquely admitted by the retained index")
        if receipt.get("acquisition_status") == "accepted" and receipt.get("acquisition_url") != url:
            receipt = receipt | {"acquisition_status": "set_aside", "set_aside_reason": "acquisition_url_not_exact"}
        accepted[url] = horizon_label_evidence(receipt)
    for url, row in files.items():
        row.update(accepted.get(url, horizon_label_evidence(None)))
    summaries = {}
    for name, values in (("all_hosted", files.values()), ("november_current", [row for row in files.values() if row["current"]])):
        counts = Counter(row["label_status"] for row in values)
        summaries[name] = ledger(len(values), counts.pop("single_label", 0), counts)
    summary = {
        "host_locations": ledger(len(hosted), len(files), {"not_an_exact_hosted_network_file": len(skipped)}),
        "set_aside_host_locations": skipped,
        "file_labels": summaries,
        "readable_files_with_label_disagreement": [
            row for row in files.values() if row["observed_label_count"] == 0 or row["withheld_detected_labels"]
        ],
    }
    return files, summary


def horizon_joins(table, document, receipts):
    files, summary = horizon_inventory(table, receipts)
    plans = plan_occurrences(table)
    rows, names = [], defaultdict(list)
    counts, code_groups = Counter(), Counter()
    for i, entry in enumerate(document["reporting_structure"]):
        root = f"/reporting_structure/{i}"
        scoped_files = []
        for j, value in enumerate(entry.get("in_network_files", ())):
            url = unsigned_url(value.get("location"))
            if url in files:
                scoped_files.append({
                    **files[url], "index_file_pointer": f"{root}/in_network_files/{j}",
                })
        current_keys = sorted({
            key for row in scoped_files if row["current"] for key in row["file_set_keys"]
        })
        if any(row["current"] for row in scoped_files):
            status = "current_file_links"
        elif scoped_files:
            status = "historical_file_links_only"
        else:
            status = "no_hosted_file_links"
        for j, _ in enumerate(entry["reporting_plans"]):
            pointer = f"{root}/reporting_plans/{j}"
            plan = plans[pointer]
            row = {
                **occurrence_fields("horizon", table["index"], plan, pointer),
                "product_name": plan["plan_name"], "network_code": None,
                "current_file_set_keys": current_keys, "status": status, "files": scoped_files,
            }
            rows.append(row)
            names[plan["plan_name"]].append(row)
            counts[status] += 1
    total = table["counts"]["plan_records"]["input"]
    groups = []
    for name, members in sorted(names.items()):
        unique_files = {
            file["unsigned_url"]: files[file["unsigned_url"]] for member in members for file in member["files"]
        }
        keys = sorted({key for file in unique_files.values() if file["current"] for key in file["file_set_keys"]})
        code_groups["|".join(keys) if keys else "no_current_code"] += 1
        groups.append({
            "payer": "horizon", "index_sha256": table["index"]["sha256"], "plan_name": name,
            "current_file_set_keys": keys,
            "plan_occurrences": [
                {"plan_key": row["plan_key"], "plan_pointer": row["plan_pointer"],
                 "identity_status": row["identity_status"], "current_file_set_keys": row["current_file_set_keys"]}
                for row in members
            ],
            "files": [unique_files[url] for url in sorted(unique_files)],
        })
    summary.update({
        "plan_occurrences": ledger(total, counts.pop("current_file_links", 0), counts),
        "literal_plan_names_by_current_file_sets": dict(sorted(code_groups.items())),
    })
    return rows, list(files.values()), groups, summary


def write_network_joins(output, raw_documents, tables, file_evidence):
    sources = {table["index"]["index_id"]: table for table in tables}
    receipts = defaultdict(list)
    for row in file_evidence:
        payer = row.get("source_payer")
        if payer not in sources or row.get("acquisition_status") not in {"accepted", "set_aside"}:
            raise ValueError("Invalid payer or acquisition disposition in file evidence")
        receipts[payer].append(row)
    highmark, highmark_counts = highmark_joins(raw_documents["highmark"], sources["highmark"], receipts["highmark"])
    horizon, horizon_files, families, horizon_counts = horizon_joins(
        sources["horizon"], raw_documents["horizon"], receipts["horizon"],
    )
    for name, rows in (
        ("network-joins", highmark + horizon), ("horizon-files", horizon_files), ("horizon-families", families),
    ):
        with (output / f"{name}.jsonl").open("w", encoding="utf-8") as stream:
            for row in rows:
                stream.write(canonical_json(row) + "\n")
    lexical = {}
    for index_id, table in sources.items():
        count = table["counts"]["primary_label_comparison"]
        lexical[index_id] = {
            "scope": "frozen_pilot_distinct_complete_plan_tuple_and_unsigned_url",
            "total_links": count["input"], "readable_links": count["match"] + count["mismatch"],
            "matches": count["match"], "mismatches": count["mismatch"], "unverified_links": count["unverified"],
        }
    summary = {"highmark": highmark_counts, "horizon": horizon_counts,
               "lexical_agreement_on_frozen_acquisitions": lexical}
    (output / "network-join-counts.json").write_text(canonical_json(summary) + "\n", encoding="utf-8")
