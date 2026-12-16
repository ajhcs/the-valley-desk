"""CMS and TRICARE payment groupers reported in price files: APC, HIPPS, IRF CMG and TRICARE DRG.

The pinned releases are listed in sources-cms_groupers.json:

  APC       the OPPS Pricer source release (apc-rate-2025.csv and
            apc-rate-2026.csv: APC number, status indicator, effective date,
            national payment rate and coinsurance). The OPPS Addendum A files,
            which also carry APC titles, sit behind the CMS AMA licence page and
            are not used, so APC meanings have no title.
  HIPPS     the CMS HIPPS Code Master List (every SNF, home health and IRF
            HIPPS code with its effective dates, Medicare payment-through date
            and CMS definition).
  IRF CMG   the CMG relative weight and length-of-stay tables of the FY 2025,
            FY 2026 and FY 2027 IRF PPS data files.
  TRIS-DRG  the TRICARE/CHAMPUS DRG Weights and Threshold Summary for CY 2025.
            The CY 2026 table sits behind the health.mil CPT-Agreement page and
            is not pinned.

classify(obj, system, code, day) gives one outcome per occurrence:

  APC       '1511', '0701', '701' (a number that lost its leading zero) and
            'APC 5012' read as a four-digit APC; anything else is malformed.
              valid          listed in the calendar year's Pricer table with an
                             effective date on or before `day` (a day after the
                             release's last quarter, 2026-09-30, is judged by the
                             table for its year as last released)
              not_in_effect  listed that year, but only from a later date
              unverifiable   not in that year's table, or `day` falls in a year
                             with no pinned table. The Pricer table leaves out
                             some APCs for reasons the file does not record
                             (9035, for example, is in the 2025 table and not
                             the 2026 table; 9138 is in neither), and APCs
                             dropped from a year are absent too. Without
                             Addendum A the cases cannot be told apart, so
                             there is no unlisted outcome.
  HIPPS     five letters or digits.
              valid          a Master List period covers `day` (code effective
                             and, when a Medicare payment-through date is set,
                             not after it). An IRF code (A–D plus a four-digit
                             CMG) must also have its CMG in the IRF table of the
                             fiscal year holding `day`, when that year is pinned.
              not_in_effect  listed, but no period covers `day`
              unlisted       not on the Master List
  CMG       an IRF code with its tier letter ('A0101', as every file in the
            scan reports it) is a HIPPS code and is classified as HIPPS. A bare
            CMG ('0101') is checked against the IRF table of the fiscal year
            holding `day`: valid when listed, not_in_effect when listed only in
            another pinned year or in the Master List, unlisted otherwise, and
            unverifiable when no pinned fiscal year holds `day`. A bare '9999'
            is not a CMG in any IRF table; the only Master List code ending in
            9999 is A9999, the IRF default code, so '9999' is classified as
            HIPPS A9999 (valid while A9999 is in effect).
  TRIS-DRG  '1', '001' and 'DRG 001' read as a three-digit DRG.
              valid          listed in the calendar year's TRICARE table
              not_in_effect  listed only in another pinned year
              unlisted       in no pinned year, with `day` in a pinned year
              unverifiable   `day` falls in a year with no pinned table (all of
                             2026), or an undated code not in any pinned year

The plain "DRG" system is not handled here: route_drg() tells build.py whether a
code is an MS-DRG number (one to three digits, to go to the existing MS-DRG
check) or an IRF HIPPS code (to come here as CMG). A four-digit code with a
leading zero ('0114', '0250') has the revenue-code shape, not the MS-DRG one,
and is not routed. drg_overrides() lists the (file, code) pairs whose plain-DRG
label is wrong on the file's own lines, with the outcome build.py should give
them instead.

The TRICARE table's unlabelled column after the weight holds '*' or '#'. The
pinned file defines neither symbol, so it is published as is (low_volume_flag)
with no interpretation.

A day of None means "in effect at any time in WINDOW", the undated window
build.py uses. Keys look like "APC:5012", "HIPPS:A0101", "CMG:0101" and
"TRIS-DRG:470". Standard library only.
"""

import csv
from datetime import date
from decimal import Decimal
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources-cms_groupers.json"
WINDOW = ("2025-01-01", "2026-12-15")  # build.WINDOW

SYSTEMS = frozenset({"APC", "HIPPS", "CMG", "TRIS-DRG"})
ROUTED = frozenset({"DRG"})  # build.py routes these with route_drg()

# Floors that catch a truncated or misread table; tests lower them for small fixtures.
MIN_ROWS = {"opps_apc_rates": 900, "tricare_drg": 800, "irf_cmg": 95, "hipps_master": 30000}

IRF_TIERS = {"A": "none", "B": "tier1", "C": "tier2", "D": "tier3"}  # HIPPS first letter → CMG weight column
TIER_COLUMNS = ("tier1", "tier2", "tier3", "none")
IRF_CODE = re.compile(r"[A-D][0-9]{4}")
HIPPS_CODE = re.compile(r"[A-Z0-9]{5}")


# Pinned files ------------------------------------------------------------------------

def load_sources(path=SOURCES):
    return json.loads(Path(path).read_text())


def checked(raw_root, source):
    """Return the file path after verifying bytes and SHA-256 (as vocab.checked does)."""
    path = Path(raw_root) / source["path"]
    data = path.read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: file differs from sources-cms_groupers.json")
    return path


def read_member(path, member):
    """Bytes of `member`; 'outer.zip/inner/path' reads through one nested archive."""
    with ZipFile(path) as z:
        if ".zip/" in member:
            outer, inner = member.split(".zip/", 1)
            with ZipFile(io.BytesIO(z.read(outer + ".zip"))) as nested:
                return nested.read(inner)
        return z.read(member)


def text(data):
    """Decode a CMS CSV: UTF-8 (with or without BOM), else Windows-1252."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="strict")


def mdy(value):
    """M/D/YYYY to an ISO date; blank to None."""
    value = (value or "").strip()
    if not value:
        return None
    m = re.fullmatch(r"([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})", value)
    if not m:
        raise ValueError(f"unreadable date {value!r}")
    mo, d, y = (int(x) for x in m.groups())
    return date(y, mo, d).isoformat()


def ymd8(value):
    m = re.fullmatch(r"([0-9]{4})([0-9]{2})([0-9]{2})", value.strip())
    if not m:
        raise ValueError(f"unreadable date {value!r}")
    return date(*(int(x) for x in m.groups())).isoformat()


def dec(value, places):
    """A decimal string rounded half-up to `places` (binary float noise in spreadsheets is removed)."""
    q = Decimal(1).scaleb(-places)
    return str(Decimal(value.strip()).quantize(q, rounding="ROUND_HALF_UP"))


def xlsx_rows(data):
    """Rows of the first worksheet as {column letter: text}. Shared and inline strings only."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    t = "{%s}t" % ns["m"]
    with ZipFile(io.BytesIO(data)) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(x.text or "" for x in si.iter(t)))
        sheets = sorted((n for n in z.namelist() if re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml", n)),
                        key=lambda n: int(re.search(r"([0-9]+)\.xml$", n).group(1)))
        root = ET.fromstring(z.read(sheets[0]))
    out = []
    for row in root.iter("{%s}row" % ns["m"]):
        cells = {}
        for c in row.findall("m:c", ns):
            kind, v = c.get("t"), c.find("m:v", ns)
            if kind == "s":
                value = shared[int(v.text)]
            elif kind == "inlineStr":
                value = "".join(x.text or "" for x in c.iter(t))
            else:
                value = v.text if v is not None and v.text is not None else ""
            cells[re.sub(r"[0-9]+$", "", c.get("r"))] = value
        out.append(cells)
    return out


# Readers ------------------------------------------------------------------------------

def read_apc_rates(raw_root, source, min_rows=None):
    """{year: {apc: [entry, ...]}} from the Pricer's apc-rate-YEAR.csv tables, entries sorted by effective date."""
    path = checked(raw_root, source)
    with ZipFile(path) as z:
        names = [n for n in z.namelist()
                 if re.search(r"opps-pricer-application-[0-9.]+-sources\.zip$", n) and not n.startswith("__MACOSX/")]
        if len(names) != 1:
            raise ValueError(f"{source['id']}: expected one application sources archive, found {names}")
        inner = z.read(names[0])
    floor = MIN_ROWS["opps_apc_rates"] if min_rows is None else min_rows
    years = {}
    with ZipFile(io.BytesIO(inner)) as z:
        for year in source["years"]:
            table = {}
            reader = csv.DictReader(io.StringIO(text(z.read(f"apc-rate-{year}.csv"))))
            if reader.fieldnames != ["apc", "statusIndicator", "effectiveDate", "paymentRate",
                                     "nationalCoinsurance", "minimumCoinsurance"]:
                raise ValueError(f"{source['id']}: unexpected apc-rate-{year}.csv header {reader.fieldnames}")
            for row in reader:
                if not re.fullmatch(r"[0-9]{5}", row["apc"]):
                    raise ValueError(f"{source['id']}: unreadable APC {row['apc']!r}")
                entry = {"effective": ymd8(row["effectiveDate"]), "status_indicator": row["statusIndicator"].strip(),
                         "payment_rate": dec(row["paymentRate"], 2),
                         "national_coinsurance": dec(row["nationalCoinsurance"], 2),
                         "minimum_coinsurance": dec(row["minimumCoinsurance"], 2)}
                if entry["effective"][:4] != str(year):
                    raise ValueError(f"{source['id']}: {row['apc']} effective {entry['effective']} outside {year}")
                table.setdefault(f"{int(row['apc']):04d}", []).append(entry)
            if len(table) < floor:
                raise ValueError(f"{source['id']}: only {len(table)} APCs read for {year}")
            for entries in table.values():
                entries.sort(key=lambda e: e["effective"])
            years[str(year)] = table
    return years


def read_tricare(raw_root, source, min_rows=None):
    """{drg: {title, weight, low_volume_flag, post_acute, special_pay, arithmetic_mean_los, geometric_mean_los, short_stay_threshold}}.

    low_volume_flag is the raw '*' or '#' from the unlabelled column after the
    weight, or None when blank. The pinned file has no legend for either symbol,
    so no interpretation is attached.
    """
    rows = xlsx_rows(checked(raw_root, source).read_bytes())
    head_at = next((i for i, r in enumerate(rows) if r.get("A", "").strip().upper() == "DRG NUMBER"), None)
    if head_at is None:
        raise ValueError(f"{source['id']}: no 'DRG Number' header")
    col = {v.strip().upper(): k for k, v in rows[head_at].items()}
    need = ("POST ACUTE", "SPECIAL PAY", "DESCRIPTION", "TRICARE WEIGHT", "ARITHMETIC MEAN LOS",
            "GEOMETRIC MEAN LOS", "SHORT STAY THRESHOLD")
    if any(n not in col for n in need):
        raise ValueError(f"{source['id']}: header lacks {[n for n in need if n not in col]}")
    weight_col = col["TRICARE WEIGHT"]
    flag_col = chr(ord(weight_col) + 1)  # the unlabelled column after the weight holds * or #
    if flag_col in col.values():
        raise ValueError(f"{source['id']}: expected an unlabelled flag column after the weight")
    out = {}
    for r in rows[head_at + 1:]:
        number = r.get("A", "").strip()
        if not number:
            continue
        if not re.fullmatch(r"[0-9]{1,3}", number):
            raise ValueError(f"{source['id']}: unreadable DRG {number!r}")
        drg = f"{int(number):03d}"
        if drg in out:
            raise ValueError(f"{source['id']}: DRG {drg} listed twice")
        flag = r.get(flag_col, "").strip()
        if flag not in ("", "*", "#"):
            raise ValueError(f"{source['id']}: unexpected flag {flag!r} for {drg}")
        yes_no = {"YES": True, "NO": False}
        out[drg] = {"title": r[col["DESCRIPTION"]].strip(), "weight": dec(r[weight_col], 4),
                    "low_volume_flag": flag or None,
                    "post_acute": yes_no[r[col["POST ACUTE"]].strip().upper()],
                    "special_pay": yes_no[r[col["SPECIAL PAY"]].strip().upper()],
                    "arithmetic_mean_los": dec(r[col["ARITHMETIC MEAN LOS"]], 1),
                    "geometric_mean_los": dec(r[col["GEOMETRIC MEAN LOS"]], 1),
                    "short_stay_threshold": int(Decimal(r[col["SHORT STAY THRESHOLD"]].strip()))}
    if len(out) < (MIN_ROWS["tricare_drg"] if min_rows is None else min_rows):
        raise ValueError(f"{source['id']}: only {len(out)} DRGs read")
    return out


def read_irf(raw_root, source, min_rows=None):
    """{cmg: {description, weights: {tier: str}, alos: {tier: int}}} from one fiscal year's CMG table."""
    rows = list(csv.reader(io.StringIO(text(read_member(checked(raw_root, source), source["member"])))))
    head_at = next((i for i, r in enumerate(rows) if r and r[0].strip().upper() == "CMG"), None)
    if head_at is None:
        raise ValueError(f"{source['id']}: no CMG header")
    head = rows[head_at]
    below = rows[head_at + 1] if head_at + 1 < len(rows) else []
    two_rows = bool(below) and not re.fullmatch(r"[0-9]{4}", below[0].strip())  # FY2026+ split the tier names onto a second row
    labels = [re.sub(r"\s+", " ", head[j] + " " + (below[j] if two_rows else "")).strip().upper() for j in range(2, 10)]
    expected = ["TIER 1", "TIER 2", "TIER 3", "NONE"] * 2
    if (not all(label.endswith(e) for label, e in zip(labels, expected))
            or not labels[0].startswith("RELATIVE WEIGHT") or not labels[4].startswith("AVERAGE LENGTH OF STAY")):
        raise ValueError(f"{source['id']}: unexpected CMG header {labels}")
    out = {}
    for r in rows[head_at + 1:]:
        if not r or not re.fullmatch(r"[0-9]{4}", r[0].strip()):
            continue
        cmg = r[0].strip()
        if cmg in out:
            raise ValueError(f"{source['id']}: CMG {cmg} listed twice")
        out[cmg] = {"description": re.sub(r"\s+", " ", r[1]).strip(),
                    "weights": {t: dec(v, 4) for t, v in zip(TIER_COLUMNS, r[2:6])},
                    "alos": {t: int(Decimal(v.strip())) for t, v in zip(TIER_COLUMNS, r[6:10])}}
    if len(out) < (MIN_ROWS["irf_cmg"] if min_rows is None else min_rows):
        raise ValueError(f"{source['id']}: only {len(out)} CMGs read")
    return out


def read_hipps(raw_root, source, min_rows=None):
    """{code: [period, ...]} from the Master List; a code can have several periods with different definitions."""
    rows = list(csv.reader(io.StringIO(text(read_member(checked(raw_root, source), source["member"])))))
    head = [c.strip().upper() for c in rows[0]]
    if head[:6] != ["HIPPS CODE", "CODE EFFECTIVE FROM DATE", "CODE EFFECTIVE THROUGH DATE",
                    "MEDICARE PAYMENT THROUGH DATE", "PAYMENT SYSTEM INDICATOR", "DESCRIPTION"]:
        raise ValueError(f"{source['id']}: unexpected Master List header {rows[0][:6]}")
    out, n = {}, 0
    for r in rows[1:]:
        if not r or not r[0].strip():
            continue
        code = r[0].strip().upper()
        if not HIPPS_CODE.fullmatch(code):
            raise ValueError(f"{source['id']}: unreadable HIPPS code {code!r}")
        start = mdy(r[1])
        if start is None:
            raise ValueError(f"{source['id']}: {code} has no effective date")
        out.setdefault(code, []).append({"from": start, "through": mdy(r[2]), "payment_through": mdy(r[3]),
                                         "setting": r[4].strip(), "description": re.sub(r"\s+", " ", r[5]).strip()})
        n += 1
    if n < (MIN_ROWS["hipps_master"] if min_rows is None else min_rows):
        raise ValueError(f"{source['id']}: only {n} HIPPS rows read")
    for periods in out.values():
        periods.sort(key=lambda p: (p["from"], p["through"] or "9999"))
    return out


# Vocabulary -----------------------------------------------------------------------------

class Groupers:
    def __init__(self, raw_root, sources, min_rows=None):
        floor = MIN_ROWS | (min_rows or {})
        self.sources = sources
        self.apc, self.apc_source = {}, None
        self.tricare, self.tricare_source = {}, {}
        self.irf, self.irf_range, self.irf_source = {}, {}, {}
        self.hipps, self.hipps_source = {}, None
        for s in sources:
            kind = s["kind"]
            if kind == "opps_apc_rates":
                if self.apc:
                    raise ValueError("more than one OPPS Pricer release is pinned")
                self.apc = read_apc_rates(raw_root, s, floor[kind])
                self.apc_source = s["id"]
            elif kind == "tricare_drg":
                self.tricare[str(s["year"])] = read_tricare(raw_root, s, floor[kind])
                self.tricare_source[str(s["year"])] = s["id"]
            elif kind == "irf_cmg":
                fy = str(s["fiscal_year"])
                self.irf[fy] = read_irf(raw_root, s, floor[kind])
                self.irf_range[fy] = (s["effective_from"], s["effective_to"])
                self.irf_source[fy] = s["id"]
            elif kind == "hipps_master":
                if self.hipps:
                    raise ValueError("more than one HIPPS Master List is pinned")
                self.hipps = read_hipps(raw_root, s, floor[kind])
                self.hipps_source = s["id"]
            else:
                raise ValueError(f"{s['id']}: unknown kind {kind}")

    def irf_years_at(self, day):
        """Pinned fiscal years whose range holds `day`, or that overlap WINDOW when day is None."""
        lo, hi = (day, day) if day else WINDOW
        return [fy for fy, (start, end) in sorted(self.irf_range.items()) if start <= hi and end >= lo]

    def hipps_in_effect(self, code, day):
        lo, hi = (day, day) if day else WINDOW
        for p in self.hipps.get(code, ()):
            end = min(x for x in (p["through"], p["payment_through"], "9999-12-31") if x)
            if p["from"] <= hi and end >= lo:
                return True
        return False


def load(raw_root, sources=None, min_rows=None):
    return Groupers(raw_root, load_sources() if sources is None else sources, min_rows)


# Shapes -------------------------------------------------------------------------------

def apc_number(code):
    """Four-digit APC for '5012', '0701', '701', '00701' or 'APC 5012', else None."""
    t = re.sub(r"^APC[\s:#-]*", "", (code or "").strip().upper())
    if not re.fullmatch(r"[0-9]{1,5}", t) or not 1 <= int(t) <= 9999:
        return None
    return f"{int(t):04d}"


def drg_number(code):
    """Three-digit DRG for '1', '001', 'DRG 001' or 'TRIS-DRG 001', else None."""
    t = re.sub(r"^(TRIS-?DRG|TRICARE[\s-]?DRG|MS-?DRG|DRG)[\s:#-]*", "", (code or "").strip().upper())
    if not re.fullmatch(r"[0-9]{1,4}", t) or not 1 <= int(t) <= 999:
        return None
    return f"{int(t):03d}"


def cmg_shape(code):
    """('HIPPS', 'A0101') for a tiered IRF code, ('CMG', '0101') for a bare CMG, else (None, None)."""
    t = re.sub(r"^CMG[\s:#-]*", "", (code or "").strip().upper())
    if IRF_CODE.fullmatch(t):
        return "HIPPS", t
    if re.fullmatch(r"[0-9]{3,4}", t) and int(t) >= 101:
        return "CMG", t.zfill(4)
    return None, None


def route_drg(code):
    """Where build.py should send a code reported under the plain 'DRG' system.

    'CMG' for an IRF HIPPS code such as 'A0101' (classify it here with system
    'CMG'); 'MS-DRG' for a one- to three-digit number from 1 to 999 ('1',
    '030', 'DRG 470'; use the existing MS-DRG check); None otherwise
    (malformed). MS-DRGs have at most three digits, so a four-digit code with a
    leading zero ('0114', '0250'), which has the revenue-code shape, is None.
    """
    t = (code or "").strip().upper()
    if IRF_CODE.fullmatch(t):
        return "CMG"
    t = re.sub(r"^(MS-?DRG|DRG)[\s:#-]*", "", t)
    if re.fullmatch(r"[0-9]{1,3}", t) and 1 <= int(t) <= 999:
        return "MS-DRG"
    return None


# Per-file overrides for plain 'DRG' codes whose label is wrong on the file's own lines.
# Each was confirmed in observe-3 and in the file's archived rows; cms_groupers.md gives the evidence.
_PSYCH_RC = "psychiatric room-and-board per-diem line labelled DRG; the code is revenue code {rc}, not an MS-DRG"
_LAWRENCE = ("single supply-item charge line whose revenue-code field holds the text 'DRG'; an MS-DRG "
             "does not describe a supply item, so the number under DRG is not one")
_DRG_OVERRIDES = {
    # Buttonwood Behavioral Health Hospital: all 36 rows are inpatient psych room-and-board, per diem.
    ("234c5d42a7c5ea57", "114"): ("unverifiable", "RC:0114", _PSYCH_RC.format(rc="0114")),
    ("234c5d42a7c5ea57", "124"): ("unverifiable", "RC:0124", _PSYCH_RC.format(rc="0124")),
    # Northbrook Behavioral Health Hospital: all 56 rows are inpatient psych room-and-board, per diem.
    ("8147c7a5327bc38e", "114"): ("unverifiable", "RC:0114", _PSYCH_RC.format(rc="0114")),
    ("8147c7a5327bc38e", "124"): ("unverifiable", "RC:0124", _PSYCH_RC.format(rc="0124")),
    # Lawrence Rehabilitation Hospital: IV sets, needles, tubing, a gown and a kit.
    **{("c01b1e8d0979f48d", code): ("malformed", None, _LAWRENCE)
       for code in ("006", "024", "030", "032", "033", "040", "403", "422", "704", "721", "750", "921", "950")},
}


def drg_overrides():
    """{(file_id, code as reported): (outcome, key, reason)} for plain-DRG codes that are not DRGs.

    build.py applies these before route_drg(). The key is None for a malformed
    code. Returns a fresh copy each call.
    """
    return dict(_DRG_OVERRIDES)


# Classification -----------------------------------------------------------------------

def _classify_apc(obj, code, day):
    apc = apc_number(code)
    if apc is None:
        return "malformed", None
    key = "APC:" + apc
    if day is None:
        lo, hi = WINDOW
        live = any(e["effective"] <= hi for y, t in obj.apc.items() if lo[:4] <= y <= hi[:4] for e in t.get(apc, ()))
        return ("valid" if live else "unverifiable"), key
    entries = obj.apc.get(day[:4], {}).get(apc)
    if not entries:
        return "unverifiable", key  # the Pricer table omits some APCs for unrecorded reasons (see the module notes)
    return ("valid" if entries[0]["effective"] <= day else "not_in_effect"), key


def _classify_hipps(obj, code, day):
    key = "HIPPS:" + code
    if code not in obj.hipps:
        return "unlisted", key
    if not obj.hipps_in_effect(code, day):
        return "not_in_effect", key
    if IRF_CODE.fullmatch(code) and any(p["setting"] == "IRF" for p in obj.hipps[code]) and code[1:] != "9999":
        years = obj.irf_years_at(day)
        if years and not any(code[1:] in obj.irf[fy] for fy in years):
            return "not_in_effect", key
    return "valid", key


def _classify_cmg(obj, cmg, day):
    key = "CMG:" + cmg
    years = obj.irf_years_at(day)
    if not years:
        return "unverifiable", key
    if any(cmg in obj.irf[fy] for fy in years):
        return "valid", key
    if any(cmg in t for t in obj.irf.values()) or any(t + cmg in obj.hipps for t in IRF_TIERS):
        return "not_in_effect", key
    return "unlisted", key


def _classify_tricare(obj, code, day):
    drg = drg_number(code)
    if drg is None:
        return "malformed", None
    key = "TRIS-DRG:" + drg
    if day is None:
        lo, hi = WINDOW
        live = [y for y in obj.tricare if lo[:4] <= y <= hi[:4]]
        return ("valid" if any(drg in obj.tricare[y] for y in live) else "unverifiable"), key
    table = obj.tricare.get(day[:4])
    if table is None:
        return "unverifiable", key
    if drg in table:
        return "valid", key
    return ("not_in_effect" if any(drg in t for t in obj.tricare.values()) else "unlisted"), key


def classify(obj, system, code, day):
    """Return (outcome, key) for one occurrence. key is None for malformed codes."""
    if system not in SYSTEMS:
        return "unknown_system", None
    if system == "APC":
        return _classify_apc(obj, code, day)
    if system == "TRIS-DRG":
        return _classify_tricare(obj, code, day)
    if system == "HIPPS":
        t = (code or "").strip().upper()
        return _classify_hipps(obj, t, day) if HIPPS_CODE.fullmatch(t) else ("malformed", None)
    kind, t = cmg_shape(code)  # CMG
    if kind == "HIPPS":
        return _classify_hipps(obj, t, day)
    if kind == "CMG":
        if t == "9999":  # not a CMG; the IRF default code A9999 is the only Master List code ending 9999
            return _classify_hipps(obj, "A9999", day)
        return _classify_cmg(obj, t, day)
    return "malformed", None


# Meaning --------------------------------------------------------------------------------

def _irf_years(obj, cmg, tier=None):
    out = {}
    for fy, table in sorted(obj.irf.items()):
        rec = table.get(cmg)
        if not rec:
            continue
        if tier is None:
            out["FY" + fy] = {"description": rec["description"], "relative_weight": rec["weights"],
                              "average_length_of_stay": rec["alos"], "source": obj.irf_source[fy]}
        else:
            # Special CMGs (5001–5104) carry a weight only in the no-tier column.
            column = tier if Decimal(rec["weights"][tier]) or cmg < "5000" else "none"
            out["FY" + fy] = {"description": rec["description"], "relative_weight": rec["weights"][column],
                              "average_length_of_stay": rec["alos"][column], "weight_column": column,
                              "source": obj.irf_source[fy]}
    return out


def meaning(obj, key):
    """Public meaning for one key: payment rates, weights, titles and CMS definitions. No licensed text."""
    system, _, code = key.partition(":")
    if system == "APC":
        years = {y: t[code] for y, t in sorted(obj.apc.items()) if code in t}
        if not years:
            return {}
        return {"system": "APC", "apc": code, "calendar_years": years, "source": obj.apc_source}
    if system == "TRIS-DRG":
        editions = {"CY" + y: t[code] | {"source": obj.tricare_source[y]} for y, t in sorted(obj.tricare.items()) if code in t}
        return {"system": "TRICARE DRG", "drg": code, "calendar_years": editions} if editions else {}
    if system == "HIPPS":
        periods = obj.hipps.get(code)
        if not periods:
            return {}
        out = {"system": "HIPPS", "code": code, "setting": periods[-1]["setting"],
               "periods": [{k: p[k] for k in ("from", "through", "payment_through", "description")} for p in periods],
               "source": obj.hipps_source}
        if out["setting"] == "IRF" and IRF_CODE.fullmatch(code) and code[1:] != "9999":
            out["cmg"] = code[1:]
            out["comorbidity_tier"] = IRF_TIERS[code[0]]
            years = _irf_years(obj, code[1:], IRF_TIERS[code[0]])
            if years:
                out["irf_fiscal_years"] = years
        return out
    if system == "CMG":
        years = _irf_years(obj, code)
        return {"system": "IRF CMG", "cmg": code, "irf_fiscal_years": years} if years else {}
    return {}
