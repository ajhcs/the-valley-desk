import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import unified_340b  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BODY_LIMIT = 80_000
FORBIDDEN_KEYS = ("phone", "telephone", "contact", "authorizing", "official", "email", "shipping_address")


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def walk_keys(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from walk_keys(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from walk_keys(inner)


class Unified340BTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = unified_340b.build(ROOT)
        cls.entities = {(k, i): b for k, i, b in cls.data["entities"]}
        cls.overview = cls.entities[("340b", "")]
        cls.dsh = cls.entities[("340b", "dsh")]

    def entity(self, id_):
        return self.entities[("340b-entity", id_)]

    # ---- headline figures from the design gallery (gallery-data.json: 340b_band, network, dsh)

    def test_disclosure_date_keeps_the_source_basis_even_when_dates_coincide(self):
        date = "2026-04-01"
        for end, document, start, expected in [
            (date, date, date, (date, "period end")), (None, date, date, (date, "document date")),
            (None, "2025", None, ("2025", "document date")), (None, None, date, (date, "period start")),
            (None, None, None, ("", None)),
        ]:
            record = {"period_end": end, "period_start": start, "fields": {"document_date": document}}
            self.assertEqual(unified_340b._disclosure_time(record), expected)
            self.assertEqual(unified_340b._disclosure_date(record), expected[0])

    def test_network_and_date_status_counts_reconcile(self):
        overview = self.overview
        region = overview["region"]
        network = region["contract_network"]
        self.assertEqual(network, {"total": 4491, "active": 2483, "ended": 1953, "future": 55, "dates_out_of_order": 90})
        self.assertEqual(overview["band"]["contract_network"], network)
        self.assertEqual(region["contracts"], network["total"] + network["dates_out_of_order"])
        self.assertEqual(overview["by_year"]["first_contract_end"], "2016-10-11")
        self.assertEqual(sum(overview["by_year"]["contracts_ended"]), 1953)
        expected = {"34005": (2, 0), "34007": (193, 3), "34015": (1, 0), "34021": (53, 0), "42017": (35, 2),
                    "42029": (40, 0), "42045": (150, 2), "42091": (221, 2), "42101": (1258, 81)}
        for c in overview["counties"]:
            net = c["contract_network"]
            self.assertEqual((net["ended"], net["dates_out_of_order"]), expected[c["county_fips"]])
            self.assertEqual(net["total"] + net["dates_out_of_order"],
                             sum(c["contracts_" + k] for k in ("active", "ended", "future")))
        for k in network:
            self.assertEqual(sum(c["contract_network"][k] for c in overview["counties"]), network[k])
        future = {"fields": {"contract_status": "future", "begin_date": "2027-01-01", "termination_date": "2026-12-01"}}
        same = {"fields": {"contract_status": "ended", "begin_date": "2026-12-01", "termination_date": "2026-12-01"}}
        self.assertEqual(unified_340b._contract_counts([future, same]),
                         {"total": 1, "active": 0, "ended": 1, "future": 0, "dates_out_of_order": 1})

    def test_outside_contracts_count_once_per_source_and_in_both_views(self):
        src = next(s for s in self.overview["sources"] if s["source_id"] == "hrsa-340b-outside-hospitals")
        self.assertEqual(src["records"], 415)
        self.assertEqual(src["record_types"], {"340b-registration": 157, "340b-contract-pharmacy": 258})
        region = self.overview["region"]
        self.assertEqual(region["outside_contracts"], 3337 + 16)
        self.assertEqual(region["outside_contract_network"],
                         {"total": 3320, "active": 2061, "ended": 1161, "future": 98, "dates_out_of_order": 33})
        outside = {r["id"] for r in unified_340b._read(ROOT)["out"] if r["source_id"] == src["source_id"]}
        listed = {b["record_id"] for _, _, kind, _, b in self.data["items"]
                  if kind == "contract-pharmacies" and b.get("registered_outside")}
        self.assertEqual(len(listed), 258)
        self.assertEqual(len(outside & listed), 16)

    def test_band_matches_gallery(self):
        band = self.overview["band"]
        self.assertEqual(self.overview["as_of"], "2026-12-23")
        self.assertEqual(band["participating"], 948)
        self.assertEqual(band["registrations"], 1274)
        self.assertEqual(band["contracts_active"], 2483)
        self.assertEqual(band["contracts_ended"], 2043)
        self.assertEqual(band["contracts_future"], 55)
        self.assertEqual(band["contracts_jan2025"], 2183)
        self.assertEqual(band["audits"], 32)
        self.assertEqual(band["audits_no_adverse_finding"], 7)
        self.assertEqual(band["participating_by_year"], {
            "2012": 184, "2013": 262, "2014": 351, "2015": 381, "2016": 508, "2017": 555, "2018": 621, "2019": 643,
            "2020": 664, "2021": 686, "2022": 701, "2023": 732, "2024": 764, "2025": 797, "2026": 948})
        self.assertEqual(band["medicaid_carve_in_by_quarter"], {
            "2025-01": 547, "2025-04": 605, "2025-07": 632, "2025-10": 642,
            "2026-01": 689, "2026-04": 780, "2026-07": 777, "2026-10": 779})
        self.assertEqual(band["audit_by_fy"], {
            "2013": 1, "2014": 3, "2016": 4, "2017": 2, "2018": 6, "2019": 1, "2020": 4, "2021": 3,
            "2022": 3, "2023": 1, "2024": 2, "2025": 2})
        self.assertEqual(band["remedy_usd"], 227238403.97)

    def test_counties_and_years(self):
        counties = {c["county_fips"]: c for c in self.overview["counties"]}
        self.assertEqual(sorted(counties), sorted(unified_340b.COUNTIES))
        self.assertEqual(sum(c["participating"] for c in counties.values()), 948)
        self.assertEqual(counties["42101"]["per_100k"], 36.1)
        self.assertEqual(counties["42101"]["participating"], 571)
        self.assertEqual(counties["34005"]["contracts_active"], 4)
        self.assertEqual(counties["34005"]["outside_contracts_active_here"], 1348)
        # D041: contracts and distinct pharmacy addresses, and the one mail-order site, come from the records.
        region = self.overview["region"]
        self.assertEqual((region["contracts_active"], region["pharmacies_active"]), (2483, 628))
        self.assertEqual((region["outside_active"], region["outside_pharmacies_active"]), (2061, 91))
        site = counties["34005"]["outside_top_site"]
        self.assertEqual((site["name"], site["active"], site["mail_order"]), ("EXPRESS SCRIPTS PHARMACY", 1334, True))
        # D062: 22 parent hospitals register 655 hospital sites in the nine counties; 26 more sites belong to hospitals elsewhere.
        self.assertEqual(sum(c["parent_hospitals"] for c in counties.values()), 22)
        self.assertEqual(sum(c["sites_of_outside_hospitals"] for c in counties.values()), 26)
        years = self.overview["by_year"]
        at = {y: i for i, y in enumerate(years["years"])}
        self.assertEqual((years["contracts_begun"][at[2020]], years["contracts_ended"][at[2020]]), (530, 218))
        self.assertEqual((years["contracts_begun"][at[2025]], years["contracts_ended"][at[2025]]), (597, 524))
        self.assertEqual((years["registrations_started"][at[2025]], years["registrations_ended"][at[2025]]), (140, 107))
        reasons = dict(self.overview["termination_reasons"])
        self.assertEqual(reasons["Site closure"], 81)
        self.assertEqual(reasons["DSH percentage below statutory minimum"], 66)
        self.assertIn("ceiling prices are confidential", " ".join(self.overview["caution"]))

    def test_jefferson_network(self):
        card = self.entity("facility:390174")
        net = card["contract_pharmacies"]
        self.assertEqual((net["active"], net["ended"], net["future"]), (218, 123, 1))
        self.assertEqual(net["own_county_active"], 58)
        self.assertEqual([[r["county"], r["active"]] for r in net["by_county"]], [
            ["Outside region", 75], ["Philadelphia", 58], ["Montgomery", 20], ["Camden", 18], ["Gloucester", 15],
            ["Delaware", 11], ["Bucks", 10], ["Chester", 7], ["Burlington", 2], ["Mercer", 2]])
        # Grouped by reviewed parent company: CVS and Walgreens each appear once, the filed names stay beside them.
        self.assertEqual(net["top_chains"][:5], [
            ["CVS Health Corporation", 99], ["Walgreens Boots Alliance, Inc.", 54], ["UnitedHealth Group Incorporated", 17],
            ["The Cigna Group", 12], ["Elevance Health, Inc.", 5]])
        self.assertEqual(net["top_chain_filed_names"]["CVS Health Corporation"][:2], ["PENNSYLVANIA CVS PHARMACY", "NEW JERSEY CVS PHARMACY"])
        self.assertGreater(net["top_chain_filed_name_count"]["CVS Health Corporation"], 4)
        series = net["series_monthly"]
        self.assertEqual(series, unified_340b._change_points(series), "series holds change points only")
        self.assertLessEqual(series[-1][0], "2026-12")
        self.assertEqual([m for m, _ in series], sorted(m for m, _ in series))
        self.assertEqual(card["name"], "THOMAS JEFFERSON UNIVERSITY HOSPITAL")
        self.assertEqual(card["county_fips"], "42101")
        kennedy = self.entity("facility:310086")["contract_pharmacies"]
        self.assertEqual((kennedy["ends_by_month"]["2025-01"], kennedy["total"]), (101, 110))

    def test_dsh_lanes(self):
        counts = self.dsh["lane_counts"]
        self.assertEqual(counts["participating"] + counts["future"], 21)
        self.assertEqual((counts["future"], counts["ended"], counts["none"]), (1, 3, 15))
        self.assertEqual(self.dsh["at_cap"], 6)
        self.assertEqual(self.dsh["counts"], {"reports": 274, "ccns": 83, "ccns_with_line33": 39})
        self.assertEqual([(n["name"], n["dsh_pct"], n["status"]) for n in self.dsh["near_threshold"]], [
            ("VIRTUA MOUNT HOLLY HOSPITAL", 7.53, "none"), ("JEFFERSON ABINGTON HOSPITAL", 8.78, "participating"),
            ("TEMPLE HEALTH - CHESTNUT HILL HOSPITAL", 8.98, "future"), ("JEFFERSON STRATFORD HOSPITAL", 9.93, "ended"),
            ("LANKENAU MEDICAL CENTER", 12.12, "participating"), ("JEFFERSON EINSTEIN MONTGOMERY HOSPITAL", 12.13, "participating")])
        self.assertEqual(sorted(r["threshold_pct"] for r in self.dsh["rules"]), [8.0, 11.75])
        for lane in self.dsh["lanes"].values():
            for row in lane:
                self.assertTrue({"ccn", "name", "dsh_pct", "status", "rrc_or_sch"} <= set(row))
        self.assertEqual(self.overview["dsh"]["lane_counts"], counts)

    # ---- contract shapes

    def test_by_ccn(self):
        by_ccn = self.data["by_ccn"]
        jeff = by_ccn["390174"]
        self.assertEqual(jeff["status"], "participating")
        self.assertEqual(jeff["contract_pharmacies"], {"active": 218, "ended": 123, "future": 1})
        self.assertEqual([r["id_340b"] for r in jeff["registrations"]], ["DSH390174"])
        self.assertEqual(jeff["registrations"][0]["start"], "2006-04-01")
        self.assertTrue({"status", "registrations", "contract_pharmacies", "dsh_pct", "audits", "remedy_usd",
                         "medicaid_carve_in"} <= set(jeff))
        crozer = by_ccn["390180"]
        self.assertEqual(crozer["status"], "none")
        self.assertEqual([a["fiscal_year"] for a in crozer["audits"]], [2014])
        self.assertEqual(by_ccn["393303"]["remedy_usd"], 0.0)
        self.assertEqual(by_ccn["310086"]["status"], "ended")
        self.assertEqual(by_ccn["390026"]["status"], "future")
        self.assertEqual(sum(1 for v in by_ccn.values() if v["status"] != "none"), 34)

    def test_entity_cards(self):
        cards = [b for (k, _), b in self.entities.items() if k == "340b-entity"]
        self.assertEqual(len(cards), 481)
        # The six hospitals registered outside the nine counties add their 157 registrations: the whole 1,431 of the export.
        self.assertEqual(sum(len(c["registrations"]) for c in cards), 1431)
        for card in cards:
            if card["id"].startswith("facility:"):
                self.assertEqual(card["kind"], "hospital")
            else:
                self.assertTrue(card["id"].startswith("hrsa-340b:"))
            self.assertIn(card["status"], ("participating", "ended", "future"))
        health_center = self.entity("hrsa-340b:CH020070")
        self.assertEqual(health_center["county_fips"], "34021")
        self.assertEqual(health_center["medicaid_carve_in"]["latest_quarter"], "2026-Q4")
        self.assertGreater(health_center["medicaid_carve_in"]["npi_count"], 0)
        audited = self.entity("facility:390111")
        self.assertEqual(len(audited["audits"]), 3)
        self.assertTrue(all(a["record_id"].startswith("drug-pricing-340b-integrity:audit:") for a in audited["audits"]))
        self.assertTrue(self.entity("facility:390027")["disclosures"])

    def test_items(self):
        items = self.data["items"]
        keys = [(k, i, c, key) for k, i, c, key, _ in items]
        self.assertEqual(len(keys), len(set(keys)))
        contracts = [x for x in items if x[2] == "contract-pharmacies"]
        self.assertEqual(len(contracts), 4581 + 258)
        for kind, id_, _, key, body in contracts:
            self.assertEqual(kind, "340b-entity")
            self.assertIn(("340b-entity", id_), self.entities)
            self.assertEqual(key.split(":", 1)[0], body["status"])
            self.assertIn(body["status"], ("active", "ended", "future"))
            self.assertTrue(key.endswith(":" + body["record_id"]))
        jeff = [b for k, i, c, key, b in contracts if i == "facility:390174"]
        self.assertEqual(sum(1 for b in jeff if b["status"] == "active"), 218)
        self.assertEqual(sum(1 for b in jeff if b["status"] == "ended" and not b.get("dates_out_of_order")), 123)
        events = [x for x in items if x[2] == "events"]
        self.assertTrue(all(k == "340b" and i == "" for k, i, *_ in events))
        kinds = {}
        for _, _, _, key, body in events:
            kind, date, record_id = key.split(":", 2)
            self.assertEqual(kind, body["kind"])
            self.assertEqual(record_id, body["record_id"])
            self.assertEqual(date, body["date"] or "")
            if kind == "disclosure":
                self.assertIn(body["date_basis"], {"period end", "document date", "period start"} if date else {None})
            if kind == "remedy":
                self.assertEqual(body["date_basis"], "final rule publication")
            self.assertTrue(body["source_url"].startswith("https://"))
            kinds.setdefault(kind, []).append(key)
        self.assertEqual(sorted(kinds), sorted(unified_340b.EVENT_KINDS))
        self.assertEqual({k: len(v) for k, v in kinds.items()}, {"audit": 32, "disclosure": 19, "policy": 52, "remedy": 70})
        newest_audit = sorted(kinds["audit"], reverse=True)[0]
        self.assertTrue(newest_audit.startswith("audit:2025:"))
        newest_policy = sorted(kinds["policy"], reverse=True)[0]
        self.assertTrue(newest_policy.startswith("policy:2026-12"))

    def test_aliases_and_search(self):
        aliases = self.data["aliases"]
        self.assertEqual(len(aliases), len(set(aliases)))
        for alias, kind, id_ in aliases:
            self.assertEqual(alias, alias.lower())
            self.assertIn(kind, ("340b-entity", "hospital"))
            self.assertIn(("340b-entity", id_), self.entities)
            if kind == "hospital":
                self.assertTrue(id_.startswith("facility:"))
        self.assertIn(("dsh390174", "340b-entity", "facility:390174"), aliases)
        self.assertIn(("dsh390174", "hospital", "facility:390174"), aliases)
        self.assertIn(("hrsa-340b:dsh390174", "hospital", "facility:390174"), aliases)
        self.assertIn(("hrsa-340b:ch020070", "340b-entity", "hrsa-340b:CH020070"), aliases)
        self.assertNotIn(("ch020070", "hospital", "hrsa-340b:CH020070"), aliases)
        search = self.data["search"]
        self.assertEqual(len(search), 447)
        for row in search:
            self.assertEqual(set(row), {"name", "terms", "kind", "id", "county_fips", "weight"})
            self.assertEqual(row["kind"], "340b-entity")
            self.assertTrue(row["id"].startswith("hrsa-340b:"))
            self.assertIn(row["id"].split(":", 1)[1], row["terms"].split())

    # ---- serialisation rules

    def test_bodies_serialise_small_and_private(self):
        bodies = [b for *_, b in self.data["entities"]] + [b for *_, b in self.data["items"]] + list(self.data["by_ccn"].values())
        for body in bodies:
            self.assertLess(len(dumps(body).encode()), BODY_LIMIT)
            for key in walk_keys(body):
                self.assertFalse(any(word in key.lower() for word in FORBIDDEN_KEYS), key)
        text = dumps(self.data)
        self.assertNotIn("billing_entries", text)
        self.assertNotIn("npi_numbers", text)

    def test_deterministic(self):
        again = unified_340b.build(ROOT)
        self.assertEqual(dumps(again), dumps(self.data))
        self.assertEqual([(k, i) for k, i, _ in self.data["entities"]], sorted((k, i) for k, i, _ in self.data["entities"]))


    # ---- reviewed views (D063, D055, D219, D192, D268, D274, D220, D076, D216, D051)

    OUTSIDE = ["080001", "083300", "310032", "313300", "390044", "390100"]

    def test_outside_hospitals_list_their_contracts_marked(self):
        for ccn in self.OUTSIDE:
            card = self.entity("facility:" + ccn)
            self.assertTrue(card["registered_outside"], ccn)
            self.assertFalse(card["has_hospital_profile"], ccn)
            self.assertIsNone(card["county_fips"], ccn)
        self.assertFalse(self.entity("facility:390174")["registered_outside"])
        self.assertTrue(self.entity("facility:390174")["has_hospital_profile"])
        contracts = [b for k, i, c, key, b in self.data["items"] if c == "contract-pharmacies" and i == "facility:390044"]
        self.assertEqual(len(contracts), 96)
        self.assertTrue(all(b["registered_outside"] for b in contracts))
        self.assertGreaterEqual(sum(1 for b in contracts if b["status"] == "active"), 5)
        net = self.entity("facility:390044")["contract_pharmacies"]
        self.assertEqual(net["total"], 96)
        flagged = {h["ccn"] for h in self.overview["hospitals"] if h.get("registered_outside")}
        self.assertEqual(flagged, set(self.OUTSIDE))
        self.assertEqual(self.overview["region"]["hospital_ccns"], 34)
        self.assertNotIn(("390044", "hospital", "facility:390044"), [(a, k, i) for a, k, i in self.data["aliases"]])

    def test_dsh_cap_and_register_conflict(self):
        capped = [r for lane in self.dsh["lanes"].values() for r in lane if r["at_cap"]]
        self.assertEqual(sorted(r["ccn"] for r in capped), ["390025", "390081", "390116", "390272", "390278", "390304"])
        self.assertTrue(all(r["cap"] and r["cap"]["adjustment_pct"] == 12.0 for r in capped))
        kensington = next(r for r in capped if r["ccn"] == "390025")
        self.assertEqual((kensington["cap"]["patient_pct"], kensington["cap"]["patient_pct_year_end"]), (96.0, "2023-06-30"))
        self.assertEqual(self.entity("facility:390025")["dsh_cap"]["patient_pct"], 96.0)
        self.assertTrue(all(r["cap"] is None for lane in self.dsh["lanes"].values() for r in lane if not r["at_cap"]))
        conflict = self.entity("facility:390035")["register_conflict"]
        self.assertEqual(conflict["register_termination_date"], ["2027-01-01"])
        self.assertEqual(conflict["register_last_edit_dates"], ["2026-12-02"])
        self.assertEqual([r["adjustment_pct"] for r in conflict["cost_reports"]], [11.99, 13.42, 14.89])
        self.assertTrue(all(r["register_conflict"] for lane in self.dsh["lanes"].values() for r in lane if r["ccn"] == "390035"))

    def test_audits_use_one_label_list(self):
        groups = set(self.overview["audits"]["finding_groups"])
        self.assertEqual(len(groups), 7)
        events = [b for k, i, c, key, b in self.data["items"] if c == "events" and b["kind"] == "audit"]
        self.assertEqual(len(events), 32)
        for e in events:
            self.assertTrue(e["findings"] and set(e["findings"]) <= groups, e["record_id"])
            self.assertIn("published_id_340b", e)
            self.assertIsInstance(e["matched_registrations"], list)
        cam = next(e for e in events if e["published_id_340b"] == "CH0211280")
        self.assertEqual(cam["matched_registrations"], ["CH021280"])
        self.assertIn("CH021280", cam["match_note"])
        crozer = next(e for e in events if e["subject_id"] == "facility:390180")
        self.assertEqual(crozer["matched_registrations"], [])
        self.assertEqual({g for g, _ in self.overview["audits"]["findings"]} - {"No adverse findings"}, groups - {"No adverse findings"})
        self.assertIn("too few for a yearly trend", self.overview["audits"]["trend_note"])

    def test_disclosure_kinds_and_notices(self):
        events = [b for k, i, c, key, b in self.data["items"] if c == "events" and b["kind"] == "disclosure"]
        kinds = {}
        for e in events:
            kinds.setdefault(e["amount_kind"], []).append(e["amount_usd"])
        self.assertEqual({k: len(v) for k, v in kinds.items()}, {
            "program revenue a hospital reported for a year": 6, "no amount disclosed": 10,
            "Medicare remedy payment (one payment for 2018 to 2022)": 2, "drug savings a hospital claims (its own estimate)": 1})
        self.assertTrue(all(a is None for a in kinds["no amount disclosed"]))
        notices = self.overview["manufacturer_notices"]
        self.assertEqual(len(notices), 36)
        self.assertEqual([n["manufacturer"] for n in notices if not n["text_read"]], ["Leo Pharma Inc."])
        self.assertEqual(sorted(n["manufacturer"] for n in notices if not n["dates_stated"]), ["AbbVie", "Eisai", "Leo Pharma Inc.", "Sumitomo"])

    def test_remedy_table_and_comparisons(self):
        review = self.overview["remedy_review"]
        self.assertEqual(review["heading"], "One payment for 2018 to 2022")
        self.assertEqual((review["hospitals_listed"], review["hospitals_paid"]), (70, 30))
        self.assertEqual(review["total_usd"], self.overview["band"]["remedy_usd"])
        self.assertEqual(round(sum(c["usd"] for c in review["by_county"]), 2), review["total_usd"])
        for county in self.overview["counties"]:
            row = next(c for c in review["by_county"] if c["county_fips"] == county["county_fips"])
            self.assertEqual((row["hospitals_paid"], row["usd"]), (county["remedy_positive"], county["remedy_usd"]))
        cooper, penn, temple = self.overview["remedy_comparisons"]
        self.assertEqual((cooper["statement_usd"], cooper["list_usd"]), (28249000, 28249101.43))
        self.assertEqual((penn["statement_usd"], penn["list_usd"], penn["difference_usd"]), (129000000, 125412289.66, 3587710.34))
        self.assertEqual(len(penn["hospitals_summed"]), 4)
        self.assertIn("which ones was not checked", penn["includes"])
        self.assertFalse(temple["comparable"])

    def test_earlier_participants_and_status_labels(self):
        earlier = self.overview["earlier_participants"]
        self.assertEqual([p["ccn"] for p in earlier], ["310069", "310081", "390012", "390179", "390180", "390196", "390304"])
        for ccn, summary in self.data["by_ccn"].items():
            if summary["status"] == "none" and (summary["remedy_usd"] or summary["audits"]):
                label = summary["status_label"]
                self.assertTrue(label and label.lower() != "none", ccn)
        self.assertEqual(self.data["by_ccn"]["390180"]["status_label"], "Took part earlier; registration not in the current export")
        self.assertEqual(self.data["by_ccn"]["390180"]["prior_participation"]["evidence"][0]["audit_fiscal_year"], 2014)
        self.assertTrue(self.overview["not_in_export"].startswith("Not in the export of Dec 23, 2026"))
        self.assertEqual(self.data["by_ccn"]["390203"]["status_label"], self.overview["not_in_export"])

    def test_closed_stores_and_parent_companies(self):
        closed = self.overview["closed_stores"]
        self.assertEqual(len(closed), 17)
        self.assertTrue(all(c["register_status"] == "active in the register" and c["store_status"].startswith("closed") for c in closed))
        marked = [b for k, i, c, key, b in self.data["items"] if c == "contract-pharmacies" and b.get("store_closed")]
        self.assertEqual(len(marked), 17)
        self.assertTrue(all(b["status"] == "active" for b in marked))
        for (kind, id_), card in self.entities.items():
            if kind != "340b-entity":
                continue
            names = [n for n, _ in card["contract_pharmacies"]["top_chains"]]
            self.assertEqual(len(names), len(set(names)), id_)
            self.assertFalse([n for n in names if "CVS" in n.upper() and n != "CVS Health Corporation"], id_)

    def test_no_load_date_in_page_rows(self):
        text = dumps([self.overview, self.dsh])
        self.assertNotIn("store_status_checked", text)
        self.assertNotIn("date_added", text)


if __name__ == "__main__":
    unittest.main()
