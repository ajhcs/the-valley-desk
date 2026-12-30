"""Name the institution behind a registry site text, flag placeholder and person sites, repair city spellings.

Standard library only. Reads site_names.json (built from the names system by build_site_names.py).
A site text is matched only on literal text evidence:
  exact   the normalised text is a spelling the names system already holds for the study sites;
  phrase  the text contains, on word boundaries, the name or a published spelling of one institution, and the
          rest of the text names nothing else that looks like an organisation;
  variant the same, after fixing a one-word misspelling or an abbreviation (Hosp, Univ, Ctr...) whose corrected
          word is in the institution's own name. Reported with both texts.
Anything else with an institution-like phrase but a leftover organisation word is returned as "doubtful" and is
never matched.
"""
import difflib
import hashlib
import json
from pathlib import Path
import re
import unicodedata

NAMES = Path(__file__).with_name("site_names.json")
ABBREVIATIONS = {
    "hosp": "hospital", "hospt": "hospital", "hosptl": "hospital", "hosptial": "hospital", "hosptital": "hospital",
    "hosital": "hospital", "hospitl": "hospital", "hopital": "hospital", "hopsital": "hospital", "hospitals": "hospital",
    "univ": "university", "ctr": "center", "cntr": "center", "med": "medical", "assoc": "associates", "assocs": "associates",
    "inst": "institute", "st": "saint", "mem": "memorial", "chldrns": "childrens", "childrens": "childrens",
    "hlth": "health", "hosps": "hospital",
}
ORG_HEADS = {"hospital", "medical", "center", "centre", "clinic", "university", "college", "institute", "health", "associates",
             "group", "pharmacy", "school", "practice", "physicians", "hospitals", "cancer", "oncology", "foundation"}
PLACEHOLDER = [
    r"\b(research|investigational|investigative|clinical|study|trial|local|test) (site|facility|institution)\b",
    r"\binvestigat(?:ional|ive|or) site\b", r"^site \d+$", r"^\d[\d .\-:/]*$", r"^\d{2,}[\d .\-]* [a-z]+ (investigational|investigative) site$",
    r"\blocal (investigator|institution)\b", r"^single site$", r"^multiple (sites|locations)$", r"^call for information$",
    r"\bresearch site\b", r"^site$", r"^clinical site$", r"\binv\w{3,10}ional site\b", r"^non participating site$",
    r"\badministrative office\b",
]
PERSON_STRONG = re.compile(r"^(dr|doctor|prof|professor)\.?\s+\S|,\s*\(?(m\.?d\.?|d\.?o\.?|ph\.?d\.?|pa-c|n\.?p\.?|r\.?n\.?|d\.?p\.?m\.?|o\.?d\.?)\)?\W*$|\bm\.?d\.?,?\s*office of\b|^office of .*,\s*m\.?d\.?\b", re.I)
HOSPITAL_LIKE = re.compile(r"hospital|medical cent|health system|university|cancer cent|school of medicine|children|veterans", re.I)
PRACTICE = re.compile(r"\b\w*(olog\w*|iatrics|ery|ics)\b|\b(research|clinical|studies|investigations|testing|company|corporation|pharmaceuticals|"
                      r"consultants|retina|endocrine|metabolic|medicine|care|health|trial|trials|therapeutics|solutions|america|"
                      r"services|center|arthritis|diagnostics|physicians|specialists|partners|surgical|neuro\w*|cardio\w*|ortho\w*)\b")
PLACES = {"philadelphia", "delaware", "bucks", "jersey", "main", "line", "valley", "mid", "atlantic", "south", "north", "east", "west",
          "central", "new", "city", "society", "hill", "red", "lion", "abington", "windsor", "yardley", "lawrenceville", "cherry",
          "mercer", "camden", "burlington", "gloucester", "chester", "montgomery", "pennsylvania", "bryn", "mawr", "lansdale",
          "plymouth", "meeting", "keystone", "brandywine", "paddington", "pearl", "radiant", "premier", "tristar", "founders", "davita"}
# Words that name a service, a department or a building and are not family names. House, Hall, Place, Church and Temple
# are left out on purpose: they are family names, so a label that rests on one of them needs a reviewed entry.
SERVICE_WORDS = set("""apartments avenue behavioral council counseling ctr dental department gyn healthcare hosp hospice housing inpatient
internists living med nursing outpatient physicans program registry rehab rehabilitation service spine surg telemedicine therapy
treatment unit univ wellness worldwide""".split())
# Ordinary words that may stand beside one of those. None is a given or family name.
PLAIN_WORDS = set("""adult after and associated centers children community contract county dependent device district donor drug evaluations family for
homebased in investigational management marketing national northeast ob occupational of outreach pain pediatric physical planning
pregnancy presbyterian prevention recovery senior services the through training womens""".split())
ROLE_WORDS = set("""administrator assistant chief coordinator counselor director doctor fellow investigator lead leader manager md nurse
officer physician professor specialist staff supervisor therapist""".split())
COUNTED_BUILDING = re.compile(r"^(one|two|three|four|five|six|seven|eight|nine|ten) .*\b(place|plaza|square|tower|avenue|street)$")
# One name word, with the capitals inside O'Brien, McDonald, DeLuca and Smith-Jones.
NAME_WORD = r"(?:(?:O'|D'|Mc|Mac|De|Del|Di|Du|Da|La|Le|Van|Von|Fitz)?[A-Z][a-z'\-]+(?:-[A-Z][a-z']+)?)"
PERSON_SHAPE = re.compile(rf"^{NAME_WORD}( [A-Z]\.?)?( {NAME_WORD})+$")


def person_shape(plain):
    """Recognize equivalent spellings without title-casing mixed-case brands."""
    if PERSON_SHAPE.fullmatch(plain):
        return True
    if re.fullmatch(r"[A-Za-z]\.?\s+[A-Za-z'-]+", plain):
        return True
    # A professional corporation can end in initials that are not a surname.
    if re.search(r"\b(?:llc|pllc|llp|pc|inc|ltd)\.?$", plain, re.I):
        return False
    if plain.count(",") == 1:
        family, given = plain.split(",")
        plain = given.strip() + " " + family.strip()
        if re.fullmatch(r"[A-Za-z]\.? [A-Za-z'-]+", plain):
            return True
    # Do not turn institutional phrases such as "Center for ..." into a string
    # of names just because their connecting words are in lower case.
    if re.search(r"\b(?:of|for|and|at|in|with|from|the|on|to|by)\b", plain):
        return False
    folded = " ".join(w.capitalize() if w.isupper() or w.islower() else w for w in plain.split())
    return bool(PERSON_SHAPE.fullmatch(folded))


def normal(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(c for c in value if not unicodedata.combining(c)).lower()
    value = re.sub(r"['’‘`´]", "", value).replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", " ", value).strip()


def fingerprint(value):
    """A site text that is a person's name is kept as a fingerprint, so no list of people is published."""
    return hashlib.sha256(normal(value).encode()).hexdigest()[:16]


class SiteNames:
    def __init__(self, path=NAMES):
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        self.entities, self.exact = data["entities"], data["exact"]
        self.anchors = data["anchors"]
        self.reviewed = data["reviewed"]
        self.placeholders = set(data["placeholder_texts"])
        self.persons = set(data["person_texts"])
        self.places = {k: set(v) for k, v in data["reviewed_places"].items()}
        self.offices = [re.compile(p) for p in data["office_patterns"]]
        self.classified = {k: set(v) for k, v in data["classified_unresolved"].items()}
        self.by_len = {}
        for phrase in self.anchors:
            self.by_len.setdefault(len(phrase.split()), set()).add(phrase)
        self.max_len = max(self.by_len)
        self.vocabulary = sorted({w for phrase in self.anchors for w in phrase.split() if len(w) >= 6})
        self.placeholder_re = [re.compile(p) for p in PLACEHOLDER]

    # --- site kind -----------------------------------------------------------------------------------------
    def kind(self, facility, sponsor=""):
        """placeholder | person | office | named. Sponsor placeholders carry no clinic name."""
        key = normal(facility)
        if not key:
            return "empty"
        if fingerprint(key) in self.persons or PERSON_STRONG.search(facility.strip()):
            return "person"
        if key in self.placeholders or any(p.search(key) for p in self.placeholder_re):
            return "placeholder"
        stripped = re.sub(r"( site| inc| llc| corp| corporation| ltd)+$", "", key)
        if sponsor and key.endswith(" site") and stripped and normal(sponsor).startswith(stripped + " ") \
                and not self.match(facility)["entities"]:
            return "placeholder"
        if sponsor and stripped and stripped == re.sub(r"( inc| llc| corp| corporation| ltd)+$", "", normal(sponsor)) \
                and not self.match(facility)["entities"]:
            # A drug maker's own name stands for an unnamed clinic; a hospital or university sponsoring its own study
            # at its own site is a real site.
            return "placeholder"
        if any(p.search(key) for p in self.offices):
            return "office"
        return "named"

    def person_candidate(self, facility):
        """A possible personal name. The public projection requires independent evidence of a place."""
        words = set(normal(facility).split())
        plain = "".join(c for c in unicodedata.normalize("NFKD", facility.strip().replace("’", "'")) if not unicodedata.combining(c))
        return person_shape(plain) and not words & ORG_HEADS and not PRACTICE.search(normal(facility)) \
            and not words & PLACES \
            and normal(facility) not in self.exact and not self.phrase_hits(normal(facility).split())

    def place_evidence(self, facility, city=""):
        """Why a text shaped like a person's name is a place all the same, or None. A guess is never enough.

        "Site" and "study" endings stand for a clinic nobody named. How often a text repeats is not evidence: doctors'
        names repeat across studies as often as clinics' names do."""
        key = normal(facility)
        words = key.split()
        if key in self.places:
            return "reviewed" if normal(city) in self.places[key] else None
        if len(words) < 2 or set(words) & ROLE_WORDS or any(len(w) == 1 for w in words):
            return None
        if words[-1] in ("site", "study"):
            return "placeholder"
        if words[0] == "the" or COUNTED_BUILDING.match(key):
            return "words"
        # A full name takes two words. With one unexplained word at most, there is no full name in the text.
        unexplained = [w for w in words if w not in SERVICE_WORDS and w not in PLAIN_WORDS]
        return "words" if set(words) & SERVICE_WORDS and len(unexplained) <= 1 else None

    # --- institution match ---------------------------------------------------------------------------------
    def phrase_hits(self, words):
        """Longest non-overlapping anchor spans: [(start, end, entity)]."""
        spans = []
        for n in range(min(self.max_len, len(words)), 1, -1):
            known = self.by_len.get(n, ())
            for i in range(len(words) - n + 1):
                phrase = " ".join(words[i:i + n])
                if phrase in known and not any(i < e and s < i + n for s, e, _ in spans):
                    spans.append((i, i + n, self.anchors[phrase]))
        return sorted(spans)

    def _fix_word(self, word):
        if word in ABBREVIATIONS:
            return ABBREVIATIONS[word]
        if len(word) >= 6 and word not in self.vocabulary:
            close = difflib.get_close_matches(word, self.vocabulary, n=1, cutoff=0.86)
            if close:
                return close[0]
        return word

    def match(self, facility):
        """-> {"entities": [ids], "method": exact|phrase|variant|doubtful|none, "evidence": text}"""
        key = normal(facility)
        if key in self.exact:
            return {"entities": [self.exact[key]], "method": "exact", "evidence": key}
        if key in self.reviewed:
            return {"entities": [self.reviewed[key]], "method": "reviewed", "evidence": key}
        words = key.split()
        if words and words[0] == "the":
            words = words[1:]
        for method, tokens in (("phrase", words), ("variant", [self._fix_word(w) for w in words])):
            spans = self.phrase_hits(tokens)
            if not spans:
                continue
            covered = {i for s, e, _ in spans for i in range(s, e)}
            leftover = [w for i, w in enumerate(tokens) if i not in covered]
            if set(leftover) & ORG_HEADS:
                return {"entities": [], "method": "doubtful", "evidence": " ".join(tokens),
                        "candidates": sorted({x for _, _, x in spans}), "leftover": leftover}
            if method == "variant" and tokens == words:
                continue
            return {"entities": sorted({x for _, _, x in spans}), "method": method,
                    "evidence": "; ".join(" ".join(tokens[s:e]) for s, e, _ in spans)}
        return {"entities": [], "method": "none", "evidence": ""}

    def nearest(self, facility):
        """The closest institution phrase to a text that matched nothing, as a lead for a reviewer (never applied)."""
        close = difflib.get_close_matches(normal(facility), list(self.anchors), n=1, cutoff=0.8)
        return {"phrase": close[0], "institution": self.anchors[close[0]]} if close else None

    def credit(self, entities):
        """Institution ids for a site: the entity, its parents, and the entity trials are counted under."""
        chain, trial = [], []
        for e in entities:
            for i in self.entities[e]["chain"]:
                if i not in chain:
                    chain.append(i)
            credit = self.entities[e]["trial_credit"]
            if credit not in trial:
                trial.append(credit)
        return chain, trial

    def directory_ids(self, entity_ids):
        return sorted({self.entities[i]["directory_id"] for i in entity_ids if self.entities[i]["directory_id"]})


# --- city repair (D171) ------------------------------------------------------------------------------------
PHILADELPHIA = "philadelphia"


def clean_city(city, known):
    """Repair one city text. known: {normalised city: (count, label)} built from the registry's own spellings.
    Removes a trailing ', PA 19123', and replaces a misspelling with the spelling the registry uses for the same
    place at least 20 times (and at least three times as often as the next candidate). -> (city, changed)"""
    original = " ".join(str(city or "").split())
    value = re.sub(r",?\s*(PA|NJ|Pennsylvania|New Jersey)?\s*\d{5}(-\d{4})?$", "", original).strip(" ,")
    value = re.sub(r",\s*(PA|NJ)$", "", value).strip()
    key = normal(value)
    if not key or (key in known and known[key][0] >= 20):
        return value, value != original
    pool = [c for c in known if c[:1] == key[:1] and abs(len(c) - len(key)) <= 3 and known[c][0] >= 20]
    close = difflib.get_close_matches(key, pool, n=2, cutoff=0.84)
    if close and (len(close) == 1 or known[close[0]][0] >= 3 * known[close[1]][0]):
        return known[close[0]][1], True
    return value, value != original
