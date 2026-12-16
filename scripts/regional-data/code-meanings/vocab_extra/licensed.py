"""Revenue codes (NUBC), APR-DRGs (Solventum, formerly 3M) and CDT dental codes (ADA).

The descriptors of all three systems are licensed. The owner's decision is to
show the code with a Valley Desk category label written in our own words and
never to copy a licensed descriptor. This module therefore reads no descriptor
text from any file: the APR-DRG reader keeps only the DRG number and the
severity digit of each table row.

classify(obj, system, code, day) gives one outcome per occurrence:

  RC        malformed unless three or four digits (zero-padded to four, 0000
            excluded); otherwise unverifiable, because the only full public
            list of revenue codes (the CMS I/OCE data files) sits behind a
            licence click-through. meaning() adds our label for the
            three-digit group (for example 025x, drugs and pharmacy).
  APR-DRG   the base DRG and severity level are parsed from the shapes in the
            price files ('139-2', '139.2', '1392', 'PAAPRDRG1392',
            'APR 139 SOI 2', "'1-1"). A bare number, or one glued to
            a state-prefixed name ('PAAPRDRG1392'), is a packed
            DRG×10+severity, as every file in the scan reports it; a number
            after any other APR prefix ('APR-DRG 194') is a base DRG.
              valid          the DRG and severity are in the Pennsylvania
                             Medical Assistance weight table for the grouper
                             version in effect on `day`
              not_in_effect  in another pinned version only
              unlisted       well formed, but in no pinned version
              malformed      no DRG/severity reading
            A code with no severity ('APR-DRG 139') is valid when the base DRG
            is in the version in effect.
  CDT       malformed unless D plus four digits; otherwise unverifiable, since
            no public list of CDT codes exists (the CMS HCPCS file leaves D
            codes out). meaning() adds our label for the CDT category range.

A dated day selects the grouper version whose range holds it, clamped to the
earliest or latest pinned version outside their span. A day of None means "in
effect at any time in WINDOW", the undated window build.py uses.

Standard library only. The PDF reader handles the plain text-positioning
operators used by the three pinned Pennsylvania tables and fails on any table
that does not yield exactly the pinned number of rows, each DRG at severities
1-4.
"""

from hashlib import sha256
import json
from pathlib import Path
import re
import zlib

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources-licensed.json"
WINDOW = ("2025-01-01", "2026-12-15")  # build.WINDOW

SYSTEMS = frozenset({"RC", "APR-DRG", "CDT"})
MIN_ROWS = 1200  # a PA weight table has about 1,330 DRG–severity rows; tests lower it for fixtures

# Revenue code groups -------------------------------------------------------------
# Our own plain-language labels for the three-digit groups (the first three of
# the four digits), written by The Valley Desk. They were reworded so that none
# repeats a NUBC group heading as those headings are commonly reproduced; a few
# use common clinical terms (anesthesia, dialysis, hospice) that NUBC also uses.
# See licensed.md for what was and was not checked.
RC_GROUPS = {
    "000": "Total charge line and reserved codes",
    "002": "Medicare prospective payment rate codes (skilled nursing, home health, rehabilitation)",
    "010": "Single daily rate that covers the room and services",
    "011": "Private room stay",
    "012": "Shared room stay, two beds",
    "013": "Shared room stay, three or four beds",
    "014": "Upgraded private room stay",
    "015": "Ward bed stay",
    "016": "Room stay, other kinds",
    "017": "Care of newborns in the nursery",
    "018": "Days the patient is away but the bed is held",
    "019": "Lower-intensity (subacute) inpatient care",
    "020": "Critical care stay (ICU)",
    "021": "Heart critical care stay (CCU)",
    "022": "Extra charges tied to the room",
    "023": "Added nursing time beyond the room rate",
    "024": "One charge covering tests and other ancillary services",
    "025": "Medicines and pharmacy",
    "026": "Medicines and fluids given by vein (IV)",
    "027": "Supplies, implants and devices used in care",
    "028": "Cancer treatment services",
    "029": "Reusable medical equipment (DME)",
    "030": "Laboratory tests",
    "031": "Tissue and cell testing (pathology)",
    "032": "X-rays and other diagnostic imaging",
    "033": "Radiation treatment and giving chemotherapy",
    "034": "Nuclear medicine scans and treatment",
    "035": "Computed tomography (CT) imaging",
    "036": "Surgery in the operating room",
    "037": "Anesthesia for procedures",
    "038": "Transfused blood and blood products",
    "039": "Blood handling and storage",
    "040": "Ultrasound, mammography and other imaging",
    "041": "Breathing (respiratory) therapy",
    "042": "Rehabilitation with a physical therapist",
    "043": "Rehabilitation with an occupational therapist",
    "044": "Help with speech, language and swallowing",
    "045": "Emergency department care",
    "046": "Lung function tests",
    "047": "Hearing tests and care (audiology)",
    "048": "Heart tests and procedures (cardiology)",
    "049": "Same-day surgery",
    "050": "Outpatient care, general",
    "051": "Hospital clinic visits",
    "052": "Visits at separate (freestanding) clinics",
    "053": "Osteopathic manipulation and care",
    "054": "Ambulance transport",
    "055": "Skilled nursing visits at home",
    "056": "Social worker visits at home",
    "057": "Personal care aide visits at home",
    "058": "Other home care visits",
    "059": "Home care counted in units",
    "060": "Oxygen supplied at home",
    "061": "MRI and other magnetic resonance scans",
    "062": "More supplies and devices (continues 027x)",
    "063": "Drugs that must be identified by code",
    "064": "Medicines and fluids by vein at home",
    "065": "End-of-life (hospice) care",
    "066": "Short-term relief care for family caregivers",
    "067": "Lodging for patients in ongoing outpatient treatment",
    "068": "Trauma team activation",
    "069": "Comfort-focused (palliative) care before hospice",
    "070": "Casting and splinting",
    "071": "Recovery after anesthesia",
    "072": "Childbirth (labor and delivery)",
    "073": "Heart rhythm tracings (EKG/ECG)",
    "074": "Brain wave tests (EEG)",
    "075": "Digestive tract procedures, such as endoscopy",
    "076": "Observation care and treatment room use",
    "077": "Vaccines and other preventive care",
    "078": "Care by video or other remote link (telehealth)",
    "079": "Breaking up stones with shock waves (lithotripsy)",
    "080": "Dialysis during a hospital stay",
    "081": "Obtaining organs, tissue or stem cells for transplant",
    "082": "Blood-filtering dialysis (hemodialysis) outside a hospital stay",
    "083": "Abdominal (peritoneal) dialysis outside a hospital stay",
    "084": "Peritoneal dialysis done by hand through the day (CAPD)",
    "085": "Peritoneal dialysis by machine overnight (CCPD)",
    "086": "Magnetic brain imaging (MEG)",
    "087": "Treatments using modified cells or genes",
    "088": "Dialysis, other kinds",
    "089": "More medicines (continues 025x)",
    "090": "Mental health and substance use treatment",
    "091": "More mental health and substance use treatment (continues 090x)",
    "092": "Diagnostic tests not listed elsewhere",
    "093": "Daytime rehabilitation without an overnight stay",
    "094": "Treatments not listed elsewhere",
    "095": "More treatments not listed elsewhere (continues 094x)",
    "096": "Separately billed clinician charges",
    "097": "Separately billed clinician charges (continues 096x)",
    "098": "Separately billed clinician charges (continues 096x)",
    "099": "Comfort and personal items",
    "100": "Room and board for mental health or substance use stays",
    "210": "Complementary treatments, such as acupuncture or massage",
    "310": "Daytime care programs for adults",
}
RC_SPECIAL = {"0001": "Total of all charges on the claim"}

# CDT category ranges ---------------------------------------------------------------
# Our own labels for the CDT category ranges (first code, last code, label).
CDT_RANGES = (
    ("D0100", "D0999", "Exams, X-rays and other diagnostic dental services"),
    ("D1000", "D1999", "Cleanings, fluoride and other preventive dental care"),
    ("D2000", "D2999", "Fillings, crowns and other tooth repair"),
    ("D3000", "D3999", "Root canal and other pulp treatment"),
    ("D4000", "D4999", "Gum and supporting-bone treatment"),
    ("D5000", "D5899", "Removable dentures and partials"),
    ("D5900", "D5999", "Facial and jaw prosthetics"),
    ("D6000", "D6199", "Dental implants"),
    ("D6200", "D6999", "Fixed bridges"),
    ("D7000", "D7999", "Oral surgery, including extractions"),
    ("D8000", "D8999", "Orthodontics"),
    ("D9000", "D9999", "Other dental services, such as sedation, consultations and urgent care"),
)

# APR-DRG body-system groups ------------------------------------------------------
# Our reading of the APR-DRG numbering: base DRGs are numbered in blocks by
# Major Diagnostic Category (MDC). (first, last, MDC, our label). The block
# boundaries were checked against the gaps in the pinned DRG lists; see
# licensed.md. MDC numbers are the CMS public categories; the labels are ours.
APR_BLOCKS = (
    (1, 19, None, "Transplants, ECMO, long-term breathing support and cell therapies"),
    (20, 60, "01", "Brain and nervous system"),
    (70, 82, "02", "Eye"),
    (89, 115, "03", "Ear, nose, mouth and throat"),
    (120, 145, "04", "Lungs and breathing"),
    (160, 207, "05", "Heart and blood vessels"),
    (220, 254, "06", "Digestive system"),
    (260, 284, "07", "Liver, gallbladder and pancreas"),
    (299, 351, "08", "Bones, joints and muscles"),
    (361, 385, "09", "Skin and breast"),
    (401, 428, "10", "Hormones, nutrition and metabolism"),
    (440, 470, "11", "Kidneys and urinary tract"),
    (480, 501, "12", "Male reproductive system"),
    (510, 532, "13", "Female reproductive system"),
    (539, 566, "14", "Pregnancy and childbirth"),
    (580, 640, "15", "Newborns"),
    (650, 663, "16", "Blood and immune system"),
    (680, 696, "17", "Lymphoma, leukemia and chemotherapy"),
    (710, 724, "18", "Infections"),
    (740, 762, "19", "Mental health"),
    (770, 776, "20", "Alcohol and drug use"),
    (791, 817, "21", "Injuries, poisonings, harmful drug effects and complications of care"),
    (841, 844, "22", "Burns"),
    (850, 864, "23", "Rehabilitation, aftercare, hospice and other reasons for care"),
    (890, 894, "24", "HIV"),
    (910, 930, "25", "Multiple significant trauma"),
    (950, 956, None, "Unrelated procedures and ungroupable stays"),
)
SEVERITY = {0: "no severity level (ungroupable)", 1: "level 1 of 4 (lowest)", 2: "level 2 of 4",
            3: "level 3 of 4", 4: "level 4 of 4 (highest)"}

_APR_PREFIX = re.compile(r"^(?:(?P<state>[A-Z]{2})?(?P<name>APR-DRG|APR DRG|APRDRG|APR))?(?P<sep>[\s:#-]*)")
_APR_BASE = re.compile(r"0?[0-9]{1,3}")
_APR_PAIR = re.compile(r"([0-9]{1,4})\s*(?:-|\.|/|SOI|\s)\s*(?:SOI\s*)?([0-4])")
_APR_PACKED = re.compile(r"[0-9]{2,5}")


# Pins ----------------------------------------------------------------------------

def load_sources(path=SOURCES):
    return json.loads(Path(path).read_text())


def checked(raw_root, source):
    """Return the file's bytes after verifying its byte count and SHA-256 (as vocab.checked does)."""
    data = (Path(raw_root) / source["path"]).read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: file differs from sources-licensed.json")
    return data


# PDF text --------------------------------------------------------------------------

_OBJ = re.compile(rb"(?<![0-9])([0-9]+)\s+[0-9]+\s+obj\b")
_CONTENTS = re.compile(rb"/Contents\s*(\[[^\]]*\]|[0-9]+\s+[0-9]+\s+R)")


def _pdf_objects(data):
    """{object number: decoded stream} for every stream object; a later definition replaces an earlier one."""
    streams = {}
    starts = list(_OBJ.finditer(data))
    for m, nxt in zip(starts, starts[1:] + [None]):
        chunk = data[m.end():nxt.start() if nxt else len(data)]
        s = re.search(rb"(?<!end)stream\r?\n", chunk)
        if not s:
            continue
        end = chunk.rfind(b"endstream")
        head, body = chunk[:s.start()], chunk[s.end():end if end > s.end() else len(chunk)]
        if b"/FlateDecode" in head:
            try:
                body = zlib.decompressobj().decompress(body)
            except zlib.error:
                continue
        elif b"/Filter" in head:
            continue
        streams[int(m.group(1))] = body
    return streams


def _pdf_pages(data):
    """The content of each page: its /Contents streams joined in order.

    Page dictionaries are found in the file and in object streams. A page whose
    content is split over several streams is joined before rows are read.
    """
    streams = _pdf_objects(data)
    pages, seen = [], set()
    for text in [data] + list(streams.values()):
        for m in _CONTENTS.finditer(text):
            refs = tuple(int(r) for r in re.findall(rb"([0-9]+)\s+[0-9]+\s+R", m.group(1)))
            if refs and refs not in seen and all(r in streams for r in refs):
                seen.add(refs)
                pages.append(b"\n".join(streams[r] for r in refs))
    return pages


def _literal(s, i):
    """Read a literal string starting after '(' at s[i]; return (bytes, next index)."""
    out, depth = bytearray(), 1
    while i < len(s):
        c = s[i]
        if c == 0x5C:  # backslash
            n = s[i + 1]
            if 0x30 <= n <= 0x37:
                j, k = i + 1, 0
                while j < len(s) and j < i + 4 and 0x30 <= s[j] <= 0x37:
                    k, j = k * 8 + s[j] - 0x30, j + 1
                out.append(k & 0xFF)
                i = j
                continue
            if n in b"\r\n":
                i += 2
                continue
            out.append({0x6E: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12}.get(n, n))
            i += 2
            continue
        if c == 0x28:
            depth += 1
        elif c == 0x29:
            depth -= 1
            if depth == 0:
                return bytes(out), i + 1
        out.append(c)
        i += 1
    raise ValueError("unterminated PDF string")


_TOKEN = re.compile(rb"\s*(?:%[^\r\n]*|(\()|(\[)|(\])|(<<|>>)|(<[0-9A-Fa-f\s]*>)|(/[^\s/\[\]()<>{}%]*)|([^\s/\[\]()<>{}%]+))")


def _tokens(s):
    i = 0
    while i < len(s):
        m = _TOKEN.match(s, i)
        if not m or m.end() == i:
            i += 1
            continue
        i = m.end()
        if m.group(1):
            text, i = _literal(s, i)
            yield "str", text
        elif m.group(2):
            yield "[", None
        elif m.group(3):
            yield "]", None
        elif m.group(5):
            yield "hex", m.group(5)
        elif m.group(6):
            yield "name", m.group(6)
        elif m.group(7):
            word = m.group(7)
            yield ("num", float(word)) if re.fullmatch(rb"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)", word) else ("op", word)


def pdf_text_runs(stream):
    """(x, y, text) for each text-showing operator in one content stream.

    The position is the text matrix origin when the string is shown. Glyph
    advances inside a run are not tracked, which is enough for tables whose
    cells each start with their own positioning operator.
    """
    runs = []
    tm = lm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    leading, operands, array = 0.0, [], None

    def move(tx, ty):
        a, b, c, d, e, f = lm
        return [a, b, c, d, e + tx * a + ty * c, f + tx * b + ty * d]

    for kind, value in _tokens(stream):
        if kind == "[":
            array = []
            continue
        if kind == "]":
            operands.append(("array", array))
            array = None
            continue
        if array is not None:
            if kind == "str":
                array.append(value)
            continue
        if kind != "op":
            operands.append((kind, value))
            continue
        op = value
        nums = [v for k, v in operands if k == "num"]
        if op == b"BT":
            tm = lm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        elif op == b"Tm" and len(nums) >= 6:
            tm = lm = nums[-6:]
        elif op in (b"Td", b"TD") and len(nums) >= 2:
            if op == b"TD":
                leading = -nums[-1]
            tm = lm = move(nums[-2], nums[-1])
        elif op == b"TL" and nums:
            leading = nums[-1]
        elif op in (b"T*", b"'", b'"'):
            tm = lm = move(0.0, -leading)
        if op in (b"Tj", b"'", b'"', b"TJ"):
            parts = [v for k, v in operands if k == "str"]
            for k, v in operands:
                if k == "array":
                    parts.extend(v)
            runs.append((tm[4], tm[5], b"".join(parts).decode("latin-1")))
        operands = []
    return runs


# APR-DRG tables ------------------------------------------------------------------

_WEIGHT = re.compile(r"[0-9]+\.[0-9]{4}")
_PERCENT = re.compile(r"[0-9]+%")
UNGROUPABLE = (955, 956)


def _weight_row(cells):
    """True when the cells after the DRG and severity carry a relative weight.

    The weight is a four-decimal number. A DRG the state does not price shows
    '-' in place of the weight (v43 does this for 772); such a row still lists
    the pair and is kept when a percentage column follows the '-'.
    """
    rest = cells[2:]
    if any(_WEIGHT.fullmatch(c) for c in rest):
        return True
    return any(c == "-" and any(_PERCENT.fullmatch(d) for d in rest[i + 1:]) for i, c in enumerate(rest))


def read_pa_apr_table(raw_root, source, min_rows=MIN_ROWS):
    """{(drg, soi)} from one Pennsylvania Medical Assistance APR-DRG weight table.

    A table row starts with a three-digit DRG and a severity digit and carries a
    four-decimal relative weight, or '-' for a DRG without a state weight. The
    two ungroupable DRGs, 955 and 956, have no severity level and are kept with
    severity 0. Only the DRG and severity are kept; the description column is
    never stored.

    The table must list every DRG at exactly severities 1-4 (955 and 956 at 0
    only), hold at least min_rows pairs and, when the pin gives "rows", exactly
    that many.
    """
    pairs = set()
    for stream in _pdf_pages(checked(raw_root, source)):
        lines = {}
        for x, y, text in pdf_text_runs(stream):
            if text.strip():
                lines.setdefault(round(y, 1), []).append((x, text.strip()))
        for cells in lines.values():
            cells = [t for _, t in sorted(cells)]
            if len(cells) < 3 or not re.fullmatch(r"[0-9]{3}", cells[0]):
                continue
            if re.fullmatch(r"[1-4]", cells[1]) and _weight_row(cells):
                pairs.add((int(cells[0]), int(cells[1])))
            elif int(cells[0]) in UNGROUPABLE and any(_PERCENT.fullmatch(c) for c in cells[2:]):
                pairs.add((int(cells[0]), 0))  # ungroupable rows carry no severity level
    levels = {}
    for drg, soi in pairs:
        levels.setdefault(drg, set()).add(soi)
    odd = sorted(d for d, s in levels.items() if s != ({0} if d in UNGROUPABLE else {1, 2, 3, 4}))
    if odd:
        raise ValueError(f"{source['id']}: DRGs without exactly severities 1-4 (0 for 955/956): {odd[:10]}")
    if len(pairs) < min_rows:
        raise ValueError(f"{source['id']}: read {len(pairs)} DRG–severity rows, expected at least {min_rows}")
    if source.get("rows") is not None and len(pairs) != source["rows"]:
        raise ValueError(f"{source['id']}: read {len(pairs)} DRG–severity rows, expected exactly {source['rows']}")
    return pairs


class Licensed:
    def __init__(self, sources, apr):
        self.sources = sources
        self.apr = apr  # version -> {"from", "to", "pairs", "drgs", "source"}

    def versions_at(self, day):
        """Grouper versions in effect on day, clamped to the pinned span; all overlapping WINDOW when day is None."""
        if not self.apr:
            return []
        if day is None:
            lo, hi = WINDOW
            return [v for v, t in self.apr.items() if t["from"] <= hi and (t["to"] or "9999") >= lo]
        hits = [v for v, t in self.apr.items() if t["from"] <= day <= (t["to"] or "9999")]
        if hits:
            return hits
        ordered = sorted(self.apr, key=lambda v: self.apr[v]["from"])
        return [ordered[0]] if day < self.apr[ordered[0]]["from"] else [ordered[-1]]


def load(raw_root, sources_path=SOURCES, min_rows=MIN_ROWS):
    sources = load_sources(sources_path)
    apr = {}
    for s in sources:
        if s["kind"] == "apr_drg_pa":
            pairs = read_pa_apr_table(raw_root, s, min_rows)
            apr[s["version"]] = {"from": s["effective_from"], "to": s["effective_to"], "pairs": pairs,
                                 "drgs": {d for d, _ in pairs}, "source": s["id"]}
        else:
            checked(raw_root, s)  # citations: verified, not parsed
    return Licensed(sources, apr)


# Parsing -------------------------------------------------------------------------

def revenue_code(code):
    """Zero-padded four-digit revenue code, or None ('0000' is not a code)."""
    text = (code or "").strip()
    if not re.fullmatch(r"[0-9]{3,4}", text):
        return None
    text = text.zfill(4)
    return None if text == "0000" else text


def apr_parse(code):
    """(drg, soi) with soi None for a bare base DRG, or None when unreadable.

    'PAAPRDRG1392', '139-2', '139.2', 'APR 139 SOI 2', "'1-1" and '1392' give
    (139, 2) or (1, 1). A bare number of two to five digits, or one glued to a
    state-prefixed name ('PAAPRDRG1392'), is a packed DRG×10+severity; a bare
    number whose last digit cannot be a severity (5–9), such as '139', is the
    base DRG alone. Any other APR prefix ('APR-DRG 194', 'APR DRG 140',
    'APRDRG720') names the base DRG: its number of up to three digits (one
    leading zero allowed) is never unpacked, and a longer number is unreadable.
    """
    text = (code or "").strip().lstrip("'’").strip().upper()
    prefix = _APR_PREFIX.match(text)
    packed = not prefix.group("name") or (prefix.group("state") and not prefix.group("sep"))
    text = text[prefix.end():].strip()
    m = _APR_PAIR.fullmatch(text)
    if m:
        drg, soi = int(m.group(1)), int(m.group(2))
    elif not packed:
        if not _APR_BASE.fullmatch(text):
            return None
        drg, soi = int(text), None
    elif _APR_PACKED.fullmatch(text):
        if text[-1] in "01234":
            drg, soi = int(text[:-1]), int(text[-1])
        elif len(text) <= 3:
            drg, soi = int(text), None
        else:
            return None
    else:
        return None
    if not 1 <= drg <= 999 or (soi == 0 and drg not in (955, 956)):
        return None
    return drg, soi


def apr_key(drg, soi):
    return f"APR-DRG:{drg:03d}" + ("" if soi is None else f"-{soi}")


def cdt_code(code):
    text = (code or "").strip().upper()
    return text if re.fullmatch(r"D[0-9]{4}", text) else None


# Contract ------------------------------------------------------------------------

def classify(obj, system, code, day):
    """Return (outcome, key) for one occurrence; key is None when malformed."""
    if system == "RC":
        rc = revenue_code(code)
        return ("unverifiable", "RC:" + rc) if rc else ("malformed", None)
    if system == "CDT":
        cdt = cdt_code(code)
        return ("unverifiable", "CDT:" + cdt) if cdt else ("malformed", None)
    if system == "APR-DRG":
        parsed = apr_parse(code)
        if parsed is None:
            return "malformed", None
        drg, soi = parsed
        key = apr_key(drg, soi)
        if not obj.apr:
            return "unverifiable", key

        def listed(version):
            t = obj.apr[version]
            return drg in t["drgs"] if soi is None else (drg, soi) in t["pairs"]

        if any(listed(v) for v in obj.versions_at(day)):
            return "valid", key
        if any(listed(v) for v in obj.apr):
            return "not_in_effect", key
        return "unlisted", key
    return "unknown_system", None


def apr_block(drg):
    for lo, hi, mdc, label in APR_BLOCKS:
        if lo <= drg <= hi:
            return mdc, label
    return None, None


def rc_meaning(code):
    group = code[:3]
    out = {"group": group + "x"}
    if code in RC_SPECIAL:
        out["label"] = RC_SPECIAL[code]
    elif group in RC_GROUPS:
        out["label"] = RC_GROUPS[group]
    out["label_source"] = "The Valley Desk" if "label" in out else None
    return {k: v for k, v in out.items() if v is not None}


def cdt_meaning(code):
    for lo, hi, label in CDT_RANGES:
        if lo <= code <= hi:
            return {"range": f"{lo}–{hi}", "label": label, "label_source": "The Valley Desk"}
    return {}


def meaning(obj, key):
    """Public meaning for one key: code parts and our own labels; never a licensed descriptor."""
    system, code = key.split(":", 1)
    if system == "RC":
        return rc_meaning(code)
    if system == "CDT":
        return cdt_meaning(code)
    if system == "APR-DRG":
        drg_text, _, soi_text = code.partition("-")
        drg = int(drg_text)
        out = {"drg": drg_text}
        if soi_text:
            out["severity"] = int(soi_text)
            out["severity_label"] = SEVERITY[int(soi_text)]
        mdc, label = apr_block(drg)
        if mdc:
            out["mdc"] = mdc
        if label:
            out["label"] = label
            out["label_source"] = "The Valley Desk"
        if obj is not None and obj.apr:
            soi = int(soi_text) if soi_text else None
            out["versions"] = sorted(v for v, t in obj.apr.items()
                                     if (drg in t["drgs"] if soi is None else (drg, soi) in t["pairs"]))
            out["sources"] = sorted({obj.apr[v]["source"] for v in out["versions"]})
        return out
    return {}
