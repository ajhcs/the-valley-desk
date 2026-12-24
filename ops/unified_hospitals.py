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
Display names and closed dates come from the reviewed table `institution-identity/hospital-names.json`; the name a
source filed stays on the card as `filed_as`. Checked ownership comes from `institution-identity/hospital-ownership.json`
and the three bed counts (with a written reason for each gap over 50) from `hospital-coverage/bed_review.py`.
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

sys.path.insert(0, str(OPS.parent / "scripts/regional-data/hospital-coverage"))
import bed_review  # noqa: E402
import commons_identity  # noqa: E402
from regional_commons import COUNTIES  # noqa: E402

IDENTITY = "scripts/regional-data/institution-identity"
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


def same_name(name):
    """Names that differ only in case, punctuation, "Inc." or "The" count as one."""
    return " ".join(w for w in sort_name(name).split() if w not in ("the", "inc"))


def natural_name(name):
    """State lists file "Hospital of X, The"; print it the way people say it."""
    m = re.match(r"^(.*?),\s*the$", (name or "").strip(), re.I)
    return f"The {m.group(1)}" if m else name


def campus_name(name, hospital):
    """A campus that is the hospital itself carries the hospital's name; others lose a trailing ", The"."""
    return hospital if same_name(name) == same_name(hospital) else natural_name(name)


# Open licensed hospitals the roster counts in its inpatient denominator that hold no Medicare number (the roster README's
# December 9 check found no CMS hospital enrollment; Ann Klein is a state institution). Each gets a card keyed by its
# roster site id, as `site:<site id>`. Rehabilitation comes from the name; the other types are the roster's.
NO_MEDICARE_NUMBER = {
    "nj:state-ann-klein": "state_institution", "pa:14650101": "other", "pa:24500101": "other",
    "pa:39520100": "other", "pa:51290101": "rehabilitation",
}


def site_title(name):
    """Roster capitals as title case; a trailing ", The" is dropped from the name."""
    text = re.sub(r",\s*the$", "", (name or "").strip(), flags=re.I)
    if text != text.upper():
        return text
    small = {"of", "the", "and", "at", "for", "in", "on"}
    out = []
    for i, word in enumerate(re.split(r"(\s+|-|/)", text.lower())):
        out.append(word if i and word in small else re.sub(r"^([a-z])", lambda m: m.group(1).upper(), word))
    return re.sub(r"(['’])S\b", r"\1s", "".join(out))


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


def reported_quality(root):
    """{subject_id: count} of reported (not unavailable or suppressed) hospital quality records."""
    counts = defaultdict(int)
    for track in QUALITY_TRACKS:
        for path in sorted((root / "scripts/regional-data/waves" / track).glob("records*.jsonl")):
            for record in read_lines(path):
                if record.get("status") == "reported" and str(record.get("subject_id", "")).startswith("facility:"):
                    counts[record["subject_id"]] += 1
    return counts


PERIOD_LABELS = {
    "hospital-complications-deaths": "Deaths and complications", "hospital-excess-readmissions": "Excess readmissions",
    "hospital-unplanned-visits": "Unplanned hospital visits", "hospital-timely-care": "Timely and effective care",
    "hospital-patient-experience": "Patient experience survey", "hospital-maternal-health": "Maternity care",
    "hospital-acquired-conditions": "Hospital-acquired conditions", "hospital-value-purchasing": "Value-based purchasing",
    "hospital_infection_measure": "Hospital infections", "inpatient-psychiatric-quality": "Inpatient psychiatric quality",
    "inpatient-rehabilitation-quality": "Inpatient rehabilitation quality", "long-term-care-hospital-quality": "Long-term care hospital quality",
    "hospital-pch-complications": "Cancer hospital complications", "hospital-pch-engagement": "Cancer hospital engagement",
}


def quality_periods(root):
    """{subject_id: [{label, start, end, measures}]}: the months each family of reported quality measures covers.

    One entry per family of measures, with the earliest start and latest end among the hospital's reported records and
    how many records it holds. Payment-factor rows (a payment year, not a measure period) and the star rating (which has
    no period of its own) are left out.
    """
    found = defaultdict(dict)
    paths = [p for track in (*QUALITY_TRACKS, "health-measures") for p in sorted((root / "scripts/regional-data/waves" / track).glob("records*.jsonl"))]
    for path in paths:
        for record in read_lines(path):
            subject, kind = str(record.get("subject_id", "")), record.get("record_type")
            if not subject.startswith("facility:") or record.get("status") != "reported" or kind not in PERIOD_LABELS:
                continue
            start, end = record.get("period_start"), record.get("period_end")
            if not (start and end):
                continue
            entry = found[subject].setdefault(kind, [start, end, 0])
            entry[0], entry[1], entry[2] = min(entry[0], start), max(entry[1], end), entry[2] + 1
    return {subject: [{"label": PERIOD_LABELS[kind], "start": e[0], "end": e[1], "measures": e[2]}
                      for kind, e in sorted(kinds.items(), key=lambda kv: PERIOD_LABELS[kv[0]])]
            for subject, kinds in found.items()}


def va_stations(root):
    """{site_id: station subject} from the reviewed VA links, and each station's record count per track."""
    station_of_site = {}
    for row in read_lines(root / "scripts/regional-data/hospital-coverage/links/va.jsonl"):
        station_of_site.setdefault(row["site_id"], row["subject_id"])
    counts = defaultdict(lambda: defaultdict(int))
    for path in sorted((root / "scripts/regional-data/waves/hospital-quality-va").glob("records*.jsonl")):
        for record in read_lines(path):
            if str(record.get("subject_id", "")).startswith("va-station:"):
                counts[record["subject_id"]][record["id"].split(":", 1)[0]] += 1
    return station_of_site, counts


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
        # Self-pay, Medigap and military lines are filed as negotiated but are never part of a negotiated median
        # (drug_prices.py plan_group), the same rule as the drug pages.
        if line["kind"] == "negotiated" and line.get("plan_group") != "self_pay_supplemental":
            negotiated[line["file"]].append(Decimal(line["median_ratio"]))
    out = {}
    for fid in sorted(set(drugs) | set(conventions)):
        out[fid] = {"convention": conventions.get(fid, {}).get("decision"), "drugs": len(drugs.get(fid, ())),
                    "drug_codes": drugs.get(fid, set()), "negotiated": negotiated.get(fid, []),
                    "negotiated_median": median(negotiated.get(fid, []))}
    return out


def yes_no(value):
    """Medicare's Yes/No (or an already-boolean) answer as true, false or null; anything else is null."""
    if isinstance(value, bool) or value is None:
        return value
    text = str(value).strip().casefold()
    return {"yes": True, "y": True, "true": True, "1": True, "no": False, "n": False, "false": False, "0": False}.get(text)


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
            "emergency_services": yes_no(item.get("emergency_services")), "in_care_compare": item.get("in_care_compare"),
            "op_35": op35, "pps_exempt_cancer_hospital": bool(item.get("pps_exempt_cancer_hospital")),
            "release": data.get("release"),
            "href": url("/code-context", section="hospital-quality", collection="hospitals", key=item["ccn"]),
        }
    return out


def hospital_status(root):
    """{ccn: current CMS name, type, status and Care Compare rating} (context/hospital_status)."""
    data = read_json(root / CODE / "context/hospital_status/out/hospital-status.json")
    return {h["ccn"]: h for h in data["hospitals"]}, data["release"]


# Units and programs that file under a parent hospital's number. Letters inside the CCN mark a
# distinct-part unit or sub-provider (390115A, 39T111, 39TA27, 31S032A); the parent is the state code,
# a zero, and the last digits padded to four places.
UNIT_CCN = re.compile(r"^(\d{2})(?=.*[A-Z])([0-9A-Z]{4,5})$")


def unit_parent(ccn):
    m = UNIT_CCN.match(ccn)
    if not m:
        return None
    digits = re.sub(r"[A-Z]", "", m.group(2))
    return m.group(1) + digits.zfill(4)[-4:] if digits else None


# CMS files abbreviate some names ("ANCORA PSYCH HOSP", "REHAB HOSP OF CONCORDVILLE"); the state licence
# name is used for those.
ABBREVIATED = re.compile(r"\b(?:HOSP|PSYCH|REHAB|CTR|MED|INST|CNTR|HLTH|SYS)\b")


# Reviewed everyday names a site goes by that no state or CMS file gives it.
SITE_ALSO_KNOWN = {
    "pa:061801": ["Jefferson Torresdale Hospital"],  # 10800 Knights Road, the main campus of Jefferson Health - Northeast
}


# Reviewed price files whose hospital has a CCN but no cost report yet, so the cost-report crosswalk
# (context/hcris/ccn-crosswalk.json) cannot carry it.
NEW_CCN_FILES = {
    "2ce88e6e4f4b59e7": ("390431", "ChristianaCare Hospital, West Grove Campus: CMS enrollment 2025-09-09, POS certification "
                                   "2025-12-26 under CCN 390431; same PA licence 51440101 as the price file. No cost report yet."),
}


# Reviewed current names where the CMS name is out of date, abbreviated or a legal name. Each cites the
# file on disk that gives the current name.
CURRENT_NAMES = {
    "390195": ("Lankenau Medical Center", "PA DOH licence 120401; price file 48cb8f66fec9d5e0"),
    "310022": ("Virtua Voorhees Hospital", "code-meanings/price-files.json, Virtua Voorhees file"),
    "393038": ("Jefferson Moss-Magee Rehabilitation Hospital – Center City", "price file 9197583cc5d29faa"),
    "390272": ("Avenues Recovery Medical Center at Valley Forge", "PA DOH licence 220201; roster identities"),
    "390156": ("Mercy Fitzgerald Hospital", "PA DOH licence 391901"),
    "390111": ("Hospital of the University of Pennsylvania", "roster site pa:341101"),
    "313032": ("Kessler Institute for Rehabilitation – Marlton", "price file f34b08aa5869bdde"),
    "392050": ("Good Shepherd Penn Partners Specialty Hospital", "PA DOH licence 22460101"),
    "390322": ("Rothman Orthopaedic Specialty Hospital", "price file 350dc274c0d5b998"),
    "390115": ("Jefferson Health – Northeast", "PA DOH licence 61801"),
}
# Other names a hospital publishes under, searchable but not shown as its name.
ALSO_PUBLISHED_AS = {
    "314023": ["Buttonwood Behavioral Health Hospital"],  # its price file (code-meanings/price-files.json)
}
# Campuses that bill under a hospital's number without a CMS identity link of their own.
CAMPUS_OF = {
    "pa:campus-jefferson-neuroscience": "390174",  # CMS hospital additional addresses, Nov 2026: CCN 390174 lists 900 Walnut St
    "pa:campus-malvern-ford-road": "394057",       # roster identities: Malvern Behavioral Health, Ford Road site
    # ChristianaCare Aston: the West Grove and Aston downloads link to one published price file (roster identities).
    "pa:campus-christianacare-aston": "390431",
    # Temple outpatient departments bill under Temple University Hospital, Inc. (EIN 232825878, its Form 990 filer and
    # Type 2 NPI 1275157455 / 1710117742 in the price-file headers; roster identities).
    "pa:outpatient-temple-fox-chase": "390027",
    "pa:outpatient-temple-northeastern": "390027",
}
# Roster campus types, for units CMS lists without a hospital type of their own.
CAMPUS_TYPES = {
    "Behavioral health hospital campus": "psychiatric",
    "Inpatient rehabilitation hospital campus": "rehabilitation",
    "Long-term acute care hospital campus": "long_term",
}
CITY_FIXES = {"392027": "Philadelphia"}  # POS gives the neighbourhood, Lawncrest
QUALITY_TRACKS = ("hospital-quality", "hospital-quality-linked", "hospital-quality-ipf",
                  "hospital-quality-irf", "hospital-quality-ltch", "hospital-quality-pch")


def indexed_file_sites(root):
    """{price-file subject: {site}} from the roster's reviewed identities."""
    out = defaultdict(set)
    for row in read_lines(root / "scripts/regional-data/hospital-coverage/roster/identities.jsonl"):
        if row["namespace"] == "price-file" and row["relationship"] == "indexed-file":
            out[row["identifier"]].add(row["site_id"])
    return out


# Reviewed files collected 2026-12-16 that neither the crosswalk nor the roster links yet. Each file's
# header (or, for Kensington, its file name) identifies the hospital.
REVIEWED_FILE_CCNS = {
    "6d14acacf8f23d57": ("390272", "Header: Avenues Recovery Medical Center at Valley Forge, PA licence 220201, NPI 1407430291"),
    "8aeda3f2b900517f": ("390025", "File name carries EIN 231381447, the Form 990 EIN of Kensington Hospital (roster pa:111101)"),
    "f7d5ad058011e23f": ("394057", "Header: Malvern Behavioral Health - Ford Road, 3905 Ford Rd, PA licence 155270; "
                                   "a campus of Malvern Behavioral Health"),
}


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
    status, status_release = hospital_status(root)
    people = population(root)
    records = record_counts(root)
    quality_reported = reported_quality(root)
    roster = {s["site_id"]: s for s in read_lines(root / "scripts/regional-data/hospital-coverage/roster/sites.jsonl")}

    files_of = defaultdict(list)
    for fid, row in sorted(crosswalk.items()):
        if row.get("ccn"):
            files_of[row["ccn"]].append(fid)
    for fid, (ccn, evidence) in NEW_CCN_FILES.items():
        if crosswalk[fid].get("ccn"):
            raise UnifiedError(f"{fid} now has a cost-report CCN; drop it from NEW_CCN_FILES")
        crosswalk[fid] = {**crosswalk[fid], "ccn": ccn, "basis": "new_ccn_no_cost_report", "evidence": evidence}
        files_of[ccn].append(fid)

    # A file the cost-report crosswalk does not place goes to the one hospital the roster ties it to.
    sites_of_file = indexed_file_sites(root)
    cards_at_site = defaultdict(set)
    for ccn, h in hospitals.items():
        if (status.get(ccn) or {}).get("status") != "closed":
            for site, _rel in h["sites"]:
                cards_at_site[site.removeprefix("site:")].add(ccn)
    for fid, f in sorted(files.items()):
        if (crosswalk.get(fid) or {}).get("ccn") or fid in NEW_CCN_FILES:
            continue
        if fid in REVIEWED_FILE_CCNS:
            ccn, evidence = REVIEWED_FILE_CCNS[fid]
            crosswalk[fid] = {**crosswalk.get(fid, {"id": fid}), "ccn": ccn, "basis": "file_header", "evidence": evidence}
            files_of[ccn].append(fid)
            continue
        found = {c for s in sites_of_file.get(f["subject_id"], ()) for c in cards_at_site.get(s, ())}
        if len(found) == 1:
            ccn = found.pop()
            crosswalk[fid] = {**crosswalk.get(fid, {"id": fid}), "ccn": ccn, "basis": "roster_identity",
                              "evidence": "roster/identities.jsonl ties the file to a site of CCN " + ccn}
            files_of[ccn].append(fid)

    # A unit's parent is the open hospital it shares a site with (39TA27 shares Havertown with 392027).
    def parent_of(ccn):
        shared = {other for site, _ in hospitals[ccn]["sites"] for other in cards_at_site.get(site.removeprefix("site:"), ())
                  if other != ccn and other in status}
        if len(shared) == 1:
            return shared.pop()
        guess = unit_parent(ccn)
        return guess if guess in hospitals else None

    # Reviewed tables: display name and closed date, checked ownership; quality periods; VA station records.
    names_table = read_json(root / IDENTITY / "hospital-names.json")["hospitals"]
    ownership = read_json(root / IDENTITY / "hospital-ownership.json")["hospitals"]
    periods = quality_periods(root)
    station_of_site, station_counts = va_stations(root)
    unit_parents = {ccn: parent_of(ccn) for ccn in hospitals if ccn not in status}
    child_sites = defaultdict(list)   # a hospital's own sites plus those of the units that file under it
    for child, parent in unit_parents.items():
        if parent:
            child_sites[parent].extend(site for site, _ in hospitals[child]["sites"])
    certified = {ccn: (status.get(ccn) or {}).get("beds") for ccn in hospitals}
    bed_counts = bed_review.review(root, {ccn: [site.removeprefix("site:") for site in [*(s for s, _ in h["sites"]), *child_sites.get(ccn, [])]]
                                          for ccn, h in hospitals.items()}, certified)
    entities, items, aliases, search = [], [], set(), []
    site_claims = defaultdict(list)   # site alias -> [(primary, open, ccn)]
    list_rows, county_rows = {}, defaultdict(list)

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
        st = status.get(ccn)
        parent = None if st else parent_of(ccn)
        first_site = roster.get(site_rows[0]["site_id"], {}) if site_rows else {}
        # Care Compare names are current and readable. POS names are abbreviated ("ANCORA PSYCH HOSP"),
        # so a hospital known only to POS takes its state licence name when one is linked.
        licensed = None
        for site, _rel in h["sites"]:
            row = roster.get(site.removeprefix("site:"), {})
            if row.get("status") in ("open", "listed") and row.get("name"):
                licensed = row["name"]
                break
        cms_name = (st or {}).get("name")
        if ccn in CURRENT_NAMES:
            current = CURRENT_NAMES[ccn][0]
        elif st and st["type"] == "transplant":
            # A transplant program shares its hospital's name in CMS files; the state licence names the program.
            current = re.sub(r"TRANSPLANT CENT$", "TRANSPLANT CENTER", licensed) if licensed and "TRANSPLANT" in licensed.upper() else (
                cms_name if "TRANSPLANT" in (cms_name or "").upper() else f"{cms_name or provider['name']} – Transplant Program")
        elif cms_name and not (licensed and ABBREVIATED.search(cms_name)):
            current = cms_name
        else:
            current = licensed or cms_name or provider["name"]
        reviewed = names_table.get(ccn)
        earlier = current                       # the name this build used before the reviewed table; still searchable
        if reviewed:
            current = reviewed["name"]
        filed_sources = [(cms_name, "CMS Care Compare" if (st or {}).get("name_source") == "care_compare" else "CMS enrollment"),
                         ((st or {}).get("pos_name"), "CMS enrollment"), ((stars.get(ccn) or {}).get("name_as_reported"), "CMS Care Compare"),
                         ((h["reporter"] or {}).get("name"), "Medicare cost report"), (provider["name"], "Medicare provider record"),
                         # With several sites the state licence names are campuses, not names this hospital files under.
                         *(((s["name"], "state licence") for s in site_rows) if len(site_rows) < 2 else ())]
        filed_as = {}
        for value, source in filed_sources:
            key = same_name(value)
            if value and key and key != same_name(current):
                filed_as.setdefault(key, {"name": value, "sources": []})["sources"].append(source)
        filed_as = [{"name": f["name"], "sources": list(dict.fromkeys(f["sources"]))} for f in filed_as.values()]
        names = distinct([current, earlier, cms_name, provider["name"], (h["reporter"] or {}).get("name"), *(s["name"] for s in site_rows),
                          (stars.get(ccn) or {}).get("name_as_reported"), (st or {}).get("pos_name"),
                          *ALSO_PUBLISHED_AS.get(ccn, [])])
        if st:
            kind, kind_label, state = st["type"], st["type_label"], st["status"]
        elif parent or UNIT_CCN.match(ccn):
            kind = CAMPUS_TYPES.get(first_site.get("facility_type"), "unit")
            if kind == "unit" and parent and parent in status:
                kind = status[parent]["type"]
            kind_label, state = "Campus" if kind != "unit" else "Part of another hospital", "unit"
        else:
            kind, kind_label, state = "other", "Other", "unknown"
        if st and st["type"] == "transplant" and state != "closed":
            state = "program"
        cms_quality = (st or {}).get("quality")
        if ccn in stars:
            card_quality = {**stars[ccn], "groups": (cms_quality or {}).get("groups"),
                            "birthing_friendly": yes_no((cms_quality or {}).get("birthing_friendly"))}
        elif cms_quality and state != "closed":
            card_quality = {"stars": cms_quality["stars"], "rating_status": cms_quality["rating_status"],
                            "name_as_reported": current, "hospital_type": cms_quality["hospital_type"],
                            "ownership": cms_quality["ownership"], "emergency_services": yes_no(cms_quality["emergency_services"]),
                            "in_care_compare": True, "groups": cms_quality["groups"],
                            "birthing_friendly": yes_no(cms_quality["birthing_friendly"]), "release": status_release["hospital_general_information"]}
        else:
            card_quality = None
        if card_quality and card_quality.get("stars") is None and not card_quality.get("groups") \
                and not card_quality.get("in_care_compare"):
            card_quality = None  # an empty CMS entry: the hospital is not in Care Compare
        if card_quality is not None:
            card_quality = {**card_quality, "periods": periods.get(hid, [])}
            # Care Compare's rating is a release (month) that combines measures from several periods.
            card_quality["rating_note"] = "Combines measures from several periods; see the measure periods below."
            if ccn in ownership:
                o = ownership[ccn]
                card_quality["ownership_checked"] = {"value": o["checked_label"], "class": o["checked"], "status": o["status"],
                                                     "basis": o["basis"], "medicare": o["medicare"], "evidence": o["evidence"]}
        own_files = files_of.get(ccn, [])
        file_rows = []
        for fid in own_files:
            f, r = files[fid], ratios.get(fid)
            # A system publishes one file per campus under one legal name; the campus tells them apart.
            label = current if len(own_files) == 1 else (f["locations"][0]["location"] if len(f["locations"]) == 1 else f["name"])
            file_rows.append({"id": fid, "name": label, "publisher_name": f["name"], "updated": f["updated"],
                              "basis": crosswalk[fid]["basis"],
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
        stations = sorted({station_of_site[s["site_id"]] for s in site_rows if s["site_id"] in station_of_site})
        by_track = {**records.get(hid, {})}
        subject_of_track = {}
        for station in stations:       # the VA comparison is filed under the station number, not the Medicare-style number
            for track, n in station_counts.get(station, {}).items():
                by_track[track] = by_track.get(track, 0) + n
                subject_of_track[track] = station
        by_track = dict(sorted(by_track.items()))
        county = COUNTIES[h["county_fips"]][0]
        site_ids = [s["site_id"] for s in site_rows]
        city = CITY_FIXES.get(ccn) or (st or {}).get("city") or (first_site.get("city") or "").title() or None
        successor = (st or {}).get("cross_reference_ccn") if state == "closed" else None
        counties = distinct([h["county_fips"], *(s["county_fips"] for s in site_rows
                                                 if s["county_fips"] in COUNTIES
                                                 and roster.get(s["site_id"], {}).get("status") in ("open", "listed"))])
        # Open campuses filed under this card but standing in another county, listed there by their own name.
        elsewhere = [{"county_fips": s["county_fips"], "name": roster[s["site_id"]].get("name") or s["name"],
                      "city": (roster[s["site_id"]].get("city") or "").title() or None}
                     for s in site_rows if s["county_fips"] in counties[1:]
                     and roster.get(s["site_id"], {}).get("status") in ("open", "listed")]
        # What one Medicare number covers: its own open sites and those of the units that file under it.
        open_sites = []
        for site_id in dict.fromkeys(site_ids + [x.removeprefix("site:") for x in child_sites.get(ccn, [])]):
            row = roster.get(site_id, {})
            if row.get("status") in ("open", "listed") and row.get("site_kind") in ("hospital", "campus", "outpatient-campus"):
                open_sites.append({"site_id": site_id, "name": campus_name(row.get("name") or site_id, current), "city": (row.get("city") or "").title() or None,
                                   "county_fips": row.get("county_fips"),
                                   "kind": "outpatient" if row.get("site_kind") == "outpatient-campus" else "campus"})
        for site_id, owner in CAMPUS_OF.items():
            row = roster.get(site_id, {})
            if owner == ccn and site_id not in {x["site_id"] for x in open_sites} and row.get("status") in ("open", "listed"):
                open_sites.append({"site_id": site_id, "name": campus_name(row.get("name") or site_id, current), "city": (row.get("city") or "").title() or None,
                                   "county_fips": row.get("county_fips"),
                                   "kind": "outpatient" if row.get("site_kind") == "outpatient-campus" else "campus"})
        covers = {"campuses": open_sites, "count": len([x for x in open_sites if x["kind"] == "campus"]),
                  "note": "Medicare reports quality, finances and beds once for the whole number."} if state != "closed" else None
        counts = bed_counts.get(ccn, {})
        beds = None
        if (st or {}).get("beds") is not None or counts.get("licensed") is not None or counts.get("cost_report"):
            beds = {"certified": {"count": (st or {}).get("beds"), "source": "CMS Provider of Services", "as_of": "2026 Q3",
                                  "meaning": "Beds Medicare has certified."},
                    "licensed": None if counts.get("licensed") is None else {
                        "count": counts["licensed"], "staffed": counts.get("staffed"),
                        "source": "Pennsylvania hospital questionnaire 2025" if counts.get("licensed_source") == "pa-hospital-questionnaire-2025"
                        else "New Jersey licence record", "sites": counts.get("licensed_sites"),
                        "meaning": "Beds the state licenses" + (", and beds staffed" if counts.get("staffed") is not None else "") + "."},
                    "cost_report": None if not counts.get("cost_report") else {
                        **counts["cost_report"], "source": "CMS hospital cost report",
                        "meaning": "Hospital beds at the end of the report year; 'with units' adds separately numbered units."},
                    "gap": counts.get("gap") if state != "closed" else None,
                    "rule": "The card's headline count is Medicare-certified beds, the one count held for every hospital."}
        quality_records = quality_reported.get(hid, 0)
        measured = any((g or {}).get("measures") for g in ((card_quality or {}).get("groups") or {}).values())
        has_quality = bool(card_quality and (card_quality.get("stars") is not None or measured)) or quality_records > 0
        card = {
            "id": hid, "ccn": ccn, "name": current, "names": names,
            "short_name": (reviewed or {}).get("short"), "filed_as": filed_as,
            "type": kind, "type_label": kind_label, "status": state,
            "closed": (reviewed or {}).get("closed"),
            "terminated_on": (st or {}).get("terminated_on"), "termination_reason": (st or {}).get("termination_reason"),
            "parent": f"facility:{parent}" if parent and parent in hospitals else None,
            "parent_name": None,
            "successor": f"facility:{successor}" if successor and successor in hospitals else None,
            "city": city, "beds": (st or {}).get("beds"), "bed_counts": beds, "counties": counties,
            "covers": covers, "reports_under": f"facility:{parent}" if parent and parent in hospitals else None,
            "county_fips": h["county_fips"], "county": county, "state": provider["state"] or COUNTIES[h["county_fips"]][1],
            "sites": site_rows,
            "identifiers": {"ein": h["eins"], "npi_count": len(h["npis"]), "id_340b": [], "va_station": stations},
            "price_files": file_rows,
            "drug_prices": drug_prices,
            "program_340b": None,
            "quality": card_quality,
            "records": {"by_track": by_track, **({"subjects": subject_of_track} if subject_of_track else {})},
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
        name_sort = sort_name(current)
        list_rows[ccn] = {"id": hid, "ccn": ccn, "name": current, "county_fips": h["county_fips"], "county": county,
                          "counties": counties, "elsewhere": elsewhere, "city": city, "type": kind, "status": state, "sites": len(site_rows),
                          "parent": card["parent"], "parent_name": None, "stars": (card_quality or {}).get("stars"),
                          "data": {"prices": bool(own_files), "drug_prices": bool(drug_prices), "finances": bool(h["reporter"]),
                                   "quality": has_quality, "program_340b": False},
                          "price_files": len(own_files), "has_340b": None}
        items.append(("list", "hospitals", "rows", f"{h['county_fips']}:{name_sort}:{ccn}", list_rows[ccn]))
        for track, count in by_track.items():
            items.append(("hospital", hid, "records", track,
                          {"track": track, "count": count, "href": url("/records", subject_id=subject_of_track.get(track, hid), track=track)}))
        by_county[h["county_fips"]].append((name_sort, hid, current, kind, state, None))
        for s in site_rows:  # a campus in another county is listed there under its own name
            if s["county_fips"] in counties[1:] and roster.get(s["site_id"], {}).get("status") in ("open", "listed"):
                campus = roster[s["site_id"]].get("name") or s["name"]
                by_county[s["county_fips"]].append((sort_name(campus), hid, campus, kind, state, current))

        for value in (ccn, hid, f"provider:{ccn}", *stations):
            alias(value, "hospital", hid)
        if h["reporter"]:
            alias(f"reporter:cms-cost-report:{ccn}", "hospital", hid)
        for index, site in enumerate(site_ids):
            # A site that two cards share answers with the card it belongs to first (a campus CCN over its parent).
            site_claims[site].append((index != 0, state not in ("open", "listed", "unit", "program"), len(site_ids), ccn))
        for ein in h["eins"]:
            for value in (ein, f"{ein[:2]}-{ein[2:]}", f"reporter:irs-990:{ein}"):
                alias(value, "hospital", hid)
        for fid in own_files:
            for value in (fid, f"price-file:{fid}", files[fid]["subject_id"]):
                alias(value, "hospital", hid)

        cities = distinct([roster.get(s, {}).get("city", "").title() for s in site_ids])
        # Closed hospitals, units and programs still answer a search, below open hospitals.
        weight = WEIGHTS["hospital"] if state in ("open", "listed") else 0.4
        search.append({"name": current, "terms": " ".join(distinct([*names[1:], ccn, *cities, county])),
                       "kind": "hospital", "id": hid, "county_fips": h["county_fips"], "weight": weight})
        # Each campus answers under its own name, pointing at the hospital that reports for it.
        campuses = [*site_rows, *({"site_id": s, "name": roster[s]["name"], "county_fips": roster[s]["county_fips"]}
                                  for s, owner in CAMPUS_OF.items() if owner == ccn and s in roster)]
        for s in campuses:
            for other in SITE_ALSO_KNOWN.get(s["site_id"], []):
                search.append({"name": other, "terms": " ".join(distinct([current, ccn, county, "campus"])),
                               "kind": "hospital", "id": hid, "county_fips": s["county_fips"] or h["county_fips"],
                               "weight": 0.9 if state in ("open", "listed") else 0.4})
            site = roster.get(s["site_id"], {})
            campus = site.get("name") or s["name"]
            if sort_name(campus) == name_sort or site.get("status") not in ("open", "listed") \
                    or site.get("site_kind") not in ("hospital", "campus"):
                continue
            search.append({"name": campus, "terms": " ".join(distinct([current, ccn, site.get("city", "").title(), county,
                                                                        "campus"])),
                           "kind": "hospital", "id": hid, "county_fips": s["county_fips"] or h["county_fips"],
                           "weight": 0.9 if state in ("open", "listed") else 0.4})

    cards = {body["ccn"]: body for kind, _id, body in entities if kind == "hospital"}
    for ccn, row in list_rows.items():
        parent = cards.get((row["parent"] or "").removeprefix("facility:"))
        if parent:
            # A campus's prices, finances and quality are reported under its parent.
            row["parent_name"] = parent["name"]
            cards[ccn]["parent_name"] = parent["name"]
            row["data"] = {k: v or list_rows[parent["ccn"]]["data"][k] for k, v in row["data"].items()}
    for site, claims in site_claims.items():
        winner = sorted(claims)[0][3]
        for value in (site, "site:" + site):
            alias(value, "hospital", f"facility:{winner}")
    for site, ccn in CAMPUS_OF.items():
        if ccn in cards:
            alias(site, "hospital", f"facility:{ccn}")

    # Open licensed hospitals with no Medicare number: one card each, keyed by the roster site id.
    licences = bed_review.inputs(root)[1]
    for site_id, kind in sorted(NO_MEDICARE_NUMBER.items()):
        row = roster[site_id]
        if row.get("status") != "open":
            continue
        hid = f"site:{site_id}"
        name = site_title(row["name"])
        fips = row["county_fips"]
        county = COUNTIES[fips][0]
        city = (row.get("city") or "").title() or None
        lic = licences.get(site_id)
        site_files = [fid for fid, f in sorted(files.items())
                      if site_id in sites_of_file.get(f["subject_id"], ()) and not (crosswalk.get(fid) or {}).get("ccn")]
        file_rows = [{"id": fid, "name": name, "publisher_name": files[fid]["name"], "updated": files[fid]["updated"],
                      "basis": "roster_identity", "href": url("/hospital-prices", file=fid), "drug_prices_href": None}
                     for fid in site_files]
        licensed = None if not lic or lic["licensed"] is None else {
            "count": lic["licensed"], "staffed": lic["staffed"], "source": "Pennsylvania hospital questionnaire 2025", "sites": 1,
            "meaning": "Beds the state licenses, and beds staffed."}
        site_card = {
            "id": hid, "ccn": None, "name": name, "names": distinct([name, row["name"]]), "short_name": None, "filed_as": [],
            "type": kind, "type_label": row["facility_type"], "status": "open", "closed": None, "terminated_on": None,
            "termination_reason": None, "parent": None, "parent_name": None, "successor": None, "city": city, "beds": None,
            "bed_counts": {"certified": None, "licensed": licensed, "cost_report": None, "gap": None} if licensed else None,
            "counties": [fips], "covers": None, "reports_under": None, "county_fips": fips, "county": county, "state": row["state"],
            "sites": [{"site_id": site_id, "name": name, "county_fips": fips}],
            "address": " ".join(x for x in [(row.get("address") or "").title(), city, row["state"], row.get("zip")] if x),
            "no_medicare_number": "No Medicare number. " + {
                "nj:state-ann-klein": "A state-run psychiatric hospital, listed by the New Jersey Department of Health; it files no Medicare hospital enrollment here.",
            }.get(site_id, "The state licence lists it as an open hospital; no CMS hospital enrollment is on record for it."),
            "identifiers": {"ein": [], "npi_count": 0, "id_340b": [], "va_station": [], "state_facility_id": row.get("state_facility_id")},
            "price_files": file_rows, "drug_prices": None, "program_340b": None, "quality": None, "records": {"by_track": {}},
            "links": {"records": url("/records", subject_id=hid), "finances": None, "history": [url("/history", site=site_id)],
                      "coverage": [url("/hospital-coverage", site=site_id)], "institutions": None, "drug_prices": [],
                      "hospital_prices": [url("/hospital-prices", file=fid) for fid in site_files], "program_340b": None,
                      "contract_pharmacies": None},
        }
        entities.append(("hospital", hid, site_card))
        items.append(("list", "hospitals", "rows", f"{fips}:{sort_name(name)}:{site_id.replace(':', '-')}",
                      {"id": hid, "ccn": None, "name": name, "county_fips": fips, "county": county, "counties": [fips], "elsewhere": [],
                       "city": city, "type": kind, "status": "open", "sites": 1, "parent": None, "parent_name": None, "stars": None,
                       "data": {"prices": bool(site_files), "drug_prices": False, "finances": False, "quality": False, "program_340b": False},
                       "price_files": len(site_files), "has_340b": None}))
        for value in (site_id, hid, row.get("state_facility_id")):
            alias(value, "hospital", hid)
        search.append({"name": name, "terms": " ".join(distinct([row["name"], city or "", county, "no Medicare number"])),
                       "kind": "hospital", "id": hid, "county_fips": fips, "weight": WEIGHTS["hospital"]})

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
        # The display name is the hospital's reviewed name when this is its one file; a system that posts one file per
        # campus keeps the campus name. The publisher's own spelling stays as filed_as.
        owner = cards.get(ccn or "")
        campus = f["locations"][0]["location"] if len(f["locations"]) == 1 else None
        display = owner["name"] if owner and len(files_of.get(ccn, [])) == 1 else (campus or (owner or {}).get("name") or f["name"])
        card = {
            "id": fid, "slug": f["slug"], "name": f["name"], "display_name": display,
            "filed_as": f["name"] if sort_name(f["name"]) != sort_name(display) else None,
            "hospital_closed": (owner or {}).get("closed"), "publisher": f["publisher"], "updated": f["updated"],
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
            # Open hospitals, campuses and programs, including campuses of hospitals filed in another county.
            "hospitals": [{"id": hid, "name": hname, "type": kind, "status": state, **({"campus_of": campus} if campus else {})}
                          for _, hid, hname, kind, state, campus in listed if state != "closed"],
            "former_hospitals": [{"id": hid, "name": hname, "type": kind, "status": state}
                                 for _, hid, hname, kind, state, campus in listed if state == "closed" and not campus],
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
