"""Search names for drugs, billing codes and datasets in the unified Commons layer (migration 0010).

    build(root) -> [{name, terms, kind, id, county_fips, weight}]

- drugs: the Part B drug set (`scripts/regional-data/code-meanings/drugs/drug-set.json`), kind
  "drug", id the drug's billing code. Brand and generic names lose CMS's trailing asterisk. For a
  drug billed under a CPT code (the vaccines) only the brand name is indexed: CMS's abbreviated
  generic text for those codes may follow the AMA descriptor.
- billing codes with public titles from the code-meanings build (`out/codes.jsonl`), kind "code",
  id "<SYSTEM>:<code>": HCPCS Level II, ICD-10-CM, ICD-10-PCS, MS-DRG, HIPPS (IRF CMG tables),
  TRICARE DRG, and NDC (FDA product names and RxNorm ingredient names).
- datasets: the included regional dataset mappings (`scripts/regional-data/commons/*.json`) with
  their titles from `scripts/regional-data/seed.json`, kind "dataset". Measures are not indexed:
  measure IDs and labels are made when a dataset is fetched, and no checked-in list holds them.

CPT, revenue code (NUBC), CDT (ADA) and APR-DRG (Solventum) text is never indexed, not even our own
labels: those systems are left out of the search entirely (look them up by number at /codes).
"""
import json
import re
from pathlib import Path

from filing_vocabulary import vocabulary

CODE = "scripts/regional-data/code-meanings"
WEIGHTS = {"drug": 0.9, "code": 0.4, "ndc": 0.2, "dataset": 0.5}
LICENSED_SYSTEMS = frozenset({"CPT", "RC", "CDT", "APR-DRG"})
ROW_LIMIT = 80_000


class SearchError(ValueError):
    pass


def read_json(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def read_lines(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def unmark(name):
    """CMS ends some Part B names with an asterisk, a footnote mark."""
    return (name or "").rstrip("*").strip() or None


def distinct(values):
    seen, out = set(), []
    for value in values:
        text = re.sub(r"\s+", " ", str(value or "")).strip()
        if text and text.casefold() not in seen:
            seen.add(text.casefold())
            out.append(text)
    return out


def row(name, terms, kind, id_, weight):
    terms = [t for t in distinct(terms) if t.casefold() != name.casefold()]
    return {"name": name, "terms": " ".join(terms), "kind": kind, "id": id_, "county_fips": None, "weight": weight}


def is_cpt(code):
    return bool(re.fullmatch(r"\d{4}[0-9A-Z]", code or ""))


def drugs(root):
    out = []
    for drug in read_json(root / CODE / "drugs/drug-set.json")["drugs"]:
        code, brand, generic = drug["code"], unmark(drug["brand"]), unmark(drug["generic"])
        if is_cpt(code):
            generic = None
        name = brand or generic
        if not name:
            continue
        out.append(row(name, [generic, code, *drug.get("billing_codes", [])], "drug", code, WEIGHTS["drug"]))
    return out


def latest(mapping, field):
    """The field from the latest key of a {version: {...}} mapping, by the number in the key."""
    if not mapping:
        return None, []
    keys = sorted(mapping, key=lambda k: [int(n) for n in re.findall(r"\d+", k)] or [0])
    values = [mapping[k].get(field) for k in keys]
    return values[-1], values


def code_row(system, code, body, rxnorm, products):
    """(name, terms) for a code with a public title, or None."""
    if system == "HCPCS":
        if body.get("descriptor"):
            return body["descriptor"], [code, body.get("short_descriptor")]
    elif system in ("ICD10CM", "ICD10PCS"):
        if body.get("description"):
            return body["description"], [body.get("code", code), code, body.get("short_description")]
    elif system == "MS-DRG":
        title, titles = latest(body.get("versions"), "title")
        if title:
            return title, [code, *titles]
    elif system == "TRIS-DRG":
        title, titles = latest(body.get("calendar_years"), "title")
        if title:
            return title, [code, *titles]
    elif system == "HIPPS":
        title, _ = latest(body.get("irf_fiscal_years"), "description")
        if title:
            tier = body.get("comorbidity_tier")
            name = f"IRF CMG {body.get('cmg')}: {title}" + (f" (comorbidity {tier})" if tier and tier != "none" else "")
            return name, [code, body.get("cmg"), "inpatient rehabilitation"]
    elif system == "NDC":
        product = products.get(body.get("fda_product")) or {}
        ingredients = [rxnorm.get(c, {}).get("name") for c in body.get("ingredients", [])]
        names = distinct([product.get("proprietaryname"), product.get("nonproprietaryname"), *ingredients])
        if names:
            return names[0], [*names[1:], product.get("labelername"), code, *body.get("asp_hcpcs", [])]
    return None


def codes(root):
    code = root / CODE
    rows, products, rxnorm = vocabulary(
        code, read_lines(code / "out/codes.jsonl"), read_lines(code / "out/fda-products.jsonl"),
        read_json(code / "out/rxnorm.json"))
    out = []
    for body in rows:
        system, number = body["key"].split(":", 1)
        if system in LICENSED_SYSTEMS:
            continue
        found = code_row(system, number, body, rxnorm, products)
        if found:
            name, terms = found
            out.append(row(name, terms, "code", body["key"], WEIGHTS["ndc" if system == "NDC" else "code"]))
    return out


def datasets(root):
    seed = {r["id"]: r for r in read_json(root / "scripts/regional-data/seed.json")}
    out = []
    for path in sorted((root / "scripts/regional-data/commons").glob("*.json")):
        mapping = read_json(path)
        record = seed.get(mapping.get("id"))
        if not mapping.get("include") or not record:
            continue
        out.append(row(record["title"], [record.get("publisher"), record.get("topic"), record.get("summary")],
                       "dataset", record["id"], WEIGHTS["dataset"]))
    return out


def build(root):
    root = Path(root)
    rows = drugs(root) + codes(root) + datasets(root)
    seen = set()
    for item in rows:
        key = (item["kind"], item["id"])
        if key in seen:
            raise SearchError(f"two search rows for {key}")
        seen.add(key)
        if item["kind"] == "code" and item["id"].split(":", 1)[0] in LICENSED_SYSTEMS:
            raise SearchError(f"licensed code text would be indexed: {item['id']}")
        size = len(json.dumps(item, ensure_ascii=False).encode())
        assert size < ROW_LIMIT, f"{key}: {size} bytes"
    return sorted(rows, key=lambda r: (r["kind"], r["id"]))


if __name__ == "__main__":
    from collections import Counter
    built = build(Path(__file__).resolve().parent.parent)
    print(json.dumps({"rows": len(built), "by_kind": Counter(r["kind"] for r in built),
                      "codes_by_system": Counter(r["id"].split(":", 1)[0] for r in built if r["kind"] == "code")}, indent=2))
