"""ICD-10-CM diagnosis and ICD-10-PCS procedure codes reported in price files.

The pinned releases are the CMS code files listed in sources-icd.json:
the ICD-10-CM order file (NCHS content, distributed by CMS), the ICD-10-PCS
order file and, for ICD-10-CM chapters and blocks, the tabular list XML. Each
release is in effect from its effective_from to its effective_to (fiscal years
run 1 October to 30 September; the April releases cover 1 April to
30 September). FY2025-FY2027 are pinned with their April updates; the October
releases of FY2016-FY2024 are pinned as history, so that a retired code reads
as not_in_effect rather than unlisted and keeps its title.

classify(obj, system, code, day) gives one outcome per occurrence:

  valid          the code is in the release in effect on `day` (a header code,
                 which is not billable, is still valid; see billable())
  not_in_effect  the code is in another pinned release but not that one
  unlisted       well formed, but in no pinned release
  ambiguous      an undotted seven-character code that reads as both a CM and
                 a PCS code and resolves to both
  malformed      no ICD-10 (or ICD-9) shape
  unverifiable   an ICD-9 shape; no ICD-9 list is pinned
  unknown_system the reported system is not an ICD label

A dated day selects the release whose range holds it, clamped to the earliest
or latest pinned release outside their span. A day of None means "in effect at
any time in WINDOW", the undated window build.py uses. Standard library only.
"""

from hashlib import sha256
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources-icd.json"
WINDOW = ("2025-01-01", "2026-12-15")  # build.WINDOW

GENERIC = frozenset({"ICD", "ICD10", "ICD-10", "ICD 10"})
CM_ONLY = frozenset({"ICD-10-CM", "ICD10CM", "ICD-10 CM", "ICD10-CM"})
PCS_ONLY = frozenset({"ICD-10-PCS", "ICD10PCS", "ICD-10 PCS", "ICD10-PCS"})
ICD9 = frozenset({"ICD-9", "ICD9", "ICD-9-CM", "ICD9CM"})
SYSTEMS = GENERIC | CM_ONLY | PCS_ONLY | ICD9

CM_DOTTED = re.compile(r"([A-Z][0-9A-Z][0-9A-Z])\.([0-9A-Z]{1,4})")
CM_BARE = re.compile(r"[A-Z][0-9A-Z][0-9A-Z][0-9A-Z]{0,4}")  # FY2026 added QA0 and QA1
PCS = re.compile(r"[0-9A-HJ-NP-Z]{7}")  # PCS never uses I or O
ICD9_SHAPE = re.compile(r"[0-9]{3}(\.[0-9]{1,2})?|V[0-9]{2}(\.[0-9]{1,2})?|E[0-9]{3}(\.[0-9])?|[0-9]{2}\.[0-9]{1,2}")
# Floors that catch a truncated or misread release; tests lower them for small fixtures.
MIN_BILLABLE = {"icd10cm": 65000, "icd10pcs": 70000}
MIN_CATEGORIES = 1800
ORDER_LINE = re.compile(r"([0-9]{5}) ([0-9A-Z]{3,7}) {0,4} ([01]) (.{60}) (.+)")

PCS_SECTIONS = {
    "0": "Medical and Surgical", "1": "Obstetrics", "2": "Placement", "3": "Administration",
    "4": "Measurement and Monitoring", "5": "Extracorporeal or Systemic Assistance and Performance",
    "6": "Extracorporeal or Systemic Therapies", "7": "Osteopathic", "8": "Other Procedures", "9": "Chiropractic",
    "B": "Imaging", "C": "Nuclear Medicine", "D": "Radiation Therapy",
    "F": "Physical Rehabilitation and Diagnostic Audiology", "G": "Mental Health", "H": "Substance Abuse Treatment",
    "X": "New Technology",
}
LABEL = {"CM": "ICD-10-CM", "PCS": "ICD-10-PCS"}
PREFIX = {"CM": "ICD10CM", "PCS": "ICD10PCS"}


def load_sources(path=SOURCES):
    return json.loads(Path(path).read_text())


def checked(raw_root, source):
    """Return the archive path after verifying bytes and SHA-256 (as vocab.checked does)."""
    path = Path(raw_root) / source["path"]
    data = path.read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: archive differs from sources-icd.json")
    return path


def member(archive, pattern):
    names = [n for n in archive.namelist() if re.search(pattern, n, re.I)]
    if len(names) != 1:
        raise ValueError(f"expected one member matching {pattern!r}, found {names}")
    return names[0]


def fiscal_year(day):
    """'FY2026' for any day from 2025-10-01 to 2026-09-30."""
    return f"FY{int(day[:4]) + (1 if day[5:7] >= '10' else 0)}"


def read_order(raw_root, source):
    """{code: (billable, short, long)} from one CM or PCS order file. Codes are undotted."""
    pattern = r"(^|/)icd10cm_order_[0-9]{4}\.txt$" if source["kind"] == "icd10cm" else r"(^|/)icd10pcs_order_[0-9]{4}\.txt$"
    with ZipFile(checked(raw_root, source)) as z:
        lines = z.read(member(z, pattern)).decode("latin-1").splitlines()
    out = {}
    for line in lines:
        if not line.strip():
            continue
        m = ORDER_LINE.fullmatch(line)
        if not m or m.group(2) != line[6:13].strip():
            raise ValueError(f"{source['id']}: unexpected order line {line[:40]!r}")
        code = m.group(2)
        if code in out:
            raise ValueError(f"{source['id']}: repeated code {code}")
        out[code] = (m.group(3) == "1", m.group(4).rstrip(), m.group(5).strip())
    if sum(b for b, _, _ in out.values()) < MIN_BILLABLE[source["kind"]]:
        raise ValueError(f"{source['id']}: only {len(out)} codes read")
    return out


def _range(desc):
    m = re.fullmatch(r"(.*\S)\s*\(([0-9A-Z]{3}(?:-[0-9A-Z]{3})?)\)", " ".join((desc or "").split()))
    return (m.group(1), m.group(2)) if m else (" ".join((desc or "").split()), None)


def read_tabular(raw_root, source):
    """{category: {chapter: {...}, block: {...}}} from the ICD-10-CM tabular list XML."""
    with ZipFile(checked(raw_root, source)) as z:
        root = ET.fromstring(z.read(member(z, r"(^|/)icd10cm_tabular_[0-9]{4}\.xml$")))
    out = {}
    for chapter in root.iter("chapter"):
        title, span = _range(chapter.findtext("desc"))
        ch = {"number": int(chapter.findtext("name")), "title": title, "range": span}
        for section in chapter.findall("section"):
            block_title, block_span = _range(section.findtext("desc"))
            block = {"range": block_span or section.get("id"), "title": block_title}
            for diag in section.findall("diag"):
                cat = diag.findtext("name").strip().upper()
                if not re.fullmatch(r"[A-Z][0-9A-Z][0-9A-Z]", cat) or cat in out:
                    raise ValueError(f"{source['id']}: unexpected category {cat!r}")
                out[cat] = {"chapter": ch, "block": block}
    if len(out) < MIN_CATEGORIES:
        raise ValueError(f"{source['id']}: only {len(out)} categories read")
    return out


class ICD:
    """Pinned releases: per system, releases sorted by start date, and per code the releases that list it."""

    def __init__(self, raw_root, sources):
        self.sources = sources
        self.releases = {"CM": [], "PCS": []}
        self.listed = {"CM": {}, "PCS": {}}  # code -> {release_id: (billable, short, long)}
        self.tabular = {}
        for s in sorted(sources, key=lambda s: (s["effective_from"], s["id"])):
            if s["kind"] in ("icd10cm", "icd10pcs"):
                system = "CM" if s["kind"] == "icd10cm" else "PCS"
                self.releases[system].append(s)
                for code, rec in read_order(raw_root, s).items():
                    self.listed[system].setdefault(code, {})[s["id"]] = rec
            elif s["kind"] == "icd10cm_tabular":
                for cat, rec in read_tabular(raw_root, s).items():
                    self.tabular[cat] = rec | {"source": s["id"]}  # the latest tabular wins
            else:
                raise ValueError(f"{s['id']}: unknown kind {s['kind']}")
        for system, rels in self.releases.items():
            if not rels:
                raise ValueError(f"no {system} release pinned")
            for a, b in zip(rels, rels[1:]):
                if a["effective_to"] >= b["effective_from"]:
                    raise ValueError(f"{a['id']} overlaps {b['id']}")

    def release_at(self, system, day):
        """The release in effect on day, clamped to the pinned span."""
        rels = self.releases[system]
        return max((r for r in rels if r["effective_from"] <= day), key=lambda r: r["effective_from"], default=rels[0])

    def in_effect(self, system, code, day):
        ids = self.listed[system].get(code)
        if not ids:
            return False
        if day is None:
            lo, hi = WINDOW
            return any(r["id"] in ids for r in self.releases[system] if r["effective_from"] <= hi and r["effective_to"] >= lo)
        return self.release_at(system, day)["id"] in ids


def load(raw_root, sources=None):
    return ICD(raw_root, load_sources() if sources is None else sources)


def shape(system, code):
    """Return (candidates, icd9) where candidates is a tuple of ('CM'|'PCS', undotted code)."""
    text = (code or "").strip().upper()
    allow_cm = system not in PCS_ONLY and system not in ICD9
    allow_pcs = system not in CM_ONLY and system not in ICD9
    out = []
    m = CM_DOTTED.fullmatch(text)
    if m and allow_cm:
        out.append(("CM", m.group(1) + m.group(2)))
    elif "." not in text:
        if allow_cm and CM_BARE.fullmatch(text):
            out.append(("CM", text))
        if allow_pcs and PCS.fullmatch(text):
            out.append(("PCS", text))
    icd9 = not out and system not in CM_ONLY | PCS_ONLY and bool(ICD9_SHAPE.fullmatch(text))
    return tuple(out), (text if icd9 else None)


def key_for(system, code):
    if system == "CM":
        return PREFIX["CM"] + ":" + (code[:3] + "." + code[3:] if len(code) > 3 else code)
    return PREFIX["PCS"] + ":" + code


def parse_key(key):
    prefix, code = key.split(":", 1)
    system = {v: k for k, v in PREFIX.items()}[prefix]
    return system, code.replace(".", "")


ISO_DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def checked_day(day):
    """Dates compare as strings, so anything but YYYY-MM-DD would silently pick the wrong release."""
    if day is not None and not ISO_DAY.fullmatch(day):
        raise ValueError(f"not an ISO date: {day!r}")
    return day


def classify(obj, system, code, day):
    """Return (outcome, key) for one occurrence. key is None for malformed, ambiguous and two-way unlisted codes."""
    checked_day(day)
    if system not in SYSTEMS:
        return "unknown_system", None
    candidates, icd9 = shape(system, code)
    if not candidates:
        return ("unverifiable", "ICD9:" + icd9) if icd9 else ("malformed", None)
    live = [c for c in candidates if obj.in_effect(c[0], c[1], day)]
    if live:
        return ("valid", key_for(*live[0])) if len(live) == 1 else ("ambiguous", None)
    listed = [c for c in candidates if c[1] in obj.listed[c[0]]]
    if listed:
        return ("not_in_effect", key_for(*listed[0])) if len(listed) == 1 else ("ambiguous", None)
    return ("unlisted", key_for(*candidates[0])) if len(candidates) == 1 else ("unlisted", None)


def billable(obj, key, day):
    """True or False for a code in the release in effect on day (any window release when None); None if not in effect
    or not an ICD-10 key."""
    checked_day(day)
    if not key.startswith(tuple(p + ":" for p in PREFIX.values())):
        return None
    system, code = parse_key(key)
    ids = obj.listed[system].get(code, {})
    if day is None:
        flags = [ids[r["id"]][0] for r in obj.releases[system]
                 if r["id"] in ids and r["effective_from"] <= WINDOW[1] and r["effective_to"] >= WINDOW[0]]
        return any(flags) if flags else None
    rid = obj.release_at(system, day)["id"]
    return ids[rid][0] if rid in ids else None


def _fiscal_years(release):
    first, last = fiscal_year(release["effective_from"]), fiscal_year(release["effective_to"])
    return [f"FY{y}" for y in range(int(first[2:]), int(last[2:]) + 1)]


def meaning(obj, key):
    """Public meaning for one listed key: descriptions, hierarchy, billable flags and fiscal years in effect."""
    if not key.startswith(tuple(p + ":" for p in PREFIX.values())):
        return {}
    system, code = parse_key(key)
    ids = obj.listed[system].get(code)
    if not ids:
        return {}
    rels = [r for r in obj.releases[system] if r["id"] in ids]
    latest = rels[-1]["id"]
    flag, short, long = ids[latest]
    out = {"system": LABEL[system], "code": key.split(":", 1)[1], "description": long, "short_description": short,
           "source": latest, "first_release": rels[0]["id"], "last_release": latest,
           "fiscal_years": sorted({fy for r in rels for fy in _fiscal_years(r)})}
    texts = {rid: rec[2] for rid, rec in ids.items()}
    if len(set(texts.values())) > 1:
        out["description_history"] = {r["id"]: texts[r["id"]] for r in rels}
    if system == "CM":
        out["billable_latest"] = flag  # the latest listing release's flag; build.py counts the flag on each file's date
        flags = {r["id"]: ids[r["id"]][0] for r in rels}
        if len(set(flags.values())) > 1:
            out["billable_by_release"] = flags
        cat = code[:3]
        cat_rec = next((obj.listed["CM"][cat][r["id"]] for r in reversed(obj.releases["CM"])
                        if r["id"] in obj.listed["CM"].get(cat, {})), None)
        if cat_rec:
            out["category"] = {"code": cat, "title": cat_rec[2]}
        if cat in obj.tabular:
            out["chapter"] = obj.tabular[cat]["chapter"]
            out["block"] = obj.tabular[cat]["block"]
    else:
        out["section"] = {"code": code[0], "title": PCS_SECTIONS.get(code[0])}
        table = code[:3]
        rec = next((obj.listed["PCS"][table][r["id"]] for r in reversed(obj.releases["PCS"])
                    if r["id"] in obj.listed["PCS"].get(table, {})), None)
        if rec:
            out["table"] = {"code": table, "title": rec[2]}
    return out
