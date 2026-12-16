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

    def test_band_matches_gallery(self):
        band = self.overview["band"]
        self.assertEqual(self.overview["as_of"], "2026-12-10")
        self.assertEqual(band["participating"], 948)
        self.assertEqual(band["registrations"], 1274)
        self.assertEqual(band["contracts_active"], 2494)
        self.assertEqual(band["contracts_ended"], 2032)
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
        self.assertEqual(counties["34005"]["outside_contracts_active_here"], 1349)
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
        self.assertEqual(net["top_chains"][:5], [
            ["PENNSYLVANIA CVS PHARMACY", 62], ["WALGREEN EASTERN CO.", 49], ["NEW JERSEY CVS PHARMACY", 19],
            ["ACCREDO HEALTH GROUP", 5], ["PROCARE PHARMACY", 4]])
        self.assertIn(["OPTUM PHARMACY 705", 3], net["top_chains"])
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
        self.assertEqual(sum(len(c["registrations"]) for c in cards), 1274)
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
        self.assertEqual(len(contracts), 4581)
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


if __name__ == "__main__":
    unittest.main()
