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
             "drug_prices", "program_340b", "quality", "records", "links"}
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
            self.assertEqual(card["ccn"], row["ccn"])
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
            self.assertEqual({h["id"] for h in card["hospitals"]},
                             {h for h, c in self.hospitals.items() if c["county_fips"] == fips})

    def test_search_rows(self):
        weights = {"hospital": 1.0, "county": 0.9, "price-file": 0.6}
        for row in self.data["search"]:
            self.assertEqual(set(row), {"name", "terms", "kind", "id", "county_fips", "weight"})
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
