"""Tests for build_geovar parsing and arithmetic rules.

Run from this folder:  python3 -B -m unittest test_geovar
"""

import hashlib
import json
import os
import sys
import tempfile
import unittest
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_geovar as g  # noqa: E402


def gv_row(**over):
    """A synthetic GV row with every service line set to 10 / 9 (actual / standardized)."""
    row = {"YEAR": "2024", "BENE_GEO_LVL": "County", "BENE_GEO_DESC": "PA-Bucks",
           "BENE_GEO_CD": "42017", "BENE_AGE_LVL": "All",
           "BENES_TOTAL_CNT": "120", "BENES_WTH_PTAPTB_CNT": "100", "BENES_OM_CNT": "50",
           "BENES_MA_CNT": "50", "MA_PRTCPTN_RATE": "0.5", "TRTMNTS_EVNTS_PER_1000_BENES": "1.5"}
    for p in g.ALL_LINES:
        row[p + "_MDCR_PYMT_AMT"] = "10"
        row[p + "_MDCR_STDZD_PYMT_AMT"] = "9"
        row["BENES_" + p + "_CNT"] = "5"
        row[p + "_MDCR_PYMT_PC"] = "0.2"
    row[g.OTHER_B[0]] = "10"
    row[g.OTHER_B[1]] = "9"
    n = len(g.ALL_LINES) + 1
    row["TOT_MDCR_PYMT_AMT"] = str(10 * n)
    row["TOT_MDCR_STDZD_PYMT_AMT"] = str(9 * n)
    row["TOT_MDCR_PYMT_PC"] = str(10 * n / 50)
    row.update(over)
    return row


class Parsing(unittest.TestCase):
    def test_num_suppressed_and_missing(self):
        for v in ("*", "NA", "", "  ", None):
            self.assertIsNone(g.num(v))

    def test_num_values(self):
        self.assertEqual(g.num("1102.01"), Decimal("1102.01"))
        self.assertEqual(g.num(" 1,234 "), Decimal("1234"))
        self.assertEqual(g.num("0.3213"), Decimal("0.3213"))

    def test_jnum_rounding_half_up(self):
        self.assertEqual(g.jnum(Decimal("2.5"), g.DOLLAR), 3)
        self.assertEqual(g.jnum(Decimal("1.005"), g.CENT), 1.01)
        self.assertIsInstance(g.jnum(Decimal("7"), g.DOLLAR), int)
        self.assertIsNone(g.jnum(None, g.CENT))

    def test_ratio_guards(self):
        self.assertIsNone(g.ratio(Decimal(1), Decimal(0), g.CENT))
        self.assertIsNone(g.ratio(None, Decimal(2), g.CENT))
        self.assertEqual(g.ratio(Decimal(1), Decimal(3), g.RATE), 0.3333)


class GeoSelection(unittest.TestCase):
    def test_geo_keys(self):
        self.assertEqual(g.geo_key({"BENE_GEO_LVL": "National", "BENE_GEO_CD": ""}), "US")
        self.assertEqual(g.geo_key({"BENE_GEO_LVL": "State", "BENE_GEO_CD": "42"}), "42")
        self.assertEqual(g.geo_key({"BENE_GEO_LVL": "County", "BENE_GEO_CD": "34007"}), "34007")
        self.assertIsNone(g.geo_key({"BENE_GEO_LVL": "County", "BENE_GEO_CD": "42003"}))
        # territory and unknown-state rows have an empty code at State level
        self.assertIsNone(g.geo_key({"BENE_GEO_LVL": "State", "BENE_GEO_CD": ""}))

    def test_select_keeps_all_ages_only(self):
        rows = [gv_row(), gv_row(BENE_AGE_LVL="<65"), gv_row(BENE_AGE_LVL=">=65")]
        self.assertEqual(list(g.gv_select(rows)), [("42017", 2024)])

    def test_select_rejects_duplicates(self):
        with self.assertRaises(SystemExit):
            g.gv_select([gv_row(), gv_row()])


class Arithmetic(unittest.TestCase):
    def test_part_b_sum_excludes_part_a_and_home_health(self):
        a = g.gv_amounts(gv_row())
        self.assertEqual(a["part_b_actual"], Decimal(10 * (len(g.PART_B_LINES) + 1)))
        self.assertEqual(a["part_b_std"], Decimal(9 * (len(g.PART_B_LINES) + 1)))
        self.assertNotIn("HH", g.PART_B_LINES)
        self.assertNotIn("IP", g.PART_B_LINES)

    def test_part_b_sum_none_when_a_line_is_suppressed(self):
        a = g.gv_amounts(gv_row(ASC_MDCR_PYMT_AMT="*"))
        self.assertIsNone(a["part_b_actual"])
        self.assertIsNotNone(a["part_b_std"])

    def test_record_per_capita_and_shares(self):
        rec = g.gv_record("42017", 2024, g.gv_amounts(gv_row()))
        self.assertEqual(rec["treatments"]["actual_per_capita"], 0.2)
        self.assertEqual(rec["treatments"]["user_share"], 0.1)
        self.assertEqual(rec["treatments"]["share_of_part_b_actual"], 0.0833)
        self.assertEqual(rec["beneficiaries"]["ma_participation_rate"], 0.5)
        self.assertEqual(rec["beneficiaries"]["ma_rate_source"], "published")

    def test_checks_pass_on_consistent_row(self):
        c = g.gv_checks({("42017", 2024): gv_row()})
        self.assertEqual(c["service_lines_sum_to_total_max_relative_gap"], 0.0)

    def test_checks_fail_when_lines_do_not_sum(self):
        with self.assertRaises(SystemExit):
            g.gv_checks({("42017", 2024): gv_row(TOT_MDCR_PYMT_AMT="1000")})

    def test_region_recomputes_rate_from_sums(self):
        a = g.gv_amounts(gv_row())
        b = g.gv_amounts(gv_row(BENES_WTH_PTAPTB_CNT="300", BENES_MA_CNT="50", BENES_OM_CNT="250"))
        reg = g.region_amounts([a, b])
        rec = g.gv_record("region", 2024, reg)
        self.assertEqual(rec["beneficiaries"]["ma_participation_rate"], 0.25)  # 100 / 400
        self.assertEqual(rec["beneficiaries"]["ma_rate_source"], "computed")
        self.assertEqual(rec["beneficiaries"]["original_medicare"], 300)
        self.assertEqual(rec["treatments"]["actual_per_capita"], round(20 / 300, 2))

    def test_pct_change_and_cagr(self):
        self.assertEqual(g.pct_change(100, 225), 125.0)
        self.assertIsNone(g.pct_change(0, 5))
        self.assertEqual(g.cagr(100, 200, 10), 7.2)
        self.assertIsNone(g.cagr(None, 200, 10))

    def test_trend_difference(self):
        s = [{"year": 2014, "x": 0.3213}, {"year": 2024, "x": 0.5484}]
        t = g.trend(s, ["x"])
        self.assertEqual(t["difference"], 0.2271)
        self.assertEqual(t["first_year"], 2014)


class Carrier(unittest.TestCase):
    def row(self, geo_lvl, cd, code, drug, place, srv, pay):
        return {"Rndrng_Prvdr_Geo_Lvl": geo_lvl, "Rndrng_Prvdr_Geo_Cd": cd, "HCPCS_Cd": code,
                "HCPCS_Drug_Ind": drug, "Place_Of_Srvc": place, "Tot_Srvcs": srv,
                "Avg_Mdcr_Pymt_Amt": pay, "Avg_Mdcr_Alowd_Amt": pay, "Avg_Mdcr_Stdzd_Amt": pay}

    def test_geo_key(self):
        self.assertEqual(g.phys_geo_key(self.row("State", "42", "", "", "", "", "")), "42")
        self.assertEqual(g.phys_geo_key(self.row("National", "", "", "", "", "", "")), "US")
        self.assertIsNone(g.phys_geo_key(self.row("State", "36", "", "", "", "", "")))

    def test_line_amount_is_average_times_services(self):
        amt = g.line_amounts(self.row("State", "42", "J9271", "Y", "O", "3", "100.5"))
        self.assertEqual(amt["payment"], Decimal("301.5"))
        self.assertEqual(amt["services"], Decimal(3))

    def test_aggregate_splits_drugs_by_place_and_drug_set(self):
        rows = [self.row("State", "42", "J9271", "Y", "O", "2", "100"),
                self.row("State", "42", "J9271", "Y", "F", "1", "50"),
                self.row("State", "42", "J0000", "Y", "O", "1", "10"),
                self.row("State", "42", "99999", "N", "O", "4", "25"),
                self.row("State", "36", "J9271", "Y", "O", "9", "100")]
        agg = g.phys_aggregate(rows, {"J9271"})
        pa = agg["42"]
        self.assertEqual(set(agg), {"42"})
        self.assertEqual(pa["all"]["payment"], Decimal(360))
        self.assertEqual(pa["drug"]["payment"], Decimal(260))
        self.assertEqual(pa["drug_O"]["payment"], Decimal(210))
        self.assertEqual(pa["drug_F"]["payment"], Decimal(50))
        self.assertEqual(pa["set"]["J9271"]["payment"], Decimal(250))
        self.assertEqual(pa["drug_codes"], {"J9271", "J0000"})


class DrugSet(unittest.TestCase):
    def test_codes_map_successors_to_ranked_code(self):
        ds = {"drugs": [{"code": "J1300", "billing_codes": ["J1300", "J1299"], "spending_2024": "5"}]}
        self.assertEqual(g.drug_set_codes(ds), {"J1300": "J1300", "J1299": "J1300"})

    def test_rbcs_summary_uses_latest_assignment(self):
        rbcs = [{"HCPCS_Cd": "J9271", "RBCS_Latest_Assignment": "1", "RBCS_Cat_Desc": "Treatment",
                 "RBCS_Subcat_Desc": "Chemotherapy"},
                {"HCPCS_Cd": "J9271", "RBCS_Latest_Assignment": "0", "RBCS_Cat_Desc": "Old",
                 "RBCS_Subcat_Desc": "Old"}]
        ds = {"drugs": [{"code": "J9271", "billing_codes": ["J9271"], "spending_2024": "10.4"},
                        {"code": "Q9999", "billing_codes": ["Q9999"], "spending_2024": "1"}]}
        out = g.rbcs_summary(rbcs, ds)
        self.assertEqual(out[0]["subcategory"], "Chemotherapy")
        self.assertEqual(out[0]["spending_2024"], 10)
        self.assertEqual(out[1]["category"], "(not in RBCS)")


class Pinning(unittest.TestCase):
    def test_read_pinned_checks_bytes_and_hash(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "f.csv")
            with open(p, "wb") as f:
                f.write(b"a,b\n1,2\n")
            good = {"id": "t", "path": "f.csv", "bytes": 8,
                    "sha256": hashlib.sha256(b"a,b\n1,2\n").hexdigest()}
            self.assertEqual(g.read_pinned(good, d), b"a,b\n1,2\n")
            with self.assertRaises(SystemExit):
                g.read_pinned(dict(good, bytes=9), d)
            with self.assertRaises(SystemExit):
                g.read_pinned(dict(good, sha256="0" * 64), d)


class PublishedOutput(unittest.TestCase):
    def test_output_is_small_and_has_no_descriptor_text(self):
        if not os.path.exists(g.OUT_FILE):
            self.skipTest("output not built")
        size = os.path.getsize(g.OUT_FILE)
        self.assertLess(size, 5 * 1024 * 1024)
        with open(g.OUT_FILE, encoding="utf-8") as f:
            text = f.read()
        self.assertNotIn("HCPCS_Desc", text)
        doc = json.loads(text)
        self.assertEqual(text, json.dumps(doc, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
        geos = {r["geo"] for r in doc["series"]}
        self.assertEqual(len(geos), 13)
        self.assertEqual(len(doc["series"]), 13 * 11)


if __name__ == "__main__":
    unittest.main()
