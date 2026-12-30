"""Build scripts/trials/site_names.json from the names system (names.json).

usage: python3 build_site_names.py NAMES_JSON UNRESOLVED_JSON OUT_JSON

The output is what the collector needs to name the institution behind a registry site text without the names
system itself: exact spellings, phrases, roll-up chains, and the reviewed lists of placeholder and person texts.
Everything here is literal text from names.json / unresolved.json or a short reviewed list written below.
"""
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

# Same normalisation as names.js normal().
def normal(value):
    value = unicodedata.normalize("NFKD", str(value))
    value = "".join(c for c in value if not unicodedata.combining(c)).lower()
    value = re.sub(r"['’‘`´]", "", value).replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", " ", value).strip()


WITHIN = {"campus of", "unit of", "school of", "files for"}
CLIMB_TRIALS = WITHIN | {"part of", "joined"}
STOPS_TRIALS = {"philadelphia-va-medical-center", "coatesville-va", "shriners-childrens-philadelphia"}
# Kinds whose names can stand for a place that treats patients or runs research. Companies, payers, plans and
# filers are never matched from a site text: a company's "Investigational Site" is a placeholder, not a clinic.
SITE_KINDS = {"hospital", "campus", "health system", "university", "school", "institute", "unit", "group"}
GENERIC = set("""a an and at center centre centers clinic clinics college department division health healthcare hospital hospitals
institute medical medicine of office program research school system systems the university inc llc pc group services
associates for in on to ctr hosp univ med""".split())

HEADS = {"hospital", "hospitals", "medical", "center", "centre", "clinic", "university", "college", "institute", "health",
         "school", "medicine", "cancer", "foundation", "hosp", "univ"}

# Reviewed lists (each text is a registry facility text, normalised by normal()).
# People: plain "First Last" site names found in the study sites and read by hand. Strong patterns (Dr prefix, credential
# suffix) are handled in sitenames.py and need no entry.
PERSON_TEXTS = """1c6dc4259a2dd781 1d2916b8e6812232 2abfaf6a3f01953d 2e4a81c9164dc885 3cd4d8952d7b0861 401ce9ec05ee0e55
4448df959814eead 58aa9f5db658ad47 60948aac86c8971c 62a750d3e7d0e7b3 696512b6f7b5d730 699e52594a4d20a8
6b01cecd595455ad 740bf1ee685dc715 8261733061e25ae8 94a3c9c1686a0abd a123fb10231bd9c8 a2dc620594023d41
a7958a71476ef959 b0793c110d5c213c b4a20d22f0ed97bd bf023519cf13cc6d bf77421236a0c998 dcdcf1a9b6b1ee25
e7362335fb4bf911 e79054031cec7c1c e9634a9324647246 f7bd60213fb44dce d8fd53349807f3f5""".split()
# Coordinating offices of research groups: not a place that treats patients.
OFFICE_PATTERNS = [
    r"\becog acrin\b", r"\balliance for clinical trials in oncology\b", r"\bnrg oncology\b", r"\bswog\b",
    r"\bgynecologic oncology group\b", r"\bchildrens oncology group\b", r"\bradiation therapy oncology group\b",
    r"\bnsabp\b", r"\bnational surgical adjuvant breast and bowel project\b", r"\bcancer research group\b",
    r"\bcancer and leukemia group b\b", r"\bnational cancer institute\b.*\bcooperative\b",
]


# Registry labels already verified against a campus address (ops/clinical-studies.md): the label names the institution.
REVIEWED = {
    "Christiana Care Health System-Concord Health Center": "christianacare",
    "St. Luke's University Health Network - Upper Bucks": "st-lukes-upper-bucks",
}


# Real places whose registry label has the shape of a person's name, read by hand with the city each was checked for.
# A label is public only in its own city. Source for each: another registry label for the same place, or its own page.
REVIEWED_PLACES = {
    "Blockley Hall": ["Philadelphia"],               # facilities.upenn.edu/maps/locations/blockley-hall
    "Bo De Temple": ["Philadelphia"],                # Chua Bo De, 1114 S 13th St, 19147
    "Bristol-Meyers Squibb": ["Lawrenceville"],      # drug maker's own campus, spelled so in the registry
    "Camilla Hall": ["Malvern"],                     # ihmimmaculata.org/mission-ministry/camilla-hall
    "Casa Carmen Aponte": ["Philadelphia"],          # HUD property 800058932, 2121 N Howard St, 19122
    "Cenexel Marlton": ["Marlton"],                  # registry: "CenExel Marlton NJ", "CenExel HRI Marlton"
    "Cri Lifetree": ["Philadelphia", "Marlton"],     # registry: "CRI Lifetree - Philadelphia Unit"
    "Heart House": ["Haddon Heights", "Sewell"],     # registry: "Cooper University - Heart House", "Heart House - Sewell"
    "Horizon House": ["Philadelphia"],               # registry: "PEACE Program, Horizon House, Inc."
    "Jackson Place": ["Philadelphia"],               # humangood.org/jackson-place, 501 Jackson St, 19148
    "Journey's Way": ["Philadelphia"],               # pa211.org, The Center at Journey's Way, 19128
    "Luitpold Pharmaceutials": ["Norristown"],       # drug maker, now American Regent; spelled so in the registry
    "Pfizer Inc": ["Collegeville"],                  # drug maker's own campus
    "Self-Help Movement": ["Philadelphia"],          # selfhelpmovement.org, 2600 Southampton Rd
    "Turks Head Surg Ctr": ["West Chester"],         # Turk's Head Surgery Center, NPI 1881687614
}


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def main(names_path, unresolved_path, out_path):
    data, unresolved = load(names_path), load(unresolved_path)
    entities = {e["id"]: e for e in data["entities"]}
    # Choices now in force (names.json choices[*].now) decide the trials roll-up.
    over = {}
    for choice in data["choices"].values():
        over.update(choice["options"][choice["now"]].get("rollup", {}).get("trials", {}))

    def rollup(entity_id):
        seen, e = set(), entities[entity_id]
        while e["id"] not in seen:
            seen.add(e["id"])
            if e["id"] in STOPS_TRIALS and e["id"] not in over:
                break
            to = over.get(e["id"])
            if to == e["id"]:
                break
            if not to:
                to = next((r["to"] for r in e["relations"] if r["relation"] in CLIMB_TRIALS), None)
            if not to or to not in entities:
                break
            e = entities[to]
        return e["id"]

    def chain(entity_id):
        """Entity, then every parent reached through campus/unit/school/part-of links (not ownership)."""
        out, todo = [], [entity_id]
        while todo:
            current = todo.pop(0)
            if current in out or current not in entities:
                continue
            out.append(current)
            todo += [r["to"] for r in entities[current]["relations"] if r["relation"] in (WITHIN | {"part of"}) - {"files for"}]
        return out

    table = {}
    for e in data["entities"]:
        if e["kind"] == "filer":
            continue
        directory = next((i[5:] for i in e["ids"] if i.startswith("inst:")), None)
        table[e["id"]] = {"name": e["name"], "short": e["short"], "kind": e["kind"], "directory_id": directory,
                          "chain": chain(e["id"]), "trial_credit": rollup(e["id"])}

    # Exact spellings seen in the registry's study-site text, with how often the names system saw each.
    exact = defaultdict(lambda: defaultdict(int))
    for e in data["entities"]:
        if e["id"] not in table:
            continue
        for s in e["spellings"]:
            if s["in"].startswith("lab.study_sites"):
                exact[normal(s["text"])][e["id"]] += s["rows"] + 1
    exact = {k: max(v.items(), key=lambda kv: (kv[1], kv[0]))[0] for k, v in exact.items() if k}
    # Phrase anchors: the entity's own name, short name and what people call it, plus other published spellings of a
    # hospital-like entity. Two or more words, at least one of them not generic.
    anchors = defaultdict(set)

    def add_anchor(text, entity_id):
        key = normal(text)
        words = key.split()
        # A place name alone ("Main Line", "West Chester") also names private practices: the anchor needs an
        # organisation word, or at least three words.
        if len(words) >= 2 and not set(words) <= GENERIC and (set(words) & HEADS or len(words) >= 3):
            anchors[key].add(entity_id)

    for e in data["entities"]:
        if e["id"] not in table or e["kind"] not in SITE_KINDS:
            continue
        for text in [e["name"], e["short"], *e.get("said", []), *[f["name"] for f in e.get("former", [])]]:
            add_anchor(text, e["id"])
        for s in e["spellings"]:
            if not s["in"].startswith("lab.study_sites") and re.search(r"hospital|medical|health|clinic|center|university|institute|college", s["text"], re.I) \
                    and not re.search(r"\bpharmacy\b|\bdba\b|\b340b\b", s["text"], re.I):
                add_anchor(s["text"], e["id"])
    anchors = {k: sorted(v) for k, v in anchors.items()}
    ambiguous = sorted(k for k, v in anchors.items() if len(v) > 1)
    # An anchor shared by entities that are one another's ancestors is not ambiguous: keep the lowest.
    final = {}
    for k, ids in anchors.items():
        if len(ids) > 1:
            # Several entities share the phrase: use the lowest one they all sit inside, if there is one.
            shared = set(table[ids[0]]["chain"]).intersection(*[set(table[i]["chain"]) for i in ids[1:]])
            ids = [next(i for i in table[ids[0]]["chain"] if i in shared)] if shared else ids
        if len(ids) == 1:
            final[k] = ids[0]

    sponsor_placeholders = sorted({normal(x["text"]) for x in unresolved.get("sponsor placeholder", []) if x["in"] == "lab.study_sites.facility"})
    study_unresolved = {k: sorted({normal(x["text"]) for x in v if x["in"] == "lab.study_sites.facility"})
                        for k, v in unresolved.items() if any(x["in"] == "lab.study_sites.facility" for x in v)}
    out = {
        "about": "Built by build_site_names.py from docs/names/names.json and unresolved.json. Edit the builder, not this file.",
        "source": {"names_sha": None},
        "entities": table, "exact": exact, "anchors": final, "ambiguous_anchors": ambiguous,
        "reviewed": {normal(k): v for k, v in REVIEWED.items() if v in table},
        "reviewed_places": {normal(k): sorted(normal(c) for c in v) for k, v in REVIEWED_PLACES.items()},
        "placeholder_texts": sponsor_placeholders,
        "person_texts": sorted(PERSON_TEXTS),
        "office_patterns": OFFICE_PATTERNS,
        "classified_unresolved": {k: v for k, v in study_unresolved.items() if k in (
            "private practice or independent site", "place name only", "outside the region", "former hospital with no record of its own")},
    }
    Path(out_path).write_text(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    print(len(table), "entities", len(exact), "exact spellings", len(final), "anchors", len(ambiguous), "ambiguous anchors",
          len(sponsor_placeholders), "placeholder texts")


if __name__ == "__main__":
    main(*sys.argv[1:4])
