"""The two shapes of a clinical study row and how one row splits into what is stored.

The first collector wrote the original shape. scripts/trials/collect.py now also writes an extended shape
(clinical-studies-extended.jsonl). An extended row is stored as
  - the listing record (research_listings.record): the original fields plus sponsor, enrollment, site and country
    totals, the topic, and a site's kind and display name when they differ from the default;
  - a details record (research_study_details.record): what only a study page shows;
  - the county and institution pairs behind each site (research_study_places).
Eligibility text, contacts, investigators, heading ancestors and match evidence are not loaded.
"""
import re
from functools import cache
from pathlib import Path
import sys

@cache
def legacy_names():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "trials"))
    try:
        from trial_sites import SiteNames
        return SiteNames()
    finally:
        sys.path.pop(0)


def legacy_site(site):
    """Reuse the collector on unclassified imports, preserving the original source label."""
    names = legacy_names()
    label = site["facility"]
    kind = names.kind(label)
    if kind == "named" and re.search(r"\bsite(?:s| \d+)?$", label, re.I):
        kind = "placeholder"
    classified = dict(site)
    if kind in ("person", "placeholder", "office"):
        classified["kind"] = kind
    return {**classified, "display_name": public_site_name(classified)}


# The collector's strong credential test requires a comma. Some registry entries
# omit it. Withhold ambiguous labels without changing the underlying match or credit.
# Match a trailing sequence of degrees and roles, not an embedded abbreviation
# in an institution name such as "MD Anderson Cancer Center".
CLINICAL_DEGREE = r"(?:m\.?d|d\.?o|ph\.?d|d\.?p\.?m|d\.?m\.?d|d\.?d\.?s|pa-c|n\.?p|r\.?n|o\.?d)\.?"
ADDITIONAL_CREDENTIAL = (
    r"(?:m\.?p\.?h|m\.?s(?:c)?|m\.?b\.?a|f\.?a\.?c\.?[a-z]{1,3}|p\.?i|principal investigator|"
    r"sub[- ]?investigator|investigator|fellow|director)\.?")
CREDENTIAL = re.compile(
    rf"(?:^|[\s,(]){CLINICAL_DEGREE}(?:[\s,;()/]+(?:{CLINICAL_DEGREE}|{ADDITIONAL_CREDENTIAL}))*[\s,;)]*$", re.I)
CONTACT = re.compile(
    r"[^\s@]+@[^\s@]+\.[a-z]{2,}\b|(?<!\d)(?:\+?1[ ./-]*)?\(?[2-9]\d{2}\)?[ ./-]*[2-9]\d{2}[ ./-]*\d{4}(?!\d)", re.I)


@cache
def reviewed_sites():
    matcher = legacy_names()
    from trial_sites import normal
    return normal, set(matcher.reviewed) | set(matcher.exact) | set().union(*matcher.classified.values())


# Check the prefix separately. A clinic name after a credential should
# not make a personal name at the start of the label look institutional.
PERSON_MARKER = re.compile(
    r"\b(?:md|do|phd|dpm|dmd|dds|pa[- ]?c|aprn|crnp|np|fnp(?:-c)?|rn|od|dnp|mph|"
    r"principal investigator|investigator|physician|nurse practitioner|study coordinator|"
    r"medical director|jr|sr|junior|senior)\b", re.I)


def personal_prefix(label, matcher):
    normal, reviewed = reviewed_sites()
    if normal(label) in reviewed:
        return False
    text = label.replace(".", "")
    for marker in PERSON_MARKER.finditer(text):
        tail = text[marker.end():]
        # Registry investigator codes and professional corporations are site labels.
        if marker[0].lower() == "investigator" and re.match(r"[\s:#-]*\d", tail):
            continue
        if re.search(r"\b(?:pc|llc|pllc|llp|inc|ltd)\s*$", tail, re.I) and not re.match(r"\s*[-–—]", tail):
            continue
        prefix = normal(text[:marker.start()])
        if prefix in reviewed or not matcher.person_candidate(prefix.title()):
            continue
        # An institution may be named after someone with a generational suffix.
        if marker[0].lower() in {"jr", "sr", "junior", "senior"}:
            if re.match(r"\s+(?:memorial|children['’]?s|pediatric|hospital|clinic|medical|center|institute|school)\b", tail, re.I):
                continue
        return True
    return False


def place_evidence(site, label):
    """Why a label shaped like a person's name is a place, a placeholder, or None when that is not proven."""
    matcher = legacy_names()
    return matcher.place_evidence(label, site.get("city") or "") if label and matcher.person_candidate(label) else None


def public_site_name(site):
    kind = site.get("kind")
    if kind == "person":
        return "Site not named"
    if kind == "placeholder":
        return "Site name not published"
    label = site.get("display_name") or site["facility"]
    # A stored override is authoritative for imports, flat exports and search.
    # Only a full label refresh can restore a previously masked place.
    if not label or CONTACT.search(label):
        return "Site not named"
    if label in MASKED_LABELS:
        return label
    matcher = legacy_names()
    # Test the owner before any exemption for an office or a place beginning with "The".
    owner = re.sub(r"^(?:the\s+)?offices?(?:\s+of\s+|\s*:\s*)", "", label, flags=re.I)
    if owner != label and (re.fullmatch(r"[A-Z][A-Za-z'-]+,\s*[A-Z][A-Za-z]?\.?", owner)
                           or matcher.person_candidate(owner) and not place_evidence(site, owner)):
        return "Site not named"
    if CREDENTIAL.search(label) or matcher.kind(label) == "person" or personal_prefix(label, matcher):
        return "Site not named"
    if kind == "office" and re.search(r"\boffice$", label, re.I):
        return label
    if matcher.person_candidate(label):
        normal, reviewed = reviewed_sites()
        if normal(label) not in reviewed:
            evidence = place_evidence(site, label)
            return {"placeholder": "Site name not published", None: "Site not named"}.get(evidence, label)
    return label


def extended_site(site):
    """Keep classified source facts. Only add a display override when required."""
    label = public_site_name(site)
    if site.get("kind") in ("person", "placeholder") and not site.get("display_name"):
        return site
    if label != site["facility"]:
        return {**site, "display_name": label}
    return {key: value for key, value in site.items() if key != "display_name"}


SITE_LABELS_VERSION = 1
MASKED_LABELS = ("Site not named", "Site name not published")


def preserve_study_masks(row, previous):
    """A registry refresh is not authorization to publish a withheld site."""
    if not previous:
        return row
    normal, _ = reviewed_sites()

    def identity(label):
        # Site order, case, punctuation and surname order can change. When two
        # sites in the same study collide, retain the more restrictive choice.
        return tuple(sorted(normal(label).split())) or (label.strip().casefold(),)

    masks = {}
    alternatives = {}
    for site in previous.get("sites", []):
        label = site.get("display_name")
        if site.get("kind") == "person":
            label = "Site not named"
        elif site.get("kind") == "placeholder":
            label = "Site name not published"
        elif previous.get("site_labels_version") != SITE_LABELS_VERSION and label not in MASKED_LABELS:
            label = "Site not named"
        if label in MASKED_LABELS:
            masks[identity(site["facility"])] = label
        elif label and label != site["facility"]:
            alternatives.setdefault(identity(site["facility"]), set()).add(label)
    if not masks and not alternatives:
        return row
    sites = []
    for site in row["sites"]:
        key = identity(site["facility"])
        mask = masks.get(key)
        if not mask and key in alternatives and alternatives[key] != {site.get("display_name")}:
            # An approved alternate does not clear the underlying registry text.
            mask = "Site not named"
        if mask and site.get("kind") not in ("person", "placeholder"):
            site = {**site, "display_name": mask}
        sites.append(site)
    return {**row, "sites": sites}


def listing_keywords(listing, headings=()):
    """Generate the same study search fields on import and on the one-time FTS refresh."""
    fields = [listing["id"], listing.get("topic"), *listing["institutions"], *listing["counties"],
              *listing["conditions"], *headings, *(public_site_name(site) for site in listing["sites"])]
    return " ".join(filter(None, fields))


ORIGINAL = set("id title type status phases first_posted last_updated conditions sites institutions counties source url "
               "label connection added checked".split())
SITE = set("facility city state zip county status".split())
# Extended fields that stay in the listing record.
LISTING = {"sponsor", "enrollment", "sites_total", "countries_total", "topic"}
# Extended fields stored in the details record.
DETAILS = set("age sex healthy_volunteers interventions design start primary_completion completion why_stopped has_results "
              "collaborators conditions_mesh primary_outcomes lead_regional stale_recruiting topic_assigned_by".split())
# Extended fields that are read and checked but not stored.
DROPPED = set("conditions_mesh_ancestors topic_basis institutions_named institutions_credit_trials institution_counties "
              "placeholder_sites regional_sites".split())
EXTENDED = ORIGINAL | LISTING | DETAILS | DROPPED
SITE_EXTRA = set("kind display_name flags institution_ids match city_published".split())
KINDS = ("named", "placeholder", "person", "office")
TOPICS = {"Research data", "Medical imaging", "Rehabilitation and accessibility", "Neuroscience", "Public health",
          "Clinical care", "Disease research", "Biomedical and life sciences", "Other science"}
RULE = re.compile(r"rule mesh-v[0-9]+")
DAY = re.compile(r"[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?")
SPONSOR_CLASSES = {"NIH", "FED", "OTHER_GOV", "INDUSTRY", "NETWORK", "INDIV", "OTHER", "AMBIG", "UNKNOWN"}


def bad(message, identity):
    raise ValueError(f"{message} for {identity}")


def is_str(value, limit=1000):
    return isinstance(value, str) and 0 < len(value) <= limit


def check_dates(r):
    for name in ("start", "primary_completion", "completion"):
        value = r[name]
        if value is not None and (set(value) != {"date", "type"} or not DAY.fullmatch(str(value["date"]))
                                  or value["type"] not in (None, "ACTUAL", "ESTIMATED")):
            bad("Invalid study " + name, r["id"])


def check_extended(r):
    """Strict checks of the added fields. Unknown keys were already refused."""
    identity = r["id"]
    sponsor = r["sponsor"]
    if not isinstance(sponsor, dict) or set(sponsor) != {"name", "class"} or not is_str(sponsor["name"], 300) \
            or sponsor["class"] not in SPONSOR_CLASSES:
        bad("Invalid study sponsor", identity)
    enrollment = r["enrollment"]
    if enrollment is not None and (set(enrollment) != {"count", "type"} or not isinstance(enrollment["count"], int)
                                   or isinstance(enrollment["count"], bool) or enrollment["count"] < 0
                                   or enrollment["type"] not in (None, "ACTUAL", "ESTIMATED")):
        bad("Invalid study enrollment", identity)
    for name in ("sites_total", "countries_total"):
        if not isinstance(r[name], int) or isinstance(r[name], bool) or r[name] < 0:
            bad("Invalid study " + name, identity)
    if r["topic"] is not None and r["topic"] not in TOPICS:
        bad("Unknown study topic", identity)
    if r["topic"] and not (isinstance(r["topic_assigned_by"], str) and RULE.fullmatch(r["topic_assigned_by"])):
        bad("A study topic must be marked as assigned by rule", identity)
    if not r["topic"] and r["topic_assigned_by"]:
        bad("A rule mark without a topic", identity)
    age = r["age"]
    if not isinstance(age, dict) or set(age) != {"min", "max", "min_years", "max_years", "groups"} \
            or any(age[k] is not None and not is_str(age[k], 40) for k in ("min", "max")) \
            or any(age[k] is not None and not isinstance(age[k], (int, float)) for k in ("min_years", "max_years")) \
            or not isinstance(age["groups"], list) or not all(g in ("CHILD", "ADULT", "OLDER_ADULT") for g in age["groups"]):
        bad("Invalid study age", identity)
    if r["sex"] not in (None, "ALL", "FEMALE", "MALE") or r["healthy_volunteers"] not in (None, True, False):
        bad("Invalid study sex or volunteers", identity)
    if not isinstance(r["interventions"], list) or any(
            not isinstance(i, dict) or set(i) != {"type", "name"} or not is_str(i["name"], 200) or not is_str(i["type"], 40)
            for i in r["interventions"]):
        bad("Invalid study interventions", identity)
    if not isinstance(r["primary_outcomes"], list) or any(
            not isinstance(o, dict) or set(o) != {"measure", "time_frame"} or not is_str(o["measure"], 400)
            for o in r["primary_outcomes"]):
        bad("Invalid study outcomes", identity)
    design = r["design"]
    if not isinstance(design, dict) or set(design) - {"allocation", "model", "purpose", "masking", "observational_model",
                                                      "time_perspective"} or not all(is_str(v, 60) for v in design.values()):
        bad("Invalid study design", identity)
    check_dates(r)
    if r["why_stopped"] is not None and not is_str(r["why_stopped"], 600):
        bad("Invalid study stop reason", identity)
    for name in ("has_results", "stale_recruiting"):
        if not isinstance(r[name], bool):
            bad("Invalid study " + name, identity)
    if not isinstance(r["collaborators"], list) or any(
            not isinstance(c, dict) or set(c) != {"name", "class"} or not is_str(c["name"], 300) for c in r["collaborators"]):
        bad("Invalid study collaborators", identity)
    for name in ("conditions_mesh", "conditions_mesh_ancestors"):
        if not isinstance(r[name], list) or not all(is_str(v, 200) for v in r[name]):
            bad("Invalid study " + name, identity)
    lead = r["lead_regional"]
    if lead is not None and (set(lead) != {"institution_ids", "method", "evidence"} or not isinstance(lead["institution_ids"], list)
                             or not all(is_str(v, 200) for v in lead["institution_ids"])):
        bad("Invalid study lead institution", identity)
    pairs = r["institution_counties"]
    if not isinstance(pairs, list) or not all(isinstance(p, str) and re.fullmatch(r"[A-Za-z ]+:[a-z0-9-]+", p) for p in pairs):
        bad("Invalid study institution counties", identity)
    for site in r["sites"]:
        if set(site) - SITE - SITE_EXTRA:
            bad("Unexpected study site fields", identity)
        if site.get("kind", "named") not in KINDS or not is_str(site.get("display_name", site["facility"]), 300):
            bad("Invalid study site kind or name", identity)


def check(r):
    """Validate a study row of either shape. Returns True for the extended shape."""
    identity = r.get("id") if isinstance(r, dict) else None
    if not isinstance(identity, str) or not re.fullmatch(r"NCT[0-9]{8}", identity) or not r.get("sites"):
        raise ValueError("Unexpected study fields or identity")
    extended = "sponsor" in r
    if set(r) != (EXTENDED if extended else ORIGINAL):
        raise ValueError("Unexpected study fields or identity")
    if r["source"] != "https://clinicaltrials.gov/study/" + identity or r["url"] != r["source"]:
        raise ValueError("Invalid registry evidence for " + identity)
    # A scheduled legacy reimport can carry forward an existing hold. It may
    # supply only a mask, never a new public name or a classification.
    allowed = SITE | (SITE_EXTRA if extended else {"display_name"})
    if any(not SITE <= set(site) or set(site) - allowed for site in r["sites"]):
        raise ValueError("Invalid registry evidence for " + identity)
    if extended:
        check_extended(r)
    elif any("display_name" in site and site["display_name"] not in MASKED_LABELS for site in r["sites"]):
        raise ValueError("Invalid legacy site mask for " + identity)
    return extended


def split(r):
    """Row -> (listing record, details record or None, [(county, institution)])."""
    extended = check(r)
    if not extended:
        return {**r, "site_labels_version": SITE_LABELS_VERSION, "sites": [legacy_site(site) for site in r["sites"]]}, None, []
    listing = {k: v for k, v in r.items() if k in ORIGINAL | LISTING}
    sites = []
    for site in r["sites"]:
        kept = {k: v for k, v in site.items() if k in SITE}
        if site.get("kind", "named") != "named":
            kept["kind"] = site["kind"]
        if site.get("display_name", site["facility"]) != site["facility"]:
            kept["display_name"] = site["display_name"]
        sites.append(extended_site(kept))
    listing["sites"] = sites
    listing["site_labels_version"] = SITE_LABELS_VERSION
    details = {k: r[k] for k in DETAILS}
    details["primary_outcomes"] = [o["measure"] for o in r["primary_outcomes"][:3]]
    details["id"] = r["id"]
    places = sorted({tuple(p.split(":", 1)) for p in r["institution_counties"]})
    return listing, details, places


def search_keys(r):
    """Standard condition headings join the typed conditions in the study's search text."""
    return list(r.get("conditions_mesh", [])) if "sponsor" in r else []
