"""Build the disease context for the Phase 2 drug set.

Usage (from this folder):
  python3 -I -B build_disease.py RAW            # write out/county-burden.json, out/drug-conditions.json
  python3 -I -B build_disease.py RAW --check    # rebuild in memory and compare byte for byte

RAW is /workspace/build/builderbob/tvd-code-meanings-20261215/raw. Every raw file is checked
against sources.json (bytes and SHA-256) before it is read. Outputs are deterministic: sorted keys,
sorted rows, no timestamps.
"""
import hashlib
import io
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import disease_spec as spec  # noqa: E402

OUT = os.path.join(HERE, "out")
DRUG_SET = os.path.normpath(os.path.join(HERE, "..", "..", "drugs", "drug-set.json"))
HL7 = "{urn:hl7-org:v3}"
INDICATIONS_LOINC = "34067-9"


# ----------------------------------------------------------------------------------------------
# sources

def load_sources():
    with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as fh:
        return {s["id"]: s for s in json.load(fh)["sources"]}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def verified_path(raw, source):
    path = os.path.join(raw, source["path"])
    size = os.path.getsize(path)
    if size != source["bytes"]:
        raise SystemExit(f"{source['id']}: {size} bytes, sources.json says {source['bytes']}")
    sha = sha256_file(path)
    if sha != source["sha256"]:
        raise SystemExit(f"{source['id']}: sha256 {sha} does not match sources.json")
    return path


# ----------------------------------------------------------------------------------------------
# parsing rules (unit-tested)

def parse_uscs_value(text):
    """Return (number or None, suppression reason or None) for one USCS cell."""
    t = text.strip()
    if t in spec.USCS_SUPPRESSION:
        return None, spec.USCS_SUPPRESSION[t]
    if re.fullmatch(r"-?\d+(\.\d+)?", t):
        return (float(t) if "." in t else int(t)), None
    raise ValueError(f"unexpected USCS value {text!r}")


def county_fips(area):
    """'PA: Bucks County (42017)' -> '42017'; also handles a ' - 1994+' suffix."""
    m = re.search(r"\((\d{5})\)", area)
    return m.group(1) if m else None


def compare_ci(low, high, reference):
    """County CI against a reference point estimate: above, below or similar."""
    if low is None or high is None or reference is None:
        return None
    if low > reference:
        return "above"
    if high < reference:
        return "below"
    return "similar"


def crude_rate(count, population):
    """Cases per 100,000 person-years, one decimal, half away from zero."""
    if not population:
        return None
    from decimal import Decimal, ROUND_HALF_UP
    value = Decimal(count) * Decimal(100000) / Decimal(population)
    return float(value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def strip_limitations(text):
    return re.sub(spec.LIMITATION_RE, " ", text, flags=re.IGNORECASE)


def match_categories(clean):
    found = {}
    for cid, (_group, _label, patterns, _sites, _measures) in spec.CATEGORIES.items():
        hits = set()
        for pat in patterns:
            for m in re.finditer(pat, clean, flags=re.IGNORECASE):
                hits.add(m.group(0).strip())
        if hits:
            found[cid] = sorted(hits)
    return found


def categorize(text):
    """Return ({category: [phrases]}, {supportive category: [phrases]}) for indication text."""
    clean = strip_limitations(text).lower()
    supportive = {}
    for pat in spec.SUPPORTIVE_RES:
        for m in re.finditer(pat, clean, flags=re.IGNORECASE):
            span = m.group(0)
            for cid, hits in match_categories(span).items():
                supportive.setdefault(cid, set()).update(hits)
            supportive.setdefault("cancer_bone_complications", set()).add(span.strip())
        clean = re.sub(pat, " ", clean, flags=re.IGNORECASE)
    main = match_categories(clean)
    if "cancer_bone_complications" in supportive:
        main.setdefault("cancer_bone_complications", [])
        main["cancer_bone_complications"] = sorted(set(main["cancer_bone_complications"]) | supportive.pop("cancer_bone_complications"))
    return main, {k: sorted(v) for k, v in supportive.items()}


def spl_indications(xml_bytes):
    """Return (set_id, version, effective, title, indications text) from an SPL document."""
    root = ET.fromstring(xml_bytes)
    set_id = root.find(f"{HL7}setId").get("root")
    version = root.find(f"{HL7}versionNumber").get("value")
    effective = root.find(f"{HL7}effectiveTime").get("value")
    title_el = root.find(f"{HL7}title")
    title = " ".join("".join(title_el.itertext()).split()) if title_el is not None else ""
    parts = []
    for section in root.iter(f"{HL7}section"):
        code = section.find(f"{HL7}code")
        if code is not None and code.get("code") == INDICATIONS_LOINC:
            parts.append(" ".join("".join(section.itertext()).split()))
    return set_id, version, effective, title, " ".join(parts)


# ----------------------------------------------------------------------------------------------
# county burden

def read_uscs(path):
    sites = {label_sex: sid for sid, label_sex in spec.USCS_SITES.items()}
    z = zipfile.ZipFile(path)
    rows = []

    def add(geo, level, name, site, sex, event, period, lo, hi, rate, count, pop):
        sid = sites.get((site, sex))
        if sid is None or spec.USCS_COUNTY_PERIOD.get(event) != period:
            return
        r, why = parse_uscs_value(rate)
        lo_v, _ = parse_uscs_value(lo)
        hi_v, _ = parse_uscs_value(hi)
        c, cwhy = parse_uscs_value(count)
        p, _ = parse_uscs_value(pop)
        rows.append({
            "geo": geo, "geo_level": level, "geo_name": name, "site": sid, "event": event.lower(),
            "period": period, "age_adjusted_rate": r, "rate_low": lo_v, "rate_high": hi_v,
            "count": c, "population": p, "suppressed": why or cwhy,
        })

    with z.open(spec.USCS_COUNTY_MEMBER) as raw:
        f = io.TextIOWrapper(raw, encoding="latin-1", newline="")
        header = next(f).rstrip("\r\n").split("|")
        assert header == ["STATE", "AREA", "AGE_ADJUSTED_CI_LOWER", "AGE_ADJUSTED_CI_UPPER",
                          "AGE_ADJUSTED_RATE", "COUNT", "EVENT_TYPE", "POPULATION", "RACE", "SEX",
                          "SITE", "YEAR"], header
        for line in f:
            p = line.rstrip("\r\n").split("|")
            fips = county_fips(p[1])
            if fips not in spec.COUNTIES or p[8] != "All Races":
                continue
            add(fips, "county", spec.COUNTIES[fips], p[10], p[9], p[6], p[11], p[2], p[3], p[4], p[5], p[7])
    with z.open(spec.USCS_STATE_MEMBER) as raw:
        f = io.TextIOWrapper(raw, encoding="latin-1", newline="")
        header = next(f).rstrip("\r\n").split("|")
        assert header == ["AREA", "AGE_ADJUSTED_CI_LOWER", "AGE_ADJUSTED_CI_UPPER", "AGE_ADJUSTED_RATE",
                          "COUNT", "EVENT_TYPE", "POPULATION", "RACE", "SEX", "SITE", "YEAR"], header
        names = {v: k for k, v in spec.STATES.items()}
        for line in f:
            p = line.rstrip("\r\n").split("|")
            if p[0] not in names or p[7] != "All Races":
                continue
            add(names[p[0]], "state", p[0], p[9], p[8], p[5], p[10], p[1], p[2], p[3], p[4], p[6])
    with z.open("BYSITE.TXT") as raw:
        f = io.TextIOWrapper(raw, encoding="latin-1", newline="")
        header = next(f).rstrip("\r\n").split("|")
        assert header == ["YEAR", "RACE", "SEX", "SITE", "EVENT_TYPE", "AGE_ADJUSTED_CI_LOWER",
                          "AGE_ADJUSTED_CI_UPPER", "AGE_ADJUSTED_RATE", "COUNT", "POPULATION"], header
        for line in f:
            p = line.rstrip("\r\n").split("|")
            if p[1] != "All Races":
                continue
            add("US", "nation", "United States", p[3], p[2], p[4], p[0], p[5], p[6], p[7], p[8], p[9])
    return rows


def cancer_block(rows):
    key = {(r["geo"], r["site"], r["event"]): r for r in rows}
    if len(key) != len(rows):
        raise SystemExit("duplicate USCS rows for one geography, site and event")
    out_rows = []
    for r in rows:
        r = dict(r)
        if r["geo_level"] == "county":
            state = "PA" if r["geo"].startswith("42") else "NJ"
            st = key.get((state, r["site"], r["event"]))
            us = key.get(("US", r["site"], r["event"]))
            r["vs_state"] = compare_ci(r["rate_low"], r["rate_high"], st and st["age_adjusted_rate"])
            r["vs_us"] = compare_ci(r["rate_low"], r["rate_high"], us and us["age_adjusted_rate"])
        out_rows.append(r)
    # Region: counts and person-years add; age-adjusted rates do not, so only a crude rate is given.
    region = []
    for sid in sorted(spec.USCS_SITES):
        for event in ("incidence", "mortality"):
            county = {f: key.get((f, sid, event)) for f in sorted(spec.COUNTIES)}
            gaps = sorted(f for f, c in county.items() if c is None or not isinstance(c["count"], int))
            complete = not gaps
            count = sum(c["count"] for c in county.values()) if complete else None
            pop = sum(c["population"] for c in county.values()) if complete else None
            region.append({
                "site": sid, "event": event, "period": spec.USCS_COUNTY_PERIOD[event.title()],
                "count": count, "person_years": pop,
                "crude_rate": crude_rate(count, pop) if complete else None,
                "counties_suppressed": gaps,
            })
    out_rows.sort(key=lambda r: ({"county": 0, "state": 1, "nation": 2}[r["geo_level"]], r["geo"], r["site"], r["event"]))
    return out_rows, region


def places_block(raw, sources):
    rows = []
    labels = {}
    for p in spec.PLACES_SOURCES:
        path = verified_path(raw, sources[p["id"]])
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        for d in data:
            if d["measureid"] not in spec.PLACES_MEASURES or d["locationid"] not in spec.COUNTIES:
                continue
            if "data_value" not in d:
                continue
            labels[d["measureid"]] = {"label": d["measure"], "category": d["category"], "unit": d["data_value_unit"]}
            rows.append({
                "county": d["locationid"], "measure": d["measureid"], "value_type": d["datavaluetypeid"],
                "release": p["release"], "source": p["id"], "year": d["year"],
                "value": float(d["data_value"]),
                "low": float(d["low_confidence_limit"]) if "low_confidence_limit" in d else None,
                "high": float(d["high_confidence_limit"]) if "high_confidence_limit" in d else None,
            })
    rows.sort(key=lambda r: (r["county"], r["measure"], r["value_type"], r["source"]))
    latest = latest_places(rows)
    missing = []
    for fips in sorted(spec.COUNTIES):
        for m in spec.PLACES_MEASURES:
            if not any(r["county"] == fips and r["measure"] == m for r in rows):
                missing.append({"county": fips, "measure": m})
    return rows, latest, labels, missing


def latest_places(rows):
    """Per county, measure and value type: the value from the latest survey year (newer release wins ties)."""
    best = {}
    for r in rows:
        k = (r["county"], r["measure"], r["value_type"])
        cur = best.get(k)
        if cur is None or (r["year"], r["source"]) > (cur["year"], cur["source"]):
            best[k] = r
    return [{"county": k[0], "measure": k[1], "value_type": k[2], "source": v["source"], "year": v["year"]}
            for k, v in sorted(best.items())]


def build_county_burden(raw, sources):
    uscs_path = verified_path(raw, sources[spec.USCS_SOURCE["id"]])
    cancer_rows, region = cancer_block(read_uscs(uscs_path))
    places_rows, latest, labels, missing = places_block(raw, sources)
    return {
        "about": "County disease burden for the Phase 2 drug set: CDC PLACES adult prevalence and U.S. Cancer "
                 "Statistics incidence and mortality, nine-county Philadelphia region, with PA, NJ and U.S. references.",
        "counties": {f: {"name": n, "state": "PA" if f.startswith("42") else "NJ"} for f, n in spec.COUNTIES.items()},
        "cancer": {
            "source": spec.USCS_SOURCE["id"],
            "notice": spec.USCS_NOTICE,
            "race": "All Races",
            "rate_basis": "Age-adjusted to the 2000 U.S. standard population, per 100,000; 95% confidence limits.",
            "periods": {"incidence": spec.USCS_COUNTY_PERIOD["Incidence"], "mortality": spec.USCS_COUNTY_PERIOD["Mortality"]},
            "sites": {sid: {"uscs_site": s, "sex": x} for sid, (s, x) in spec.USCS_SITES.items()},
            "suppression_codes": {v: k for k, v in spec.USCS_SUPPRESSION.items() if k},
            "comparison_rule": "vs_state and vs_us: 'above' when the county's lower confidence limit exceeds the reference rate, "
                               "'below' when its upper limit is under it, otherwise 'similar'.",
            "rows": cancer_rows,
            "region": region,
            "region_rule": "Counts and person-years are summed over the nine counties; the crude rate is cases per 100,000 "
                           "person-years. It is not age-adjusted and is null when any county is suppressed.",
        },
        "places": {
            "sources": [p["id"] for p in spec.PLACES_SOURCES],
            "notice": "Source: Centers for Disease Control and Prevention, PLACES. Values are reformatted, not changed. "
                      "This use does not imply endorsement by CDC, ATSDR, HHS or the United States Government. "
                      "Model-based estimates; not for program evaluation.",
            "measures": labels,
            "rows": places_rows,
            "latest": latest,
            "missing": missing,
            "missing_note": "Measures listed here have no estimate for that county in any of the three releases. The 2025 "
                            "release carries only five 2022 measures for Pennsylvania, and KIDNEY and CERVICAL come only "
                            "from the 2023 release (BRFSS 2021 for KIDNEY, 2020 for CERVICAL).",
            "latest_rule": "For each county, measure and value type, the value from the latest BRFSS year; a newer release "
                           "wins a tie. Use rows with one source for side-by-side county comparison.",
        },
    }


# ----------------------------------------------------------------------------------------------
# drug conditions

def build_drug_conditions(raw, sources):
    with open(DRUG_SET, "rb") as fh:
        drug_set_bytes = fh.read()
    drug_set = json.loads(drug_set_bytes)
    by_setid = {s["path"].rsplit("/", 1)[-1][:-4]: s for s in sources.values() if s["kind"] == "fda_spl_label"}
    labels = {}
    for setid, src in sorted(by_setid.items()):
        with open(verified_path(raw, src), "rb") as fh:
            sid, version, effective, title, text = spl_indications(fh.read())
        if sid != setid:
            raise SystemExit(f"{src['path']}: setId {sid} does not match file name")
        if not text:
            raise SystemExit(f"{src['path']}: no Indications and Usage section")
        labels[setid] = {"set_id": sid, "spl_version": int(version), "effective_date": effective,
                         "title": title, "indication_chars": len(text)}
        labels[setid]["categories"], labels[setid]["supportive"] = categorize(text)
    drugs = []
    for d in drug_set["drugs"]:
        code = d["code"]
        entry = {"rank": d["rank"], "code": code, "billing_codes": d["billing_codes"], "brand": d["brand"],
                 "generic": d["generic"], "spending_2024": d["spending_2024"]}
        if code in spec.SKIN_SUBSTITUTES:
            entry.update({"labels": [], "categories": ["chronic_wounds"], "supportive_categories": [],
                          "evidence": {"chronic_wounds": ["HCPCS Level II skin substitute (Q41xx-Q43xx); no FDA drug label"]},
                          "basis": "skin_substitute_no_label"})
        else:
            refs = spec.DRUG_LABELS[code]
            cats = {}
            supp = {}
            entry_labels = []
            for name, setid in refs:
                lab = labels[setid]
                entry_labels.append({"name": name, "set_id": setid, "spl_version": lab["spl_version"],
                                     "effective_date": lab["effective_date"],
                                     "dailymed_url": f"https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid={setid}"})
                for cid, hits in lab["categories"].items():
                    cats.setdefault(cid, set()).update(hits)
                for cid, hits in lab["supportive"].items():
                    supp.setdefault(cid, set()).update(hits)
            supp = {k: v for k, v in supp.items() if k not in cats}
            entry.update({"labels": entry_labels, "categories": sorted(cats),
                          "supportive_categories": sorted(supp),
                          "evidence": {k: sorted(v) for k, v in sorted({**cats, **supp}.items())},
                          "basis": "fda_label"})
        if code in spec.LABEL_NOTES:
            entry["note"] = spec.LABEL_NOTES[code]
        groups = sorted({spec.CATEGORIES[c][0] for c in entry["categories"]})
        entry["groups"] = groups
        entry["uscs_sites"] = sorted({s for c in entry["categories"] for s in spec.CATEGORIES[c][3]})
        entry["places_measures"] = sorted({m for c in entry["categories"] for m in spec.CATEGORIES[c][4]})
        entry["uscs_sites_supportive"] = sorted({s for c in entry["supportive_categories"] for s in spec.CATEGORIES[c][3]}
                                                - set(entry["uscs_sites"]))
        drugs.append(entry)
    drugs.sort(key=lambda e: e["rank"])
    total = sum(Decimal(d["spending_2024"]) for d in drugs)
    group_summary = {}
    for g in sorted({spec.CATEGORIES[c][0] for c in spec.CATEGORIES}):
        members = [d for d in drugs if g in d["groups"]]
        if members:
            spend = sum(Decimal(d["spending_2024"]) for d in members)
            group_summary[g] = {"drugs": len(members), "spending_2024": str(spend),
                                "share_of_set_spending": str((spend / total).quantize(Decimal("0.0001"))),
                                "codes": [d["code"] for d in members]}
    cat_summary = {}
    for c in spec.CATEGORIES:
        codes = [d["code"] for d in drugs if c in d["categories"]]
        if codes:
            cat_summary[c] = codes
    return {
        "about": "Labelled indications of the 113 Phase 2 drugs, reduced to condition categories by fixed phrase rules "
                 "over each FDA label's Indications and Usage section (DailyMed SPL).",
        "inputs": {"drug_set": "../../drugs/drug-set.json",
                   "drug_set_sha256": hashlib.sha256(drug_set_bytes).hexdigest()},
        "license": spec.DAILYMED_LICENSE,
        "rule": "Case-insensitive phrase patterns per category, matched after removing 'Limitations of Use' sentences. "
                "A category marks a condition named in an indication. Cancers named only as the setting of a bone-protection "
                "indication (Prolia and Xgeva) are listed under supportive_categories and do not count toward groups. "
                "Evidence lists the matched phrases only.",
        "supportive_patterns": spec.SUPPORTIVE_RES,
        "categories": {c: {"group": g, "label": lab, "patterns": pats, "uscs_sites": sites, "places_measures": ms}
                       for c, (g, lab, pats, sites, ms) in spec.CATEGORIES.items()},
        "drugs": drugs,
        "summary": {"drugs": len(drugs), "set_spending_2024": str(total), "by_group": group_summary,
                    "by_category": cat_summary,
                    "labels_read": len(labels)},
    }


# ----------------------------------------------------------------------------------------------

def render(doc):
    return (json.dumps(doc, indent=1, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")


def main(argv):
    if len(argv) < 2:
        raise SystemExit(__doc__)
    raw = argv[1]
    check = "--check" in argv
    sources = load_sources()
    outputs = {
        "county-burden.json": render(build_county_burden(raw, sources)),
        "drug-conditions.json": render(build_drug_conditions(raw, sources)),
    }
    if check:
        bad = []
        for name, data in outputs.items():
            path = os.path.join(OUT, name)
            if not os.path.exists(path) or open(path, "rb").read() != data:
                bad.append(name)
        if bad:
            raise SystemExit("check failed: " + ", ".join(bad))
        print("check ok:", ", ".join(f"{n} {len(d)} bytes" for n, d in sorted(outputs.items())))
        return
    os.makedirs(OUT, exist_ok=True)
    for name, data in outputs.items():
        with open(os.path.join(OUT, name), "wb") as fh:
            fh.write(data)
    print("wrote:", ", ".join(f"{n} {len(d)} bytes" for n, d in sorted(outputs.items())))


if __name__ == "__main__":
    main(sys.argv)
