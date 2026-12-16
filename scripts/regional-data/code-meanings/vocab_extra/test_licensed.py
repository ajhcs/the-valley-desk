"""Tests for licensed.py: python3 -B -m unittest test_licensed (from this folder)."""

from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
import zlib

import licensed

ALLOWED_MEANING_KEYS = {"group", "label", "label_source", "range", "drg", "severity", "severity_label", "mdc",
                        "versions", "sources"}


def fake_pdf(pages):
    """A minimal PDF: each page is a list of content-stream byte strings, joined through a /Contents array."""
    out, num = [b"%PDF-1.7\n"], 3
    for streams in pages:
        refs = []
        for body in streams:
            packed = zlib.compress(body)
            out.append(b"%d 0 obj\n<</Filter/FlateDecode/Length %d>>\nstream\n" % (num, len(packed)) + packed
                       + b"\nendstream\nendobj\n")
            refs.append(b"%d 0 R" % num)
            num += 1
        out.append(b"%d 0 obj\n<</Type/Page/Parent 2 0 R/Contents[" % num + b" ".join(refs) + b"]>>\nendobj\n")
        num += 1
    out.append(b"trailer\n<</Root 1 0 R>>\n%%EOF\n")
    return b"".join(out)


def row(y, drg, soi, weight, scale=b"6.24"):
    """One table row in the v42 style: a scaled Tm, then Td moves in text space."""
    cells = [b"BT", scale + b" 0 0 " + scale + b" 30.2 " + y + b" Tm", b"(" + drg + b")Tj"]
    if soi is not None:
        cells += [b"6 0 Td", b"(" + soi + b")Tj"]
    cells += [b"3.3 0 Td", b"[(LICENSED \\(TEXT\\) \\050NOT KEPT\\051)-3 (X)]TJ", b"43.3 0 Td",
              b"[(" + weight[:2] + b")-5 (" + weight[2:] + b")]TJ", b"ET"]
    return b"\n".join(cells)


def dash_row(y, drg, soi):
    """A row for a DRG without a state weight, as v43 prints 772: '-' then 0.00 and zero counts."""
    cells = [(30, drg), (60, soi), (90, b"LICENSED TEXT NOT KEPT"), (300, b"-"), (340, b"0.00"), (380, b"0"),
             (400, b"0%"), (420, b"0"), (440, b"0%")]
    return b"BT " + b" ".join(b"1 0 0 1 %d %s Tm (%s)Tj" % (x, y, t) for x, t in cells) + b" ET"


def table(drgs, extra=b""):
    rows, y = [], 700
    for drg in drgs:
        for soi in b"1234":
            rows.append(row(str(y).encode(), b"%03d" % drg, bytes([soi]), b"1.2345"))
            y -= 9
    return b"\n".join(rows) + extra


def pins(root, files, rows=None):
    sources = []
    for i, (version, start, end, data) in enumerate(files):
        path = Path(root) / f"apr_drg/v{version}/t.pdf"
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        sources.append({"id": f"pa-apr-drg-v{version}", "kind": "apr_drg_pa", "version": version,
                        "effective_from": start, "effective_to": end, "url": "https://example.invalid/",
                        "path": f"apr_drg/v{version}/t.pdf", "license_basis": "test",
                        "bytes": len(data), "sha256": sha256(data).hexdigest()})
        if rows is not None:
            sources[-1]["rows"] = rows
    target = Path(root) / "sources.json"
    target.write_text(json.dumps(sources))
    return target


class PdfReader(unittest.TestCase):
    def test_literal_strings(self):
        text, end = licensed._literal(b"a\\(b\\) (c) \\101\\n)tail", 0)
        self.assertEqual(text, b"a(b) (c) A\n")
        self.assertEqual(end, len(b"a\\(b\\) (c) \\101\\n)"))

    def test_runs_follow_text_space_moves(self):
        runs = licensed.pdf_text_runs(row(b"500", b"005", b"4", b"13.8264"))
        self.assertEqual([t for _, _, t in runs][0:2], ["005", "4"])
        self.assertAlmostEqual(runs[1][0], 30.2 + 6 * 6.24)
        self.assertEqual(runs[-1][2], "13.8264")
        self.assertTrue(all(abs(y - 500) < 1e-9 for _, y, _ in runs))

    def test_rows_split_over_streams_of_one_page(self):
        body = table([1, 2])
        half = body.index(b"BT", len(body) // 2 + 1)
        cut = body.index(b"6 0 Td", half)  # the split falls inside a row
        data = fake_pdf([[body[:cut], body[cut:]]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)]).read_text())[0]
            pairs = licensed.read_pa_apr_table(tmp, src, min_rows=8)
        self.assertEqual(pairs, {(d, s) for d in (1, 2) for s in (1, 2, 3, 4)})

    def test_ungroupable_rows_and_description_ignored(self):
        extra = b"\nBT 1 0 0 1 30 100 Tm (956)Tj 1 0 0 1 90 100 Tm (UNGROUPABLE)Tj 1 0 0 1 400 100 Tm (0%)Tj ET"
        data = fake_pdf([[table([7], extra)]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)]).read_text())[0]
            pairs = licensed.read_pa_apr_table(tmp, src, min_rows=5)
        self.assertIn((956, 0), pairs)
        self.assertEqual(len(pairs), 5)

    def test_rows_without_a_weight_are_kept(self):
        # Regression: v43 lists 772 at severities 1-4 with '-' for the weight; the reader dropped them.
        extra = b"\n" + b"\n".join(dash_row(b"%d" % (100 - 9 * i), b"772", s)
                                    for i, s in enumerate((b"1", b"2", b"3", b"4")))
        data = fake_pdf([[table([7], extra)]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)], rows=8).read_text())[0]
            pairs = licensed.read_pa_apr_table(tmp, src, min_rows=8)
        self.assertEqual({p for p in pairs if p[0] == 772}, {(772, s) for s in (1, 2, 3, 4)})

    def test_a_dash_without_the_following_columns_is_not_a_row(self):
        extra = b"\nBT 1 0 0 1 30 100 Tm (772)Tj 1 0 0 1 60 100 Tm (1)Tj 1 0 0 1 90 100 Tm (TEXT)Tj 1 0 0 1 300 100 Tm (-)Tj ET"
        data = fake_pdf([[table([7], extra)]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)]).read_text())[0]
            self.assertEqual(licensed.read_pa_apr_table(tmp, src, min_rows=4), {(7, s) for s in (1, 2, 3, 4)})

    def test_missing_severity_fails(self):
        extra = b"\n" + dash_row(b"100", b"772", b"1")  # 772 at severity 1 only
        data = fake_pdf([[table([7], extra)]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)]).read_text())[0]
            with self.assertRaisesRegex(ValueError, "severities"):
                licensed.read_pa_apr_table(tmp, src, min_rows=4)

    def test_exact_row_count_from_the_pin(self):
        data = fake_pdf([[table([1, 2])]])
        for rows, ok in ((8, True), (9, False), (7, False)):
            with tempfile.TemporaryDirectory() as tmp:
                src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)], rows=rows).read_text())[0]
                if ok:
                    self.assertEqual(len(licensed.read_pa_apr_table(tmp, src, min_rows=1)), 8)
                else:
                    with self.assertRaisesRegex(ValueError, "exactly"):
                        licensed.read_pa_apr_table(tmp, src, min_rows=1)

    def test_short_table_fails(self):
        data = fake_pdf([[table([1])]])
        with tempfile.TemporaryDirectory() as tmp:
            src = json.loads(pins(tmp, [("43", "2025-10-01", "2026-09-30", data)]).read_text())[0]
            with self.assertRaises(ValueError):
                licensed.read_pa_apr_table(tmp, src, min_rows=100)

    def test_checksum_is_verified(self):
        data = fake_pdf([[table([1, 2])]])
        with tempfile.TemporaryDirectory() as tmp:
            path = pins(tmp, [("43", "2025-10-01", "2026-09-30", data)])
            (Path(tmp) / "apr_drg/v43/t.pdf").write_bytes(data + b" ")
            with self.assertRaises(ValueError):
                licensed.load(tmp, path, min_rows=8)


class Parsing(unittest.TestCase):
    def test_apr_shapes(self):
        cases = {
            "139-2": (139, 2), "139.2": (139, 2), "1392": (139, 2), "PAAPRDRG1392": (139, 2),
            "PAAPRDRG03511": (351, 1), "APR 139 SOI 2": (139, 2), "'1-1": (1, 1), "11": (1, 1), "111": (11, 1),
            "0011": (1, 1), "APR-DRG 139": (139, None), "139": (139, None), "9550": (955, 0), " 20.1 ": (20, 1),
        }
        for code, want in cases.items():
            self.assertEqual(licensed.apr_parse(code), want, code)
        for code in ("", "DRG", "1", "10", "1395", "139-5", "139-0", "PA", "0000"):
            self.assertIsNone(licensed.apr_parse(code), code)

    def test_prefixed_base_drg_is_not_unpacked(self):
        # Regression: 'APR-DRG 194' was read as 019-4 and 'APR-DRG 720' as malformed.
        cases = {
            "APR-DRG 194": (194, None), "APR-DRG 720": (720, None), "APR-DRG 950": (950, None),
            "APR DRG 140": (140, None), "APR 139": (139, None), "APR-DRG: 019": (19, None), "APR-DRG 0720": (720, None),
            "APRDRG720": (720, None), "PAAPRDRG 194": (194, None), "APR-DRG 194-4": (194, 4), "APR DRG 140.2": (140, 2),
        }
        for code, want in cases.items():
            self.assertEqual(licensed.apr_parse(code), want, code)
        for code in ("APR-DRG", "APR-DRG 1944", "APR-DRG 0", "APR-DRG 19A"):
            self.assertIsNone(licensed.apr_parse(code), code)
        # The packed reading stays for bare numbers and the glued state-prefixed form.
        self.assertEqual(licensed.apr_parse("194"), (19, 4))
        self.assertEqual(licensed.apr_parse("7204"), (720, 4))
        self.assertEqual(licensed.apr_parse("PAAPRDRG1944"), (194, 4))
        self.assertEqual(licensed.apr_parse("PAAPRDRG7201"), (720, 1))

    def test_revenue_code_shapes(self):
        self.assertEqual(licensed.revenue_code("250"), "0250")
        self.assertEqual(licensed.revenue_code(" 0636 "), "0636")
        for code in ("35", "90867", "DRG", "0000", "25O", ""):
            self.assertIsNone(licensed.revenue_code(code), code)

    def test_cdt_shapes(self):
        self.assertEqual(licensed.cdt_code(" d2391 "), "D2391")
        self.assertIsNone(licensed.cdt_code("D239"))
        self.assertIsNone(licensed.cdt_code("J2391"))


class Classify(unittest.TestCase):
    def setUp(self):
        def version(start, end, pairs):
            return {"from": start, "to": end, "pairs": set(pairs), "drgs": {d for d, _ in pairs}, "source": "s" + start[:4]}
        common = [(139, s) for s in (1, 2, 3, 4)] + [(955, 0)]
        self.obj = licensed.Licensed([], {
            "41": version("2023-10-01", "2024-09-30", common + [(480, 1)]),
            "42": version("2024-10-01", "2025-09-30", common + [(232, 1)]),
            "43": version("2025-10-01", "2026-09-30", common + [(4, 1)]),
        })

    def test_apr_outcomes(self):
        o = self.obj
        self.assertEqual(licensed.classify(o, "APR-DRG", "1392", "2026-04-01"), ("valid", "APR-DRG:139-2"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "2321", "2026-04-01"), ("not_in_effect", "APR-DRG:232-1"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "2321", "2025-04-01"), ("valid", "APR-DRG:232-1"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "4801", "2026-04-01"), ("not_in_effect", "APR-DRG:480-1"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "0032", "2026-04-01"), ("unlisted", "APR-DRG:003-2"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "x", "2026-04-01"), ("malformed", None))
        self.assertEqual(licensed.classify(o, "APR-DRG", "139", "2026-04-01"), ("valid", "APR-DRG:139"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "APR-DRG 139", "2026-04-01"), ("valid", "APR-DRG:139"))
        self.assertEqual(licensed.classify(o, "APR-DRG", "APR DRG 140", "2026-04-01"), ("unlisted", "APR-DRG:140"))

    def test_dash_weight_drg_is_valid_in_its_version(self):
        # 772 is listed in v43 (with '-' for the weight), so a v43-dated 772 pair is valid.
        o = self.obj
        o.apr["43"]["pairs"] |= {(772, s) for s in (1, 2, 3, 4)}
        o.apr["43"]["drgs"].add(772)
        for code in ("772-3", "7723", "PAAPRDRG7723", "772.3"):
            self.assertEqual(licensed.classify(o, "APR-DRG", code, "2026-03-05"), ("valid", "APR-DRG:772-3"), code)
        self.assertEqual(licensed.meaning(o, "APR-DRG:772-3")["versions"], ["43"])

    def test_day_is_clamped_and_none_means_window(self):
        o = self.obj
        self.assertEqual(o.versions_at("2026-11-01"), ["43"])  # after the last pinned version
        self.assertEqual(o.versions_at("2020-01-01"), ["41"])
        self.assertEqual(sorted(o.versions_at(None)), ["42", "43"])
        self.assertEqual(licensed.classify(o, "APR-DRG", "41", "2026-11-01")[0], "valid")
        self.assertEqual(licensed.classify(o, "APR-DRG", "2321", None)[0], "valid")
        self.assertEqual(licensed.classify(o, "APR-DRG", "4801", None)[0], "not_in_effect")

    def test_without_tables_apr_is_unverifiable(self):
        empty = licensed.Licensed([], {})
        self.assertEqual(licensed.classify(empty, "APR-DRG", "1392", "2026-04-01"), ("unverifiable", "APR-DRG:139-2"))

    def test_rc_and_cdt(self):
        o = self.obj
        self.assertEqual(licensed.classify(o, "RC", "250", "2026-04-01"), ("unverifiable", "RC:0250"))
        self.assertEqual(licensed.classify(o, "RC", "99213", "2026-04-01"), ("malformed", None))
        self.assertEqual(licensed.classify(o, "CDT", "D2391", None), ("unverifiable", "CDT:D2391"))
        self.assertEqual(licensed.classify(o, "CDT", "2391", None), ("malformed", None))
        self.assertEqual(licensed.classify(o, "ICD", "E11.9", None), ("unknown_system", None))

    def test_outcomes_are_build_outcomes(self):
        outcomes = {"valid", "not_in_effect", "unlisted", "ambiguous", "malformed", "unverifiable", "local", "unknown_system"}
        for system, code in [("RC", "0250"), ("RC", "x"), ("CDT", "D0120"), ("CDT", "x"), ("APR-DRG", "1392"),
                             ("APR-DRG", "9991"), ("APR-DRG", "x"), ("OTHER", "1")]:
            self.assertIn(licensed.classify(self.obj, system, code, "2026-01-01")[0], outcomes)


class Meanings(unittest.TestCase):
    def test_meanings_carry_only_our_labels(self):
        obj = licensed.Licensed([], {"43": {"from": "2025-10-01", "to": None, "pairs": {(139, 2)}, "drgs": {139},
                                            "source": "pa-apr-drg-v43"}})
        m = licensed.meaning(obj, "APR-DRG:139-2")
        self.assertEqual(m["mdc"], "04")
        self.assertEqual(m["severity"], 2)
        self.assertEqual(m["versions"], ["43"])
        self.assertEqual(m["sources"], ["pa-apr-drg-v43"])
        self.assertEqual(licensed.meaning(obj, "RC:0250")["label"], "Medicines and pharmacy")
        self.assertEqual(licensed.meaning(obj, "RC:0001")["label"], "Total of all charges on the claim")
        self.assertEqual(licensed.meaning(obj, "RC:0050"), {"group": "005x"})
        self.assertEqual(licensed.meaning(obj, "CDT:D2391")["range"], "D2000–D2999")
        self.assertEqual(licensed.meaning(obj, "CDT:D0001"), {})
        for key in ("APR-DRG:139-2", "APR-DRG:955-0", "APR-DRG:001", "RC:0250", "CDT:D7140"):
            self.assertLessEqual(set(licensed.meaning(obj, key)), ALLOWED_MEANING_KEYS, key)

    def test_every_listed_drg_has_a_block(self):
        ranges = [(lo, hi) for lo, hi, _, _ in licensed.APR_BLOCKS]
        self.assertEqual(ranges, sorted(ranges))
        self.assertTrue(all(a[1] < b[0] for a, b in zip(ranges, ranges[1:])))
        self.assertEqual(licensed.apr_block(951)[0], None)
        self.assertEqual(licensed.apr_block(640)[0], "15")

    def test_cdt_ranges_do_not_overlap(self):
        ranges = [(lo, hi) for lo, hi, _ in licensed.CDT_RANGES]
        self.assertTrue(all(a[1] < b[0] for a, b in zip(ranges, ranges[1:])))

    def test_block_labels_cover_cell_therapy_and_complications(self):
        self.assertIn("cell therapies", licensed.apr_block(11)[1])
        self.assertIn("complications of care", licensed.apr_block(810)[1])

    def test_pins_have_the_sources_json_shape(self):
        keys = {"id", "kind", "effective_from", "effective_to", "url", "path", "license_basis", "bytes", "sha256"}
        for pin in licensed.load_sources():
            self.assertLessEqual(keys, set(pin), pin["id"])
            self.assertRegex(pin["sha256"], r"^[0-9a-f]{64}$")

    def test_apr_pins_carry_exact_row_counts(self):
        # Counted from the pinned PDFs: v43 has 772 at four severities, so 1,342 rows (337 DRGs).
        rows = {p["version"]: p["rows"] for p in licensed.load_sources() if p["kind"] == "apr_drg_pa"}
        self.assertEqual(rows, {"41": 1338, "42": 1358, "43": 1342})


if __name__ == "__main__":
    unittest.main()
