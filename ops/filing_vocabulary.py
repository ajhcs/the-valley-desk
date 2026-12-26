"""Compose the reviewed price-filing NDC supplement with the core vocabulary."""
import hashlib
import json

SUPPLEMENT_SHA256 = "879fbbb0a5cb500072b2c2f81be81ab2591a71bdcf9535cd4cd31776eef85a22"


def merge(mapping, added):
    # A full overlay may already include the same rows. A conflict needs review.
    for key, item in added.items():
        if key in mapping and mapping[key] != item:
            raise ValueError(f"filing supplement disagrees with {key}")
        mapping[key] = item


def indexed(rows, field):
    lookup = {row[field]: row for row in rows}
    if len(lookup) != len(rows):
        raise ValueError(f"duplicate vocabulary {field}")
    return lookup


def vocabulary(directory, codes, products, rxnorm, *, supplement=True):
    """Return the same public codes and references to both publishers, in release order."""
    by_key = indexed(codes, "key")
    by_product = indexed(products, "id")
    if supplement:
        raw = (directory / "filing-ndc.json").read_bytes()
        if hashlib.sha256(raw).hexdigest() != SUPPLEMENT_SHA256:
            raise ValueError("review the filing NDC supplement and its source hashes")
        extra = json.loads(raw)
        merge(by_key, indexed(extra["codes"], "key"))
        merge(by_product, {k: {"id": k, **v} for k, v in extra["products"].items()})
        merge(rxnorm, extra["rxnorm"])
        for row in extra["codes"]:
            if "fda_product" in row and row["fda_product"] not in by_product:
                raise ValueError(f"missing FDA product for {row['key']}")
            for field in ("ingredients", "rxcui"):
                if set(row.get(field, ())) - rxnorm.keys():
                    raise ValueError(f"missing RxNorm reference for {row['key']}")
    return [by_key[k] for k in sorted(by_key)], by_product, rxnorm
