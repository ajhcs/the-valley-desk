import hashlib
import json
import sys
import unittest
from pathlib import Path

OPS = Path(__file__).resolve().parent
sys.path.insert(0, str(OPS))

import commons_identity  # noqa: E402
import unified_hospitals as unified  # noqa: E402
from regional_commons import COUNTIES  # noqa: E402

ROOT = OPS.parent
CARD_KEYS = {"id", "ccn", "name", "names", "county_fips", "county", "state", "sites", "identifiers", "price_files",
             "drug_prices", "program_340b", "quality", "records", "links", "type", "type_label", "status",
             "terminated_on", "termination_reason", "parent", "parent_name", "successor", "city", "beds", "counties"}
LINK_KEYS = {"records", "finances", "history", "coverage", "institutions", "drug_prices", "hospital_prices",
             "program_340b", "contract_pharmacies"}


def walk_links(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for v in value:
            yield from walk_links(v)
    elif isinstance(value, dict):
        for v in value.values():
            yield from walk_links(v)


class UnifiedHospitals(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = unified.build(ROOT)
        cls.entities = {(k, i): b for k, i, b in cls.data["entities"]}
        cls.hospitals = {i: b for (k, i), b in cls.entities.items() if k == "hospital"}
        cls.files = {i: b for (k, i), b in cls.entities.items() if k == "price-file"}
        cls.identity = commons_identity.build_identity()

    def test_one_card_per_regional_medicare_provider(self):
        providers = {e["id"].removeprefix("provider:") for e in self.identity.entities.values() if e["kind"] == "medicare_provider"}
        ccns = {b["ccn"] for b in self.hospitals.values()}
        self.assertEqual(ccns, providers - {"390044"})  # Reading Hospital is in Berks County
        self.assertEqual(self.data["notes"]["outside_region"], ["provider:390044"])
        for hid, card in self.hospitals.items():
            self.assertEqual(hid, "facility:" + card["ccn"])
            self.assertIn(card["county_fips"], COUNTIES)
            self.assertEqual(set(card), CARD_KEYS)
            self.assertEqual(set(card["links"]), LINK_KEYS)
            self.assertIsNone(card["program_340b"])
            self.assertEqual(set(card["identifiers"]), {"ein", "npi_count", "id_340b"})

    def test_status_matches_cms_hospital_list(self):
        # 77 hospitals in the nine counties hold an active Medicare agreement (POS Q3 2026), 46 of them acute or cancer.
        open_ = [b for b in self.hospitals.values() if b["status"] == "open"]
        self.assertEqual(len(open_), 77)
        self.assertEqual(sum(b["type"] in ("acute", "cancer") for b in open_), 46)
        self.assertEqual({b["status"] for b in self.hospitals.values()}, {"open", "closed", "program", "unit"})
        hahnemann = self.hospitals["facility:390290"]
        self.assertEqual((hahnemann["status"], hahnemann["terminated_on"]), ("closed", "2019-09-06"))
        self.assertIsNone(self.hospitals["facility:390180"]["quality"])  # Crozer closed; its stale rating is not shown
        unit = self.hospitals["facility:390115A"]
        self.assertEqual((unit["status"], unit["parent"]), ("unit", "facility:390115"))
        self.assertEqual(self.hospitals["facility:31S032A"]["status"], "unit")  # parent 310032 is outside the region

    def test_current_names_keep_old_ones_searchable(self):
        card = self.hospitals["facility:390115"]
        self.assertEqual(card["name"], "Jefferson Health – Northeast")  # reviewed name; CMS spells it "JEFFERSON HEALTH- NORTHEAST"
        self.assertIn("ARIA HEALTH", card["names"])
        rows = [s for s in self.data["search"] if s["id"] == "facility:390115"]
        self.assertTrue(any("ARIA HEALTH" in s["terms"] for s in rows))
        self.assertIn("Jefferson Torresdale Hospital", {s["name"] for s in rows})
        self.assertIn("Jefferson Frankford Hospital", {s["name"] for s in rows})

    def test_quality_for_every_rated_open_hospital(self):
        for ccn, stars in (("390035", 5), ("390057", 4), ("39009F", 5), ("390025", None)):
            card = self.hospitals[f"facility:{ccn}"]
            self.assertIsNotNone(card["quality"], ccn)
            self.assertEqual(card["quality"]["stars"], stars, ccn)
        without = sorted(b["ccn"] for b in self.hospitals.values() if b["status"] == "open" and not b["quality"])
        self.assertEqual(without, ["312022", "313027", "313032", "392027", "392050", "393025", "393038", "393055", "393057",
                                   "394038"])  # not in Care Compare: no empty quality object stands in for a rating

    def test_new_ccn_file_attaches(self):
        west_grove = self.hospitals["facility:390431"]
        self.assertEqual([f["id"] for f in west_grove["price_files"]], ["2ce88e6e4f4b59e7"])
        self.assertEqual(self.files["2ce88e6e4f4b59e7"]["hospital"]["id"], "facility:390431")

    def test_list_rows_carry_filters(self):
        rows = [b for k, i, c, key, b in self.data["items"] if k == "list"]
        self.assertEqual(len(rows), len(self.hospitals))
        for row in rows:
            self.assertEqual(set(row["data"]), {"prices", "drug_prices", "finances", "quality", "program_340b"})
            self.assertIn(row["status"], {"open", "closed", "program", "unit"})

    def test_reviewed_counties(self):
        self.assertEqual(self.hospitals["facility:310014"]["county_fips"], "34007")  # Cooper, Camden
        self.assertEqual(self.hospitals["facility:390111"]["county"], "Philadelphia")

    def test_links_are_api_paths_without_origin(self):
        for (kind, id_), body in self.entities.items():
            for link in walk_links(body.get("links", {})):
                self.assertTrue(link.startswith("/api/data/v1/"), f"{kind} {id_}: {link}")
        card = self.hospitals["facility:390111"]
        self.assertEqual(card["links"]["records"], "/api/data/v1/records?subject_id=facility:390111")
        self.assertEqual(card["links"]["finances"], "/api/data/v1/hospital-finances?ccn=390111")
        self.assertIn("/api/data/v1/history?site=pa:341101", card["links"]["history"])
        self.assertIn("/api/data/v1/hospital-coverage?site=pa:341101", card["links"]["coverage"])
        self.assertEqual(card["links"]["program_340b"], "/api/data/v1/340b/entities/facility:390111")
        self.assertEqual(card["links"]["contract_pharmacies"], "/api/data/v1/hospitals/facility:390111/contract-pharmacies")
        for file in card["price_files"]:
            self.assertIn(file["href"], card["links"]["hospital_prices"])

    def test_price_file_ids_hash_the_file_url(self):
        records = [json.loads(line) for line in
                   (ROOT / "scripts/regional-data/waves/hospital-prices/records.jsonl").read_text().splitlines() if line.strip()]
        ids = {hashlib.sha256(r["fields"]["mrf_url"].encode()).hexdigest()[:16]
               for r in records if r["record_type"] == "hospital-price-file"}
        self.assertEqual(set(self.files), ids)
        crosswalk = json.loads((ROOT / "scripts/regional-data/code-meanings/context/hcris/ccn-crosswalk.json").read_text())["files"]
        for row in crosswalk:
            card = self.files[row["id"]]
            fallback = unified.NEW_CCN_FILES.get(row["id"], (None,))[0] or ({"5d2f4442b090d954": "31S032A"}).get(row["id"])
            self.assertEqual(card["ccn"], row["ccn"] or fallback)
            if row["ccn"] and f"facility:{row['ccn']}" in self.hospitals:
                hospital = self.hospitals[f"facility:{row['ccn']}"]
                self.assertIn(row["id"], [f["id"] for f in hospital["price_files"]])
                self.assertEqual(card["links"]["hospital"], f"/api/data/v1/hospitals/facility:{row['ccn']}")

    def test_drug_ratio_summary(self):
        card = self.files["02453e4ae051b6ac"]  # Bryn Mawr
        self.assertEqual(card["drug_ratios"]["convention"], "mixed")
        self.assertGreater(card["drug_ratios"]["drugs"], 0)
        self.assertRegex(card["drug_ratios"]["negotiated_median"], r"^\d+\.\d{4}$")
        hospital = self.hospitals["facility:390139"]
        self.assertEqual(hospital["drug_prices"]["files"], 1)
        self.assertEqual(hospital["drug_prices"]["negotiated_median"], card["drug_ratios"]["negotiated_median"])

    def test_aliases(self):
        aliases = self.data["aliases"]
        self.assertEqual(len(aliases), len(set(aliases)))
        for alias, kind, id_ in aliases:
            self.assertEqual(alias, alias.lower())
            self.assertIn((kind, id_), self.entities)
        held = {}
        for alias, kind, id_ in aliases:
            held.setdefault((alias, kind), set()).add(id_)
        for value in ("390111", "facility:390111", "provider:390111", "reporter:cms-cost-report:390111", "pa:341101", "site:pa:341101"):
            self.assertEqual(held[(value, "hospital")], {"facility:390111"}, value)
        self.assertEqual(held[("price-file:bryn-mawr-hospital", "price-file")], {"02453e4ae051b6ac"})
        self.assertEqual(held[("price-file:bryn-mawr-hospital", "hospital")], {"facility:390139"})
        self.assertEqual(held[("02453e4ae051b6ac", "hospital")], {"facility:390139"})
        self.assertEqual(held[("bucks", "county")], {"42017"})
        self.assertEqual(held[("42017", "county")], {"42017"})

    def test_ein_aliases_follow_identity_links(self):
        linked = set()
        for link in self.identity.links.values():
            for end in (link["from_id"], link["to_id"]):
                if end.startswith("reporter:irs-990:"):
                    linked.add(end.removeprefix("reporter:irs-990:"))
        eins = {a for a, k, _ in self.data["aliases"] if k == "hospital" and a.isdigit() and len(a) == 9}
        self.assertTrue(eins)
        self.assertLessEqual(eins, linked)

    def test_hospital_list_keys(self):
        rows = [(key, body) for kind, id_, collection, key, body in self.data["items"] if kind == "list"]
        self.assertEqual(len(rows), len(self.hospitals))
        for key, body in rows:
            county, name, ccn = key.split(":")
            self.assertEqual((county, ccn), (body["county_fips"], body["ccn"]))
            self.assertIsNone(body["has_340b"])
        camden = [b["id"] for k, b in rows if "34007:" <= k < "34007;"]
        self.assertEqual(sorted(camden), sorted(h for h, c in self.hospitals.items() if c["county_fips"] == "34007"))

    def test_records_items_match_cards(self):
        for kind, id_, collection, key, body in self.data["items"]:
            if kind == "hospital":
                self.assertEqual(collection, "records")
                self.assertEqual(self.hospitals[id_]["records"]["by_track"][key], body["count"])
                self.assertIn(f"track={key}", body["href"])

    def test_counties(self):
        counties = {i: b for (k, i), b in self.entities.items() if k == "county"}
        self.assertEqual(set(counties), set(COUNTIES))
        for fips, card in counties.items():
            self.assertIn("program_340b", card)
            self.assertIsNone(card["program_340b"])
            self.assertGreater(card["population"]["total"], 0)
            own = [h for h in card["hospitals"] if "campus_of" not in h]
            self.assertEqual({h["id"] for h in own} | {h["id"] for h in card["former_hospitals"]},
                             {h for h, c in self.hospitals.items() if c["county_fips"] == fips})
            self.assertTrue(all(h["status"] != "closed" for h in card["hospitals"]))
            self.assertTrue(all(h["status"] == "closed" for h in card["former_hospitals"]))
        gloucester = {h["name"].lower() for h in counties["34015"]["hospitals"]}
        self.assertIn("jefferson washington township hospital", gloucester)  # files under 310086 in Camden

    def test_cards_fixed_after_review(self):
        h = self.hospitals
        # Every open hospital whose file the roster ties to it shows that file.
        for ccn in ("394049", "390057", "394053", "394008", "394034", "393057", "390035", "394038", "394062", "394057",
                    "393309", "312022", "313032"):
            self.assertTrue(h[f"facility:{ccn}"]["price_files"], ccn)
        self.assertEqual(h["facility:39TA27"]["parent"], "facility:392027")  # Kindred Havertown, not Temple
        self.assertEqual((h["facility:390115A"]["type"], h["facility:390115A"]["parent_name"]), ("acute", "Jefferson Health – Northeast"))
        for ccn in ("399805", "399811", "399814", "399816", "399818"):
            self.assertEqual(h[f"facility:{ccn}"]["status"], "closed", ccn)
        self.assertEqual(h["facility:390116"]["successor"], "facility:390304")
        self.assertEqual(h["facility:314005"]["name"], "Ancora Psychiatric Hospital")
        self.assertEqual(len({f["name"] for f in h["facility:310086"]["price_files"]}), 3)
        names = {s["name"] for s in self.data["search"]}
        self.assertLessEqual({"Jefferson Hospital for Neuroscience", "Malvern Behavioral Health – Ford Road"}, names)
        self.assertTrue(any("Buttonwood" in s["terms"] for s in self.data["search"] if s["id"] == "facility:314023"))
        sites = {}
        for alias, kind, id_ in self.data["aliases"]:
            if alias.startswith(("pa:", "nj:", "site:")):
                sites.setdefault(alias, set()).add(id_)
        self.assertEqual([a for a, ids in sites.items() if len(ids) > 1], [])
        self.assertEqual(sites["pa:campus-jefferson-bucks"], {"facility:390115A"})

    def test_search_rows(self):
        weights = {"hospital": 1.0, "county": 0.9, "price-file": 0.6}
        for row in self.data["search"]:
            self.assertEqual(set(row), {"name", "terms", "kind", "id", "county_fips", "weight"})
            if row["kind"] == "hospital":
                self.assertIn(row["weight"], {1.0, 0.9, 0.4})  # open hospital, campus, closed or unit
            else:
                self.assertEqual(row["weight"], weights[row["kind"]])
            self.assertIn((row["kind"], row["id"]), self.entities)
        cooper = next(r for r in self.data["search"] if r["id"] == "facility:310014")
        self.assertIn("310014", cooper["terms"])

    def test_bodies_fit_and_build_is_deterministic(self):
        for kind, id_, body in self.data["entities"]:
            self.assertLess(len(unified.dumps(body).encode()), 80_000)
        for *_, body in self.data["items"]:
            self.assertLess(len(unified.dumps(body).encode()), 80_000)
        again = unified.build(ROOT)
        self.assertEqual(unified.dumps(again), unified.dumps(self.data))


if __name__ == "__main__":
    unittest.main()
