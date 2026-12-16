"""Normalization and outcome rules on synthetic codes."""

import unittest

from vocab_extra import licensed

from build import Vocabulary, classify, in_effect
from normalize import OUTCOMES, hcpcs_shape, ms_drg, ndc_candidates, resolve_ndc, revenue_code, system_key


class NdcTests(unittest.TestCase):
    def test_hyphenated_forms_pad_the_short_segment(self):
        self.assertEqual(ndc_candidates("00006-3026-02"), ("hyphenated", ("00006302602",)))
        self.assertEqual(ndc_candidates("0006-3026-02"), ("hyphenated", ("00006302602",)))
        self.assertEqual(ndc_candidates("12345-678-90"), ("hyphenated", ("12345067890",)))
        self.assertEqual(ndc_candidates("12345-6789-0"), ("hyphenated", ("12345678900",)))

    def test_bad_hyphenation_is_malformed(self):
        for code in ("12345-6789", "123456-7890-12", "1234-567-89", "12a45-6789-01", "", "   ", "١٢٣٤٥-6789-01"):
            self.assertEqual(ndc_candidates(code)[0], "malformed", code)

    def test_bare_ten_digits_has_three_readings(self):
        shape, cands = ndc_candidates("1234567890")
        self.assertEqual(shape, "ten")
        self.assertEqual(cands, ("01234567890", "12345067890", "12345678900"))

    def test_short_codes_read_as_numbers_that_lost_leading_zeros(self):
        shape, cands = ndc_candidates("6302602")
        self.assertEqual(shape, "short")
        self.assertIn("00006302602", cands)
        self.assertEqual(len(cands), len(set(cands)))

    def test_resolution_needs_exactly_one_listed_reading(self):
        listed = {"12345067890"}
        self.assertEqual(resolve_ndc("1234567890", listed), ("valid", "12345067890", "ten"))
        self.assertEqual(resolve_ndc("1234567890", listed | {"01234567890"})[0], "ambiguous")
        self.assertEqual(resolve_ndc("1234567890", set())[0], "unlisted")
        self.assertEqual(resolve_ndc("00006-3026-02", set()), ("unlisted", "00006302602", "hyphenated"))
        self.assertEqual(resolve_ndc("bad", listed)[0], "malformed")
        # A short code resolves only through its zero-filled reading.
        self.assertEqual(resolve_ndc("6302602", {"00006302602"}), ("valid", "00006302602", "short"))
        self.assertEqual(resolve_ndc("36000052", {"00360000502"})[0], "ambiguous")


class CodeShapeTests(unittest.TestCase):
    def test_hcpcs_shapes(self):
        self.assertEqual(hcpcs_shape(" j9271 "), ("level2", "J9271"))
        self.assertEqual(hcpcs_shape("99213"), ("level1", "99213"))
        for code in ("0001U", "0001A", "0014M", "0616T", "1036F"):
            self.assertEqual(hcpcs_shape(code), ("level1", code))
        self.assertEqual(hcpcs_shape("D0120"), ("cdt", "D0120"))
        self.assertEqual(hcpcs_shape("100"), ("level1_padded", "00100"))
        self.assertEqual(hcpcs_shape("202U"), ("level1_padded", "0202U"))
        for code in ("99213-25", "J1100JW", "9921", "W1234", "99 213"):
            self.assertEqual(hcpcs_shape(code)[0], "malformed", code)

    def test_ms_drg_forms(self):
        for code in ("1", "001", "0001", "MS-DRG 001", "DRG001", "ms-drg:1"):
            self.assertEqual(ms_drg(code), "001", code)
        for code in ("0", "1000", "870A", "", None):
            self.assertIsNone(ms_drg(code), code)

    def test_revenue_code_padding(self):
        self.assertEqual(revenue_code("430"), "0430")
        self.assertEqual(revenue_code("0430"), "0430")
        self.assertIsNone(revenue_code("43"))
        self.assertEqual(system_key("  ms-drg "), "MS-DRG")
        self.assertEqual(system_key(None), "")


def stub():
    """A Vocabulary with synthetic tables; its methods are the real ones."""
    v = object.__new__(Vocabulary)
    keytruda = {"added": "2016-01-01", "terminated": None}
    v.hcpcs_snapshots = {
        "2025-01": {"J9271": keytruda, "J0001": {"added": "2020-01-01", "terminated": "2025-06-30"},
                    "J7517": {"added": "2000-01-01", "terminated": None}},
        "2025-10": {"J9271": keytruda, "J7517": {"added": "2000-01-01", "terminated": None}},
        "2027-01": {"J9271": keytruda, "J7517": {"added": "2026-01-01", "terminated": None},
                    "J0003": {"added": "2027-01-01", "terminated": None}},
    }
    v.hcpcs = {code: rec for snap in v.hcpcs_snapshots.values() for code, rec in snap.items()}
    v.rbcs = {"99213": {"added": "1992-01-01", "ended": None}, "00100": {"added": "1992-01-01", "ended": None}}
    v.asp_quarters = {"90380": {"2026-01"}}
    v.listed_ndc = {"00006302602", "00360000502"}
    v.drg = {"43": {"from": "2025-10-01", "to": "2026-09-30", "drgs": {"001": {}}},
             "44": {"from": "2026-10-01", "to": "2027-09-30", "drgs": {"001": {}, "002": {}}}}
    v.older_drgs = {"003"}
    v.licensed = licensed.Licensed([], {})  # no APR-DRG tables: APR-DRG stays unverifiable
    return v


class ClassifyTests(unittest.TestCase):
    def test_every_system_gets_one_known_outcome(self):
        v = stub()
        cases = [
            ("CDM", "12345", "2026-01-01", "local"),
            ("CPT", "99213", "2026-01-01", "valid"),
            ("HCPCS", "99213", "2026-01-01", "valid"),
            ("CPT", "J9271", "2026-01-01", "valid"),
            ("CPT", "90380", "2026-02-01", "valid"),
            ("CPT", "90380", "2026-05-01", "not_in_effect"),
            ("CPT", "0001A", "2026-02-01", "unverifiable"),
            ("CPT", "100", "2026-02-01", "valid"),
            ("HCPCS", "J7517", "2025-12-31", "valid"),
            ("HCPCS", "J0003", "2026-12-01", "not_in_effect"),
            ("HCPCS", "J0003", "2027-02-01", "valid"),
            ("HCPCS", "J0003", None, "not_in_effect"),
            ("NDC", "36000052", "2026-01-01", "ambiguous"),
            ("HCPCS", "J0001", "2026-01-01", "not_in_effect"),
            ("HCPCS", "J0001", None, "valid"),
            ("HCPCS", "J0002", "2026-01-01", "unlisted"),
            ("HCPCS", "J1100JW", "2026-01-01", "malformed"),
            ("HCPCS", "D0120", "2026-01-01", "unverifiable"),
            ("NDC", "6302602", "2026-01-01", "valid"),
            ("NDC", "1234567890", "2026-01-01", "unlisted"),
            ("MS-DRG", "2", "2026-01-01", "not_in_effect"),
            ("MS-DRG", "2", None, "valid"),
            ("MS-DRG", "1", "2024-01-01", "not_in_effect"),
            ("MS-DRG", "2", "2026-11-01", "valid"),
            ("MS-DRG", "3", "2026-11-01", "not_in_effect"),
            ("MS-DRG", "4", "2026-11-01", "unlisted"),
            ("MS-DRG", "abc", "2026-11-01", "malformed"),
            ("RC", "430", "2026-01-01", "unverifiable"),
            ("RC", "4", "2026-01-01", "malformed"),
            ("APR-DRG", "720-3", "2026-01-01", "unverifiable"),
            ("", "J9271", "2026-01-01", "unknown_system"),
            ("WEIRD", "x", "2026-01-01", "unknown_system"),
        ]
        for system, code, day, expected in cases:
            outcome, _ = classify(v, system, code, day)
            self.assertIn(outcome, OUTCOMES)
            self.assertEqual(outcome, expected, (system, code, day))

    def test_keys_name_the_normalized_code(self):
        v = stub()
        self.assertEqual(classify(v, "NDC", "0006-3026-02", None)[1], "NDC:00006302602")
        self.assertEqual(classify(v, "HCPCS", "99213", None)[1], "CPT:99213")
        self.assertEqual(classify(v, "RC", "430", None)[1], "RC:0430")
        self.assertEqual(classify(v, "CPT", "202U", None)[1], "CPT:0202U")
        self.assertIsNone(classify(v, "NDC", "36000052", None)[1])
        self.assertIsNone(classify(v, "CDM", "1", None)[1])

    def test_effective_ranges(self):
        self.assertTrue(in_effect("2025-01-01", None, "2025-01-01"))
        self.assertTrue(in_effect(None, "2025-06-30", "2025-06-30"))
        self.assertFalse(in_effect("2026-01-01", None, "2025-12-31"))
        self.assertTrue(in_effect("2026-01-01", None, None))
        self.assertFalse(in_effect("2000-01-01", "2024-12-31", None))


if __name__ == "__main__":
    unittest.main()
