"""Read the pinned vocabulary releases listed in sources.json.

Each reader opens the original archive, checks its byte count and SHA-256
against sources.json, and returns plain Python structures. Nothing is
extracted to disk. Readers fail on any unexpected layout rather than guess.
"""

import csv
from datetime import date
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from zipfile import ZipFile

from normalize import ndc_candidates

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources.json"


def load_sources(path=SOURCES):
    return json.loads(Path(path).read_text())


def checked(raw_root, source):
    """Return the archive path after verifying bytes and SHA-256."""
    path = Path(raw_root) / source["path"]
    data = path.read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: archive differs from sources.json")
    return path


def member(archive, pattern):
    """The single archive member whose name matches pattern (case-insensitive)."""
    names = [n for n in archive.namelist() if re.search(pattern, n, re.I)]
    if len(names) != 1:
        raise ValueError(f"expected one member matching {pattern!r}, found {names}")
    return names[0]


def ymd(text):
    """YYYYMMDD or MM/DD/YYYY to an ISO date; blank, zero or 9999 dates to None."""
    text = (text or "").strip()
    if not text or set(text) <= {"0"}:
        return None
    m = re.fullmatch(r"([0-9]{4})([0-9]{2})([0-9]{2})", text) or None
    if m:
        y, mo, d = m.groups()
    else:
        m = re.fullmatch(r"([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})", text)
        if not m:
            raise ValueError(f"unreadable date {text!r}")
        mo, d, y = m.groups()
    if y == "9999":
        return None
    return date(int(y), int(mo), int(d)).isoformat()


# HCPCS Level II ---------------------------------------------------------------

def read_hcpcs(raw_root, source):
    """Codes from one quarterly alpha-numeric file.

    Returns {code: {short, long, added, terminated, action}}. Record types 3
    and 4 are procedure lines; 7 and 8 are modifiers and are skipped. Long
    descriptions continue over type-4 lines in sequence order.
    """
    with ZipFile(checked(raw_root, source)) as z:
        name = member(z, r"_ANWEB[^/]*\.txt$")
        lines = z.read(name).decode("latin-1").splitlines()
    codes = {}
    for line in lines:
        if len(line) < 11:
            continue
        kind = line[10]
        code = line[0:5].strip()
        if kind not in "34":
            continue
        if not re.fullmatch(r"[A-Z][0-9]{4}", code):
            raise ValueError(f"{source['id']}: unexpected HCPCS code {code!r}")
        text = line[11:91].rstrip()
        if kind == "3":
            if code in codes:
                raise ValueError(f"{source['id']}: repeated HCPCS record {code}")
            line = line.ljust(320)
            codes[code] = {"long": text, "short": line[91:119].rstrip(),
                           "added": ymd(line[268:276]), "action_effective": ymd(line[276:284]),
                           "terminated": ymd(line[284:292]), "action": line[292].strip() or None}
        else:
            if code not in codes:
                raise ValueError(f"{source['id']}: continuation before first line for {code}")
            codes[code]["long"] = (codes[code]["long"] + " " + text.strip()).strip()
    return codes


# ASP crosswalk and payment limits ------------------------------------------------

def _csv_table(raw_root, source, pattern, required):
    with ZipFile(checked(raw_root, source)) as z:
        text = z.read(member(z, pattern)).decode("latin-1")
    rows = list(csv.reader(io.StringIO(text)))
    for i, row in enumerate(rows):
        head = [c.strip().upper() for c in row]
        if all(r in head for r in required):
            return head, rows[i + 1:]
    raise ValueError(f"{source['id']}: no header with {required}")


def read_asp_crosswalk(raw_root, source):
    """Rows of (hcpcs, ndc11, hcpcs_dosage, pkg_size, pkg_qty, bill_units, bill_units_pkg)."""
    head, rows = _csv_table(raw_root, source, r"508.*(ASP|Medicare Part B) NDC-HCPCS Crosswalk.*\.csv$",
                            ("BILLUNITSPKG", "HCPCS DOSAGE"))
    col = {h: i for i, h in enumerate(head)}
    ndc_cols = [h for h in head if h in ("NDC", "NDC2", "NDC11")]
    if len(ndc_cols) != 1:
        raise ValueError(f"{source['id']}: expected one NDC column in {head}")
    col["NDC"] = col[ndc_cols[0]]
    out = []
    for row in rows:
        if not any(c.strip() for c in row):
            continue
        row = row + [""] * (len(head) - len(row))
        hcpcs = row[0].strip().upper()
        shape, cands = ndc_candidates(row[col["NDC"]])
        if not re.fullmatch(r"[A-Z0-9][0-9]{3}[0-9A-Z]", hcpcs):
            raise ValueError(f"{source['id']}: unexpected crosswalk code {hcpcs!r}")
        if shape != "hyphenated" and shape != "eleven":
            # Alternate IDs (non-NDC product identifiers) are kept out of the NDC namespace.
            continue
        out.append((hcpcs, cands[0], row[col["HCPCS DOSAGE"]].strip(), row[col["PKG SIZE"]].strip(),
                    row[col["PKG QTY"]].strip(), row[col["BILLUNITS"]].strip(), row[col["BILLUNITSPKG"]].strip()))
    if not out:
        raise ValueError(f"{source['id']}: empty crosswalk")
    return out


def read_asp_limits(raw_root, source):
    """{hcpcs: (dosage, payment_limit)} for one quarter. Amounts stay strings."""
    head, rows = _csv_table(raw_root, source, r"508.*(Payment Limit File|ASP Pricing File).*\.csv$",
                            ("HCPCS CODE", "PAYMENT LIMIT"))
    col = {h: i for i, h in enumerate(head)}
    dosage = next(h for h in head if h.startswith("HCPCS CODE DOSAGE") or h == "DOSAGE")
    out = {}
    for row in rows:
        if not any(c.strip() for c in row):
            continue
        row = row + [""] * (len(head) - len(row))
        code = row[col["HCPCS CODE"]].strip().upper()
        if not re.fullmatch(r"[A-Z0-9][0-9]{3}[0-9A-Z]", code):
            continue  # trailing notes
        out[code] = (row[col[dosage]].strip(), row[col["PAYMENT LIMIT"]].strip())
    return out


def read_asp_awp_codes(raw_root, source):
    """Codes whose quarterly limit is a share of AWP (the 'Vaccine AWP%' or 'Blood AWP%' column), not ASP+6%."""
    head, rows = _csv_table(raw_root, source, r"508.*(Payment Limit File|ASP Pricing File).*\.csv$",
                            ("HCPCS CODE", "PAYMENT LIMIT"))
    col = {h: i for i, h in enumerate(head)}
    awp = [col[h] for h in head if h in ("VACCINE AWP%", "BLOOD AWP%")]
    out = set()
    for row in rows:
        row = row + [""] * (len(head) - len(row))
        code = row[col["HCPCS CODE"]].strip().upper()
        if re.fullmatch(r"[A-Z0-9][0-9]{3}[0-9A-Z]", code) and any(row[i].strip() for i in awp):
            out.add(code)
    return out


# MS-DRG Table 5 -----------------------------------------------------------------

def read_table5(raw_root, source):
    """{drg: {title, mdc, type, weight}} from the correction-notice text where published."""
    with ZipFile(checked(raw_root, source)) as z:
        names = [n for n in z.namelist() if n.lower().endswith(".txt")]
        preferred = [n for n in names if re.search(r"\bCN\b|correction", n, re.I)]
        name = preferred[0] if len(preferred) == 1 else (names[0] if len(names) == 1 else None)
        if name is None:
            raise ValueError(f"{source['id']}: cannot choose Table 5 text among {names}")
        lines = z.read(name).decode("latin-1").splitlines()
    rows = list(csv.reader(lines, delimiter="\t"))
    for i, row in enumerate(rows):
        head = [c.strip().upper() for c in row]
        if head and head[0] == "MS-DRG":
            break
    else:
        raise ValueError(f"{source['id']}: no Table 5 header")
    col = {h: j for j, h in enumerate(head)}
    weight = next((h for h in head if "10% CAP" in h), None) or next(h for h in head if h.startswith("WEIGHT"))
    out = {}
    for row in rows[i + 1:]:
        if not row or not row[0].strip():
            continue
        code = row[0].strip()
        if not re.fullmatch(r"[0-9]{3}", code):
            continue
        out[code] = {"title": row[col["MS-DRG TITLE"]].strip(), "mdc": row[col["MDC"]].strip(),
                     "type": row[col["TYPE"]].strip(), "weight": row[col[weight]].strip()}
    if len(out) < 700:
        raise ValueError(f"{source['id']}: only {len(out)} MS-DRGs read")
    return {"member": name, "drgs": out}


# RBCS ---------------------------------------------------------------------------

def read_rbcs(raw_root, source):
    """({code: {id, ..., added, ended}}, {rbcs_id: labels}) from latest assignments."""
    path = checked(raw_root, source)
    out, families = {}, {}
    with open(path, newline="", encoding="latin-1") as fh:
        for row in csv.DictReader(fh):
            if row["RBCS_Latest_Assignment"].strip() != "1":
                continue
            code = row["HCPCS_Cd"].strip().upper()
            if code in out:
                raise ValueError(f"{source['id']}: two latest RBCS assignments for {code}")
            out[code] = {"id": row["RBCS_Id"].strip(), "category": row["RBCS_Cat_Desc"].strip(),
                         "subcategory": row["RBCS_Subcat_Desc"].strip(), "family": row["RBCS_Family_Desc"].strip(),
                         "major": row["RBCS_Major_Ind"].strip() == "Y",
                         "added": ymd(row["HCPCS_Cd_Add_Dt"]), "ended": ymd(row["HCPCS_Cd_End_Dt"])}
            label = {k: out[code][k] for k in ("category", "subcategory", "family", "major")}
            if families.setdefault(out[code]["id"], label) != label:
                raise ValueError(f"{source['id']}: RBCS id {out[code]['id']} has two labels")
    return out, families


# FDA NDC Directory --------------------------------------------------------------

def read_fda(raw_root, source, listing):
    """({ndc11: product_id}, {product_id: fields}, skipped) for one FDA directory archive.

    Package codes that are not hyphenated 10-digit NDCs are counted and skipped.
    """
    with ZipFile(checked(raw_root, source)) as z:
        pk = z.read(member(z, r"^package(s_excluded)?\.txt$")).decode("latin-1").splitlines()
        pr = z.read(member(z, r"^products?(_excluded)?\.txt$")).decode("latin-1").splitlines()
    packages, products, skipped = {}, {}, 0
    head = pk[0].split("\t")
    for line in pk[1:]:
        f = dict(zip(head, line.split("\t")))
        shape, cands = ndc_candidates(f["NDCPACKAGECODE"])
        if shape != "hyphenated":
            skipped += 1
            continue
        packages.setdefault(cands[0], f["PRODUCTID"])
    head = pr[0].split("\t")
    keep = ("PROPRIETARYNAME", "NONPROPRIETARYNAME", "DOSAGEFORMNAME", "ROUTENAME", "LABELERNAME",
            "SUBSTANCENAME", "ACTIVE_NUMERATOR_STRENGTH", "ACTIVE_INGRED_UNIT", "MARKETINGCATEGORYNAME")
    for line in pr[1:]:
        f = dict(zip(head, line.split("\t")))
        products[f["PRODUCTID"]] = {k.lower(): f.get(k, "").strip() for k in keep} | {"listing": listing}
    return packages, products, skipped


# RxNorm Current Prescribable Content ------------------------------------------

TTY_RANK = {t: i for i, t in enumerate(("IN", "MIN", "PIN", "SCD", "SBD", "GPCK", "BPCK", "SCDC", "SBDC", "BN", "SY", "PSN", "TMSY"))}


def read_rxnorm(raw_root, source):
    """NDC→RXCUI (SAB=RXNORM), RXCUI names and TTYs, and each product's ingredient set."""
    def rows(z, name):
        with z.open(name) as fh:
            for line in io.TextIOWrapper(fh, encoding="utf-8"):
                yield line.rstrip("\n").split("|")

    with ZipFile(checked(raw_root, source)) as z:
        tty, name = {}, {}
        for f in rows(z, "rrf/RXNCONSO.RRF"):
            if f[11] != "RXNORM" or f[16] == "O":
                continue
            rank = TTY_RANK.get(f[12], 99)
            if f[0] not in tty or rank < TTY_RANK.get(tty[f[0]], 99):
                tty[f[0]], name[f[0]] = f[12], f[14]
        ndc = {}
        for f in rows(z, "rrf/RXNSAT.RRF"):
            if f[8] == "NDC" and f[9] == "RXNORM" and f[11] != "O":
                if not re.fullmatch(r"[0-9]{11}", f[10]):
                    raise ValueError(f"RxNorm NDC {f[10]!r} is not 11 digits")
                ndc.setdefault(f[10], set()).add(f[0])
        parts, ingredients, contains = {}, {}, {}
        for f in rows(z, "rrf/RXNREL.RRF"):
            if f[10] != "RXNORM":
                continue
            # RXNREL reads RXCUI2 --RELA--> RXCUI1.
            one, two, rela = f[0], f[4], f[7]
            if rela == "consists_of":
                parts.setdefault(two, set()).add(one)
            elif rela == "has_ingredient" and tty.get(one) == "IN":
                ingredients.setdefault(two, set()).add(one)
            elif rela == "contains":
                contains.setdefault(two, set()).add(one)

    def ingredient_set(rxcui, seen=()):
        found = set(ingredients.get(rxcui, ()))
        for part in parts.get(rxcui, ()):
            found |= ingredients.get(part, set())
        for inner in contains.get(rxcui, ()):
            if inner not in seen:
                found |= ingredient_set(inner, seen + (rxcui,))
        return found

    return {"ndc": ndc, "tty": tty, "name": name, "ingredients": ingredient_set}
