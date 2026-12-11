"""Read Draft 3 price schedules from the pinned source archive and payer gzip."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from fractions import Fraction
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import zlib

from compare_rates import drg, key, positions, posted_group_id
from payer_file_evidence import CountedStream
from payer_metadata import JSONStream, MalformedJSON
from schedule_relationships import ms_drg_version
from schedule_world_measurement import CASE_SCOPE, Schedule


SHA256 = re.compile(r"[a-f0-9]{64}")
CASE_CODE = re.compile(r"MS-DRG:[1-9][0-9]{0,2}")
MONEY = re.compile(r"[+-]?(?:(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]*)?|\.[0-9]+)"
                   r"(?:[eE][+-]?[0-9]+)?")
CASE_METHODS = {"case rate", "per case"}
PAYER_CASE_ARRANGEMENTS = {"bundle", "ffs"}
GROUP_POINTER = re.compile(r"/provider_references/(0|[1-9][0-9]*)/provider_groups/(0|[1-9][0-9]*)")
PRICE_POINTER = re.compile(r"/in_network/(0|[1-9][0-9]*)/negotiated_rates/(0|[1-9][0-9]*)/negotiated_prices/(0|[1-9][0-9]*)")


@dataclass(frozen=True)
class ExtractedSchedule:
    schedule: Schedule
    payer_version: str | None
    receipt: dict

    @property
    def qualifiable(self):
        return bool(self.schedule.amounts)


def unique_object(entries):
    result = {}
    for name, value in entries:
        if name in result:
            raise ValueError("Duplicate key in schedule source")
        result[name] = value
    return result


def normalized(value):
    return " ".join(value.lower().replace("-", " ").split()) if isinstance(value, str) else ""


def canonical_digest(value):
    if not isinstance(value, str) or not SHA256.fullmatch(value):
        raise ValueError("Schedule source requires an exact SHA-256")
    return value


def date_value(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Schedule source requires an exact calendar date")
    return date.fromisoformat(value).isoformat()


def https_url(value):
    if not isinstance(value, str) or any(character.isspace() for character in value):
        raise ValueError("Schedule provenance requires an HTTPS URL")
    try:
        parts = urlsplit(value)
    except ValueError:
        raise ValueError("Schedule provenance requires an HTTPS URL") from None
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.fragment:
        raise ValueError("Schedule provenance requires an HTTPS URL")
    return value


def canonical_code(value, system):
    code = drg(value, system)
    return code if code is not None and CASE_CODE.fullmatch(code) else None


def positive_amount(raw):
    if isinstance(raw, bool) or raw is None:
        return None
    literal = str(raw).strip().removeprefix("$")
    if not MONEY.fullmatch(literal):
        return None
    try:
        value = Decimal(literal.replace(",", ""))
    except InvalidOperation:
        return None
    if not value.is_finite() or value <= 0:
        return None
    # A malformed source exponent must not allocate an unbounded Fraction.
    _, digits, exponent = value.as_tuple()
    if len(digits) + abs(exponent) > 10_000:
        return None
    return Fraction(value)


def closed_counts(total, counts, expanded_name="emitted"):
    if sum(counts.values()) != total:
        raise ValueError("Schedule source occurrences do not reconcile")
    return {"input": total, "emitted": counts.get(expanded_name, 0),
            "set_aside": dict(sorted((reason, count) for reason, count in counts.items()
                                   if reason != expanded_name and count))}


class ScheduleBuilder:
    def __init__(self):
        self.observations = defaultdict(list)
        self.eligible = set()

    def add(self, code, pointer, *, reason=None, raw=None, version=None, expiration=None, unit_document=None,
            literal_scope=None):
        if reason is None:
            self.eligible.add(code)
            amount = positive_amount(raw)
            if amount is None:
                reason = "missing_invalid_or_nonpositive_amount"
        else:
            amount = None
        row = {"code": code, "pointer": pointer}
        if literal_scope is not None:
            # Keep the posted setting and billing class so the case-rate scope can be audited.
            row["literal_scope"] = literal_scope
        if version is not None:
            row["stated_version"] = version
        if expiration is not None:
            row["expiration_date"] = expiration
        if unit_document is not None:
            row["unit_document"] = unit_document
        self.observations[code].append((row, amount, reason))

    def extracted(self, owner, source, *, payer=False, accounting=None):
        amounts, records, codes = {}, [], {}
        versions = set()
        for code, entries in sorted(self.observations.items()):
            observed = {amount for _, amount, reason in entries if reason is None}
            incomplete = any(reason == "missing_invalid_or_nonpositive_amount" for _, _, reason in entries)
            if code in self.eligible:
                if len(observed) > 1:
                    codes[code] = "multiple_case_amounts"
                elif incomplete:
                    codes[code] = "missing_invalid_or_nonpositive_amount"
                else:
                    codes[code] = "emitted"
                    amounts[code], = observed
            for row, _, reason in entries:
                if reason in {None, "missing_invalid_or_nonpositive_amount"} and payer:
                    versions.add(ms_drg_version(row.get("stated_version")))
                records.append({**row, "disposition": reason or codes[code]})
        if len({(row["code"], row["pointer"]) for row in records}) != len(records):
            raise ValueError("Duplicate code/price occurrence in schedule projection")
        counts = Counter(row["disposition"] for row in records)
        version = next(iter(versions)) if len(versions) == 1 else None
        result = {"source": source, "occurrences": records, "code_dispositions": codes,
                  "scoped_occurrences": closed_counts(len(records), counts),
                  "eligible_codes": sorted(self.eligible), "stated_payer_version": version}
        if accounting:
            result.update(accounting)
        return ExtractedSchedule(Schedule(owner, CASE_SCOPE, self.eligible, amounts), version, result)


def hospital_slots(row, layout, common, fields, columns, label):
    if layout == "json":
        document = json.loads(row["v"], parse_float=Decimal, object_pairs_hook=unique_object)
        for i, charge in enumerate(document.get("standard_charges") or ()):
            for j, plan in enumerate(charge.get("payers_information") or ()):
                if (plan.get("payer_name") or "", plan.get("plan_name") or "") == label:
                    yield (charge.get("setting"), plan.get("billing_class", charge.get("billing_class")),
                           charge.get("modifiers") or charge.get("modifier_code") or document.get("modifiers"),
                           plan.get("methodology"), plan.get("standard_charge_dollar"),
                           f'/standard_charge_information/{row["n"]}/standard_charges/{i}/payers_information/{j}')
        return

    values = row["v"]

    def at(index):
        return values[index] if index is not None and index < len(values) else None

    setting, billing, modifiers = (at(common[field]) for field in ("setting", "billing_class", "modifiers"))
    if layout == "csv-tall":
        if (at(fields["payer_name"]) or "", at(fields["plan_name"]) or "") == label:
            money_index = fields["standard_charge|negotiated_dollar"]
            yield (setting, billing, modifiers, at(fields["standard_charge|methodology"]),
                   at(money_index), f'row:{row["n"]}/column:{money_index + 1}')
    else:
        for column, _, _, method, percent, algorithm in fields:
            if tuple(columns[column].split("|")[1:3]) != label:
                continue
            if any(at(index) for index in (column, method, percent, algorithm)):
                yield setting, billing, modifiers, at(method), at(column), f'row:{row["n"]}/column:{column + 1}'


def hospital_reason(setting, billing, modifiers, method):
    if normalized(setting) not in {"inpatient", "both"}:
        return "different_setting"
    if normalized(billing) == "both":
        # A combined professional and facility charge is outside the institutional scope.
        return "combined_professional_and_facility_rate"
    if normalized(billing) not in {"facility", "institutional"}:
        return "absent_or_other_billing_class"
    if modifiers:
        return "modified_rate"
    if normalized(method) not in CASE_METHODS:
        return "different_or_undocumented_payment_unit"
    return None


def read_hospital_schedule(folder, *, meta_sha256, archive_receipt, source_sha256, posting_date, payer_name, plan_name):
    """Verify the entire ordered archive and its posted header before returning prices."""
    canonical_digest(source_sha256)
    canonical_digest(meta_sha256)
    folder = Path(folder)
    if (not all(isinstance(label, str) for label in (payer_name, plan_name))
            or not (payer_name.strip() or plan_name.strip())):
        raise ValueError("Hospital schedule requires a literal payer and plan label")
    metadata_bytes = (folder / "meta.json.gz").read_bytes()
    if sha256(metadata_bytes).hexdigest() != meta_sha256:
        raise ValueError("Hospital archive metadata fingerprint differs")
    meta = json.loads(gzip.decompress(metadata_bytes), object_pairs_hook=unique_object)
    summary = archive_receipt["summary"]
    if (meta.get("sha256") != source_sha256 or summary.get("sha256") != source_sha256 or
            any(meta[field] != summary.get(field)
                for field in ("format", "shard_count", "row_count", "rows_sha256"))):
        raise ValueError("Hospital archive metadata differs from the pinned receipt")
    for field in ("shard_count", "row_count"):
        if type(meta[field]) is not int or meta[field] < 0:
            raise ValueError("Invalid hospital archive count")
    canonical_digest(meta["rows_sha256"])
    fmt = meta["format"]
    if fmt == "json":
        layout, common, fields, columns = "json", None, None, None
        header = json.loads(meta["metadata"], object_pairs_hook=unique_object)
    elif fmt == "csv":
        columns = meta["columns"]
        if len({key(column) for column in columns}) != len(columns):
            raise ValueError("Ambiguous hospital archive columns")
        layout, common, fields = positions(columns)
        if layout == "unsupported-csv":
            raise ValueError("Unrecognized hospital price layout")
        metadata_columns = [key(name) for name in meta["metadata"]["columns"]]
        if metadata_columns.count("last_updated_on") != 1:
            raise ValueError("Ambiguous hospital posting date column")
        header = dict(zip(metadata_columns, meta["metadata"]["values"]))
    else:
        raise ValueError("Unrecognized hospital archive format")
    if date_value(header.get("last_updated_on")) != date_value(posting_date):
        raise ValueError("Hospital archive posting date differs from the cited source")

    builder = ScheduleBuilder()
    disposition = Counter()
    digest = sha256()
    first = meta.get("first_row", 4 if fmt == "csv" else 0)
    seen = 0
    expected_shards = {f"{index:06d}.json.gz" for index in range(meta["shard_count"])}
    shard_dir = folder / "rows"
    if {entry.name for entry in shard_dir.iterdir()} != expected_shards:
        raise ValueError("Hospital archive shard set differs from its receipt")
    for shard in sorted(expected_shards):
        with gzip.open(shard_dir / shard, "rt", encoding="utf-8") as stream:
            rows = json.load(stream, object_pairs_hook=unique_object)["rows"]
        if not rows:
            raise ValueError("Empty hospital archive shard")
        for row in rows:
            if type(row["n"]) is not int or row["n"] != first + seen:
                raise ValueError("Missing, duplicate or reordered hospital record")
            seen += 1
            digest.update(json.dumps(row, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode() + b"\n")
            codes = {code for value, system in row["c"] if (code := canonical_code(value, system))}
            if not codes:
                disposition["no_ms_drg"] += 1
                continue
            slots = tuple(hospital_slots(row, layout, common, fields, columns, (payer_name, plan_name)))
            disposition["emitted" if slots else "other_hospital_label"] += 1
            for setting, billing, modifiers, method, amount, pointer in slots:
                reason = hospital_reason(setting, billing, modifiers, method)
                for code in sorted(codes):
                    builder.add(code, pointer, reason=reason, raw=amount,
                                literal_scope={"setting": setting, "billing_class": billing})
    if seen != meta["row_count"] or digest.hexdigest() != meta["rows_sha256"]:
        raise ValueError("Hospital archive logical rows differ from the pinned receipt")
    owner = ("hospital", source_sha256, payer_name, plan_name)
    source = {"source_sha256": source_sha256, "posted_on": posting_date, "meta_sha256": meta_sha256,
              "rows_sha256": meta["rows_sha256"], "archive_projection": meta.get("projection"),
              "payer_name": payer_name, "plan_name": plan_name}
    return builder.extracted(owner, source, accounting={"source_rows": closed_counts(seen, disposition)})


def reviewed_units(evidence, file_sha256, targets):
    units = {}
    required = {"file_sha256", "group_id", "network", "source_url", "source_sha256", "source_locator", "unit"}
    for row in evidence:
        if not isinstance(row, dict) or set(row) - {"price_pointer"} != required:
            raise ValueError("Invalid reviewed payment unit fields")
        target = (posted_group_id(row["group_id"]), row["network"])
        pointer = row.get("price_pointer")
        if (row["file_sha256"] != file_sha256 or target not in targets or row["unit"] != "case"
                or not isinstance(row["source_locator"], str) or not row["source_locator"].strip()
                or (pointer is not None and (not isinstance(pointer, str) or not PRICE_POINTER.fullmatch(pointer)))):
            raise ValueError("Reviewed payment unit does not name this schedule scope")
        canonical_digest(row["source_sha256"])
        https_url(row["source_url"])
        key_ = (target, pointer)
        if key_ in units:
            raise ValueError("Duplicate reviewed payment unit")
        units[key_] = {**row, "group_id": target[0]}
    return units


def read_provider_links(parser, requested):
    reference_ids = Counter()
    observed = {}
    indexes = {int(GROUP_POINTER.fullmatch(pointer)[1]) for pointer in requested}
    for index in parser.array():
        group_id, networks, pointers = None, {}, set()
        inline = False
        has_external = False
        for field in parser.keys(unique=True):
            if field == "provider_group_id":
                group_id = parser.provider_id()
            elif field == "network_name" and index in indexes:
                for label_index in parser.array():
                    name = parser.optional_string()
                    if isinstance(name, str) and name.strip():
                        networks.setdefault(name, set()).add(f"/provider_references/{index}/network_name/{label_index}")
            elif field == "provider_groups" and parser.peek() == 91:
                inline = True
                if index not in indexes:
                    parser.skip()
                    continue
                for group_index in parser.array():
                    if parser.peek() != 123:
                        raise MalformedJSON()
                    parser.skip()
                    pointers.add(f"/provider_references/{index}/provider_groups/{group_index}")
            else:
                has_external = has_external or field == "location"
                parser.skip()
        reference_ids[group_id] += 1
        if inline and not has_external:
            for pointer in pointers & requested.keys():
                observed[pointer] = (group_id, networks)
    for pointer, references in requested.items():
        group_id, networks = observed.get(pointer, (None, {}))
        for expected, expected_network_pointer in references:
            expected_id, network = expected
            if (group_id != expected_id or reference_ids[expected_id] != 1 or network not in networks
                    or (expected_network_pointer is not None and expected_network_pointer not in networks[network])):
                raise ValueError("Payer provider reference is missing, ambiguous or outside the requested network")


def read_price(parser):
    price = {}
    for field in parser.keys(unique=True):
        if field in {"billing_class", "setting", "negotiated_type", "expiration_date"}:
            price[field] = parser.optional_string()
        elif field == "negotiated_rate":
            char = parser.peek()
            if char == 34:
                price[field] = parser.string()
            elif char is not None and char in b"-0123456789":
                price[field] = parser.scalar().decode("ascii")
            else:
                parser.skip()
        elif field == "billing_code_modifier" and parser.peek() == 91:
            had_value = False
            for _ in parser.array():
                if parser.peek() == 34:
                    had_value = bool(parser.string().strip()) or had_value
                else:
                    parser.skip()
                    had_value = True
            price["modified"] = had_value
        else:
            if field == "billing_code_modifier":
                price["modified"] = True
            parser.skip()
    return price


def read_rate_block(parser, target_ids, known_other_code):
    references = None
    prices, price_count = [], 0
    for field in parser.keys(unique=True):
        if field == "provider_references":
            references = set()
            for _ in parser.array():
                ref = parser.provider_id()
                if ref is None:
                    raise MalformedJSON()
                if ref in target_ids:
                    references.add(ref)
        elif field == "negotiated_prices":
            for index in parser.array():
                price_count += 1
                if not known_other_code and (references is None or references):
                    prices.append((index, read_price(parser)))
                else:
                    parser.skip()
        else:
            parser.skip()
    return references or set(), prices, price_count


def payer_reason(price, arrangement, doc):
    if normalized(price.get("setting")) not in {"inpatient", "both"}:
        return "different_setting"
    if normalized(price.get("billing_class")) != "institutional":
        return "absent_or_other_billing_class"
    if price.get("modified"):
        return "modified_rate"
    method = normalized(price.get("negotiated_type"))
    if method in CASE_METHODS or (doc and method == "negotiated" and arrangement in PAYER_CASE_ARRANGEMENTS):
        return None
    return "different_or_undocumented_payment_unit"


def read_in_network(parser, builders, units, bound_units):
    by_id = defaultdict(list)
    for target in sorted(builders):
        by_id[target[0]].append(target)
    totals, observed = 0, Counter()
    for item_index in parser.array():
        item, blocks = {}, []
        for field in parser.keys(unique=True):
            if field in {"billing_code_type", "billing_code", "billing_code_type_version",
                         "negotiation_arrangement"}:
                item[field] = parser.optional_string()
            elif field == "negotiated_rates":
                known_other_code = ("billing_code_type" in item and
                                    canonical_code("1", item["billing_code_type"]) is None)
                for block_index in parser.array():
                    refs, prices, count = read_rate_block(parser, by_id, known_other_code)
                    totals += count
                    if refs:
                        blocks.append((block_index, refs, prices, count))
                    else:
                        observed["no_admitted_group"] += count
            else:
                parser.skip()
        code = canonical_code(item.get("billing_code"), item.get("billing_code_type"))
        arrangement = normalized(item.get("negotiation_arrangement"))
        for block_index, refs, prices, count in blocks:
            if not code:
                observed["no_ms_drg"] += count
                continue
            if len(prices) != count:
                raise ValueError("Inpatient price occurrence was lost during streaming")
            observed["emitted"] += count
            for price_index, price in prices:
                pointer = f"/in_network/{item_index}/negotiated_rates/{block_index}/negotiated_prices/{price_index}"
                for reference in sorted(refs):
                    for target in by_id[reference]:
                        unit_key = (target, pointer) if (target, pointer) in units else (target, None)
                        doc = units.get(unit_key)
                        reason = payer_reason(price, arrangement, doc)
                        needs_doc = normalized(price.get("negotiated_type")) == "negotiated"
                        if doc and reason is None:
                            bound_units.add(unit_key)
                        builders[target].add(code, pointer, reason=reason, raw=price.get("negotiated_rate"),
                                             version=item.get("billing_code_type_version"),
                                             expiration=price.get("expiration_date"),
                                             unit_document=doc if not reason and needs_doc else None)
    return closed_counts(totals, observed)


def read_payer_schedules(path, *, file_url, file_sha256, groups, unit_evidence=(), source_date=None):
    """Verify the complete gzip and materialize each admitted file/network/reference."""
    canonical_digest(file_sha256)
    https_url(file_url)
    requested, by_target = defaultdict(list), defaultdict(set)
    for group in groups:
        group_id = posted_group_id(group.get("group_id"))
        network = group.get("network")
        pointer = group.get("provider_pointer")
        network_pointer = group.get("network_pointer")
        if (group_id is None or not isinstance(network, str) or not network.strip()
                or not isinstance(pointer, str) or not GROUP_POINTER.fullmatch(pointer)
                or (network_pointer is not None and not isinstance(network_pointer, str))):
            raise ValueError("Payer schedule requires an admitted group and its source pointer")
        target = (group_id, network)
        if (target, network_pointer) not in requested[pointer]:
            requested[pointer].append((target, network_pointer))
        by_target[target].add(pointer)
    if not requested:
        raise ValueError("Payer schedule requires at least one admitted provider group")
    builders = {target: ScheduleBuilder() for target in by_target}
    units = reviewed_units(unit_evidence, file_sha256, builders)
    bound_units = set()
    posted_on, accounting = None, None
    try:
        with Path(path).open("rb") as raw:
            counted = CountedStream(raw)
            with gzip.GzipFile(fileobj=counted, mode="rb") as decoded:
                parser = JSONStream(decoded, None)
                found_provider_section = False
                for field in parser.keys(unique=True):
                    if field == "provider_references":
                        read_provider_links(parser, requested)
                        found_provider_section = True
                    elif field == "in_network":
                        accounting = read_in_network(parser, builders, units, bound_units)
                    elif field == "last_updated_on":
                        posted_on = parser.optional_string()
                    else:
                        parser.skip()
                if parser.peek() is not None or not found_provider_section or accounting is None:
                    raise MalformedJSON()
            if counted.sha.hexdigest() != file_sha256:
                raise ValueError("Payer gzip fingerprint differs from the admitted file")
    except (MalformedJSON, UnicodeError, json.JSONDecodeError, EOFError, gzip.BadGzipFile,
            zlib.error, RecursionError):
        raise ValueError("Unreadable payer source or incomplete source sections") from None
    if posted_on is not None:
        date_value(posted_on)
    if source_date is not None and posted_on != date_value(source_date):
        raise ValueError("Payer posting date differs from the admitted file")
    if bound_units != units.keys():
        raise ValueError("Reviewed payment unit does not bind an observed case price")
    results = {}
    for (group_id, network), builder in sorted(builders.items()):
        owner = ("payer", file_url, file_sha256, network, group_id)
        source = {"source_sha256": file_sha256, "source_url": file_url, "posted_on": posted_on,
                  "group_id": group_id, "network": network,
                  "provider_pointers": sorted(by_target[group_id, network])}
        results[group_id, network] = builder.extracted(owner, source, payer=True,
                                                    accounting={"source_prices": accounting})
    return results
