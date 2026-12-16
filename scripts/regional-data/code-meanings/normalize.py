"""Pure normalization rules for billing codes reported in price files.

Every function returns a decision without consulting a vocabulary, except
`resolve_ndc`, which takes the set of listed 11-digit NDCs as an argument.
"""

import re

LOCAL_SYSTEMS = frozenset({"CDM", "LOCAL", "CHARGE CODE/PACKAGE"})
HCPCS_SYSTEMS = frozenset({"HCPCS", "CPT"})
UNVERIFIABLE_SYSTEMS = frozenset({"RC", "APR-DRG", "APC", "HIPPS", "CMG", "DRG", "TRIS-DRG", "CDT", "ICD"})

OUTCOMES = ("valid", "not_in_effect", "unlisted", "ambiguous", "malformed", "unverifiable", "local", "unknown_system")

_SPACE = re.compile(r"\s+")


def system_key(system):
    """Upper-case the reported code system and collapse whitespace; None becomes ''."""
    return _SPACE.sub(" ", (system or "").strip()).upper()


def hcpcs_shape(code):
    """Classify a HCPCS or CPT string by shape.

    Returns (kind, normalized) where kind is 'level2' (A–V plus four digits),
    'cdt' (D plus four digits), 'level1' (four digits plus a digit or A, F, M, T or U),
    'level1_padded' (a Level I code that lost leading zeros: an anesthesia code
    such as '100' for 00100, or a lettered code such as '202U' for 0202U; other
    short numbers such as '9921' cannot be Level I codes after zero-filling)
    or 'malformed'. Internal whitespace is not repaired: '99 213' is malformed.
    """
    text = (code or "").strip().upper()
    if re.fullmatch(r"D[0-9]{4}", text):
        return "cdt", text
    if re.fullmatch(r"[A-CE-V][0-9]{4}", text):
        return "level2", text
    if re.fullmatch(r"[0-9]{4}[0-9AFMTU]", text):
        return "level1", text
    if (re.fullmatch(r"[0-9]{3,4}", text) and 100 <= int(text) <= 1999) or re.fullmatch(r"[0-9]{2,3}[AFMTU]", text):
        return "level1_padded", text.zfill(5)
    return "malformed", text


def ms_drg(code):
    """Return the three-digit MS-DRG for '1', '001', 'MS-DRG 001' or 'DRG001', else None."""
    text = (code or "").strip().upper()
    text = re.sub(r"^(MS-?DRG|DRG)[\s:#-]*", "", text)
    if not re.fullmatch(r"[0-9]{1,4}", text):
        return None
    number = int(text)
    if not 1 <= number <= 999:
        return None
    return f"{number:03d}"


def revenue_code(code):
    """Zero-pad a three- or four-digit revenue code to four digits, else None."""
    text = (code or "").strip()
    return text.zfill(4) if re.fullmatch(r"[0-9]{3,4}", text) else None


_HYPHENATED = {(5, 4, 2): (0, 0, 0), (4, 4, 2): (1, 0, 0), (5, 3, 2): (0, 1, 0), (5, 4, 1): (0, 0, 1)}


def _pad10(digits):
    """The three 11-digit readings of an unhyphenated 10-digit NDC (4-4-2, 5-3-2, 5-4-1)."""
    return ("0" + digits, digits[:5] + "0" + digits[5:], digits[:9] + "0" + digits[9:])


def ndc_candidates(code):
    """Return (shape, candidates) for a reported NDC.

    shape is 'hyphenated', 'eleven', 'ten', 'short' or 'malformed'. Candidates
    are 11-digit strings in HIPAA 5-4-2 order without hyphens. A hyphenated
    or 11-digit code has one candidate. A bare 10-digit code has three. A bare
    7–9 digit code is read as a number that lost leading zeros: its candidates
    are the left-padded 11-digit reading and the three readings of the
    left-padded 10-digit form. Only the first is accepted on its own: the
    others are kept so that resolve_ndc can report a collision as ambiguous.
    """
    text = (code or "").strip()
    if "-" in text:
        parts = text.split("-")
        if len(parts) == 3 and all(p.isdigit() and p.isascii() for p in parts):
            lengths = tuple(len(p) for p in parts)
            if lengths in _HYPHENATED:
                pads = _HYPHENATED[lengths]
                return "hyphenated", ("".join("0" * pad + part for pad, part in zip(pads, parts)),)
        return "malformed", ()
    if not (text.isdigit() and text.isascii()):
        return "malformed", ()
    if len(text) == 11:
        return "eleven", (text,)
    if len(text) == 10:
        return "ten", _pad10(text)
    if 7 <= len(text) <= 9:
        return "short", tuple(dict.fromkeys((text.zfill(11),) + _pad10(text.zfill(10))))
    return "malformed", ()


def resolve_ndc(code, listed):
    """Resolve a reported NDC against a set of listed 11-digit NDCs.

    Returns (outcome, ndc11, shape). A single candidate resolves whether or not
    it is listed ('valid' or 'unlisted'). A bare 10-digit code resolves only when
    exactly one reading is listed. A 7–9 digit code resolves only through its
    zero-filled 11-digit reading; when only another reading is listed the code is
    'ambiguous', because such hits pair procedure charge codes with unrelated
    packages in dense labelers.
    """
    shape, candidates = ndc_candidates(code)
    if not candidates:
        return "malformed", None, shape
    if shape == "short":
        primary = candidates[0]
        if primary in listed:
            return "valid", primary, shape
        return ("ambiguous" if any(c in listed for c in candidates[1:]) else "unlisted"), None, shape
    if len(candidates) == 1:
        ndc = candidates[0]
        return ("valid" if ndc in listed else "unlisted"), ndc, shape
    hits = [c for c in candidates if c in listed]
    if len(hits) == 1:
        return "valid", hits[0], shape
    return ("ambiguous" if hits else "unlisted"), None, shape
