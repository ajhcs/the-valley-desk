"""Registry detail for one study: sponsor, enrollment, who may join, what is tested, dates, design, standard headings.

Standard library only. Contacts, investigators and phone numbers are never read; text that carries an email address
or a phone number is cut at the match.
"""
from datetime import date
import re

CONTACT = re.compile(r"[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}|\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b|\+\d[\d\- ()]{8,}\d", re.I)
RECRUITING = {"RECRUITING", "NOT_YET_RECRUITING", "ENROLLING_BY_INVITATION"}
AGE_UNITS = {"year": 1.0, "month": 1 / 12, "week": 1 / 52.18, "day": 1 / 365.25, "hour": 1 / 8766, "minute": 1 / 525960}
DATE_FIELDS = (("start", "startDateStruct"), ("primary_completion", "primaryCompletionDateStruct"),
               ("completion", "completionDateStruct"))


def clean(value, limit):
    """Whitespace folded, contact details removed, cut to limit characters."""
    value = " ".join(value.split()) if isinstance(value, str) else ""
    value = CONTACT.sub("", value).strip()
    return value[:limit].rstrip()


def age_years(text):
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(year|month|week|day|hour|minute)s?", (text or "").strip(), re.I)
    return round(float(match[1]) * AGE_UNITS[match[2].lower()], 3) if match else None


def stale_recruiting(status, last_updated, as_of):
    """D164: a study the registry still lists as recruiting whose record was last updated over 12 months before as_of."""
    if status not in RECRUITING or not last_updated:
        return False
    parts = [int(p) for p in last_updated.split("-")]
    updated = date(parts[0], parts[1], parts[2] if len(parts) > 2 else 28)  # a month-only date counts as month end-ish
    cutoff = date(as_of.year - 1, as_of.month, min(as_of.day, 28))
    return updated < cutoff


def detail(protocol, derived, has_results, as_of):
    """The added fields for one study. protocol/derived are the registry's protocolSection/derivedSection."""
    status = protocol.get("statusModule", {})
    sponsor = protocol.get("sponsorCollaboratorsModule", {})
    design = protocol.get("designModule", {})
    eligibility = protocol.get("eligibilityModule", {})
    arms = protocol.get("armsInterventionsModule", {})
    outcomes = protocol.get("outcomesModule", {})
    browse = derived.get("conditionBrowseModule", {})
    info = design.get("designInfo", {})
    enrollment = design.get("enrollmentInfo", {})
    lead = sponsor.get("leadSponsor", {})
    out = {
        "sponsor": {"name": clean(lead.get("name"), 200), "class": lead.get("class")} if lead.get("name") else None,
        "collaborators": [{"name": clean(c.get("name"), 200), "class": c.get("class")}
                          for c in sponsor.get("collaborators", [])[:25] if c.get("name")],
        "enrollment": {"count": enrollment.get("count"), "type": enrollment.get("type")} if "count" in enrollment else None,
        "age": {"min": eligibility.get("minimumAge"), "max": eligibility.get("maximumAge"),
                "min_years": age_years(eligibility.get("minimumAge")), "max_years": age_years(eligibility.get("maximumAge")),
                "groups": eligibility.get("stdAges", [])},
        "sex": eligibility.get("sex"),
        "healthy_volunteers": eligibility.get("healthyVolunteers"),
        "interventions": [{"type": i.get("type"), "name": clean(i.get("name"), 160)}
                          for i in arms.get("interventions", [])[:25] if i.get("name")],
        "primary_outcomes": [{"measure": clean(o.get("measure"), 300), "time_frame": clean(o.get("timeFrame"), 120)}
                             for o in outcomes.get("primaryOutcomes", [])[:10] if o.get("measure")],
        "why_stopped": clean(status.get("whyStopped"), 400) or None,
        "design": {k: v for k, v in {
            "allocation": design.get("designInfo", {}).get("allocation"), "model": info.get("interventionModel"),
            "purpose": info.get("primaryPurpose"), "masking": info.get("maskingInfo", {}).get("masking"),
            "observational_model": info.get("observationalModel"), "time_perspective": info.get("timePerspective"),
        }.items() if v},
        "has_results": bool(has_results),
        "conditions_mesh": [m["term"] for m in browse.get("meshes", [])],
        "conditions_mesh_ancestors": [m["term"] for m in browse.get("ancestors", [])],
    }
    for name, key in DATE_FIELDS:
        struct = status.get(key)
        out[name] = {"date": struct["date"], "type": struct.get("type")} if struct else None
    return out


def eligibility_text(protocol):
    return _long(protocol.get("eligibilityModule", {}).get("eligibilityCriteria"))


def _long(value):
    """Eligibility criteria keep their line breaks (they are lists); only contact details are cut."""
    if not isinstance(value, str):
        return ""
    return CONTACT.sub("", value.replace("\r", "")).strip()[:20000]


# --- topic by rule (D083) ---------------------------------------------------------------------------------
# Rule mesh-v1. The first line that matches decides; nothing is guessed from the title. A study without a
# standard condition heading gets no topic. The topics are the site's nine (scripts/publications/weekly_topics.py).
IMAGING = re.compile(r"\b(imaging|mri|magnetic resonance|pet|positron|tomography|ct scan|cat scan|ultrasound|sonograph\w*|"
                     r"radiograph\w*|mammograph\w*|scanner|ultrasonic|densitometry|dexa|dxa|spect|echocardiograph\w*|angiograph\w*|x-?ray|fluoroscop\w*|scan)\b", re.I)
REHAB = re.compile(r"\b(rehabilitat\w*|physical therapy|physiotherapy|occupational therapy|exoskeleton|prosthe\w*|orthosis|orthotic|"
                   r"assistive|wheelchair|gait training|speech therapy|constraint-induced)\b", re.I)
REHAB_TERMS = {"Disabled Persons", "Mobility Limitation", "Amputees", "Activities of Daily Living", "Quadriplegia", "Paraplegia"}
NEURO_TERMS = {"Nervous System Diseases", "Mental Disorders", "Neurodevelopmental Disorders", "Cognition Disorders"}
PUBLIC_TERMS = {"Tobacco Use Disorder", "Smoking", "Pandemics", "Health Services Accessibility", "Social Determinants of Health",
                "Health Behavior", "Financial Stress", "Poverty", "Health Status Disparities", "Food Insecurity"}
PREVENTION_PUBLIC = re.compile(r"\b(vaccin\w*|immuni[sz]\w*|screening|education\w*|counsel\w*|outreach|behavio\w*|campaign|"
                               r"navigation|community|program)\b", re.I)
TOPIC_RULE = "mesh-v1"


def topic(detail_row):
    """-> (topic or None, basis text). detail_row: the dict returned by detail() plus 'type'.
    Headings: direct = the study's own condition headings; all = those plus the broader headings above them."""
    direct = set(detail_row["conditions_mesh"])
    terms = direct | set(detail_row["conditions_mesh_ancestors"])
    if not direct:
        return None, "no standard condition heading"
    purpose = detail_row["design"].get("purpose")
    names = " ; ".join(i["name"] for i in detail_row["interventions"])
    kinds = {i["type"] for i in detail_row["interventions"]}
    if (purpose == "DIAGNOSTIC" or "DIAGNOSTIC_TEST" in kinds) and IMAGING.search(names):
        return "Medical imaging", f"{TOPIC_RULE}: diagnostic purpose with an imaging intervention ({IMAGING.search(names)[0]})"
    if REHAB_TERMS & direct:
        return "Rehabilitation and accessibility", f"{TOPIC_RULE}: heading {sorted(REHAB_TERMS & direct)[0]}"
    if purpose not in ("PREVENTION", "SCREENING", "HEALTH_SERVICES_RESEARCH") and REHAB.search(names):
        return "Rehabilitation and accessibility", f"{TOPIC_RULE}: intervention {REHAB.search(names)[0]}"
    if purpose in ("SCREENING", "HEALTH_SERVICES_RESEARCH"):
        return "Public health", f"{TOPIC_RULE}: primary purpose {purpose.lower().replace('_', ' ')}"
    if purpose == "PREVENTION" and "Neoplasms" not in terms and ("BEHAVIORAL" in kinds or PREVENTION_PUBLIC.search(names)):
        return "Public health", f"{TOPIC_RULE}: prevention by vaccine, screening, education or behaviour"
    if PUBLIC_TERMS & terms:
        return "Public health", f"{TOPIC_RULE}: heading {sorted(PUBLIC_TERMS & terms)[0]}"
    if NEURO_TERMS & terms and "Neoplasms" not in terms and len(direct) <= 4:
        return "Neuroscience", f"{TOPIC_RULE}: heading {sorted(NEURO_TERMS & terms)[0]}"
    if purpose == "BASIC_SCIENCE":
        return ("Biomedical and life sciences" if detail_row["healthy_volunteers"] else "Disease research",
                f"{TOPIC_RULE}: basic science" + (" in healthy volunteers" if detail_row["healthy_volunteers"] else ""))
    if detail_row["type"] == "OBSERVATIONAL":
        if kinds & {"DRUG", "DEVICE", "PROCEDURE", "BIOLOGICAL", "RADIATION", "GENETIC", "COMBINATION_PRODUCT"}:
            return "Clinical care", f"{TOPIC_RULE}: observational study of a treatment or device"
        return "Disease research", f"{TOPIC_RULE}: observational study with no treatment listed"
    return "Clinical care", f"{TOPIC_RULE}: interventional study of a listed condition"
