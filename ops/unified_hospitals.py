"""Hospital, price-file and county cards for the unified Commons layer (migration 0010).

    build(root) -> {"entities", "items", "aliases", "search"}

- entities: (kind, id, body) for each Medicare provider in the nine counties ("hospital",
  "facility:<CCN>"), each hospital price file ("price-file", 16-hex file ID) and each county
  ("county", FIPS).
- items: (kind, id, collection, key, body). The paged hospital list ("list", "hospitals", "rows",
  "<county_fips>:<name_sort>:<ccn>") and each hospital's records by track ("hospital",
  "facility:<CCN>", "records", track).
- aliases: (alias, kind, id), lower-cased. A hospital resolves from its bare CCN, provider:,
  reporter:cms-cost-report:, its roster sites (bare and site: forms), the EINs of IRS Form 990
  filers that the identity links tie to its sites, and its crosswalked price files. An alias held by
  several entities of one kind yields one row each; the Worker treats that as ambiguous.
- search: {name, terms, kind, id, county_fips, weight} rows for hospitals, price files and counties.

Identity (sites, Medicare providers, financial reporters, dated links and county decisions) comes
from `ops/commons_identity.py`. Price file to CCN comes from the hand-reviewed crosswalk in
`scripts/regional-data/code-meanings/context/hcris/ccn-crosswalk.json`. A price file's ID is the
first 16 hex digits of sha256(mrf_url), as `src/data/commons-hospital-prices.ts` computes it.
The 340B fields (`program_340b`, `identifiers.id_340b`, `has_340b`) are left empty here and filled
by `ops/commons_unified_d1.py` from `ops/unified_340b.py`.
"""
import hashlib
import json
import re
import sys
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_EVEN
from pathlib import Path
from urllib.parse import quote

OPS = Path(__file__).resolve().parent
if str(OPS) not in sys.path:
    sys.path.insert(0, str(OPS))

import commons_identity  # noqa: E402
from regional_commons import COUNTIES  # noqa: E402

API = "/api/data/v1"
BODY_LIMIT = 80_000
CODE = "scripts/regional-data/code-meanings"
WEIGHTS = {"hospital": 1.0, "county": 0.9, "price-file": 0.6}
STATE_NAMES = {"PA": "Pennsylvania", "NJ": "New Jersey"}
# Site-to-provider relationships in the roster, strongest first: the one that places a hospital.
RELATIONSHIP_ORDER = ("reporting-facility", "shared-reporting-unit", "reported-program", "historical-provider")


class UnifiedError(ValueError):
    pass


def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def read_json(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def read_lines(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def url(path, **params):
    """An API path without origin. Query values keep ':' readable."""
    query = "&".join(f"{k}={quote(str(v), safe=':')}" for k, v in params.items() if v is not None)
    return API + path + ("?" + query if query else "")


def sort_name(name):
    return re.sub(r"[^a-z0-9]+", " ", (name or "").casefold()).strip()


def file_id(mrf_url):
    return hashlib.sha256(mrf_url.encode()).hexdigest()[:16]


def median(values):
    ordered = sorted(values)
    if not ordered:
        return None
    middle = len(ordered) // 2
    value = ordered[middle] if len(ordered) % 2 else (ordered[middle - 1] + ordered[middle]) / 2
    return str(value.quantize(Decimal("0.0001"), rounding=ROUND_HALF_EVEN))


def distinct(values):
    """Values in first-seen order, without blanks or case-insensitive repeats."""
    seen, out = set(), []
    for value in values:
        key = sort_name(value)
        if value and key and key not in seen:
            seen.add(key)
            out.append(value)
    return out


# ---------------------------------------------------------------- inputs

def record_counts(root):
    """{subject_id: {track: count}} for facility subjects across every wave's records files."""
    counts = defaultdict(lambda: defaultdict(int))
    for path in sorted((root / "scripts/regional-data/waves").glob("*/records*.jsonl")):
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                if '"facility:' not in line:
                    continue
                record = json.loads(line)
                subject = record.get("subject_id") or ""
                if subject.startswith("facility:"):
                    counts[subject][record["id"].split(":", 1)[0]] += 1
    return counts


def price_files(root):
    """Every hospital price-file record, keyed by the Worker's 16-hex file ID."""
    sources = {s["source_id"]: s for s in read_json(root / "scripts/regional-data/waves/hospital-prices/sources.json")}
    out = {}
    for record in read_lines(root / "scripts/regional-data/waves/hospital-prices/records.jsonl"):
        if record.get("record_type") != "hospital-price-file":
            continue
        fields = record["fields"]
        fid = file_id(fields["mrf_url"])
        if fid in out:
            raise UnifiedError(f"two price-file records hash to {fid}")
        locations = [{"location": loc["location"], "county_fips": loc.get("county_fips")} for loc in fields["locations"]]
        location_counties = list(dict.fromkeys(loc["county_fips"] for loc in locations if loc["county_fips"]))
        filed = fields.get("file_county_fips")
        filed = [filed] if isinstance(filed, str) else list(filed or [])
        out[fid] = {
            "id": fid,
            "slug": record["subject_id"].removeprefix("price-file:"),
            "subject_id": record["subject_id"],
            "source_id": record["source_id"],
            "record_id": record["id"],
            # The same name, publisher, date and county rules as src/data/commons-hospital-prices.ts.
            "name": fields.get("hospital_name_as_reported") or " / ".join(loc["location"] for loc in locations),
            "publisher": sources.get(record["source_id"], {}).get("publisher") or fields.get("publisher"),
            "updated": fields.get("last_updated_on"),
            "counties": list(dict.fromkeys(filed)) if filed else location_counties,
            "locations": locations,
            "status": fields.get("full_price_status") or "pending",
            "record_status": record.get("status"),
        }
    return out


def drug_ratios(root):
    """Per file: convention, drugs with ratio lines, and the median of negotiated line medians."""
    code = root / CODE
    conventions = read_json(code / "drugs/conventions.json")
    drugs, negotiated = defaultdict(set), defaultdict(list)
    for line in read_lines(code / "drugs/hospital-drug-ratios.jsonl"):
        drugs[line["file"]].add(line["drug"])
        if line["kind"] == "negotiated":
            negotiated[line["file"]].append(Decimal(line["median_ratio"]))
    out = {}
    for fid in sorted(set(drugs) | set(conventions)):
        out[fid] = {"convention": conventions.get(fid, {}).get("decision"), "drugs": len(drugs.get(fid, ())),
                    "drug_codes": drugs.get(fid, set()), "negotiated": negotiated.get(fid, []),
                    "negotiated_median": median(negotiated.get(fid, []))}
    return out


def quality(root):
    data = read_json(root / CODE / "context/quality/out/hospital-quality.json")
    out = {}
    for item in data["hospitals"]:
        rating = item.get("overall_rating") or {}
        op35 = {measure: {k: v.get(k) for k in ("rate_per_100", "compared_to_national", "status", "period_end")}
                for measure, v in sorted((item.get("op_35") or {}).items())}
        out[item["ccn"]] = {
            "stars": rating.get("stars"), "rating_status": rating.get("status"), "name_as_reported": item.get("name_as_reported"),
            "hospital_type": item.get("hospital_type"), "ownership": item.get("ownership"),
            "emergency_services": item.get("emergency_services"), "in_care_compare": item.get("in_care_compare"),
            "op_35": op35, "pps_exempt_cancer_hospital": bool(item.get("pps_exempt_cancer_hospital")),
            "release": data.get("release"),
            "href": url("/code-context", section="hospital-quality", collection="hospitals", key=item["ccn"]),
        }
    return out


def population(root):
    data = read_json(root / CODE / "context/population/out/county-population.json")
    out = {}
    for county in data["counties"]:
        acs = county.get("acs_2020_2024", {})
        total, older = acs.get("total_population") or {}, acs.get("population_65_and_over") or {}
        out[county["fips"]] = {"total": total.get("value"), "age_65_and_over": older.get("value"),
                               "sources": sorted({v for v in (total.get("source"), older.get("source")) if v}),
                               "period": "2020-2024 ACS 5-year estimates",
                               "href": url("/code-context", section="county-population", collection="counties", key=county["fips"])}
    return out


# ---------------------------------------------------------------- hospitals

def hospitals_from_identity(build):
    """{ccn: facts} for each Medicare provider placed in the nine counties."""
    entities = build.entities
    located = {}
    for (entity, _report, use), row in build.counties.items():
        if use == "located" and entity.startswith("reporter:cms-cost-report:"):
            located[entity.removeprefix("reporter:cms-cost-report:")] = row  # reports are added in period order
    site_county = {entity: row["county_fips"] for (entity, report, use), row in build.counties.items()
                   if entity.startswith("site:") and use == "located" and not report}
    sites_of = defaultdict(list)       # provider -> [(site, relationship)]
    providers_of = defaultdict(list)   # site -> [provider]
    eins_of_site = defaultdict(set)
    for link in build.links.values():
        a, b, rel = link["from_id"], link["to_id"], link["relationship"]
        if a.startswith("site:") and b.startswith("provider:"):
            sites_of[b].append((a, rel))
            providers_of[a].append(b)
        elif a.startswith("site:") and b.startswith("reporter:irs-990:"):
            eins_of_site[a].add(b.removeprefix("reporter:irs-990:"))
        elif a.startswith("reporter:irs-990:") and b.startswith("site:"):
            eins_of_site[b].add(a.removeprefix("reporter:irs-990:"))
    npis = defaultdict(set)
    for item in build.identifiers.values():
        if item["namespace"] == "npi" and item["entity_id"].startswith("site:"):
            npis[item["entity_id"]].add(item["identifier"])
    out, outside = {}, []
    for pid, entity in sorted(entities.items()):
        if entity["kind"] != "medicare_provider":
            continue
        ccn = pid.removeprefix("provider:")
        linked = sorted(sites_of.get(pid, []), key=lambda s: (RELATIONSHIP_ORDER.index(s[1]) if s[1] in RELATIONSHIP_ORDER else 99, s[0]))
        report = located.get(ccn)
        if report and report["county_fips"]:
            fips, basis = report["county_fips"], "cost_report_located"
        elif linked:
            fips, basis = site_county.get(linked[0][0]), "roster_site"
        else:
            fips, basis = None, "none"
        if fips not in COUNTIES:
            outside.append(pid)
            continue
        reporter = f"reporter:cms-cost-report:{ccn}"
        out[ccn] = {
            "ccn": ccn, "provider": entity, "county_fips": fips, "county_basis": basis,
            "county_status": report["status"] if report else "resolved",
            "sites": [(site, rel) for site, rel in linked],
            "reporter": entities.get(reporter),
            "eins": sorted({ein for site, _ in linked for ein in eins_of_site.get(site, ())}),
            "npis": sorted({npi for site, _ in linked for npi in npis.get(site, ())}),
        }
    return out, outside, providers_of, eins_of_site


def build(root):
    root = Path(root)
    identity = commons_identity.build_identity()
    hospitals, outside, providers_of, eins_of_site = hospitals_from_identity(identity)
    files = price_files(root)
    crosswalk = {row["id"]: row for row in read_json(root / CODE / "context/hcris/ccn-crosswalk.json")["files"]}
    unknown = set(crosswalk) - set(files)
    if unknown:
        raise UnifiedError(f"crosswalked price files missing from the price-file records: {sorted(unknown)}")
    ratios = drug_ratios(root)
    stars = quality(root)
    people = population(root)
    records = record_counts(root)
    roster = {s["site_id"]: s for s in read_lines(root / "scripts/regional-data/hospital-coverage/roster/sites.jsonl")}

    files_of = defaultdict(list)
    for fid, row in sorted(crosswalk.items()):
        if row.get("ccn"):
            files_of[row["ccn"]].append(fid)

    entities, items, aliases, search = [], [], set(), []

    def alias(value, kind, id_):
        if value:
            aliases.add((str(value).strip().lower(), kind, id_))

    # Hospitals
    by_county = defaultdict(list)
    for ccn, h in sorted(hospitals.items()):
        hid = f"facility:{ccn}"
        provider = h["provider"]
        site_rows = [{"site_id": s.removeprefix("site:"), "name": identity.entities[s]["name"],
                      "county_fips": roster.get(s.removeprefix("site:"), {}).get("county_fips")} for s, _ in h["sites"]]
        names = distinct([provider["name"], (h["reporter"] or {}).get("name"), *(s["name"] for s in site_rows),
                          (stars.get(ccn) or {}).get("name_as_reported")])
        own_files = files_of.get(ccn, [])
        file_rows = []
        for fid in own_files:
            f, r = files[fid], ratios.get(fid)
            file_rows.append({"id": fid, "name": f["name"], "updated": f["updated"], "basis": crosswalk[fid]["basis"],
                              "href": url("/hospital-prices", file=fid),
                              "drug_prices_href": url("/drug-prices", file=fid) if r and r["drugs"] else None})
        with_lines = [fid for fid in own_files if ratios.get(fid) and ratios[fid]["drugs"]]
        drug_prices = None
        if with_lines:
            conventions = sorted({ratios[fid]["convention"] or "untested" for fid in with_lines})
            drug_prices = {"files": len(with_lines),
                           "drugs": len(set().union(*(ratios[fid]["drug_codes"] for fid in with_lines))),
                           "negotiated_median": median([v for fid in with_lines for v in ratios[fid]["negotiated"]]),
                           "convention": conventions[0] if len(conventions) == 1 else "several"}
        by_track = dict(sorted(records.get(hid, {}).items()))
        county = COUNTIES[h["county_fips"]][0]
        site_ids = [s["site_id"] for s in site_rows]
        card = {
            "id": hid, "ccn": ccn, "name": provider["name"], "names": names,
            "county_fips": h["county_fips"], "county": county, "state": provider["state"] or COUNTIES[h["county_fips"]][1],
            "sites": site_rows,
            "identifiers": {"ein": h["eins"], "npi_count": len(h["npis"]), "id_340b": []},
            "price_files": file_rows,
            "drug_prices": drug_prices,
            "program_340b": None,
            "quality": {k: v for k, v in stars[ccn].items()} if ccn in stars else None,
            "records": {"by_track": by_track},
            "links": {
                "records": url("/records", subject_id=hid),
                "finances": url("/hospital-finances", ccn=ccn) if h["reporter"] else None,
                "history": [url("/history", site=s) for s in site_ids],
                "coverage": [url("/hospital-coverage", site=s) for s in site_ids],
                # The identity route checks a CCN as six characters; a unit CCN such as 390115A goes by entity ID.
                "institutions": url("/institutions", ccn=ccn) if re.fullmatch(r"[0-9A-Z]{6}", ccn) else url("/institutions", id=f"provider:{ccn}"),
                "drug_prices": [url("/drug-prices", file=fid) for fid in with_lines],
                "hospital_prices": [url("/hospital-prices", file=fid) for fid in own_files],
                "program_340b": url(f"/340b/entities/{hid}"),
                "contract_pharmacies": url(f"/hospitals/{hid}/contract-pharmacies"),
            },
        }
        entities.append(("hospital", hid, card))
        name_sort = sort_name(provider["name"])
        items.append(("list", "hospitals", "rows", f"{h['county_fips']}:{name_sort}:{ccn}",
                      {"id": hid, "ccn": ccn, "name": provider["name"], "county_fips": h["county_fips"], "county": county,
                       "price_files": len(own_files), "has_340b": None}))
        for track, count in by_track.items():
            items.append(("hospital", hid, "records", track,
                          {"track": track, "count": count, "href": url("/records", subject_id=hid, track=track)}))
        by_county[h["county_fips"]].append((name_sort, hid, provider["name"]))

        for value in (ccn, hid, f"provider:{ccn}"):
            alias(value, "hospital", hid)
        if h["reporter"]:
            alias(f"reporter:cms-cost-report:{ccn}", "hospital", hid)
        for site in site_ids:
            alias(site, "hospital", hid)
            alias("site:" + site, "hospital", hid)
        for ein in h["eins"]:
            for value in (ein, f"{ein[:2]}-{ein[2:]}", f"reporter:irs-990:{ein}"):
                alias(value, "hospital", hid)
        for fid in own_files:
            for value in (fid, f"price-file:{fid}", files[fid]["subject_id"]):
                alias(value, "hospital", hid)

        cities = distinct([roster.get(s, {}).get("city", "").title() for s in site_ids])
        search.append({"name": provider["name"], "terms": " ".join(distinct([*names[1:], ccn, *cities, county])),
                       "kind": "hospital", "id": hid, "county_fips": h["county_fips"], "weight": WEIGHTS["hospital"]})

    # Price files
    for fid, f in sorted(files.items()):
        cross = crosswalk.get(fid)
        ccn = (cross or {}).get("ccn")
        hospital = None
        if ccn:
            in_region = ccn in hospitals
            hospital = {"id": f"facility:{ccn}", "ccn": ccn, "basis": cross["basis"], "evidence": cross["evidence"],
                        "in_region": in_region, "href": url(f"/hospitals/facility:{ccn}") if in_region else None}
        r = ratios.get(fid)
        card = {
            "id": fid, "slug": f["slug"], "name": f["name"], "publisher": f["publisher"], "updated": f["updated"],
            "status": f["status"], "counties": f["counties"], "locations": f["locations"], "source_id": f["source_id"],
            "ccn": ccn, "hospital": hospital,
            "crosswalk": {"basis": cross["basis"], "evidence": cross["evidence"]} if cross and not ccn else None,
            "drug_ratios": {"convention": r["convention"], "drugs": r["drugs"], "negotiated_median": r["negotiated_median"]} if r else None,
            "links": {
                "hospital": hospital["href"] if hospital else None,
                "hospital_prices": url("/hospital-prices", file=fid),
                "drug_prices": url("/drug-prices", file=fid) if r and r["drugs"] else None,
                "records": url("/records", subject_id=f["subject_id"]),
            },
        }
        entities.append(("price-file", fid, card))
        for value in (fid, f"price-file:{fid}", f["subject_id"]):
            alias(value, "price-file", fid)
        region = [c for c in f["counties"] if c in COUNTIES]
        home = hospitals[ccn]["county_fips"] if ccn in hospitals else (region[0] if region else None)
        search.append({"name": f["name"], "terms": " ".join(distinct([f["publisher"], *(loc["location"] for loc in f["locations"]),
                                                                       f["slug"].replace("-", " "), fid])),
                       "kind": "price-file", "id": fid, "county_fips": home, "weight": WEIGHTS["price-file"]})

    # Counties
    for fips, (name, state) in sorted(COUNTIES.items()):
        listed = sorted(by_county.get(fips, []))
        filters = json.dumps({"op": "and", "content": [{"op": "=", "content": {"field": "county", "value": name}}]},
                             separators=(",", ":"))
        card = {
            "id": fips, "fips": fips, "name": name, "state": state,
            "population": people.get(fips),
            "hospitals": [{"id": hid, "name": hname} for _, hid, hname in listed],
            "price_files": sum(fips in f["counties"] for f in files.values()),
            "program_340b": None,
            "links": {
                "hospitals": url("/hospitals", county=fips),
                "records": url("/records", county_fips=fips),
                "340b_events": url("/340b/events", county=fips),
                "hospital_prices": url("/hospital-prices", county=fips),
                "observations": API + "/observations?filters=" + quote(filters, safe=""),
            },
            "observations_note": "The observations link filters by county only; add a measure_id filter "
                                 "(find measures at " + API + "/measures?q=...).",
        }
        entities.append(("county", fips, card))
        for value in (fips, name, f"{name} county", f"{name}, {state}", f"{name} county, {state}", f"county:{fips}"):
            alias(value, "county", fips)
        search.append({"name": f"{name} County, {state}", "terms": " ".join([fips, name, STATE_NAMES[state]]),
                       "kind": "county", "id": fips, "county_fips": fips, "weight": WEIGHTS["county"]})

    entities.sort(key=lambda e: (e[0], e[1]))
    items.sort(key=lambda i: i[:4])
    search.sort(key=lambda s: (s["kind"], s["id"], s["name"]))
    for kind, id_, body in entities:
        size = len(dumps(body).encode())
        assert size < BODY_LIMIT, f"{kind} {id_}: {size} bytes"
    for kind, id_, collection, key, body in items:
        assert len(dumps(body).encode()) < BODY_LIMIT, f"{kind} {id_} {collection} {key}"
    return {"entities": entities, "items": items, "aliases": sorted(aliases), "search": search,
            "notes": {"outside_region": outside,
                      "sites_without_hospital": sorted(s for s in identity.entities
                                                       if s.startswith("site:") and s not in providers_of)}}


def summary(data):
    """Counts for a receipt: entities by kind, ambiguous aliases, largest body."""
    kinds = defaultdict(int)
    for kind, _, _ in data["entities"]:
        kinds[kind] += 1
    held = defaultdict(set)
    for alias_, kind, id_ in data["aliases"]:
        held[(alias_, kind)].add(id_)
    largest = max((len(dumps(b).encode()), k, i) for k, i, b in data["entities"])
    return {"entities": dict(sorted(kinds.items())), "items": len(data["items"]), "aliases": len(data["aliases"]),
            "search": len(data["search"]),
            "ambiguous_aliases": {f"{a} ({k})": sorted(ids) for (a, k), ids in sorted(held.items()) if len(ids) > 1},
            "largest_body": {"bytes": largest[0], "kind": largest[1], "id": largest[2]}}


if __name__ == "__main__":
    print(json.dumps(summary(build(OPS.parent)), indent=2))
