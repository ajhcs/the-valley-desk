"""Build the private-bucket price facts index from pinned native row shards.

Only identifiers, amounts and factual qualifiers pass through. New schemas,
unrecognized measures and unexpected values need explicit handling.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re

import archive
from public_archive import JSON_FIELDS, JSON_OMITTED, strings

PROJECTION = "hospital-price-facts-v1"
FORMULA = "formula_required"
METHODS = {"case rate", "fee schedule", "per diem", "percent of total billed charges", "other"}
TYPES = {"RC", "CPT", "NDC", "ICD", "MS-DRG", "LOCAL", "CDM", "APR-DRG", "HCPCS", "APC", "TRIS-DRG"}
UNITS = {"ML", "UN", "GR", "ME", "EA", "F2", "GM"}
STATS = {"median_amount", "10th_percentile", "90th_percentile", "count"}
MEASURES = archive.DOLLAR_KEYS | STATS | {"negotiated_percentage", "drug_unit_of_measurement",
    "gross_charge", "estimated_discounted_cash", "estimated_amount", "allowed_amount", "possible_amount", "minimum", "maximum", "unit", "standard_charge_dollar", "standard_charge_percentage"}
DIMENSIONS = {"billing_class", "setting", "payer_name", "plan_name", "methodology",
              "drug_type_of_measurement", "modifiers", "modifier", "modifier_code", "type", "code"}
ALGORITHMS = {"negotiated_algorithm", "standard_charge_algorithm"}
CHARGES = archive.DOLLAR_KEYS | {"negotiated_percentage", "negotiated_algorithm", "methodology"}
CODE = re.compile(r"[-A-Za-z0-9._+/% ]{1,48}")
MODIFIER = re.compile(r"[A-Za-z0-9_|]{1,16}")


@lru_cache(maxsize=150000)
def identifier(value, system):
    if system and system.upper() not in TYPES:
        raise ValueError("Unknown billing identifier type")
    # Some local 'codes' are actually prose service descriptions.
    if system and system.upper() == "LOCAL" and " " in value and re.search("[a-zA-Z]", value):
        return "TVD-LOCAL-" + archive.hex_digest(value.encode())[:16]
    if not CODE.fullmatch(value):
        raise ValueError("Unreviewed identifier")
    return value


@lru_cache(maxsize=100000)
def fact(key, value):
    if not isinstance(value, str):
        raise ValueError("Expected a scalar field")
    v = value.strip()
    if not v:
        return ""
    if key in ALGORITHMS:
        return "yes"
    if key in MEASURES:
        if archive.money(v) or (key == "count" and v == "1 through 10"):
            return v
    elif key == "methodology" and v.lower() in METHODS:
        return v.lower()
    elif key == "setting" and v.lower() in {"inpatient", "outpatient", "both"}:
        return v.lower()
    elif key == "billing_class" and v.lower() in {"professional", "facility"}:
        return v.lower()
    elif key in {"payer_name", "plan_name"} and len(v) <= 140 and v.isprintable():
        return v
    elif key == "drug_type_of_measurement" and v.upper() in UNITS:
        return v
    elif key == "type" and v.upper() in TYPES | UNITS:
        return v
    elif key == "code":
        return identifier(v, None)
    elif key in {"modifiers", "modifier", "modifier_code"} and MODIFIER.fullmatch(v):
        return v
    raise ValueError(f"Unreviewed {key} value")


def csv_layout(columns):
    fields = []
    for j, name in enumerate(columns):
        parts = [s.strip() for s in name.split("|")]
        kind = parts[0].lower()
        if kind in {"", "code", "description", "footnote", "additional_payer_notes"} or kind.startswith("additional_generic_notes"):
            continue
        if kind == "standard_charge" and len(parts) >= 2 and parts[-1].lower() in CHARGES:
            key = parts[-1].lower()
            label = parts[1:-1]
        elif kind in STATS:
            key, label = kind, parts[1:]
        elif len(parts) == 1 and kind in DIMENSIONS | {"drug_unit_of_measurement"}:
            fields.append((kind, j, kind))
            continue
        else:
            raise ValueError(f"Unknown price column at {j}")
        # Keep the full publisher payer/plan association, including embedded separators.
        if label:
            fact("payer_name", "|".join(label))
        measure = FORMULA if key in ALGORITHMS else key
        fields.append(("|".join(["standard_charge", *label, measure]), j, key))
    if len({name for name, _, _ in fields}) != len(fields):
        raise ValueError("Ambiguous payer or charge column")
    return sorted(fields)


def json_facts(item, section="item"):
    if isinstance(item, list):
        return [json_facts(v, section) for v in item]
    if not isinstance(item, dict):
        raise ValueError("Invalid price object")
    out = {}
    for k, v in sorted(item.items()):
        if k in JSON_OMITTED or v is None:
            continue
        if k not in JSON_FIELDS[section]:
            raise ValueError(f"Unknown {section} field {k}")
        if k in JSON_FIELDS:
            out[k] = json_facts(v, k)
        elif k in ALGORITHMS:
            if fact(k, v):
                out[FORMULA] = "yes"
        else:
            out[k] = fact(k, v)
    return out


def project(row, layout):
    codes = [[identifier(c, system), system] for c, system in row["c"]]
    raw = row["v"]
    if layout is None:
        values = archive.compact(json_facts(strings(raw))).decode()
    else:
        values = [fact(key, raw[j]) if j < len(raw) and raw[j] else "" for _, j, key in layout]
    return codes, values


def build_file(spec, roots, output):
    digest = spec["sha256"]
    if not re.fullmatch("[0-9a-f]{64}", digest):
        raise ValueError("Invalid file identity")
    rel = Path(archive.PREFIX) / "files" / digest
    source, = [root / rel for root in roots if (root / rel / "meta.json.gz").is_file()]
    meta = archive.read_gz(source / "meta.json.gz")
    if any(meta[k] != spec[k] for k in ("sha256", "row_count", "numeric_charge_rows", "format")):
        raise ValueError("Private archive does not match the reviewed filing")
    folder = output / rel
    layout = csv_layout(meta["columns"]) if meta["format"] == "csv" else None
    writer = archive.RowShards(folder)
    writer.meta.update(sha256=digest, format=meta["format"], projection=PROJECTION,
        columns=[field for field, _, _ in layout] if layout else None,
        metadata={"last_updated_on": spec["updated"], "formula_required": "yes indicates omitted formula terms"})
    source_hash = hashlib.sha256()
    replaced = 0
    for n in range(meta["shard_count"]):
        for row in archive.read_gz(source / "rows" / f"{n:06d}.json.gz")["rows"]:
            source_hash.update(archive.compact(row))
            source_hash.update(b"\n")
            codes, values = project(row, layout)
            replaced += codes != row["c"]
            writer.row(row["n"], codes, values, False)
    if source_hash.hexdigest() != meta["rows_sha256"] or writer.meta["row_count"] != meta["row_count"]:
        raise ValueError("Private record checksum or count mismatch")
    writer.meta.update(numeric_charge_rows=meta["numeric_charge_rows"], local_label_rows=replaced)
    writer.finish()
    print("Built", spec["id"], writer.meta["row_count"], replaced, flush=True)
    return writer.meta["rows_sha256"]


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("roots", type=Path, nargs="+")
    cli.add_argument("--jobs", type=int, default=5)
    args = cli.parse_args()
    specs = json.loads(Path(__file__).with_name("facts-files.json").read_text())
    if len({s["sha256"] for s in specs}) != len(specs):
        raise ValueError("Duplicate filing")
    if (args.output / archive.PREFIX).exists():
        raise ValueError("Use a new staging directory")
    with ProcessPoolExecutor(args.jobs) as pool:
        jobs = [pool.submit(build_file, s, args.roots, args.output)
                for s in sorted(specs, key=lambda s: -s["row_count"])]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
