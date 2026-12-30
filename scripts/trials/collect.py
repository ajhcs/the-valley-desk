"""Project public ClinicalTrials.gov records with a supported nine-county site."""
import argparse
from collections import Counter, defaultdict
import csv
from datetime import date, datetime
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "publications"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from institutions import load_reference
import trial_detail
import trial_sites
from trial_sites import SiteNames, clean_city, normal as site_normal
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ops"))
from study_records import preserve_study_masks
sys.path.pop(0)

API = "https://clinicaltrials.gov/api/v2"
CENSUS = "https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt"
STATES = {"Pennsylvania": "PA", "New Jersey": "NJ"}
COUNTIES = {
    "42017": "Bucks", "42029": "Chester", "42045": "Delaware", "42091": "Montgomery",
    "42101": "Philadelphia", "34005": "Burlington", "34007": "Camden",
    "34015": "Gloucester", "34021": "Mercer",
}
COUNTY_FIPS = {name_: fips for fips, name_ in COUNTIES.items()}
# Exact registry facility labels matched to the Philadelphia institution sites.
PHILADELPHIA_FACILITY_LABELS = {
    "upenn": "The Trustees of the University of Pennsylvania",
    "penn-medicine": "University of Pennsylvania/Abramson Cancer Center",
}
# Campus addresses resolve these exact registry labels in split-county ZCTAs.
LOCAL_FACILITIES = {
    ("lankenau institute for medical research limr", "wynnewood", "PA", "19096"): ("Montgomery", "limr"),
    ("alliance cancer specialists pc wynnewood", "wynnewood", "PA", "19096"): ("Montgomery", None),
    ("christiana care health system concord health center", "chadds ford", "PA", "19317"): ("Delaware", None),
    ("st luke s university health network upper bucks", "quakertown", "PA", "18951"): ("Bucks", None),
}
# The first fourteen are the original request; the rest add sponsor, enrollment, who may join, what is tested,
# dates, design and the registry's standard condition headings. No contact or investigator field is requested.
FIELDS = ",".join((
    "NCTId", "BriefTitle", "StudyType", "Phase", "Condition", "OverallStatus",
    "StudyFirstPostDate", "LastUpdatePostDate", "LocationFacility", "LocationCity",
    "LocationState", "LocationZip", "LocationCountry", "LocationStatus",
    "ConditionMeshTerm", "ConditionAncestorTerm", "WhyStopped", "StartDate", "PrimaryCompletionDate", "CompletionDate",
    "LeadSponsorName", "LeadSponsorClass", "CollaboratorName", "CollaboratorClass", "EnrollmentCount", "EnrollmentType",
    "MinimumAge", "MaximumAge", "Sex", "HealthyVolunteers", "StdAge", "EligibilityCriteria", "InterventionType",
    "InterventionName", "PrimaryOutcomeMeasure", "PrimaryOutcomeTimeFrame", "DesignAllocation", "DesignInterventionModel",
    "DesignPrimaryPurpose", "DesignMasking", "DesignObservationalModel", "DesignTimePerspective", "HasResults",
))
ID = re.compile(r"NCT[0-9]{8}")
ZIP = re.compile(r"([0-9]{5})(?:-[0-9]{4})?")
CONTACT = re.compile(r"\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b", re.I)


def text(value):
    return " ".join(value.split()) if isinstance(value, str) else ""


def name(value):
    return " ".join(re.findall(r"[^\W_]+", text(value).casefold()))


def public_text(value, limit=512):
    value = text(value).replace("\u00b4", "'")  # an acute accent typed for an apostrophe: "Children´s Hospital"
    return value if len(value) <= limit and not CONTACT.search(value) else ""


def fetch(url, private, *, reuse=False):
    digest = hashlib.sha256(url.encode()).hexdigest()
    target = private / (digest + ".body")
    if reuse and target.exists():
        return target.read_bytes()
    request = Request(url, headers={"User-Agent": "The Valley Desk regional studies index"})
    for delay in (1, 2, 0):
        try:
            with urlopen(request, timeout=45) as response:
                body = response.read(64 * 1024 * 1024 + 1)
                if len(body) > 64 * 1024 * 1024:
                    raise ValueError("Source response exceeds the byte limit")
                target.write_bytes(body)
                target.with_suffix(".json").write_text(json.dumps({
                    "url": url, "received": datetime.now().astimezone().isoformat(),
                    "sha256": hashlib.sha256(body).hexdigest(),
                }) + "\n")
                return body
        except HTTPError as err:
            if err.code not in (429, 500, 502, 503, 504) or not delay:
                raise
        except (URLError, TimeoutError):
            if not delay:
                raise
        time.sleep(delay)


def county_sets(body):
    census = csv.DictReader(io.StringIO(body.decode("utf-8-sig")), delimiter="|")
    result = defaultdict(set)
    for row in census:
        if row["GEOID_ZCTA5_20"] and int(row["AREALAND_PART"] or "0") > 0:
            result[row["GEOID_ZCTA5_20"]].add(row["GEOID_COUNTY_20"])
    return result


def facility_refs(institutions):
    matches = defaultdict(set)
    for ref in institutions:
        alias = PHILADELPHIA_FACILITY_LABELS.get(ref["id"])
        for site in ref["sites"]:
            labels = [ref["name"], *ref["aliases"], site["name"]]
            location = (name(site["place"]), site["state"], site["county"])
            if alias and location == ("philadelphia", "PA", "Philadelphia"):
                labels.append(alias)
            for label in labels:
                matches[(name(label), *location)].add(ref["id"])
                # The same label in any city of the county: what the site name alone says about the county.
                matches[(name(label), "*", site["state"], site["county"])].add(ref["id"])
    return matches


class Places:
    """What the registry's own site rows say about cities: which county a city is in, how it is usually spelled, and
    which city a ZIP code usually carries. Built from every Pennsylvania and New Jersey location in the census.
    Only rows whose ZIP code lies in one county count."""

    def __init__(self):
        self.counties = defaultdict(Counter)
        self.spellings = defaultdict(Counter)
        self.zip_cities = defaultdict(Counter)
        self.known = {}

    def add(self, state, city, zip_code, candidates):
        city = re.sub(r",?\s*(PA|NJ|Pennsylvania|New Jersey)?\s*\d{5}(-\d{4})?$", "", text(city)).strip(" ,")
        key = site_normal(city)
        if not key:
            return
        self.spellings[key][city] += 1
        if len(candidates) == 1:
            self.counties[(state, key)][next(iter(candidates))] += 1
            if zip_code:
                self.zip_cities[zip_code][key] += 1

    def freeze(self):
        self.known = {key: (sum(c.values()), c.most_common(1)[0][0]) for key, c in self.spellings.items()}
        return self

    def clean(self, city):
        return clean_city(city, self.known)

    def county_of(self, state, city):
        """The county FIPS a city is in, when at least five single-county rows say so and 90 percent agree."""
        counter = self.counties.get((state, site_normal(city)))
        if not counter:
            return None
        fips, top = counter.most_common(1)[0]
        return fips if sum(counter.values()) >= 5 and top >= 0.9 * sum(counter.values()) else None

    def supported(self, state, city, fips):
        """Whether at least three single-county rows put this city in this county."""
        return self.counties.get((state, site_normal(city)), {}).get(fips, 0) >= 3

    def zip_place(self, zip_code):
        counter = self.zip_cities.get(zip_code)
        if not counter:
            return None
        key, top = counter.most_common(1)[0]
        return self.known[key][1] if sum(counter.values()) >= 3 and top >= 0.6 * sum(counter.values()) else None


def county_for(facility, city, state, zip_code, zips, facilities, places=None):
    """County of a site. With places, a city that is a known place in another county than the ZIP code's is a
    conflict: the registry has the wrong city or the wrong ZIP code, and only the site name may decide."""
    facility, city = name(facility), name(city)
    state_fips = {"PA": "42", "NJ": "34"}[state]
    candidates = zips.get(zip_code, ())
    if candidates and not any(fips.startswith(state_fips) for fips in candidates):
        return None
    if places is not None and candidates == {"42101"} and state == "PA" and not places.supported(state, city, "42101"):
        # A Philadelphia ZIP code with a city text that is no Philadelphia neighbourhood in the registry's own rows
        # ("Philipsburg", "Pittsburgh"): the site name has to decide.
        return "Philadelphia" if (facility, "*", state, "Philadelphia") in facilities else None
    if places is not None and candidates:
        home = places.county_of(state, city)
        if home and home not in candidates:
            by_name = {county for county in COUNTIES.values() if (facility, "*", state, county) in facilities}
            plausible = {COUNTIES.get(fips) for fips in candidates}
            by_city = {COUNTIES.get(home)}
            fits = [by_name & plausible, by_name & by_city]
            if len(by_name) >= 1 and bool(fits[0]) != bool(fits[1]):
                return next(iter(fits[0] or fits[1]))
            return None
    known = {
        county for county in COUNTIES.values()
        if (facility, city, state, county) in facilities
    }
    if campus := LOCAL_FACILITIES.get((facility, city, state, zip_code)):
        known.add(campus[0])
    if state == "PA" and city == "philadelphia":
        known.add("Philadelphia")
    if candidates:
        plausible = {COUNTIES.get(fips) for fips in candidates}
        if known and not known.intersection(plausible):
            return None
        known.intersection_update(plausible)
        if len(candidates) == 1 and not known:
            return next(iter(plausible))
    return next(iter(known)) if len(known) == 1 else None


def build(study, zips, facilities, run_date, existing, *, matcher=None, places=None, as_of=None, conflicts=None):
    """-> (row, extended). row has the original shape; extended adds everything else about the study and its sites.
    Without a matcher and places the row is exactly what the first collector produced."""
    protocol = study["protocolSection"]
    identifiers = protocol["identificationModule"]
    nct = identifiers["nctId"]
    title = public_text(identifiers.get("briefTitle"))
    study_type = protocol.get("designModule", {}).get("studyType")
    status = protocol.get("statusModule", {})
    overall = status.get("overallStatus")
    if not ID.fullmatch(nct) or not title or study_type not in {"INTERVENTIONAL", "OBSERVATIONAL", "EXPANDED_ACCESS"} or not overall:
        return None, None
    sponsor_name = protocol.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name", "")
    sites = {}
    extra = {}
    institutions = set()
    for location in protocol.get("contactsLocationsModule", {}).get("locations", []):
        state = STATES.get(location.get("state"))
        raw_city = public_text(location.get("city"), 100)
        facility = public_text(location.get("facility"), 250)
        postal = ZIP.fullmatch(text(location.get("zip")))
        if location.get("country") != "United States" or not (state and raw_city and facility):
            continue
        zip_code = postal.group(1) if postal else ""
        city = places.clean(raw_city)[0] if places else raw_city
        county = county_for(facility, city, state, zip_code, zips, facilities, places)
        if not county:
            if conflicts is not None and places and zips.get(zip_code) and (home := places.county_of(state, city)) \
                    and home not in zips[zip_code] and (home in COUNTIES or any(f in COUNTIES for f in zips[zip_code])):
                # One of the two counties is in the region: the site name has to decide, and it could not.
                conflicts.append({"id": nct, "text": facility, "why": "city and ZIP code disagree; county undecided",
                                  "city": raw_city, "zip": zip_code, "city_county": COUNTIES.get(home, home),
                                  "zip_counties": sorted(COUNTIES.get(f, f) for f in zips[zip_code])})
            continue
        flags = []
        if city != raw_city:
            flags.append("city respelled")
        if places and (home := places.county_of(state, city)) and zips.get(zip_code) and home not in zips[zip_code]:
            flags.append("city conflicts with ZIP code")
            if COUNTY_FIPS[county] in zips[zip_code]:
                # The ZIP code and the site name agree; the city text is the registry's error.
                if (place := places.zip_place(zip_code)):
                    city = place
                    flags.append("city replaced by the ZIP code's usual city")
            else:
                flags.append("ZIP code differs from the city's county")
        if places and county == "Philadelphia" and state == "PA" and not places.supported(state, city, "42101"):
            flags.append("city replaced by the ZIP code's usual city")
            city = places.zip_place(zip_code) or "Philadelphia"
        site_status = public_text(location.get("status"), 30) or None
        key = (facility, city, state, zip_code)
        if key in sites and sites[key]["status"] is not None:
            continue
        sites[key] = {"facility": facility, "city": city, "state": state, "zip": zip_code,
                      "county": county, "status": site_status}
        extra[key] = {"city_published": raw_city} if city != raw_city else {}
        extra[key]["flags"] = flags
        institutions.update(facilities.get((name(facility), name(city), state, county), ()))
        campus = LOCAL_FACILITIES.get((name(facility), name(city), state, zip_code))
        if campus and campus[0] == county and campus[1]:
            institutions.add(campus[1])
    if not sites:
        return None, None
    source = "https://clinicaltrials.gov/study/" + nct
    conditions = {public_text(term, 150) for term in protocol.get("conditionsModule", {}).get("conditions", [])}
    row = {
        "id": nct, "title": title, "type": study_type, "status": overall,
        "phases": protocol.get("designModule", {}).get("phases", []),
        "first_posted": status.get("studyFirstPostDateStruct", {}).get("date"),
        "last_updated": status.get("lastUpdatePostDateStruct", {}).get("date"),
        "conditions": sorted(conditions - {""}), "sites": [sites[key] for key in sorted(sites)],
        "institutions": sorted(institutions), "counties": sorted({s["county"] for s in sites.values()}),
        "source": source, "url": source, "label": "Verified",
        "connection": "ClinicalTrials.gov lists a study site in the Delaware Valley.",
        "added": existing.get(nct, run_date), "checked": run_date,
    }
    if matcher is None:
        return row, None
    return row, extend(row, study, sites, extra, matcher, as_of)



def extend(row, study, sites, extra, matcher, as_of):
    protocol = study["protocolSection"]
    sponsor_name = protocol.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name", "")
    ext = dict(row)
    ext.update(trial_detail.detail(protocol, study.get("derivedSection", {}), study.get("hasResults"), as_of))
    locations = protocol.get("contactsLocationsModule", {}).get("locations", [])
    ext["sites_total"] = len(locations)
    ext["countries_total"] = len({l["country"] for l in locations if l.get("country")})
    pairs, named, credit, directory = set(), [], [], set()
    site_rows = []
    for key in sorted(sites):
        site = dict(sites[key])
        kind = matcher.kind(site["facility"], sponsor_name)
        match = matcher.match(site["facility"]) if kind == "named" else {"entities": [], "method": "none", "evidence": ""}
        chain, trial = matcher.credit(match["entities"])
        flags = extra[key]["flags"]
        site.update(extra[key])
        site["kind"] = kind
        site["display_name"] = {"person": "Site not named", "placeholder": "Site name not published"}.get(kind, site["facility"])
        if kind == "placeholder":
            flags = flags + ["placeholder name"]
        if kind == "person":
            flags = flags + ["name is a person"]
        if kind == "office":
            flags = flags + ["coordinating office"]
        site["flags"] = flags
        site["institution_ids"] = chain
        site["match"] = {"method": match["method"], "evidence": match["evidence"]} if match["entities"] else None
        for i in chain:
            pairs.add(f"{site['county']}:{i}")
        for i in trial:
            credit.append(i) if i not in credit else None
        named += [i for i in match["entities"] if i not in named]
        directory.update(matcher.directory_ids(chain))
        site_rows.append(site)
    ext["sites"] = site_rows
    ext["institutions"] = sorted(set(row["institutions"]) | directory)
    row["institutions"] = ext["institutions"]
    ext["institutions_named"] = named
    ext["institutions_credit_trials"] = credit
    ext["institution_counties"] = sorted(pairs)
    ext["placeholder_sites"] = sum(s["kind"] == "placeholder" for s in site_rows)
    ext["stale_recruiting"] = trial_detail.stale_recruiting(row["status"], row["last_updated"], as_of)
    lead = matcher.match(sponsor_name) if sponsor_name else {"entities": [], "method": "none", "evidence": ""}
    ext["lead_regional"] = ({"institution_ids": lead["entities"], "method": lead["method"], "evidence": lead["evidence"]}
                            if lead["entities"] and lead["method"] in ("exact", "phrase") else None)
    top, basis = trial_detail.topic(ext)
    ext["topic"], ext["topic_basis"] = top, basis
    ext["topic_assigned_by"] = "rule " + trial_detail.TOPIC_RULE if top else None
    ext["regional_sites"] = len(site_rows)
    return ext


def project(study, zips, facilities, run_date, existing, **options):
    return build(study, zips, facilities, run_date, existing, **options)[0]


def studies(state, private, *, replay=False):
    params = {"query.locn": "AREA[LocationState]" + state, "fields": FIELDS,
              "countTotal": "true", "pageSize": 1000}
    seen = set()
    tokens = set()
    expected = None
    while True:
        page = json.loads(fetch(API + "/studies?" + urlencode(params), private, reuse=replay))
        total = page.get("totalCount", expected)
        if total is None or (expected is not None and total != expected):
            raise RuntimeError(f"Registry total changed while paging {state}")
        expected = total
        for study in page["studies"]:
            nct = study["protocolSection"]["identificationModule"]["nctId"]
            if nct in seen:
                raise RuntimeError(f"Duplicate registry ID while paging {state}")
            seen.add(nct)
            yield nct, study
        token = page.get("nextPageToken")
        if not token:
            break
        if token in tokens:
            raise RuntimeError(f"Repeated registry cursor for {state}")
        tokens.add(token)
        params["pageToken"] = token
    if len(seen) != expected or not seen:
        raise RuntimeError(f"Incomplete registry inventory for {state}: {len(seen)} of {expected}")


def site_review(extended, matcher):
    """Site texts a person should look at: an institution-like phrase with other organisation words left over (never
    matched), and a hospital-like text no phrase explains."""
    seen = {}
    for row in extended:
        for site in row["sites"]:
            text_ = site["facility"]
            if site["kind"] != "named" or site["match"] or text_ in seen:
                continue
            result = matcher.match(text_)
            if result["method"] == "doubtful":
                seen[text_] = {"text": text_, "why": "names an institution but also something else", "candidates": result["candidates"],
                               "leftover": result["leftover"]}
            elif matcher.person_candidate(text_):
                seen[text_] = {"text": text_, "why": "shaped like a person's name"}
            elif trial_sites.HOSPITAL_LIKE.search(text_) and (near := matcher.nearest(text_)):
                seen[text_] = {"text": text_, "why": "hospital-like text, no institution matched", "nearest": near}
            seen.setdefault(text_, None)
    counts = Counter(s["facility"] for r in extended for s in r["sites"])
    return [dict(v, rows=counts[k]) for k, v in sorted(seen.items(), key=lambda kv: (-counts[kv[0]], kv[0])) if v]


def confirmed_outside(study, identifier, zips):
    protocol = study["protocolSection"]
    if protocol["identificationModule"]["nctId"] != identifier:
        raise ValueError("ClinicalTrials.gov returned the wrong study")
    locations = protocol.get("contactsLocationsModule", {}).get("locations")
    if not isinstance(locations, list):
        return False
    for site in locations:
        if not site.get("country"):
            return False
        if site["country"] != "United States":
            continue
        state = site.get("state")
        if not state:
            return False
        if state in STATES:
            postal = ZIP.fullmatch(text(site.get("zip")))
            county_set = zips.get(postal[1], set()) if postal else set()
            state_fips = "42" if state == "Pennsylvania" else "34"
            if (name(site.get("city")) == "philadelphia" or not county_set
                    or any(not code.startswith(state_fips) or code in COUNTIES for code in county_set)):
                return False
    return True


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("private", type=Path)
    cli.add_argument("--previous", type=Path)
    cli.add_argument("--date", type=date.fromisoformat, default=datetime.now(ZoneInfo("America/New_York")).date())
    cli.add_argument("--replay", action="store_true")
    cli.add_argument("--verify-missing", action="store_true")
    args = cli.parse_args()
    private = args.private.resolve(strict=True)
    if not private.is_dir() or private.stat().st_mode & 0o077:
        cli.error("Use a dedicated mode-0700 run directory.")
    metadata = private / "metadata"
    metadata.mkdir(mode=0o700, exist_ok=True)
    census = county_sets(fetch(CENSUS, metadata, reuse=True))
    refs = facility_refs(load_reference())
    existing = {}
    previous = {}
    if args.previous:
        with args.previous.open(encoding="utf-8") as stream:
            for line in stream:
                row = json.loads(line)
                existing[row["id"]] = row["added"]
                previous[row["id"]] = row
    version_url = API + "/version"
    before = json.loads(fetch(version_url, metadata, reuse=args.replay))
    inventory = {}
    for state in STATES:
        for nct, study in studies(state, metadata, replay=args.replay):
            if nct in inventory and inventory[nct] != study:
                raise RuntimeError(f"Registry projections conflict for {nct}")
            inventory[nct] = study
    places = Places()
    for study in inventory.values():
        for location in study["protocolSection"].get("contactsLocationsModule", {}).get("locations", []):
            state = STATES.get(location.get("state"))
            postal = ZIP.fullmatch(text(location.get("zip")))
            if location.get("country") == "United States" and state and postal and location.get("city"):
                places.add(state, location["city"], postal[1], census.get(postal[1], ()))
    places.freeze()
    matcher = SiteNames()
    as_of = date.fromisoformat(before["dataTimestamp"][:10]) if before.get("dataTimestamp") else args.date
    data, extended, conflicts = [], [], []
    for nct, study in sorted(inventory.items()):
        row, more = build(study, census, refs, args.date.isoformat(), existing, matcher=matcher, places=places, as_of=as_of,
                          conflicts=conflicts)
        if row:
            # Flat exports and manual reimports read these files directly.
            prior = previous.get(row["id"])
            data.append(preserve_study_masks(row, prior))
            extended.append(preserve_study_masks(more, prior))
    eligibility = [{"id": more["id"], "eligibility": trial_detail.eligibility_text(inventory[more["id"]]["protocolSection"])}
                   for more in extended]
    review = site_review(extended, matcher) + conflicts
    missing = existing.keys() - {r["id"] for r in data}
    outside = []
    if args.verify_missing:
        for identifier in sorted(missing):
            if not ID.fullmatch(identifier):
                raise ValueError("Invalid listing identity in prior clinical snapshot")
            try:
                exact = json.loads(fetch(API + "/studies/" + identifier + "?fields=" + FIELDS, metadata,
                                         reuse=args.replay))
            except HTTPError as error:
                if error.code == 404:
                    continue
                raise
            if confirmed_outside(exact, identifier, census):
                outside.append(identifier)
    after = json.loads(fetch(version_url, metadata, reuse=args.replay))
    if before != after:
        raise RuntimeError("ClinicalTrials.gov refreshed during the census. Retry with a new run directory.")
    if not data:
        raise RuntimeError("No regional studies passed the geographic gate")
    output = private / "clinical-studies.jsonl"
    for path, rows in ((output, data), (private / "clinical-studies-extended.jsonl", extended),
                       (private / "clinical-studies-eligibility.jsonl", eligibility),
                       (private / "clinical-site-review.jsonl", review)):
        with path.open("w", encoding="utf-8") as stream:
            for row in rows:
                stream.write(json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    print(json.dumps({"version": before, "candidates": len(inventory), "published_projection": len(data),
                      "types": Counter(r["type"] for r in data),
                      "counties": Counter(c for r in data for c in r["counties"]),
                      "previous_missing": len(missing), "confirmed_outside": outside,
                      "sha256": hashlib.sha256(output.read_bytes()).hexdigest()}, sort_keys=True))


if __name__ == "__main__":
    main()
