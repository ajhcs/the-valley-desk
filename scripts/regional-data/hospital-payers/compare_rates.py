"""Offline comparison of retained hospital and payer DRG rates."""

import argparse
import bisect
import csv
import gzip
import json
import re
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import lru_cache, partial
from io import TextIOWrapper
from pathlib import Path

from payer_payload import read_payer_payload
from pilot_coverage import PilotCoverage
from replay_checks import verify_historical_replay
from schedule_relationships import SIMPLE_KINDS, assess_prospective, describe, documented_unit, ms_drg_version


HERE = Path(__file__).resolve().parent
REGIONAL = HERE.parent
ROSTER = REGIONAL / "hospital-coverage/roster"
REPO = HERE.parents[2]
JEFFERSON = "d2affc4d10ee3f723756c600b664cbae9090ee558f95a07087e4bc423c4740c5"
HUP = "30da4b62c4adbe3cc3a46e47d93f6df75114894194b2725860f92dfdd2cb1372"
PPO_FILE = "2026-12_362_52G0_in-network-rates_01_of_04.json.gz"
OFFSET_WINDOW = Decimal("0.10")
INPATIENT = {"inpatient", "both"}
PAYER_DOLLARS = {"negotiated", "derived", "fee schedule", "per diem"}


def load(path):
    return json.loads(path.read_bytes())


def load_gz(path):
    return json.loads(gzip.decompress(path.read_bytes()), parse_float=Decimal)


def read_jsonl(path, opener=open):
    with opener(path, "rt", encoding="utf-8") as stream:
        yield from map(json.loads, stream)


@contextmanager
def write_gzip(path):
    with path.open("wb") as stream:
        with gzip.GzipFile(filename="", mode="wb", fileobj=stream, compresslevel=3, mtime=0) as compressed:
            with TextIOWrapper(compressed, encoding="utf-8") as output:
                yield output


def partition(total, dispositions):
    if total != sum(dispositions.values()) or any(count < 0 for count in dispositions.values()):
        raise ValueError("Extractor counts do not reconcile")
    return {"input": total, "emitted": dispositions["emitted"],
            "set_aside": {key: dispositions[key] for key in sorted(dispositions)
                          if key != "emitted" and dispositions[key]}}


def dump(output, name, obj):
    (output / name).write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def csv_output(output, name, rows):
    if not rows:
        return
    with (output / name).open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def key(text):
    return "|".join(part.strip().lower() for part in text.split("|"))


def clean(value):
    return "" if value is None else str(value).strip()


def drg(code, system):
    system = re.sub(r"[^A-Z0-9]", "", clean(system).upper())
    if not system.endswith("DRG"):
        return None
    code = clean(code).upper()
    if not code:
        return None
    label = (system.removesuffix("DRG") + "-DRG").lstrip("-")
    return f"{label}:{int(code) if code.isascii() and code.isdigit() else code}"


def dollar(value):
    try:
        value = Decimal(clean(value).removeprefix("$").replace(",", ""))
    except InvalidOperation:
        return None
    return value if value.is_finite() else None


def classes(value, hospital):
    value = clean(value).lower()
    if value == "both":
        return ("facility", "professional")
    if value in {"facility", "institutional"} or (hospital and not value):
        return ("facility",)
    return ("professional",) if value == "professional" else ()


def file_inventory(archive):
    manifests = [REGIONAL / name for name in (
        "waves/hospital-prices/manifest.json", "hospital-full-prices/pa-additions.json",
        "hospital-full-prices/nj-additions.json",
    )]
    sources = {r["sha256"]: r for path in manifests for r in load(path) if r.get("sha256")}
    rights = load(REGIONAL / "hospital-full-prices/file-status.json")
    catalog = load(REGIONAL / "hospital-coverage/price-corpus.json")
    matrix = load(REGIONAL / "hospital-coverage/matrix.json")
    by_subject = defaultdict(set)
    for site in matrix["sites"]:
        for link in site["domains"]["prices"]["matches"]:
            by_subject[link["subject_id"]].add(site["id"])
    by_url = defaultdict(set)
    for record in catalog["files"]:
        for url in (record["mrf_url"], *record.get("mirrors", [])):
            by_url[url].update(by_subject[f'price-file:{record["id"]}'])
    for record in read_jsonl(REGIONAL / "waves/hospital-prices/records.jsonl"):
        if url := record["fields"].get("mrf_url"):
            by_url[url].update(by_subject[record["subject_id"]])
    names = {r["site_id"]: r["name"] for r in read_jsonl(ROSTER / "sites.jsonl")}
    identity = defaultdict(lambda: defaultdict(set))
    evidence = defaultdict(list)
    for row in read_jsonl(ROSTER / "identities.jsonl"):
        if row["namespace"] in {"ein", "npi"}:
            identity[row["site_id"]][row["namespace"]].add(row["identifier"])
            evidence[row["site_id"], row["namespace"], row["identifier"]].append({
                field: row[field] for field in ("relationship", "source_url", "source_locator")
            })
    files = {}
    for path in sorted((archive / "files").glob("*/meta.json.gz")):
        sha = path.parent.name
        entry = sources[sha]
        linked_sites = sorted(by_url[entry["mrf_url"]])
        pairs = defaultdict(list)
        for site in linked_sites:
            for ein in identity[site]["ein"]:
                for npi in identity[site]["npi"]:
                    pairs[(ein, npi)].append(site)
        files[sha] = {
            "source_sha256": sha, "publisher": entry["publisher"],
            "location": " | ".join(x["location"] for x in entry["locations"]),
            "source_url": entry["mrf_url"], "rights": rights.get(entry["mrf_url"], {}).get("full_price_status"),
            "site_ids": linked_sites, "site_names": [names[site] for site in linked_sites],
            "identifiers": [
                {"ein": ein, "npi": npi, "site_ids": sites,
                 "roster_evidence": [{"site_id": site, "ein_sources": evidence[site, "ein", ein],
                                      "npi_sources": evidence[site, "npi", npi]} for site in sites]}
                for (ein, npi), sites in sorted(pairs.items())
            ],
        }
    return files


def positions(headers):
    normalized = {key(name): i for i, name in enumerate(headers)}
    common = {field: normalized.get(field) for field in ("setting", "billing_class", "modifiers")}
    rate = "standard_charge|negotiated_dollar"
    if "payer_name" in normalized and rate in normalized:
        tall = {field: normalized.get(field) for field in (
            "payer_name", "plan_name", rate, "standard_charge|methodology",
            "standard_charge|negotiated_percentage", "standard_charge|negotiated_algorithm",
        )}
        return "csv-tall", common, tall
    wide = []
    for i, name in enumerate(headers):
        parts = [part.strip() for part in name.split("|")]
        if len(parts) != 4 or parts[0].lower() != "standard_charge" or parts[3].lower() != "negotiated_dollar":
            continue
        prefix = key("|".join(parts[:3]))
        wide.append((i, parts[1], parts[2], *(normalized.get(f"{prefix}|{field}") for field in
                    ("methodology", "negotiated_percentage", "negotiated_algorithm"))))
    return "csv-wide" if wide else "unsupported-csv", common, wide


def cell(cells, index):
    return clean(cells[index]) if index is not None and index < len(cells) else ""


def hospital_observations(row, layout, common, fields):
    if layout == "json":
        item = json.loads(row["v"], parse_float=Decimal)
        for i, charge in enumerate(item.get("standard_charges") or []):
            for j, plan in enumerate(charge.get("payers_information") or []):
                yield (clean(charge.get("setting")), clean(plan.get("billing_class", charge.get("billing_class"))),
                       charge.get("modifiers") or item.get("modifiers") or "",
                       clean(plan.get("payer_name")), clean(plan.get("plan_name")),
                       plan.get("standard_charge_dollar"), clean(plan.get("methodology")),
                       clean(plan.get("standard_charge_percentage")), clean(plan.get("standard_charge_algorithm")),
                       f"/standard_charges/{i}/payers_information/{j}")
        return
    values = row["v"]
    scope = tuple(cell(values, common[field]) for field in ("setting", "billing_class", "modifiers"))
    if layout == "csv-tall":
        yield (*scope, *(cell(values, index) for index in fields.values()), "")
    else:
        for index, payer, plan, method, percent, algorithm in fields:
            if amount := cell(values, index):
                yield (*scope, payer, plan, amount, cell(values, method), cell(values, percent),
                       cell(values, algorithm), f"column:{index + 1}")


def scan_hospital(sha, *, archive, receipts, output):
    folder = archive / "files" / sha
    meta = load_gz(folder / "meta.json.gz")
    receipt = load(receipts / f"{sha}.json")["summary"]
    if meta["sha256"] != sha or any(meta[k] != receipt[k] for k in ("row_count", "rows_sha256")):
        raise ValueError(f"Archive metadata does not match its retained receipt: {sha}")
    layout, common, fields = positions(meta["columns"] or [])
    layout = "json" if meta["format"] == "json" else layout
    counts = Counter()
    row_dispositions = Counter()
    observation_dispositions = Counter()
    observations = rate_rows = 0
    methods = Counter()
    codes, plans = set(), set()
    with write_gzip(output / "hospital-rates" / f"{sha}.jsonl.gz") as out:
        for shard in range(meta["shard_count"]):
            payload = gzip.decompress((folder / "rows" / f"{shard:06d}.json.gz").read_bytes())
            if b"drg" not in payload.lower():
                outside = payload.count(b'{"n":')
                counts["archive_rows"] += outside
                row_dispositions["no_drg_code"] += outside
                continue
            rows = json.loads(payload)["rows"]
            counts["archive_rows"] += len(rows)
            for row in rows:
                panel = {drg(code, system) for code, system in row["c"]} - {None}
                if not panel:
                    row_dispositions["no_drg_code"] += 1
                    continue
                counts["drg_source_rows"] += 1
                emitted = False
                for setting, billing, modifier, payer, plan, raw, method, percent, algorithm, pointer in (
                    hospital_observations(row, layout, common, fields)
                ):
                    observations += 1
                    amount = dollar(raw)
                    if amount is None or not (payer or plan):
                        reason = "no_finite_amount" if amount is None else "no_plan_label"
                        observation_dispositions[reason] += 1
                        continue
                    if setting.lower() not in INPATIENT:
                        counts["dollar_observations_outside_inpatient"] += 1
                        observation_dispositions["outside_inpatient"] += 1
                        continue
                    emitted = True
                    observation_dispositions["emitted"] += 1
                    counts["inpatient_dollar_observations"] += 1
                    buckets = classes(billing, hospital=True)
                    if not buckets:
                        counts["unsupported_billing_class"] += 1
                    counts["class_unreported"] += not billing
                    counts["zero_dollars"] += amount == 0
                    counts["negative_dollars"] += amount < 0
                    methods[method or "(unreported)"] += 1
                    for code in sorted(panel):
                        rate_rows += 1
                        codes.add(code)
                        plans.add((payer, plan))
                        out.write(json.dumps({
                            "code": code, "payer": payer, "plan": plan, "amount": str(amount),
                            "setting": setting, "billing_class": billing, "classes": buckets,
                            "method": method, "modifier": modifier, "percentage": percent,
                            "algorithm_present": bool(algorithm), "record": row["n"],
                            "source_pointer": pointer,
                        }, separators=(",", ":")) + "\n")
                row_dispositions["emitted" if emitted else "no_eligible_dollar"] += 1
    if counts["archive_rows"] != meta["row_count"]:
        raise ValueError(f"Archive row count differs for {sha}: {counts['archive_rows']} vs {meta['row_count']}")
    metadata = meta["metadata"]
    if isinstance(metadata, str):
        metadata = json.loads(metadata)
    else:
        metadata = dict(zip(metadata["columns"], metadata["values"]))
    profile = dict(counts) | {"layout": layout, "date": clean(metadata.get("last_updated_on")),
                               "drg_codes": len(codes), "hospital_pairs": len(plans), "methods": dict(methods)}
    accounting = {"source_rows": partition(meta["row_count"], row_dispositions),
                  "observations": partition(observations, observation_dispositions), "rate_rows": rate_rows}
    return sha, profile, accounting


def payer_identity(part, identities, doc, *, candidate_pairs=(), census=None, dispositions=None, pilot=None):
    groups = defaultdict(list)
    channels = set()
    network_code = part.get("network_code", part["file"].split("_")[1] if part["family"] == "highmark-pa" else "")
    for i, ref in enumerate(doc["provider_references"]):
        for j, group in enumerate(ref["provider_groups"]):
            tin = group["tin"]
            npis = set(map(str, group["npi"]))
            if pilot is not None:
                pilot.observe(part["family"], tin, npis)
            if tin["type"].lower() != "ein":
                if dispositions is not None:
                    dispositions["non_ein"] += 1
                continue
            ein = clean(tin["value"]).replace("-", "")
            linked_npis = npis & identities.get(ein, set())
            candidates = sorted(npi for npi in npis if (ein, npi) in candidate_pairs)
            networks = ref.get("network_name", [])
            if dispositions is not None:
                reason = ("emitted" if candidates or (linked_npis and networks) else
                          "no_literal_network" if linked_npis else "unmatched_pair")
                dispositions[reason] += 1
            pointer = f"/provider_references/{i}/provider_groups/{j}"
            for npi in candidates:
                census[ref["provider_group_id"]].append({
                    "ein": ein, "npi": npi, "provider_pointer": pointer,
                    "rate_blocks": 0, "institutional_blocks": 0, "first_rate_pointer": None,
                })
            for npi in sorted(linked_npis):
                for network in networks:
                    channel = (ein, npi, part["family"], network, network_code)
                    channels.add(channel)
                    groups[ref["provider_group_id"]].append((channel, pointer))
    return groups, channels


def scan_payer(files, snapshot, output, flat_amount, candidate_pairs=(), pilot=None):
    identities = defaultdict(set)
    for entry in files.values():
        for pair in entry["identifiers"]:
            identities[pair["ein"]].add(pair["npi"])
    rates = defaultdict(lambda: defaultdict(set))
    channels = set()
    profile = []
    primary = defaultdict(lambda: defaultdict(set))
    primary_methods = defaultdict(lambda: defaultdict(set))
    level_groups = defaultdict(set)
    group_info = {}
    rows_written = 0
    part_dispositions = Counter()
    file_accounting = {}
    pair_rows = []
    parts = load(snapshot / "files.json")
    part_by_name = {part["file"]: part for part in parts}
    if len(part_by_name) != len(parts):
        raise ValueError("Payer manifest has duplicate filenames")
    # Keep the retained Independence cohort first while making arrival order irrelevant.
    parts.sort(key=lambda part: (part["family"] != "independence", part["family"], part["file"]))
    with write_gzip(output / "payer-rates.jsonl.gz") as out:
        for part in parts:
            name = part["file"]
            payload = read_payer_payload(snapshot, part)
            if original := part["identical_json_to"]:
                survivor = part_by_name.get(original)
                if survivor is None or survivor["identical_json_to"] or survivor["json_sha256"] != part["json_sha256"]:
                    raise ValueError(f"Missing or different primary payer part for {name}")
                part_dispositions["duplicate_json"] += 1
                continue
            part_dispositions["emitted"] += 1
            doc = json.loads(payload, parse_float=Decimal)
            del payload
            census = defaultdict(list)
            provider_dispositions = Counter()
            groups, these_channels = payer_identity(part, identities, doc, candidate_pairs=candidate_pairs, census=census,
                                                    dispositions=provider_dispositions, pilot=pilot)
            channels.update(these_channels)
            counts = Counter()
            item_dispositions, block_dispositions, price_dispositions = Counter(), Counter(), Counter()
            blocks_in = prices_in = 0
            for i, item in enumerate(doc["in_network"]):
                code = drg(item["billing_code"], item["billing_code_type"])
                item_dispositions["emitted" if code else "non_drg"] += 1
                if code:
                    counts["drg_items"] += 1
                blocks = item["negotiated_rates"] if code else item.get("negotiated_rates") or ()
                for j, block in enumerate(blocks):
                    # Non-DRG blocks can supply inline groups. Only a file-local reference
                    # supports the all-code provider census.
                    if code:
                        references = set(block["provider_references"])
                        prices = block["negotiated_prices"]
                    else:
                        references = set(block.get("provider_references") or ())
                        prices = block.get("negotiated_prices") or ()
                    blocks_in += 1
                    prices_in += len(prices)
                    target_groups = references & census.keys()
                    if target_groups:
                        institutional = any(price.get("billing_class") == "institutional" for price in prices)
                        for group in target_groups:
                            for match in census[group]:
                                match["rate_blocks"] += 1
                                match["institutional_blocks"] += institutional
                                if match["first_rate_pointer"] is None:
                                    match["first_rate_pointer"] = f"/in_network/{i}/negotiated_rates/{j}"
                    linked = references & groups.keys() if code else set()
                    if not linked:
                        reason = "non_drg" if not code else "no_linked_group"
                        block_dispositions[reason] += 1
                        price_dispositions[reason] += len(prices)
                        continue
                    block_dispositions["emitted"] += 1
                    eligible = []
                    for k, price in enumerate(prices):
                        setting = clean(price.get("setting")).lower()
                        method = clean(price.get("negotiated_type")).lower()
                        billing = clean(price.get("billing_class")).lower()
                        amount = dollar(price["negotiated_rate"])
                        if setting not in INPATIENT:
                            price_dispositions["outside_inpatient"] += 1
                        elif method not in PAYER_DOLLARS:
                            price_dispositions["unsupported_negotiated_type"] += 1
                        elif amount is None:
                            price_dispositions["no_finite_amount"] += 1
                        else:
                            price_dispositions["emitted"] += 1
                            eligible.append((k, price, setting, method, billing, amount))
                    for group in sorted(linked):
                        for k, price, setting, method, billing, amount in eligible:
                            for channel, provider_pointer in groups[group]:
                                group_key = (name, group, *channel)
                                group_info[group_key] = provider_pointer
                                buckets = classes(billing, hospital=False)
                                for bucket in buckets:
                                    rates[channel + (bucket,)][code].add(amount)
                                if "facility" in buckets and code.startswith("MS-DRG:"):
                                    if (name == PPO_FILE and group in {362779, 36240}
                                            or channel[:2] == ("231352685", "1851370910")):
                                        primary[group_key][code].add(amount)
                                        primary_methods[group_key][code].add(method)
                                    if amount == flat_amount:
                                        level_groups[group_key].add(code)
                                out.write(json.dumps({
                                    "file": name, "group_id": group, "ein": channel[0], "npi": channel[1],
                                    "carrier": channel[2], "network": channel[3], "network_code": channel[4],
                                    "code": code, "amount": str(amount), "setting": setting, "billing_class": billing,
                                    "method": method, "arrangement": item["negotiation_arrangement"],
                                    "modifiers": price.get("billing_code_modifier"), "version": item.get("billing_code_type_version"),
                                    "provider_pointer": provider_pointer,
                                    "price_pointer": f"/in_network/{i}/negotiated_rates/{j}/negotiated_prices/{k}",
                                }, separators=(",", ":")) + "\n")
                                counts["joined_rates"] += 1
            rows_written += counts["joined_rates"]
            profile.append({"file": name, "compressed_sha256": part["compressed_sha256"],
                            "json_sha256": part["json_sha256"], "date": doc["last_updated_on"],
                            "hash_checked": True, "matched_channels": len(these_channels), **counts})
            provider_count = sum(len(ref["provider_groups"]) for ref in doc["provider_references"])
            file_accounting[name] = {
                "provider_groups": partition(provider_count, provider_dispositions),
                "items": partition(len(doc["in_network"]), item_dispositions),
                "blocks": partition(blocks_in, block_dispositions),
                "prices": partition(prices_in, price_dispositions),
                "rate_rows": counts["joined_rates"],
            }
            pair_rows.extend({"file": name, "file_sha256": part["compressed_sha256"], "family": part["family"],
                              "group_id": group, **match}
                             for group, matches in sorted(census.items()) for match in matches)
            del doc
    accounting = {"parts": partition(len(parts), part_dispositions), "files": file_accounting}
    return rates, channels, profile, primary, primary_methods, level_groups, group_info, rows_written, accounting, pair_rows


def distance(x, y):
    return 2 * abs(x - y) / (abs(x) + abs(y)) if x or y else Decimal(0)


def nearest(x, values):
    pos = bisect.bisect_left(values, x)
    return min(distance(x, y) for y in values[max(0, pos - 1):pos + 1])


@lru_cache(maxsize=100000)
def code_score(hospital, payer):
    forward = [nearest(x, payer) for x in hospital]
    reverse = [nearest(y, hospital) for y in payer]
    mean = (sum(forward) / len(forward) + sum(reverse) / len(reverse)) / 2
    return mean, max(*forward, *reverse)


def measure(hospital, payer, codes=None, *, offset=None):
    shared = sorted(hospital.keys() & payer.keys() if codes is None else codes)
    if not shared:
        return {"shared_codes": 0, "fit": None}
    counts = Counter()
    errors = []
    for code in shared:
        left, right = hospital[code], payer[code]
        mean, maximum = code_score(tuple(sorted(left)), tuple(sorted(right)))
        errors.append(mean)
        counts["exact_sets"] += left == right
        counts["within_1pct"] += maximum <= Decimal(".01")
        counts["within_5pct"] += maximum <= Decimal(".05")
        counts["within_10pct"] += maximum <= Decimal(".10")
        counts["hospital_multivalue_codes"] += len(left) > 1
        counts["payer_multivalue_codes"] += len(right) > 1
        if code.startswith("MS-DRG:") and len(left) == len(right) == 1:
            counts["singleton_msdrg"] += 1
            if offset is not None:
                counts[f"offset_{offset}_codes"] += abs(next(iter(right)) - next(iter(left)) - offset) <= OFFSET_WINDOW
    return {"shared_codes": len(shared), "fit": round(100 - 50 * sum(errors) / len(shared), 6), **counts}


def supported(metrics, hospital_count):
    return metrics["shared_codes"] >= 10 and 4 * metrics["shared_codes"] >= hospital_count


def rank(results, hospital, schedules):
    scored = [r for r in results if r["fit"] is not None]
    scored.sort(key=lambda r: (not r["supported"], -r["fit"], -r["shared_codes"], r["channel"]))
    if not scored:
        return None
    best = scored[0]
    runner = scored[1] if len(scored) > 1 else None
    common = hospital.keys() & schedules[best["channel"]].keys()
    if runner:
        common &= schedules[runner["channel"]].keys()
    else:
        common = set()
    common_lead = ""
    if common:
        best_common, runner_common = (measure(hospital, schedules[r["channel"]], common)["fit"]
                                      for r in (best, runner))
        common_lead = best_common - runner_common
    return best, runner, len(common), common_lead


def display(channel):
    return " | ".join(value for value in channel[2:5] if value)


def pattern_checks(output, hospital, methods, primary, primary_methods, level_groups, group_info, offset, flat_amount):
    rows = []
    target_reports = {}
    for sha, plan, group, pair, name in (
        (JEFFERSON, ("IBC", "JCC001 PPO", "facility"), 362779, ("232829095", "1215916002"), "jefferson"),
        (HUP, ("Independence Blue Cross/Personal Choice", "Personal Choice-IBC PPO", "facility"),
         36240, ("231352685", "1851370910"), "hup"),
    ):
        h = hospital.get((sha, plan))
        keys = [k for k in primary if k[:4] == (PPO_FILE, group, *pair) and k[5] == "Independence PPO"]
        if not h or not keys:
            continue
        pkey, = keys
        p = primary[pkey]
        shared = h.keys() & p.keys()
        singleton = [code for code in shared if len(h[code]) == len(p[code]) == 1]
        deltas = {}
        method_counts = Counter()
        modes = Counter()
        for code in sorted(shared):
            h_methods = methods[sha, plan, code]
            gap = ""
            if code in singleton:
                gap = next(iter(p[code])) - next(iter(h[code]))
                deltas[code] = gap
                modes[gap.quantize(Decimal("1"), rounding=ROUND_HALF_UP)] += 1
                method_counts["|".join(sorted(h_methods))] += 1
            rows.append({"hospital": name, "code": code, "hospital_amounts": "|".join(map(str, sorted(h[code]))),
                         "payer_amounts": "|".join(map(str, sorted(p[code]))), "payer_minus_hospital": gap,
                         "hospital_methods": "|".join(sorted(h_methods)), "payer_file": PPO_FILE, "group_id": group,
                         "provider_pointer": group_info[pkey]})
        level = sorted(code for code, amount in p.items() if flat_amount in amount)
        relationship = describe(
            h, p, {code: methods[sha, plan, code] for code in shared}, primary_methods[pkey],
            offset=offset if name == "jefferson" else None,
            flat=flat_amount if name == "hup" else None,
        )
        target_reports[name] = {
            "hospital_file": sha, "payer_group": group, "hospital_codes": len(h), "payer_codes": len(p),
            "shared_codes": len(shared), "singleton_codes": len(singleton),
            f"offset_{offset}_codes": sum(abs(gap - offset) <= OFFSET_WINDOW for gap in deltas.values()),
            "exact_dollars": sum(gap == 0 for gap in deltas.values()),
            "offset_modes_whole_dollars": [[str(k), n] for k, n in modes.most_common(10)],
            "singleton_hospital_methods": dict(method_counts), f"payer_{flat_amount}_codes": level,
            f"payer_{flat_amount}_shared_codes": sorted(set(level) & shared), "network_fit": str(measure(h, p)["fit"]),
            "rate_relationships": relationship,
        }
    repeated = [{"file": k[0], "group_id": k[1], "ein": k[2], "npi": k[3], "carrier": k[4], "network": k[5],
                 "provider_pointer": group_info[k], "code_count": len(v), "ms_drgs": "|".join(sorted(v))}
                for k, v in sorted(level_groups.items())]
    csv_output(output, "pattern-code-evidence.csv", rows)
    csv_output(output, f"payer-{flat_amount}-groups.csv", repeated)
    return target_reports, repeated


SOURCE_METHOD_UNITS = {"case rate": "case", "per case": "case", "per diem": "day", "per day": "day"}
POSTED_CASE_BASIS = "posted_case_assumption"
PAYER_SOURCE_FIELDS = ("file", "network", "ein", "npi")
POSTED_CASE_ARRANGEMENTS = {"ffs", "bundle"}


def qualify_source_units(side, methods_by_code):
    """Use explicit price methods and resolve generic methods through documented units.

    A schedule default is a fallback for generic methods. An explicit method and
    a documented unit for the same code must agree. Mixed effective units leave
    that side unresolved while preserving the shared code for accounting.
    """
    units_by_code = dict(side.get("units_by_code") or {})
    conflicts = {}
    for code, methods in sorted(methods_by_code.items()):
        code_evidence = units_by_code.get(code)
        original_unit = documented_unit(side, code)
        label = original_unit.replace("-", " ")
        unit = SOURCE_METHOD_UNITS.get(label, original_unit)
        method_units = {SOURCE_METHOD_UNITS.get(" ".join(method.casefold().replace("-", " ").split()))
                        for method in methods}
        explicit = method_units - {None}
        if not explicit:
            if unit != original_unit:
                evidence = code_evidence or side["terms"]
                units_by_code[code] = evidence | {"unit": unit}
            continue

        candidates = set(explicit)
        if None in method_units or (code_evidence and unit):
            candidates.add(unit)
        if len(candidates) == 1:
            units_by_code[code] = {"unit": next(iter(candidates)), "source": "explicit source pricing method"}
        else:
            units_by_code[code] = {"unit": "", "source": "unresolved source payment unit"}
            conflicts[code] = {"explicit_units": sorted(explicit), "documented_unit": unit,
                               "documented_by_code": bool(code_evidence),
                               "has_generic_method": None in method_units}
    return side | {"units_by_code": units_by_code}, conflicts


def posted_payment_lane(row, *, payer):
    """Qualify the structural scope before reading any amount."""
    if not clean(row.get("code")).startswith("MS-DRG:"):
        return None, "different_code_system"
    if clean(row.get("setting")).lower() not in INPATIENT:
        return None, "different_setting"
    billing = clean(row.get("billing_class")).lower()
    if (payer and billing != "institutional") or (not payer and "facility" not in classes(billing, hospital=False)):
        return None, "absent_or_other_billing_class"
    modifiers = row.get("modifiers" if payer else "modifier")
    if isinstance(modifiers, (list, tuple)):
        modifiers = any(clean(value) for value in modifiers)
    if modifiers:
        return None, "modifier"
    method = " ".join(clean(row.get("method")).lower().replace("-", " ").split())
    if payer:
        if method == "per diem":
            return "daily", None
        if method != "negotiated":
            return None, "payment_method"
        if clean(row.get("arrangement")).lower() not in POSTED_CASE_ARRANGEMENTS:
            return None, "negotiation_arrangement"
        return "case", None
    unit = SOURCE_METHOD_UNITS.get(method)
    if unit == "day":
        return "daily", None
    if (method.startswith("per ") and unit is None) or re.search(r"\b(percent(?:age)?|algorithm|capitation)\b", method):
        return None, "payment_method"
    return "case", None


def posted_group_id(value):
    """Accept canonical extract integers and equivalent streaming ID strings."""
    if type(value) is int and value >= 0:
        return str(value)
    if isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]*", value):
        return value
    return None


def qualify_posted_panel(panel, opposite_payer, invalid_hospital, invalid_payer, bad_versions):
    hospital, payer = panel["hospital"], panel["payer"]
    reasons, dispositions, comparable = Counter(), {}, set()
    for code, h in sorted(hospital.items()):
        p = payer.get(code)
        if code in invalid_hospital:
            reason = "hospital_amount_unresolved"
        elif p is None:
            reason = "different_payment_unit" if code in opposite_payer else "no_eligible_payer_posting"
        elif code in bad_versions:
            reason = "payer_version_unresolved"
        elif code in invalid_payer:
            reason = "payer_amount_unresolved"
        elif len(h) != 1 or len(p) != 1:
            reason = "multiple_posted_amounts"
        else:
            reason = "emitted"
            comparable.add(code)
        reasons[reason] += 1
        dispositions[code] = "evaluable" if reason == "emitted" else reason
    for code in invalid_hospital:
        hospital[code] = set()
    for code in invalid_payer | bad_versions:
        payer[code] = set()
    return partition(len(hospital), reasons), dispositions, comparable


def posted_weight_scope(panels, invalid, payer_versions, stated):
    """Select the exact payer version without requiring the hospital to use it."""
    by_code = {code: {ms_drg_version(version) for version in versions}
               for code, versions in payer_versions.items()}
    versions = set().union(*by_code.values()) - {None}
    if len(versions) != 1:
        return None
    version, = versions
    if stated and stated != "unverified" and stated != version:
        return None
    bad_versions = {code for code, observed in by_code.items() if observed != {version}}
    panel = {name: amounts.copy() for name, amounts in panels["case"].items()}
    accounting, dispositions, _ = qualify_posted_panel(
        panel, panels["daily"]["payer"], invalid["hospital"]["case"], invalid["payer"]["case"], bad_versions,
    )
    return {"panel": panel, "payer_version": version, "accounting": accounting, "code_dispositions": dispositions}


def select_posted_payment_units(hospital_rows, payer_rows, scope, *, include_weight_case=False):
    """Return ephemeral schedule sets and closed, price-free scope ledgers."""
    hospital_scope, payer_scope = scope["hospital"], scope["payer"]
    if (scope.get("code_system"), scope.get("setting"), scope.get("billing_class")) != ("MS-DRG", "inpatient", "facility"):
        raise ValueError("Posted comparison requires facility inpatient MS-DRG scope")
    sha = hospital_scope.get("sha256")
    if not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{64}", sha):
        raise ValueError("Posted hospital selection must specify a canonical SHA-256")
    alias = tuple(hospital_scope.get(field) for field in ("payer_name", "plan_name"))
    if not all(isinstance(label, str) for label in alias) or not any(alias):
        raise ValueError("Posted hospital selection must specify one literal payer and plan alias")
    group_id = posted_group_id(payer_scope.get("group_id"))
    if (group_id is None or any(not clean(payer_scope.get(field)) for field in PAYER_SOURCE_FIELDS)
            or not re.fullmatch(r"[0-9]{9}", clean(payer_scope["ein"]))
            or not re.fullmatch(r"[0-9]{10}", clean(payer_scope["npi"]))):
        raise ValueError("Posted payer selection requires an exact file, group, network and EIN–NPI pair")

    lanes = ("case", "daily")
    panels = {lane: {"hospital": defaultdict(set), "payer": defaultdict(set)} for lane in lanes}
    invalid = {side: {lane: set() for lane in lanes} for side in ("hospital", "payer")}
    payer_versions = {lane: defaultdict(set) for lane in lanes}
    arrangements = {lane: Counter() for lane in lanes}
    pointers = set()
    row_accounting = {}
    for side, rows in (("hospital", hospital_rows), ("payer", payer_rows)):
        payer = side == "payer"
        dispositions, total = Counter(), 0
        for total, row in enumerate(rows, 1):
            if payer:
                if (posted_group_id(row.get("group_id")) != group_id
                        or any(row.get(field) != payer_scope[field] for field in PAYER_SOURCE_FIELDS)):
                    dispositions["different_payer_source_group"] += 1
                    continue
                if pointer := clean(row.get("provider_pointer")):
                    pointers.add(pointer)
            elif (row.get("payer"), row.get("plan")) != alias:
                dispositions["different_hospital_alias"] += 1
                continue
            lane, reason = posted_payment_lane(row, payer=payer)
            if reason:
                dispositions[reason] += 1
                continue
            code = row["code"]
            amounts = panels[lane][side][code]
            if payer:
                payer_versions[lane][code].add(clean(row.get("version")))
            amount = dollar(row.get("amount"))
            if amount is None:
                invalid[side][lane].add(code)
                dispositions["missing_or_invalid_amount"] += 1
                continue
            amounts.add(amount)
            dispositions["emitted"] += 1
            if payer:
                arrangements[lane][clean(row.get("arrangement")) or "unreported"] += 1
        row_accounting[side] = partition(total, dispositions)

    declared = {clean(side.get("version")) for side in (hospital_scope, payer_scope)} - {"", "unverified"}
    weight_case = (posted_weight_scope(panels, invalid, payer_versions["case"], ms_drg_version(payer_scope.get("version")))
                   if include_weight_case else None)
    unit_accounting, code_dispositions, matched = {}, {}, {}
    for lane, panel in panels.items():
        opposite = "daily" if lane == "case" else "case"
        bad_versions = {code for code, versions in payer_versions[lane].items()
                        if len(versions) != 1 or "" in versions or (declared and versions != declared)}
        unit_accounting[lane], code_dispositions[lane], matched[lane] = qualify_posted_panel(
            panel, panels[opposite]["payer"], invalid["hospital"][lane], invalid["payer"][lane], bad_versions,
        )

    daily = panels["daily"]
    evidence = {
        "row_accounting": row_accounting,
        "unit_accounting": unit_accounting,
        "code_dispositions": code_dispositions,
        "daily_agreement": {"evaluable_codes": len(matched["daily"]), "exact_codes": sum(
            daily["hospital"][code] == daily["payer"][code] for code in matched["daily"]
        )},
        "mixed_method_codes": {side: len(panels["case"][side].keys() & panels["daily"][side].keys())
                               for side in ("hospital", "payer")},
        "payer_arrangements": {lane: dict(sorted(counts.items())) for lane, counts in arrangements.items()},
        "reported_payer_versions": sorted({version for versions in payer_versions.values()
                                           for observed in versions.values() for version in observed if version}),
        "source_references": {"hospital_sha256": sha, "payer_file": payer_scope["file"],
                              "payer_group_id": payer_scope["group_id"], "payer_network": payer_scope["network"],
                              "payer_ein": payer_scope["ein"], "payer_npi": payer_scope["npi"],
                              "payer_scope_observed_in_extract": (
                                  row_accounting["payer"]["input"]
                                  > row_accounting["payer"]["set_aside"].get("different_payer_source_group", 0)
                              ),
                              "payer_provider_pointers": sorted(pointers)},
    }
    if weight_case:
        panels["weight_case"] = weight_case
    return panels, evidence


def posted_relationship_receipt(result):
    """Remove fitted dollar values while retaining relationship labels and counts."""
    result = result.copy()
    if result["relationship"] != "fixed_ratio":
        result.pop("parameter", None)
    result["dominant_candidates"] = [
        candidate if candidate["kind"] == "fixed_ratio" else {k: v for k, v in candidate.items() if k != "parameter"}
        for candidate in result["dominant_candidates"]
    ]
    result["paired_flat_patterns"] = [{"supporting_codes": row["supporting_codes"]}
                                       for row in result["paired_flat_patterns"]]
    levels = result["payer_level_repeats"]
    result["payer_level_repeats"] = levels | {"levels": [{k: v for k, v in row.items() if k != "parameter"}
                                                       for row in levels["levels"]]}
    if prediction := result.get("prediction"):
        fields = {"kind", "ratio_basis", "supporting_codes", "non_supporting_codes", "evaluable_codes",
                  "assessment_scope"}
        if prediction["kind"] == "fixed_ratio":
            fields.add("parameter")
        result["prediction"] = {k: v for k, v in prediction.items() if k in fields}
    return result


def evaluate_posted_case(hospital_rows, payer_rows, scope, *, weight_tables=None):
    from schedule_relationships import assess_posted_case

    panels, evidence = select_posted_payment_units(hospital_rows, payer_rows, scope,
                                                   include_weight_case=bool(weight_tables))
    case = panels["case"]
    weight_scope = panels.get("weight_case")
    same_scope = weight_scope and weight_scope["panel"] == case
    result = assess_posted_case(case["hospital"], case["payer"], prediction=scope.get("prediction"),
                                weight_tables=weight_tables if same_scope else None,
                                payer_version=weight_scope["payer_version"] if same_scope else None)
    if weight_scope and not same_scope and not SIMPLE_KINDS.intersection(
        candidate["kind"] for candidate in result["dominant_candidates"]
    ):
        # The original posting rules use their original version-qualified panel.
        # Only the weight-table test may use the separately versioned case panel.
        weight_case = weight_scope["panel"]
        candidate = assess_posted_case(weight_case["hospital"], weight_case["payer"],
                                       payer_version=weight_scope["payer_version"], weight_tables=weight_tables,
                                       compare_nominal=False)
        if candidate["relationship"] == "weight_table":
            if "prediction" in result:
                candidate["prediction"] = result["prediction"] | {
                    "assessment_scope": "nominal_version_qualified_case",
                }
            result = candidate
            evidence["unit_accounting"]["case"] = weight_scope["accounting"]
            evidence["code_dispositions"]["case"] = weight_scope["code_dispositions"]
    if result["paired_amount_agreement"]["evaluable_codes"] != evidence["unit_accounting"]["case"]["emitted"]:
        raise ValueError("Posted selector and relationship code counts differ")
    return posted_relationship_receipt(result) | evidence | {
        "id": scope["id"], "basis": POSTED_CASE_BASIS, "contract_status": "unverified",
    }


def evaluate_prospective(output, selection):
    """Select one billing scope per documented pair from the canonical extracts."""
    comparisons = selection["comparisons"]
    ids = {comparison["id"] for comparison in comparisons}
    if len(ids) != len(comparisons) or not all(ids):
        raise ValueError("Prospective comparison IDs must be unique and nonempty")
    reports, weight_tables = [], None
    for scope in sorted(comparisons, key=lambda comparison: comparison["id"]):
        hospital_scope, payer_scope = (scope[name] for name in ("hospital", "payer"))
        sha = hospital_scope["sha256"]
        if not re.fullmatch(r"[a-f0-9]{64}", sha):
            raise ValueError("Prospective hospital selection must specify a canonical SHA-256")
        hospital_path = output / "hospital-rates" / f"{sha}.jsonl.gz"
        if scope.get("basis") == POSTED_CASE_BASIS:
            if weight_tables is None:
                from cms_weight_tables import load_weight_tables

                weight_tables = load_weight_tables()
            hospital_rows = read_jsonl(hospital_path, gzip.open) if hospital_path.exists() else ()
            payer_rows = read_jsonl(output / "payer-rates.jsonl.gz", gzip.open)
            reports.append(evaluate_posted_case(hospital_rows, payer_rows, scope, weight_tables=weight_tables))
            continue
        billing_class = scope["billing_class"]
        if scope["setting"] != "inpatient" or billing_class not in {"facility", "professional"}:
            raise ValueError("Prospective evaluation requires one explicit inpatient billing class")
        prefix = scope["code_system"] + ":"
        hospitals, payers = defaultdict(set), defaultdict(set)
        hospital_methods, payer_methods = defaultdict(set), defaultdict(set)
        if hospital_path.exists():
            for row in read_jsonl(hospital_path, gzip.open):
                if (row["payer"] == hospital_scope["payer_name"] and row["plan"] == hospital_scope["plan_name"]
                        and clean(row["setting"]).lower() in INPATIENT and billing_class in row["classes"]
                        and row["code"].startswith(prefix)):
                    code = row["code"]
                    hospitals[code].add(Decimal(row["amount"]))
                    hospital_methods[code].add(clean(row.get("method")))
        versions = set()
        for row in read_jsonl(output / "payer-rates.jsonl.gz", gzip.open):
            if (all(row[field] == payer_scope.get(field) for field in ("file", "group_id", "network", "ein", "npi"))
                    and row["setting"] in INPATIENT and billing_class in classes(row["billing_class"], hospital=False)
                    and row["code"].startswith(prefix)):
                code = row["code"]
                payers[code].add(Decimal(row["amount"]))
                payer_methods[code].add(clean(row.get("method")))
                if row["version"] is not None:
                    versions.add(clean(row["version"]))
        stated_version = clean(payer_scope.get("version"))
        hospital_qualified, hospital_conflicts = qualify_source_units(hospital_scope, hospital_methods)
        payer_qualified, payer_conflicts = qualify_source_units(payer_scope, payer_methods)
        qualified = scope | {"hospital": hospital_qualified, "payer": payer_qualified | {
            "version_conflict": bool(stated_version and versions - {"", stated_version}),
        }}
        results = assess_prospective(hospitals, payers, qualified, prediction=scope.get("prediction"))
        results["diagnostics"]["source_pricing_methods"] = {
            name: {code: sorted(values) for code, values in sorted(methods.items())}
            for name, methods in (("hospital", hospital_methods), ("payer", payer_methods))
        }
        results["diagnostics"]["source_payment_unit_conflicts"] = {
            "hospital": hospital_conflicts, "payer": payer_conflicts,
        }
        results["id"] = scope["id"]
        results["reference_day"] = scope.get("reference_day")
        results["reported_payer_versions"] = sorted(versions - {""})
        results["source_references"] = {
            "contract": scope.get("contract_evidence"),
            "hospital_sha256": sha,
            "payer_file": payer_scope.get("file"),
            "payer_group_id": payer_scope.get("group_id"),
            "hospital_terms": (hospital_scope.get("terms") or {}).get("source"),
            "payer_terms": (payer_scope.get("terms") or {}).get("source"),
        }
        reports.append(results)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--price-archive", type=Path, required=True,
                        help="Private directory containing hospital-prices/v1 and receipts")
    parser.add_argument("--payer-snapshot", type=Path, required=True,
                        help="Private directory containing files.json and raw payer gzips")
    parser.add_argument("--pattern-parameters", type=Path, required=True,
                        help="Private JSON file containing the fixed_offset and flat_payer_amount decimal strings")
    parser.add_argument("--historical-fixture", type=Path,
                        help="Private JSON with the frozen reports, panels, and provider-pair expectations to check")
    parser.add_argument("--prospective-scope", type=Path,
                        help="Private documented schedule selections for the frozen prospective relationship tests")
    parser.add_argument("--output", type=Path, required=True,
                        help="Empty private output directory outside this checkout")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    archive = args.price_archive / "hospital-prices/v1"
    if args.pattern_parameters.resolve().is_relative_to(REPO):
        parser.error("Keep pattern parameters in the private workspace outside this checkout")
    if args.historical_fixture is not None and args.historical_fixture.resolve().is_relative_to(REPO):
        parser.error("Keep historical fixtures in the private workspace outside this checkout")
    if args.prospective_scope is not None and args.prospective_scope.resolve().is_relative_to(REPO):
        parser.error("Keep prospective scope documents in the private workspace outside this checkout")
    parameters = load(args.pattern_parameters)
    fixture = load(args.historical_fixture) if args.historical_fixture else {}
    candidates = {(row["ein"], row["npi"]) for row in fixture.get("identity_pairs", [])}
    pilot = None
    if "pilot_coverage" in fixture:
        historical = args.historical_fixture.parent / fixture["legacy_reports"]["directory"]
        pilot = PilotCoverage(list(read_jsonl(historical / "pilot-roster-sites.jsonl")),
                              read_jsonl(historical / "pilot-roster-identities.jsonl"),
                              read_jsonl(historical / "pilot-roster-reviewed-additional.jsonl"))
    offset = dollar(parameters.get("fixed_offset"))
    flat_amount = dollar(parameters.get("flat_payer_amount"))
    if offset is None or offset != offset.to_integral_value() or flat_amount is None:
        parser.error("Use a whole-dollar fixed_offset and a finite flat_payer_amount")
    offset = Decimal(format(offset, ".0f"))
    flat_amount = Decimal(format(flat_amount.normalize(), "f"))
    offset_key = f"offset_{offset}_codes"
    output = args.output.resolve()
    if output.is_relative_to(REPO) or (output.exists() and any(output.iterdir())):
        parser.error("Use an empty private output directory outside this checkout")
    (output / "hospital-rates").mkdir(parents=True)
    files = file_inventory(archive)
    profiles = {}
    hospital_accounting = {}
    scan = partial(scan_hospital, archive=archive, receipts=args.price_archive / "receipts", output=output)
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for sha, profile, accounting in pool.map(scan, files):
            profiles[sha] = profile
            hospital_accounting[sha] = accounting
            print(f"{files[sha]['location']}: {profile['hospital_pairs']} DRG plan labels", flush=True)
    dump(output, "hospital-profile.json", profiles)
    (schedules, networks, payer_profile, groups, group_methods, levels, group_info, payer_count,
     payer_accounting, pair_rows) = scan_payer(files, args.payer_snapshot, output, flat_amount, candidates, pilot)
    network_by_pair = defaultdict(list)
    for channel in sorted(networks):
        network_by_pair[channel[:2]].append(channel)
    print(f"Scoring {len(networks)} payer network and provider combinations", flush=True)

    aliases = {(x["payer_name"], x["plan_name"]): x for x in read_jsonl(REGIONAL / "hospital-payers/aliases.jsonl")}
    tallies, results, tops = Counter(), [], []
    hospital_patterns, method_patterns = {}, defaultdict(set)
    target_plans = {
        JEFFERSON: ("IBC", "JCC001 PPO", "facility"),
        HUP: ("Independence Blue Cross/Personal Choice", "Personal Choice-IBC PPO", "facility"),
    }
    inventory = []
    for sha, source in files.items():
        rates = defaultdict(lambda: defaultdict(set))
        for row in read_jsonl(output / "hospital-rates" / f"{sha}.jsonl.gz", gzip.open):
            for bucket in row["classes"]:
                plan = (row["payer"], row["plan"], bucket)
                rates[plan][row["code"]].add(Decimal(row["amount"]))
                if target_plans.get(sha) == plan:
                    method_patterns[sha, plan, row["code"]].add(row["method"] or "(unreported)")
        if sha in target_plans:
            plan = target_plans[sha]
            if plan in rates:
                hospital_patterns[sha, plan] = rates[plan]
        count_top = 0
        for pair in source["identifiers"]:
            pair_key = (pair["ein"], pair["npi"])
            for plan, hospital in sorted(rates.items()):
                alias = aliases.get(plan[:2], {})
                head = {
                    "hospital_sha256": sha, "publisher": source["publisher"], "location": source["location"],
                    "hospital_payer": plan[0], "hospital_plan": plan[1], "billing_class": plan[2],
                    "roster_ein": pair_key[0], "roster_npi": pair_key[1], "alias_payer": alias.get("payer") or "",
                    "alias_line": alias.get("line") or "", "hospital_codes": len(hospital),
                }
                candidates = []
                for channel in network_by_pair[pair_key]:
                    k = channel + (plan[2],)
                    payer = schedules[k]
                    metrics = measure(hospital, payer, offset=offset)
                    check = supported(metrics, len(hospital))
                    candidates.append({"channel": k, "supported": check, **metrics})
                    results.append({
                        **head, "carrier": channel[2], "network": channel[3], "network_code": channel[4],
                        "payer_codes": len(payer), "shared_codes": metrics["shared_codes"],
                        "fit": metrics["fit"], "supported": check,
                        **{field: metrics.get(field, 0) for field in (
                            "exact_sets", "within_1pct", "within_5pct", "within_10pct",
                            "hospital_multivalue_codes", "payer_multivalue_codes",
                            "singleton_msdrg", offset_key,
                        )},
                    })
                outcome = rank(candidates, hospital, schedules)
                if outcome is None:
                    continue
                best, runner, common, common_lead = outcome
                tops.append({
                    **head, "candidate_count": len(candidates),
                    "scored_candidates": sum(x["fit"] is not None for x in candidates),
                    "best": display(best["channel"]), "best_fit": best["fit"],
                    "best_overlap": best["shared_codes"], "best_supported": best["supported"],
                    "runner_up": display(runner["channel"]) if runner else "",
                    "runner_fit": runner["fit"] if runner else "",
                    "runner_overlap": runner["shared_codes"] if runner else "",
                    "runner_supported": runner["supported"] if runner else "",
                    "lead_score_points": best["fit"] - runner["fit"] if runner else "",
                    "common_shared_codes": common, "common_code_lead_score_points": common_lead,
                })
                count_top += 1
        roster_networks = sum(len(network_by_pair[pair["ein"], pair["npi"]]) for pair in source["identifiers"])
        status = ("compared" if count_top else "no_hospital_inpatient_drg_dollars" if not rates
                  else "no_exact_roster_pair" if not source["identifiers"]
                  else "no_payer_provider_pair" if not roster_networks else "no_shared_drg_codes")
        tallies[status] += 1
        inventory.append(source | profiles[sha] | {"status": status, "ranked_plans_by_provider_pair": count_top,
                                                  "roster_networks": roster_networks})
    csv_output(output, "all-candidate-scores.csv", results)
    csv_output(output, "best-and-runner-up.csv", tops)
    dump(output, "source-inventory.json", inventory)
    target_reports, repeated = pattern_checks(
        output, hospital_patterns, method_patterns, groups, group_methods, levels, group_info, offset, flat_amount)
    nonzero_patterns = [r for r in results if r[offset_key]]
    summary = {"archive_files": len(files), "file_statuses": tallies,
               "archive_rows": sum(x["archive_rows"] for x in profiles.values()),
               "hospital_inpatient_dollar_observations": sum(x.get("inpatient_dollar_observations", 0) for x in profiles.values()),
               "payer_profile": payer_profile, "linked_payer_drg_rows": payer_count,
               "candidate_comparisons": len(results), "scored_comparisons": sum(r["fit"] is not None for r in results),
               "ranked_plan_provider_pairs": len(tops), "supported_winners": sum(r["best_supported"] for r in tops),
               "tied_winners": sum(r["lead_score_points"] == 0 for r in tops),
               f"payer_{flat_amount}_groups": len(repeated),
               f"payer_{flat_amount}_provider_pairs": len({(r["ein"], r["npi"]) for r in repeated}),
               f"nonzero_{offset}_candidate_counts": len(nonzero_patterns), "target_patterns": target_reports}
    dump(output, "summary.json", summary)
    if nonzero_patterns:
        csv_output(output, f"offset-{offset}-candidates.csv", nonzero_patterns)
    hospital_file_dispositions = Counter(tallies)
    hospital_file_dispositions["emitted"] = hospital_file_dispositions.pop("compared", 0)
    scored = summary["scored_comparisons"]
    dump(output, "accounting.json", {
        "hospital_files": partition(len(files), hospital_file_dispositions),
        "hospital": hospital_accounting,
        "payer": payer_accounting,
        "comparisons": partition(len(results), Counter(emitted=scored, no_shared_drg_codes=len(results) - scored)),
    })
    if fixture:
        dump(output, "payer-identity-evidence.json", pair_rows)
        receipt = verify_historical_replay(output, args.historical_fixture, fixture, pair_rows, target_reports, flat_amount,
                                           pilot=pilot)
        dump(output, "replay-validation.json", receipt)
    if args.prospective_scope:
        dump(output, "prospective-relationships.json", evaluate_prospective(output, load(args.prospective_scope)))
    print(json.dumps({k: v for k, v in summary.items() if k != "payer_profile"}, indent=2))


if __name__ == "__main__":
    main()
