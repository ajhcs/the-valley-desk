"""Project two imaging codes from publisher-pinned CMS hospital standard-charge files."""
import argparse
import csv
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import ExitStack
from datetime import datetime
import hashlib
import io
import json
import math
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import urlopen
import zipfile

HERE = Path(__file__).resolve().parent
CODES = {"70450", "71046"}
TYPE_CODES = {"CPT", "HCPCS", "HCPCS/CPT", "CPT/HCPCS"}
BASE_AMOUNTS = ("gross_usd", "discounted_cash_usd", "minimum_negotiated_usd", "maximum_negotiated_usd")
CMS = "https://www.cms.gov/priorities/key-initiatives/hospital-price-transparency/hospitals"
CHECKED = "2026-12-02"
TRACK = "hospital-prices"


def manual_checks():
    return json.loads((HERE.parent.parent / "hospital-full-prices" / "manual-checks.json").read_text())


def slug(value):
    return re.sub("[^a-z0-9]+", "-", value.lower()).strip("-")


def clean(value):
    if value is None:
        return None
    if isinstance(value, list):
        return [clean(v) for v in value]
    if isinstance(value, str):
        return value.strip() or None
    return value


def number(value):
    value = clean(value)
    if value is None:
        return None
    try:
        n = float(str(value).replace(",", "").removeprefix("$"))
    except ValueError:
        return value
    if not math.isfinite(n):
        return str(value)
    return int(n) if n.is_integer() else n


def iso_date(value):
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%Y/%m/%d", "%m/%d/%y"):
        try:
            return datetime.strptime(value.strip(), fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError(f"Unrecognized MRF update date {value!r}")


def file_counties(source):
    if "file_county_fips" not in source:
        return sorted({place["county_fips"] for place in source["locations"]})
    counties = source["file_county_fips"]
    if counties is None:
        return []
    return [counties] if isinstance(counties, str) else counties


def row(source, suffix, locator, kind, date, fields, status="reported"):
    locations = source["locations"]
    counties = file_counties(source)
    subject = slug(locations[0]["location"])
    identifier = f"{subject}:{suffix}"
    return {
        "id": f"{TRACK}:{identifier}", "source_id": "prices-" + slug(source["publisher"]),
        "subject_id": "price-file:" + subject, "subject_type": "hospital_price_file",
        "record_type": kind, "period_start": date, "period_end": date,
        "county_fips": counties[0] if len(counties) == 1 else None, "status": status,
        "source_record_id": suffix, "source_url": source["mrf_url"] if source["sha256"] else source["index"],
        "source_locator": locator, "fields": fields,
    }


def item_key(description):
    return hashlib.sha256((description or "").encode()).hexdigest()[:16]


def csv_charges(stream):
    rdr = csv.reader(stream)
    names = [n.strip().lower() for n in next(rdr)]
    meta = dict(zip(names, next(rdr), strict=True))
    cols = [x.strip() for x in next(rdr)]
    ix = {name.lower(): i for i, name in enumerate(cols) if name}
    pairs = [(i, ix[k + "|type"]) for k, i in ix.items() if re.fullmatch(r"code\|\d+", k)]
    if not pairs or "setting" not in ix:
        raise ValueError("Unknown CSV standard-charge layout")
    wide = defaultdict(dict)
    for i, name in enumerate(cols):
        parts = name.split("|")
        if (len(parts) >= 3 and parts[0].strip().lower() == "standard_charge"
                and parts[-1].strip().lower() in {"negotiated_dollar", "negotiated_percentage", "negotiated_algorithm", "methodology"}):
            label = "|".join(parts[1:-1])
            wide[label][parts[-1].strip().lower()] = i
    if "payer_name" not in ix and not wide:
        raise ValueError("Missing payer fields")

    def data():
        for index, values in enumerate(rdr, start=4):
            if not values:
                continue
            codes = [(values[c].strip(), values[t].strip()) for c, t in pairs]
            hits = [(c, t) for c, t in codes if c in CODES and t.upper() in TYPE_CODES]
            if not hits:
                continue
            def get(k):
                return clean(values[ix[k]]) if k in ix else None

            base = {
                "source_item_key": item_key(get("description")),
                "source_codes": [{"code": c, "type": t} for c, t in codes if c],
                "modifiers": get("modifiers"), "setting": get("setting"),
                "billing_class": get("billing_class"),
                "gross_usd": number(get("standard_charge|gross")),
                "discounted_cash_usd": number(get("standard_charge|discounted_cash")),
                "minimum_negotiated_usd": number(get("standard_charge|min")),
                "maximum_negotiated_usd": number(get("standard_charge|max")),
            }
            plans = []
            if wide:
                for label, fields in wide.items():
                    terms = {k: clean(values[i]) for k, i in fields.items()}
                    if any(terms.values()):
                        parts = label.split("|")
                        # Some hospitals pipe-delimit words inside payer or plan names.
                        # Preserve ambiguous source labels without assigning a fictional plan.
                        payer = clean(parts[0]) if len(parts) <= 2 else None
                        plan = clean(parts[1]) if len(parts) == 2 else None
                        terms["source_payer_plan_label"] = label
                        plans.append((payer, plan, terms))
            else:
                if get("payer_name") or get("plan_name"):
                    terms = {k: get("standard_charge|" + k) for k in
                             ("negotiated_dollar", "negotiated_percentage", "negotiated_algorithm", "methodology")}
                    plans.append((get("payer_name"), get("plan_name"), terms))
            for code, typ in hits:
                yield code, typ, f"r{index}", f"CSV record {index} (including three header records)", base, plans
    return meta, data()


def json_charges(stream):
    obj = json.load(stream)
    def data():
        for i, item in enumerate(obj["standard_charge_information"]):
            codes = item["code_information"]
            hits = [(c["code"], c["type"]) for c in codes
                    if str(c["code"]) in CODES and c["type"].upper() in TYPE_CODES]
            if not hits:
                continue
            for j, charge in enumerate(item["standard_charges"]):
                base = {"source_item_key": item_key(item.get("description")), "source_codes": codes, "modifiers": clean(item.get("modifiers", charge.get("modifiers"))),
                        "setting": clean(charge.get("setting")),
                        "billing_class": clean(charge.get("billing_class", item.get("billing_class"))),
                        "gross_usd": number(charge.get("gross_charge")),
                        "discounted_cash_usd": number(charge.get("discounted_cash")),
                        "minimum_negotiated_usd": number(charge.get("minimum")),
                        "maximum_negotiated_usd": number(charge.get("maximum"))}
                plans = [(p.get("payer_name"), p.get("plan_name"), {
                    "negotiated_dollar": p.get("standard_charge_dollar"),
                    "negotiated_percentage": p.get("standard_charge_percentage"),
                    "negotiated_algorithm": p.get("standard_charge_algorithm"), "methodology": p.get("methodology"),
                }) for p in charge.get("payers_information", [])]
                for code, typ in hits:
                    yield code, typ, f"i{i}-{j}", f"standard_charge_information[{i}].standard_charges[{j}]", base, plans
    return obj, data()


def collect(source, cache):
    u = source["mrf_url"]
    index_fields = {"publisher": source["publisher"], "locations": source["locations"],
                    "mrf_url": u, "index_url": source["index"], "checked_on": source.get("checked_on", CHECKED),
                    "selected_codes": sorted(CODES), "sha256": source["sha256"],
                    "file_county_fips": file_counties(source)}
    if source.get("prior_index_url"):
        index_fields["prior_index_file_url"] = source["prior_index_url"]
    if source.get("mirrors"):
        index_fields["mirror_urls"] = source["mirrors"]
    if not source["sha256"]:
        return [row(source, "file", source["locations"][0]["location"] + " entry in publisher disclosure list",
                    "hospital-price-file", None, {**index_fields, "reason": source["unavailable_reason"]}, "unavailable")]
    if source.get("full_price_file_entry"):
        # Additional disclosures use the full-file reader for all codes, including the comparison basket.
        index_fields.pop("selected_codes")
        if source.get("last_updated_on"):
            index_fields["last_updated_on"] = source["last_updated_on"]
        return [row(source, "file", "Publisher disclosure index and pinned machine-readable file",
                    "hospital-price-file", source.get("last_updated_on"), index_fields)]
    key = hashlib.sha256(u.encode()).hexdigest()[:16]
    p = cache / (key + ".raw")
    if not p.exists() and source["publisher"] in manual_checks():
        raise ValueError(f"Manual price-source review required for {source['publisher']}")
    if not p.exists():
        tmp = p.with_suffix(".part")
        try:
            with urlopen(u, timeout=60) as res, tmp.open("wb") as out:
                while chunk := res.read(1024 * 1024):
                    out.write(chunk)
            tmp.rename(p)
        finally:
            tmp.unlink(missing_ok=True)
    with p.open("rb") as raw:
        if hashlib.file_digest(raw, "sha256").hexdigest() != source["sha256"]:
            raise ValueError(f"Source changed, review required: {u}")
    with ExitStack() as stack:
        stream = stack.enter_context(p.open("rb"))
        signature = stream.read(4)
        stream.seek(0)
        if signature[:2] == b"PK":
            archive = stack.enter_context(zipfile.ZipFile(stream))
            csvs = [f for f in archive.namelist() if f.lower().endswith(".csv")]
            if len(csvs) != 1:
                raise ValueError(u + ": expected one CSV in disclosed ZIP")
            stream = stack.enter_context(archive.open(csvs[0]))
            index_fields["zip_member"] = csvs[0]
        inp = stack.enter_context(io.TextIOWrapper(stream, encoding=source.get("encoding","utf-8-sig"), newline=""))
        meta, read_rows = json_charges(inp) if signature.startswith(b"{") else csv_charges(inp)
        date = iso_date(meta["last_updated_on"])
        index_fields.update({"hospital_name_as_reported": clean(meta["hospital_name"]),
                             "file_location_as_reported": clean(meta.get("location_name", meta.get("hospital_location"))),
                             "file_address_as_reported": clean(meta.get("hospital_address")),
                             "template_version": meta.get("version"), "last_updated_on": date})
        results = []
        base_groups, rate_groups = {}, {}
        for code, typ, key, locator, base, plans in read_rows:
            label = source.get("file_label") or " / ".join(s["location"] for s in source["locations"])
            fields = {"location": label, "code": code, "code_type": typ, **base}
            if any(base[k] is not None for k in BASE_AMOUNTS) or not plans:
                # Keep the first locator for identical gross/cash entries repeated per payer.
                base_groups.setdefault(json.dumps(fields), (key, locator, fields))
            group_fields = {k: v for k, v in fields.items() if k not in BASE_AMOUNTS}
            if not plans:
                continue
            group = rate_groups.setdefault(json.dumps(group_fields), (key, locator, group_fields, []))
            for payer, plan, terms in plans:
                label = terms.get("source_payer_plan_label")
                raw_label = {"source_payer_plan_label": label} if label is not None else {}
                group[3].append({"source_record": key, "payer": payer, "plan": plan, **raw_label,
                                 "negotiated_usd": number(terms.get("negotiated_dollar")),
                                 "negotiated_percentage": number(terms.get("negotiated_percentage")),
                                 "negotiated_algorithm": clean(terms.get("negotiated_algorithm")),
                                 "methodology": clean(terms.get("methodology"))})
        for key, locator, fields in base_groups.values():
            status = "reported" if any(fields[k] is not None for k in BASE_AMOUNTS) else "unavailable"
            results.append(row(source, f"{key}:{fields['code']}", locator, "hospital-standard-charge", date, fields, status))
        for key, locator, fields, rates in rate_groups.values():
            # Group source-identical service variants. Each payer entry retains its publisher record.
            offset = 0
            while offset < len(rates):
                batch = rates[offset:offset + 12]
                while len(json.dumps({**fields, "payer_rates": batch}, ensure_ascii=False).encode()) > 11500:
                    if len(batch) == 1:
                        raise ValueError(f"Review required for oversized payer rate at {locator}")
                    batch.pop()
                results.append(row(source, f"{key}:{fields['code']}:p{offset}", locator,
                                   "hospital-payer-rates", date, {**fields, "payer_rates": batch}))
                offset += len(batch)
        index_fields["selected_codes_present"] = sorted({r["fields"]["code"] for r in results})
        results.append(row(source, "file", "MRF hospital metadata and publisher disclosure list", "hospital-price-file",
                           date, index_fields))
        return results


def source_policy(entries):
    sources, policies = [], []
    manual = manual_checks()
    # Preserve the original disclosure URL in the source evidence. Pin only
    # the verified current index for monitoring, without allowing redirects.
    destinations = {
        "https://www.towerhealth.org/cms-hpt.txt": "https://towerhealth.org/cms-hpt.txt",
        "https://www.trinityhealthma.org/cms-hpt.txt": "https://www.trinityhealthma.org/sites/default/files/cms-hpt.txt",
    }
    for publisher in sorted({e["publisher"] for e in entries}):
        entry = next(e for e in entries if e["publisher"] == publisher)
        source_id = "prices-" + slug(publisher)
        sources.append({"source_id": source_id, "title": publisher + " hospital standard charges",
                        "publisher": publisher, "url": entry["index"], "reuse_evidence_url": CMS,
                        "attribution": publisher + ". Selected published hospital standard-charge facts."})
        if publisher in manual:
            continue
        index = destinations.get(entry["index"], entry["index"])
        probes = [index]
        # Public capture dates are review leads only. Keep the publisher check.
        if source_id in {"prices-kessler-institute-for-rehabilitation", "prices-select-specialty-hospitals"}:
            probes.append("https://archive.org/wayback/available?" + urlencode({"url": entry["mrf_url"]}))
        policies.append({"source_id": source_id, "mode": "review", "interval_days": 30, "probes": probes})
    return sources, policies


def release_file_fields(rows, entries):
    """Only expose an index for the exact source URL and verified digest in this release."""
    path = HERE.parent.parent / "hospital-full-prices" / "file-status.json"
    decisions = json.loads(path.read_text())
    # A separate digest-pinned R2 projection never changes full-file permissions.
    facts = {r["id"]: r for r in json.loads(path.with_name("facts-files.json").read_text())}
    fact_urls = set()
    for entry in entries:
        url = entry["mrf_url"]
        spec = facts.get(hashlib.sha256(url.encode()).hexdigest()[:16])
        if spec:
            if spec["sha256"] != entry["sha256"] or decisions[url]["full_price_status"] != "lookup_only":
                raise ValueError("Facts release does not match the reviewed filing")
            fact_urls.add(url)
    if len(fact_urls) != len(facts):
        raise ValueError("Incomplete facts inventory")
    if set(decisions) != {entry["mrf_url"] for entry in entries}:
        raise ValueError("The public price release must account for every reviewed file")
    for row_ in rows:
        if row_["record_type"] == "hospital-payer-rates" and row_["source_url"] in fact_urls:
            for rate in row_["fields"]["payer_rates"]:
                if rate.get("negotiated_algorithm"):
                    rate["negotiated_algorithm"] = None
                    rate["formula_required"] = True
        if row_["record_type"] != "hospital-price-file":
            continue
        fields = row_["fields"]
        decision = decisions[fields["mrf_url"]]
        is_fact = fields["mrf_url"] in fact_urls
        if is_fact:
            expected = facts[hashlib.sha256(fields["mrf_url"].encode()).hexdigest()[:16]]
            if fields["sha256"] != expected["sha256"]:
                raise ValueError("Incorrect price facts checksum")
            fields["price_projection"] = "hospital-price-facts-v1"
            decision = dict(decision, full_price_status="indexed", full_price_reason=None)
        elif decision["source_sha256"] != fields["sha256"]:
            raise ValueError("Price release does not match the file digest")
        status = decision["full_price_status"]
        if status not in ("lookup_only", "indexed") or (status == "indexed" and not fields["sha256"]):
            raise ValueError("Invalid full price publication status")
        fields["full_price_status"] = status
        fields["full_price_reason"] = decision["full_price_reason"]
        if decision.get("lookup_url"):
            fields["full_price_lookup_url"] = decision["lookup_url"]
        if decision.get("terms_url"):
            fields["full_price_evidence_url"] = decision["terms_url"]


def apply_date_corrections(rows):
    """Apply the reviewed date only to the filing whose identity and bytes were checked."""
    corrections = json.loads((HERE / "date-corrections.json").read_text())["dates"]
    for row_ in rows:
        if row_["record_type"] != "hospital-price-file":
            continue
        fix = corrections.get(row_["fields"]["mrf_url"])
        if fix is None:
            continue
        fields = row_["fields"]
        if (hashlib.sha256(fields["mrf_url"].encode()).hexdigest()[:16] != fix["file"]
                or fields["sha256"] != fix["sha256"]):
            raise ValueError("Review the date of the changed price file " + fields["mrf_url"])
        if fields.get("last_updated_on") not in (None, fix["last_updated_on"]):
            raise ValueError("The file now states its own date; review " + row_["fields"]["mrf_url"])
        row_["fields"]["last_updated_on"] = fix["last_updated_on"]
        row_["fields"]["last_updated_source"] = fix["source"]
        row_["period_start"] = row_["period_end"] = fix["last_updated_on"]


def reviewed_entries():
    entries = json.loads((HERE / "manifest.json").read_text())
    for supplement in sorted((HERE.parent.parent / "hospital-full-prices").glob("*-additions.json")):
        entries.extend(dict(entry, full_price_file_entry=True) for entry in json.loads(supplement.read_text()))
    urls = [entry["mrf_url"] for entry in entries]
    if len(urls) != len(set(urls)):
        raise ValueError("A price file occurs in more than one reviewed manifest")
    return entries


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="workspace directory for original large files")
    parser.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    entries = reviewed_entries()
    sources, policies = source_policy(entries)
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        batches = pool.map(collect, entries, [args.cache] * len(entries))
        all_rows = sorted((r for batch in batches for r in batch), key=lambda r:r["id"])
    release_file_fields(all_rows, entries)
    apply_date_corrections(all_rows)
    for name, data in (("sources", sources),("refresh", policies)):
        (HERE / (name + ".json")).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    (HERE / "records.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False, separators=(",",":")) + "\n" for r in all_rows))
