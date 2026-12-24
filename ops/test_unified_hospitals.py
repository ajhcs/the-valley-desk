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
             "terminated_on", "termination_reason", "parent", "parent_name", "successor", "city", "beds", "counties",
             "short_name", "closed", "filed_as", "reports_under", "bed_counts", "covers"}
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
        cls.all_hospitals = {i: b for (k, i), b in cls.entities.items() if k == "hospital"}
        cls.hospitals = {i: b for i, b in cls.all_hospitals.items() if b["ccn"]}   # cards for a Medicare number
        cls.no_number = {i: b for i, b in cls.all_hospitals.items() if not b["ccn"]}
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
            self.assertEqual(set(card["identifiers"]), {"ein", "npi_count", "id_340b", "va_station"})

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
        self.assertEqual(len(rows), len(self.all_hospitals))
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
        self.assertEqual(len(rows), len(self.all_hospitals))
        for key, body in rows:
            county, name, ccn = key.split(":")
            self.assertEqual((county, ccn), (body["county_fips"], body["ccn"] or body["id"].removeprefix("site:").replace(":", "-")))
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

    def test_yes_no_answers_are_true_false_or_null(self):  # D204
        for card in self.hospitals.values():
            for key in ("emergency_services", "birthing_friendly"):
                if card["quality"]:
                    self.assertIn(card["quality"].get(key), (True, False, None), (card["ccn"], key))
        self.assertIs(self.hospitals["facility:390111"]["quality"]["emergency_services"], True)  # Care Compare said "Yes"
        self.assertEqual([unified.yes_no(v) for v in ("Yes", "No", True, False, None, "Not Available")],
                         [True, False, True, False, None, None])

    def test_one_display_name_and_filed_names(self):  # D120, D286
        h = self.hospitals
        self.assertEqual(h["facility:390111"]["name"], "Hospital of the University of Pennsylvania")
        filed = {f["name"] for f in h["facility:390111"]["filed_as"]}
        self.assertIn("HOSPITAL OF UNIV OF PENNSYLVANIA", filed)
        self.assertNotIn("Hospital of the University of Pennsylvania", filed)
        self.assertEqual(h["facility:310014"]["name"], "Cooper Norcross University Hospital")  # owner's ruling 6
        self.assertIn("COOPER UNIVERSITY HOSPITAL", h["facility:310014"]["names"])             # still searchable
        self.assertEqual(h["facility:390196"]["name"], "Fox Chase Cancer Center")
        self.assertEqual(h["facility:392050"]["name"], "Good Shepherd Penn Partners Specialty Hospital")
        shouting = [b["ccn"] for b in h.values() if b["name"] == b["name"].upper() and len(b["name"]) > 6]
        self.assertEqual(shouting, [])
        file_ = self.files["e7c8f3b80224a039"]
        self.assertEqual(file_["display_name"], "Hospital of the University of Pennsylvania")
        self.assertIn("Trustees", file_["filed_as"])

    def test_closed_label_and_date(self):  # D030
        crozer = self.hospitals["facility:390180"]
        self.assertEqual((crozer["status"], crozer["closed"]["on"], crozer["closed"]["basis"]), ("closed", "2025-05-02", "closed"))
        self.assertEqual(self.hospitals["facility:390080"]["closed"]["basis"], "medicare_ended")  # Jeanes: only CMS's date
        self.assertTrue(all(b["closed"] for b in self.hospitals.values() if b["status"] == "closed"))
        self.assertTrue(all(not b["closed"] for b in self.hospitals.values() if b["status"] in ("open", "unit")))
        county = self.entities[("county", "42045")]
        self.assertNotIn("facility:390180", {x["id"] for x in county["hospitals"]})
        self.assertIn("facility:390180", {x["id"] for x in county["former_hospitals"]})
        self.assertTrue(self.files["8be7c26cda03ff45"]["hospital_closed"] is None)

    def test_campuses_covered_by_a_medicare_number(self):  # D003, D014
        temple = {c["name"] for c in self.hospitals["facility:390027"]["covers"]["campuses"]}
        covers = self.hospitals["facility:390027"]["covers"]
        self.assertEqual(covers["count"], 4)  # campuses; the two outpatient departments are listed apart
        self.assertEqual(sorted(c["kind"] for c in covers["campuses"]).count("outpatient"), 2)
        self.assertIn("Temple University Hospital – Jeanes Campus", temple)
        einstein = {c["site_id"] for c in self.hospitals["facility:390142"]["covers"]["campuses"]}
        self.assertIn("pa:campus-moss-magee-elkins-park", einstein)  # the unit's site is covered by its parent's number
        self.assertEqual(self.hospitals["facility:39T111"]["reports_under"], "facility:390111")
        self.assertIsNone(self.hospitals["facility:390180"]["covers"])  # closed
        aston = {c["site_id"] for c in self.hospitals["facility:390431"]["covers"]["campuses"]}
        self.assertIn("pa:campus-christianacare-aston", aston)

    def test_quality_periods(self):  # D001
        periods = {p["label"]: p for p in self.hospitals["facility:390111"]["quality"]["periods"]}
        self.assertEqual((periods["Deaths and complications"]["start"], periods["Deaths and complications"]["end"]), ("2022-07-01", "2025-06-30"))
        self.assertEqual(periods["Excess readmissions"]["start"], "2021-07-01")
        self.assertIn("several periods", self.hospitals["facility:390111"]["quality"]["rating_note"])

    def test_bed_counts_name_their_sources(self):  # D226
        card = self.hospitals["facility:390027"]
        self.assertEqual(card["bed_counts"]["certified"]["count"], 891)
        self.assertEqual(card["bed_counts"]["certified"]["source"], "CMS Provider of Services")
        self.assertEqual(card["bed_counts"]["cost_report"]["hospital"], 761)
        for b in self.hospitals.values():
            gap = (b["bed_counts"] or {}).get("gap")
            if gap:
                self.assertGreater(abs(gap["beds"]), 50)
                self.assertTrue(gap["reason"].strip())
                self.assertEqual(gap["explained"], gap["kind"] != "open")
        self.assertEqual(self.hospitals["facility:390111"]["bed_counts"]["gap"]["kind"], "open")

    def test_checked_ownership(self):  # D231
        lourdes = self.hospitals["facility:310029"]["quality"]["ownership_checked"]
        self.assertEqual((lourdes["value"], lourdes["medicare"], lourdes["status"]), ("Nonprofit", "Government - State", "corrected"))
        virtua = {self.hospitals[f"facility:{c}"]["quality"]["ownership_checked"]["value"] for c in ("310022", "310029", "310057", "310061")}
        self.assertEqual(virtua, {"Nonprofit"})
        for b in self.hospitals.values():
            if b["status"] == "open" and b["quality"]:
                self.assertIn("ownership_checked", b["quality"], b["ccn"])

    def test_va_comparison_records_reach_the_hospital(self):  # D224
        for ccn, station in (("39009F", "va-station:642"), ("39004F", "va-station:542")):
            card = self.hospitals[f"facility:{ccn}"]
            self.assertEqual(card["identifiers"]["va_station"], [station])
            self.assertEqual(card["records"]["by_track"]["hospital-quality-va"], 1145)
            self.assertEqual(card["records"]["subjects"]["hospital-quality-va"], station)
            self.assertIn((station, "hospital", f"facility:{ccn}"), [tuple(a) for a in self.data["aliases"]])
        item = [b for k, i, c, key, b in self.data["items"] if (k, i, c, key) == ("hospital", "facility:39009F", "records", "hospital-quality-va")][0]
        self.assertIn("subject_id=va-station:642", item["href"])

    def test_open_hospitals_without_a_medicare_number_have_cards(self):
        self.assertEqual(sorted(self.no_number), ["site:nj:state-ann-klein", "site:pa:14650101", "site:pa:24500101",
                                                  "site:pa:39520100", "site:pa:51290101"])
        girard = self.no_number["site:pa:24500101"]
        self.assertEqual((girard["name"], girard["status"], girard["county"]), ("Behavioral Wellness Center at Girard", "open", "Philadelphia"))
        self.assertTrue(girard["no_medicare_number"].startswith("No Medicare number."))
        self.assertEqual(girard["bed_counts"]["licensed"]["count"], 85)
        self.assertEqual([f["id"] for f in self.no_number["site:pa:39520100"]["price_files"]], ["f1eda1147bd4ed13"])
        aliases = {(a, i) for a, k, i in self.data["aliases"]}
        self.assertIn(("pa:24500101", "site:pa:24500101"), aliases)
        self.assertIn(("14650101", "site:pa:14650101"), aliases)
        rows = {b["id"]: b for k, i, c, key, b in self.data["items"] if k == "list"}
        self.assertIsNone(rows["site:pa:51290101"]["ccn"])
        found = {s["id"] for s in self.data["search"] if s["kind"] == "hospital"}
        self.assertLessEqual(set(self.no_number), found)
        counties = {i: b for (k, i), b in self.entities.items() if k == "county"}
        self.assertNotIn("site:pa:24500101", {h["id"] for h in counties["42101"]["hospitals"]})  # counted by Medicare number

    def test_names_print_once_and_naturally(self):  # coordinator pass 2
        hup = self.hospitals["facility:390111"]
        self.assertEqual([f["name"] for f in hup["price_files"]], ["Hospital of the University of Pennsylvania"])
        filed = [f["name"] for f in hup["filed_as"]]
        self.assertFalse([n for n in filed if unified.same_name(n) == unified.same_name(hup["name"])])
        self.assertEqual(unified.same_name("Hospital of the University of Pennsylvania, The"), unified.same_name(hup["name"]))
        names = {c["name"] for c in hup["covers"]["campuses"]}
        self.assertIn("Hospital of the University of Pennsylvania", names)
        self.assertFalse([n for n in names if n.lower().endswith(", the")])
        temple = [f["name"] for f in self.hospitals["facility:390027"]["filed_as"]]
        self.assertFalse([n for n in temple if "Campus" in n])   # state licence names of campuses are not filed names
        sources = {s for f in hup["filed_as"] for s in f["sources"]}
        self.assertNotIn("CMS Care Compare file", sources)

    def test_bed_reasons_are_plain(self):
        for b in self.hospitals.values():
            gap = (b["bed_counts"] or {}).get("gap")
            if gap:
                self.assertNotRegex(gap["reason"], r"\d{4}-\d\d-\d\d|\b\d{4,}\b(?! beds in)|Medicare certifies")
        hup = self.hospitals["facility:390111"]["bed_counts"]["gap"]["reason"]
        self.assertTrue(hup.startswith("The cost report counts 220 more beds than Medicare certified."))
        self.assertTrue(hup.endswith("The records we hold do not say why."))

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
