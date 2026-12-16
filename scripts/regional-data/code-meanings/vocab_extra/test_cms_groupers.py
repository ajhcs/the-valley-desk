"""Tests for cms_groupers: shapes, readers on small fixture files, outcomes and meanings.

Run from this directory: python3 -B -m unittest test_cms_groupers
The last class also checks the real pinned files when they are present.
"""

from hashlib import sha256
import io
import os
from pathlib import Path
import tempfile
import unittest
from xml.sax.saxutils import escape
from zipfile import ZipFile

import cms_groupers as g

RAW = Path(os.environ.get("CODE_MEANINGS_RAW", "/workspace/build/builderbob/tvd-code-meanings-20261215/raw"))
SMALL = {"opps_apc_rates": 1, "tricare_drg": 1, "irf_cmg": 1, "hipps_master": 1}


def zip_bytes(members):
    buf = io.BytesIO()
    with ZipFile(buf, "w") as z:
        for name, data in members.items():
            z.writestr(name, data)
    return buf.getvalue()


def xlsx_bytes(rows):
    """A minimal workbook: one sheet, every cell an inline string."""
    cells = []
    for i, row in enumerate(rows, 1):
        cs = "".join(f'<c r="{col}{i}" t="inlineStr"><is><t>{escape(v)}</t></is></c>' for col, v in row.items())
        cells.append(f'<row r="{i}">{cs}</row>')
    sheet = ('<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
             f'<sheetData>{"".join(cells)}</sheetData></worksheet>')
    return zip_bytes({"xl/worksheets/sheet1.xml": sheet})


APC_HEAD = "apc,statusIndicator,effectiveDate,paymentRate,nationalCoinsurance,minimumCoinsurance\n"
APC_2025 = APC_HEAD + "00701,K,20250101,001740.72,00348.15,00348.15\n05012,V,20250101,000143.21,00000.00,00028.64\n01015,K,20250101,000172.88,00034.58,00034.58\n"
APC_2026 = APC_HEAD + "00701,K,20260101,004146.34,00829.27,00829.27\n05012,V,20260101,000150.10,00000.00,00030.02\n01511,S,20260701,000950.50,00000.00,00190.10\n"

TRICARE = [
    {"A": " TRICARE Weight and Threshold Summary"},
    {"A": " DRG Number", "B": "Post Acute", "C": "Special Pay", "D": "Description", "E": "TRICARE Weight",
     "G": "Arithmetic Mean LOS", "H": "Geometric Mean LOS", "I": "Short Stay Threshold"},
    {"A": "1", "B": "No", "C": "No", "D": "HEART TRANSPLANT OR IMPLANT OF HEART ASSIST SYSTEM WITH MCC",
     "E": "38.435099999999998", "F": " ", "G": "59.200000762939503", "H": "41.5", "I": "8"},
    {"A": "470", "B": "Yes", "C": "No", "D": "MAJOR HIP AND KNEE JOINT REPLACEMENT", "E": "2.1", "F": "*",
     "G": "2.4", "H": "2.0999999046325701", "I": "1"},
    {"A": "999", "B": "No", "C": "No", "D": "UNGROUPABLE", "E": "0", "F": "#", "G": "0", "H": "0", "I": "0"},
]

IRF_ONE_ROW = ('CMG,"CMG Description   (M=motor, A=age)","Relative Weight\nTier 1","Relative Weight\nTier 2",'
               '"Relative Weight\nTier 3","Relative Weight\nNone","Average Length of Stay\nTier 1",'
               '"Average Length of Stay\nTier 2","Average Length of Stay\nTier 3","Average Length of Stay\nNone",'
               'SD1,SD2,SD3,SD4\n'
               '0101,Stroke M >=72.50,0.9790,0.8491,0.7759,0.7394,10,10,9,8,2.7,2.5,2.8,2.6\n'
               '5001,"Short-stay cases, length of stay is 3 days or fewer",0.0000,0.0000,0.0000,0.1710,0,0,0,2,0,0,0,0.5\n')
IRF_TWO_ROW = ('﻿CMG,"CMG Description\n(M=motor, A=age)",Relative Weight,,,,Average Length of Stay,,,,SD,,,\n'
               ',,Tier 1,Tier 2,Tier 3,None,Tier 1,Tier 2,Tier 3,None,Tier 1,Tier 2,Tier 3,None\n'
               '0101,Stroke M >=72.50,0.9669,0.8586,0.7779,0.7379,8,9,9,8,2.7,3.8,2.6,2.7\n'
               '0102,Stroke M >=63.50 and M <72.50,1.2,1.1,1.0,0.9,11,11,10,10,1,1,1,1\n')

HIPPS = ('HIPPS code,Code Effective From Date,Code Effective Through Date,Medicare Payment Through Date,'
         'Payment System Indicator,Description ,,,,,\n'
         'A0101,1/1/2002,,,IRF,"Stroke M >=72.50.,without comorbidities",,,,,\n'
         'B0101,1/1/2002,,,IRF,"Stroke M >=72.50.,comorbidity in tier 1",,,,,\n'
         'A0102,1/1/2002,,,IRF,"Stroke, second CMG",,,,,\n'
         'A5001,1/1/2002,,,IRF,"Short-stay cases",,,,,\n'
         'A9999,4/1/2008,,,IRF,Default Code - used for informational-only Managed Care claims.,,,,,\n'
         'A0103,1/1/2002,,9/30/2019,IRF,"Old CMG, no longer paid",,,,,\n'
         'D2102,1/1/2002,9/30/2005,9/30/2005,IRF,"Burns, first definition",,,,,\n'
         'D2102,10/1/2019,,,IRF,"Burns M <52.50.,comorbidity in tier 3",,,,,\n'
         'AAA00,7/1/1998,,9/30/2019,SNF,Default Code,,,,,\n'
         '1FC11,1/1/2020,,,HHA,"Early, community, functional low",,,,,\n')


class Fixture:
    """Writes the fixture files under a temporary raw root and returns matching pins."""

    def __init__(self, root):
        self.root = Path(root)
        self.sources = []

    def add(self, pin, data):
        path = self.root / pin["path"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        self.sources.append(pin | {"bytes": len(data), "sha256": sha256(data).hexdigest(), "url": "fixture",
                                   "license_basis": "fixture"})

    @classmethod
    def build(cls, root):
        f = cls(root)
        inner = zip_bytes({"README.md": "x", "apc-rate-2025.csv": APC_2025, "apc-rate-2026.csv": APC_2026})
        f.add({"id": "apc", "kind": "opps_apc_rates", "years": [2025, 2026], "effective_from": "2025-01-01",
               "effective_to": "2026-09-30", "path": "apc/p.zip"},
              zip_bytes({"P (ZIP)/opps-pricer-application-2.16.0-sources.zip": inner,
                         "__MACOSX/P (ZIP)/._opps-pricer-application-2.16.0-sources.zip": b"junk"}))
        f.add({"id": "tri25", "kind": "tricare_drg", "year": 2025, "effective_from": "2025-01-01",
               "effective_to": "2025-12-31", "path": "tri/cy2025.xlsx"}, xlsx_bytes(TRICARE))
        f.add({"id": "irf25", "kind": "irf_cmg", "fiscal_year": 2025, "member": "a/FY25.csv",
               "effective_from": "2024-10-01", "effective_to": "2025-09-30", "path": "irf/25.zip"},
              zip_bytes({"a/FY25.csv": IRF_ONE_ROW.encode("cp1252")}))
        f.add({"id": "irf26", "kind": "irf_cmg", "fiscal_year": 2026, "member": "In.zip/In/FY26.csv",
               "effective_from": "2025-10-01", "effective_to": "2026-09-30", "path": "irf/26.zip"},
              zip_bytes({"In.zip": zip_bytes({"In/FY26.csv": IRF_TWO_ROW.encode("utf-8")})}))
        f.add({"id": "hipps", "kind": "hipps_master", "member": "Master List.csv", "effective_from": "1998-07-01",
               "effective_to": None, "path": "hipps/h.zip"},
              zip_bytes({"Master List.csv": HIPPS.encode("cp1252")}))
        return f


class Shapes(unittest.TestCase):
    def test_apc(self):
        self.assertEqual(g.apc_number("701"), "0701")
        self.assertEqual(g.apc_number("00701"), "0701")
        self.assertEqual(g.apc_number(" APC 5012 "), "5012")
        for bad in ("N800", "", "0", "123456", "50 12"):
            self.assertIsNone(g.apc_number(bad), bad)

    def test_drg(self):
        self.assertEqual(g.drg_number("1"), "001")
        self.assertEqual(g.drg_number("TRIS-DRG 470"), "470")
        self.assertIsNone(g.drg_number("0"))
        self.assertIsNone(g.drg_number("1000"))

    def test_cmg_and_route(self):
        self.assertEqual(g.cmg_shape("a0101"), ("HIPPS", "A0101"))
        self.assertEqual(g.cmg_shape("101"), ("CMG", "0101"))
        self.assertEqual(g.cmg_shape("E0101"), (None, None))
        self.assertEqual(g.route_drg("B1004"), "CMG")
        self.assertEqual(g.route_drg("030"), "MS-DRG")
        self.assertEqual(g.route_drg("MS-DRG 470"), "MS-DRG")
        self.assertIsNone(g.route_drg("ABC"))
        self.assertNotIn("DRG", g.SYSTEMS)

    def test_route_drg_digits(self):
        for code in ("1", "01", "001", "114", "999", "DRG 470", "DRG47"):
            self.assertEqual(g.route_drg(code), "MS-DRG", code)
        # Four digits with a leading zero is the revenue-code shape: never an MS-DRG.
        for code in ("0114", "0124", "0250", "0270", "0001", "DRG 0470", "1000", "0", "000"):
            self.assertIsNone(g.route_drg(code), code)


class Overrides(unittest.TestCase):
    """The per-file plain-DRG misroutes found in observe-3 (evidence in cms_groupers.md)."""

    PSYCH = ("234c5d42a7c5ea57", "8147c7a5327bc38e")  # Buttonwood, Northbrook
    LAWRENCE = "c01b1e8d0979f48d"
    SUPPLY = ("006", "024", "030", "032", "033", "040", "403", "422", "704", "721", "750", "921", "950")

    def test_listed_pairs(self):
        o = g.drg_overrides()
        expected = {(f, c) for f in self.PSYCH for c in ("114", "124")} | {(self.LAWRENCE, c) for c in self.SUPPLY}
        self.assertEqual(set(o), expected)

    def test_psychiatric_lines_are_revenue_codes(self):
        o = g.drg_overrides()
        for f in self.PSYCH:
            for code in ("114", "124"):
                outcome, key, reason = o[(f, code)]
                self.assertEqual((outcome, key), ("unverifiable", "RC:0" + code))
                self.assertIn("revenue code", reason)
                # Without the override these numbers would reach the MS-DRG check.
                self.assertEqual(g.route_drg(code), "MS-DRG")

    def test_supply_lines_are_malformed(self):
        o = g.drg_overrides()
        for code in self.SUPPLY:
            outcome, key, reason = o[(self.LAWRENCE, code)]
            self.assertEqual((outcome, key), ("malformed", None))
            self.assertTrue(reason)

    def test_shape(self):
        o = g.drg_overrides()
        for (file_id, code), (outcome, key, reason) in o.items():
            self.assertRegex(file_id, r"^[0-9a-f]{16}$")
            self.assertIn(outcome, ("unverifiable", "malformed"))
            self.assertEqual(key is None, outcome == "malformed")
            self.assertIsInstance(reason, str)
        self.assertNotIn(("234c5d42a7c5ea57", "470"), o)  # other files and codes are untouched
        self.assertNotIn((self.LAWRENCE, "114"), o)

    def test_copy(self):
        o = g.drg_overrides()
        o.clear()
        self.assertEqual(len(g.drg_overrides()), 17)


class Readers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.fix = Fixture.build(cls.tmp.name)
        cls.v = g.load(cls.tmp.name, cls.fix.sources, SMALL)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_checksum(self):
        bad = [dict(s) for s in self.fix.sources]
        bad[0]["sha256"] = "0" * 64
        with self.assertRaises(ValueError):
            g.load(self.tmp.name, bad, SMALL)

    def test_floor(self):
        with self.assertRaises(ValueError):
            g.load(self.tmp.name, self.fix.sources, SMALL | {"irf_cmg": 50})

    def test_tables(self):
        self.assertEqual(self.v.apc["2026"]["0701"][0]["payment_rate"], "4146.34")
        self.assertEqual(self.v.tricare["2025"]["001"]["weight"], "38.4351")
        # The pinned file defines neither symbol: publish it raw, with no interpretation.
        self.assertEqual(self.v.tricare["2025"]["470"]["low_volume_flag"], "*")
        self.assertEqual(self.v.tricare["2025"]["999"]["low_volume_flag"], "#")
        self.assertIsNone(self.v.tricare["2025"]["001"]["low_volume_flag"])
        self.assertNotIn("low_volume", self.v.tricare["2025"]["470"])
        self.assertEqual(self.v.tricare["2025"]["470"]["geometric_mean_los"], "2.1")
        self.assertEqual(self.v.irf["2025"]["0101"]["weights"]["none"], "0.7394")
        self.assertEqual(self.v.irf["2026"]["0101"]["alos"]["tier1"], 8)
        self.assertEqual(len(self.v.hipps["D2102"]), 2)

    def test_apc_outcomes(self):
        c = lambda code, day: g.classify(self.v, "APC", code, day)
        self.assertEqual(c("701", "2026-04-01"), ("valid", "APC:0701"))
        self.assertEqual(c("1511", "2026-04-01"), ("not_in_effect", "APC:1511"))  # effective 2026-07-01
        self.assertEqual(c("1511", "2026-11-25"), ("valid", "APC:1511"))  # past the release's last quarter
        self.assertEqual(c("1015", "2026-04-01"), ("unverifiable", "APC:1015"))  # 2025 only: absence proves nothing
        self.assertEqual(c("9138", "2026-04-01"), ("unverifiable", "APC:9138"))
        self.assertEqual(c("701", "2027-02-01"), ("unverifiable", "APC:0701"))
        self.assertEqual(c("1015", None), ("valid", "APC:1015"))
        self.assertEqual(c("N800", "2026-04-01"), ("malformed", None))

    def test_tricare_outcomes(self):
        c = lambda code, day: g.classify(self.v, "TRIS-DRG", code, day)
        self.assertEqual(c("1", "2025-06-01"), ("valid", "TRIS-DRG:001"))
        self.assertEqual(c("002", "2025-06-01"), ("unlisted", "TRIS-DRG:002"))
        self.assertEqual(c("1", "2026-06-01"), ("unverifiable", "TRIS-DRG:001"))  # CY2026 not pinned
        self.assertEqual(c("1", None), ("valid", "TRIS-DRG:001"))
        self.assertEqual(c("002", None), ("unverifiable", "TRIS-DRG:002"))
        self.assertEqual(c("x", "2025-06-01"), ("malformed", None))

    def test_hipps_outcomes(self):
        c = lambda system, code, day: g.classify(self.v, system, code, day)
        self.assertEqual(c("HIPPS", "A0101", "2026-09-15"), ("valid", "HIPPS:A0101"))
        self.assertEqual(c("CMG", "b0101", "2026-09-15"), ("valid", "HIPPS:B0101"))
        self.assertEqual(c("HIPPS", "A0102", "2025-06-01"), ("not_in_effect", "HIPPS:A0102"))  # CMG not in FY2025 table
        self.assertEqual(c("HIPPS", "A0102", "2026-06-01"), ("valid", "HIPPS:A0102"))
        self.assertEqual(c("HIPPS", "A0102", "2027-06-01"), ("valid", "HIPPS:A0102"))  # no FY2027 table pinned here
        self.assertEqual(c("HIPPS", "A0103", "2026-06-01"), ("not_in_effect", "HIPPS:A0103"))  # payment ended 2019
        self.assertEqual(c("HIPPS", "D2102", "2004-01-01"), ("valid", "HIPPS:D2102"))
        self.assertEqual(c("HIPPS", "D2102", "2010-01-01"), ("not_in_effect", "HIPPS:D2102"))
        self.assertEqual(c("HIPPS", "A9999", "2026-06-01"), ("valid", "HIPPS:A9999"))
        self.assertEqual(c("HIPPS", "1FC11", None), ("valid", "HIPPS:1FC11"))
        self.assertEqual(c("HIPPS", "AAA00", None), ("not_in_effect", "HIPPS:AAA00"))
        self.assertEqual(c("HIPPS", "ZZZZ9", None), ("unlisted", "HIPPS:ZZZZ9"))
        self.assertEqual(c("HIPPS", "A01", None), ("malformed", None))

    def test_bare_cmg_outcomes(self):
        c = lambda code, day: g.classify(self.v, "CMG", code, day)
        self.assertEqual(c("0101", "2025-06-01"), ("valid", "CMG:0101"))
        self.assertEqual(c("0102", "2025-06-01"), ("not_in_effect", "CMG:0102"))
        self.assertEqual(c("0103", "2025-06-01"), ("not_in_effect", "CMG:0103"))  # only on the Master List
        self.assertEqual(c("1999", "2025-06-01"), ("unlisted", "CMG:1999"))
        self.assertEqual(c("0101", "2028-01-01"), ("unverifiable", "CMG:0101"))
        self.assertEqual(c("0050", None), ("malformed", None))

    def test_bare_9999_is_the_default_code(self):
        c = lambda code, day: g.classify(self.v, "CMG", code, day)
        # 9999 is in no CMG table; A9999 (default code, from 2008-04-01, no end) is the only X9999 on the Master List.
        self.assertEqual(c("9999", "2025-06-01"), ("valid", "HIPPS:A9999"))
        self.assertEqual(c("CMG 9999", None), ("valid", "HIPPS:A9999"))
        self.assertEqual(c("9999", "2005-01-01"), ("not_in_effect", "HIPPS:A9999"))
        self.assertEqual(c("9999", "2025-06-01"), g.classify(self.v, "HIPPS", "A9999", "2025-06-01"))

    def test_unknown_system(self):
        self.assertEqual(g.classify(self.v, "DRG", "470", None), ("unknown_system", None))

    def test_meaning(self):
        m = g.meaning(self.v, "APC:0701")
        self.assertEqual(sorted(m["calendar_years"]), ["2025", "2026"])
        self.assertEqual(m["calendar_years"]["2025"][0]["status_indicator"], "K")
        m = g.meaning(self.v, "HIPPS:B0101")
        self.assertEqual((m["setting"], m["cmg"], m["comorbidity_tier"]), ("IRF", "0101", "tier1"))
        self.assertEqual(m["irf_fiscal_years"]["FY2026"]["relative_weight"], "0.9669")  # B = tier 1
        m = g.meaning(self.v, "HIPPS:A5001")
        self.assertEqual(m["irf_fiscal_years"]["FY2025"]["relative_weight"], "0.1710")
        self.assertNotIn("cmg", g.meaning(self.v, "HIPPS:A9999"))
        m = g.meaning(self.v, "CMG:0101")
        self.assertEqual(m["irf_fiscal_years"]["FY2025"]["relative_weight"]["tier3"], "0.7759")
        m = g.meaning(self.v, "TRIS-DRG:470")
        self.assertEqual(m["calendar_years"]["CY2025"]["title"], "MAJOR HIP AND KNEE JOINT REPLACEMENT")
        self.assertEqual(m["calendar_years"]["CY2025"]["low_volume_flag"], "*")
        self.assertNotIn("medicare_weight", str(m))
        self.assertEqual(g.meaning(self.v, "TRIS-DRG:002"), {})
        self.assertEqual(g.meaning(self.v, "NDC:00000000000"), {})


@unittest.skipUnless((RAW / "hipps/master/hipps_ext.zip").exists(), "pinned files not present")
class Pinned(unittest.TestCase):
    """The real pins: checksums, floors and a few published values."""

    @classmethod
    def setUpClass(cls):
        cls.v = g.load(RAW)

    def test_values(self):
        self.assertEqual(self.v.apc["2026"]["0701"][0]["payment_rate"], "4146.34")
        self.assertEqual(self.v.tricare["2025"]["001"]["weight"], "38.4351")
        self.assertEqual(len(self.v.tricare["2025"]), 841)
        self.assertEqual({fy: len(t) for fy, t in self.v.irf.items()}, {"2025": 100, "2026": 100, "2027": 100})
        self.assertEqual(self.v.irf["2026"]["0101"]["weights"]["none"], "0.7379")
        self.assertEqual(g.classify(self.v, "HIPPS", "A0101", None), ("valid", "HIPPS:A0101"))
        self.assertEqual(g.classify(self.v, "CMG", "D2102", "2026-09-15"), ("valid", "HIPPS:D2102"))
        self.assertEqual(g.classify(self.v, "APC", "5012", "2026-04-01"), ("valid", "APC:5012"))

    def test_tricare_flags_raw(self):
        flags = {}
        for rec in self.v.tricare["2025"].values():
            flags[rec["low_volume_flag"]] = flags.get(rec["low_volume_flag"], 0) + 1
        self.assertEqual(flags, {None: 692, "*": 138, "#": 11})

    def test_cmg_9999(self):
        self.assertTrue(all("9999" not in t for t in self.v.irf.values()))
        self.assertEqual([c for c in self.v.hipps if c.endswith("9999")], ["A9999"])
        self.assertEqual(g.classify(self.v, "CMG", "9999", "2025-06-01"), ("valid", "HIPPS:A9999"))


if __name__ == "__main__":
    unittest.main()
