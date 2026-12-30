import importlib.util
from datetime import date, datetime
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from urllib.parse import unquote

import daily_d1
import nightly_retry

spec = importlib.util.spec_from_file_location("daily_directory", Path(__file__).with_name("daily-directory.py"))
daily = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daily)


def projection_rows(revision):
    return [{"revision": revision, "response_revision": "a" * 32, "study_revision": "b" * 32, "generation": "c" * 32}]


def extended_study(number, **changes):
    """One study row in the extended shape of scripts/trials/collect.py."""
    identifier = f"NCT{number:08d}"
    row = {
        "id": identifier, "title": f"Study {number}", "type": "INTERVENTIONAL", "status": "RECRUITING", "phases": ["PHASE2"],
        "first_posted": "2020-01-02", "last_updated": "2026-12-01", "conditions": ["Asthma"],
        "sites": [{"facility": "Penn Presbyterian", "city": "Philadelphia", "state": "PA", "zip": "19104",
                   "county": "Philadelphia", "status": "RECRUITING", "kind": "named", "display_name": "Penn Presbyterian Medical Center",
                   "flags": [], "institution_ids": ["penn-medicine"], "match": "name"},
                  {"facility": "Site 12", "city": "Camden", "state": "NJ", "zip": "08103", "county": "Camden",
                   "status": None, "kind": "placeholder", "display_name": "Site 12", "flags": [], "institution_ids": [], "match": None}],
        "institutions": ["penn-medicine"], "counties": ["Camden", "Philadelphia"],
        "source": "https://clinicaltrials.gov/study/" + identifier, "url": "https://clinicaltrials.gov/study/" + identifier,
        "label": "Verified", "connection": "ClinicalTrials.gov lists a study site in the Delaware Valley.",
        "added": "2026-11-22", "checked": "2026-12-23",
        "sponsor": {"name": "Example University", "class": "OTHER"}, "collaborators": [{"name": "NIAID", "class": "NIH"}],
        "enrollment": {"count": 120, "type": "ESTIMATED"},
        "age": {"min": "18 Years", "max": None, "min_years": 18.0, "max_years": None, "groups": ["ADULT", "OLDER_ADULT"]},
        "sex": "ALL", "healthy_volunteers": False, "interventions": [{"type": "DRUG", "name": "Drug A"}],
        "primary_outcomes": [{"measure": f"Outcome {i}", "time_frame": "1 year"} for i in range(5)],
        "why_stopped": None, "design": {"allocation": "RANDOMIZED", "masking": "NONE"}, "has_results": False,
        "conditions_mesh": ["Asthma", "Bronchial Diseases"], "conditions_mesh_ancestors": ["Respiration Disorders"],
        "start": {"date": "2024-01", "type": "ACTUAL"}, "primary_completion": {"date": "2027-01", "type": "ESTIMATED"},
        "completion": None, "sites_total": 9, "countries_total": 2, "regional_sites": 2,
        "placeholder_sites": 1, "institutions_named": ["penn-medicine"], "institutions_credit_trials": [],
        "institution_counties": ["Philadelphia:penn-medicine"], "stale_recruiting": False, "lead_regional": None,
        "topic": "Disease research", "topic_basis": ["Bronchial Diseases"], "topic_assigned_by": "rule mesh-v1",
    }
    return {**row, **changes}


class DailyDirectoryTests(unittest.TestCase):
    def study_database(self):
        db = sqlite3.connect(":memory:")
        db.executescript((daily.ROOT / "ops/directory-removals.sql").read_text())
        for name in ("0046_research_directory", "0047_clinical_studies", "0063_study_details"):
            db.executescript((daily.ROOT / "migrations" / (name + ".sql")).read_text())
        return db

    def load_studies(self, db, rows, *extra):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "studies.jsonl"
            daily.write_rows(path, rows)
            result = subprocess.run([sys.executable, "ops/load-research.py", "--studies", str(path), *extra],
                                    cwd=daily.ROOT, capture_output=True, text=True)
        if result.returncode:
            raise ValueError(result.stderr)
        db.executescript(result.stdout)
        return result.stdout

    def test_study_refresh_guards_changed_rows_rebuilds_keywords_and_preserves_details(self):
        import refresh_study_labels as refresh
        db = self.study_database()
        extended = extended_study(1, conditions_mesh=["Bronchial asthma"])
        self.load_studies(db, [extended])
        before = db.execute("SELECT record FROM research_study_details").fetchone()
        db.execute("UPDATE research_listings SET record=json_remove(record,'$.site_labels_version'),keywords='Site 12'")
        statement, = refresh.plan(db)
        db.execute("UPDATE research_listings SET record=json_set(record,'$.checked','2026-12-26')")
        self.assertEqual(db.execute(statement).rowcount, 0)
        statement, = refresh.plan(db)
        db.execute("INSERT INTO study_removals(id) VALUES('NCT00000001')")
        self.assertEqual(db.execute(statement).rowcount, 1)
        self.assertEqual(db.execute(statement).rowcount, 0)
        self.assertFalse(any(refresh.plan(db)))
        record, keywords = db.execute("SELECT record,keywords FROM research_listings").fetchone()
        self.assertEqual(json.loads(record)["checked"], "2026-12-26")
        self.assertIn("Bronchial asthma", keywords)
        self.assertNotIn("Site 12", keywords)
        self.assertEqual(before, db.execute("SELECT record FROM research_study_details").fetchone())
        self.assertEqual(db.execute("SELECT count(*) FROM study_removals").fetchone(), (1,))
        db.execute("INSERT INTO research_search(research_search,rank) VALUES('integrity-check',1)")
        for label in ("CHOP", "Penn", "Fox Chase", "Jefferson"):
            self.assertEqual(daily.study_records.legacy_site({"facility": label})["display_name"], label)
        db.close()

    def test_study_labels_in_legacy_import_index_and_flat_export(self):
        import gzip
        row = extended_study(1)
        template = row["sites"][0]
        labels = ["Example Clinic", "Dr. Example Person", "Sponsor-held site"]
        row["sites"] = [{**template, "facility": label, "display_name": label, "kind": kind, "status": status}
                        for label, kind, status in zip(labels, ["named", "person", "placeholder"],
                                                       ["COMPLETED", "RECRUITING", None])]
        legacy = {k: row[k] for k in daily.study_records.ORIGINAL}
        legacy["sites"] = [{k: site[k] for k in daily.study_records.SITE} for site in row["sites"]]
        for record in (legacy, row):
            db = self.study_database()
            self.load_studies(db, [record])
            stored, keys = db.execute("SELECT record, keywords FROM research_listings").fetchone()
            self.assertEqual([s["facility"] for s in json.loads(stored)["sites"]], labels)
            self.assertIn(labels[0], keys)
            db.execute("UPDATE research_listings SET keywords=?", (" ".join(labels),))
            self.load_studies(db, [record])
            self.assertEqual(db.execute("SELECT keywords FROM research_listings").fetchone()[0], keys)
            for raw in labels[1:]:
                self.assertNotIn(raw, keys)
            db.close()
        with tempfile.TemporaryDirectory() as directory:
            daily.write_rows(Path(directory) / "clinical-studies-extended.jsonl", [row])
            subprocess.run([sys.executable, "scripts/trials/export_tables.py", directory, directory],
                           cwd=daily.ROOT, check=True, capture_output=True)
            with gzip.open(Path(directory) / "study-sites.jsonl.gz", "rt") as stream:
                sites = [json.loads(line) for line in stream]
            self.assertEqual([s["facility"] for s in sites], ["Example Clinic", "Site not named", "Site name not published"])
            self.assertEqual([s["status"] for s in sites], ["COMPLETED", "RECRUITING", None])
            for site in sites:
                self.assertEqual(site["overall_status"], row["status"])
                self.assertEqual(site["last_updated"], row["last_updated"])
                self.assertEqual(site["checked"], row["checked"])
            for raw in labels[1:]:
                self.assertNotIn(raw, str(sites))

    def test_study_uncertain_labels_stay_private_after_refresh_reload_and_export(self):
        import gzip
        import refresh_study_labels as refresh
        row = extended_study(1)
        sensitive = ["Example Person MD", "Example Q. Person D.O.", "Example Person",
                     "EXAMPLE PERSON", "example person", "Example PERSON", "Person, Example",
                     "PERSON, EXAMPLE Q.", "person, example", "Person, E.", "E. Person",
                     "Example Person, M.D., MPH", "Example Person MD, FACS", "Example Person, MD (PI)",
                     "Example Person MD, PhD (Principal Investigator)", "Example Clinic 215/555/0199",
                     "Example Person, MD - Example Clinic LLC", "Example Person, MD - Example Clinic", "Example Person APRN", "Example Person, CRNP",
                     "Example Person, Jr.", "Example Person Sr.", "EXAMPLE PERSON, A.P.R.N.",
                     "Example Q. Person, Principal Investigator at Example Hospital",
                     "Example Clinic (215) 555-0199", "Example Clinic user@example.org"]
        allowed = ["Example Clinic", "Example Office", "CHOP", "Fox Chase", "MD Anderson Cancer Center",
                   "EXAMPLE CLINIC", "EXAMPLE DENTAL", "Example Practice, LLC", "ABC Worldwide",
                   "Sample Practice, MD, LLC", "Sample Donor, D.O., P.C.", "Sample Donor MD LLC",
                   "Example Study Investigator 1234", "Example Hospital, Inc.", "Example Pediatric Associates", "Sample Donor Jr. Children's Hospital",
                   "Sample Donor Sr. Memorial Hospital", "Example Pediatrics, Medical Director Office",
                   "Example MD Associates", "Camden", "Research Clinic 215/555"]
        row["sites"] = [{**row["sites"][0], "facility": label, "display_name": label,
                         "match": {"evidence": label}, "kind": "office" if label == "Example Office" else "named"}
                        for label in sensitive + allowed]
        for label in sensitive:
            self.assertEqual(daily.study_records.legacy_site({"facility": label})["display_name"], "Site not named")
        # Office classification alone does not make the owner's credentials safe.
        for label in ("Example Person, MD - Coordinating Office", "The Office of EXAMPLE PERSON", "Example Person"):
            self.assertEqual(daily.study_records.public_site_name({"facility": label, "kind": "office"}), "Site not named")
        office = {"facility": "Regional Coordinating Office", "kind": "office"}
        self.assertEqual(daily.study_records.public_site_name(office), office["facility"])
        listing, detail, places = daily.study_records.split(row)
        before = {**listing, "sites": [{k: v for k, v in s.items() if k != "display_name"} for s in listing["sites"]]}
        before.pop("site_labels_version")
        updated, keys = refresh.refreshed(json.dumps(before), json.dumps(detail))
        self.assertEqual(json.loads(updated), listing)
        self.assertEqual(refresh.refreshed(updated, json.dumps(detail)), (updated, keys))
        self.assertEqual([site["facility"] for site in listing["sites"]], sensitive + allowed)
        self.assertTrue(all(s.get("display_name") == "Site not named" for s in listing["sites"][:len(sensitive)]))
        self.assertTrue(all("display_name" not in s for s in listing["sites"][len(sensitive):]))
        self.assertEqual(listing["institutions"], row["institutions"])
        self.assertEqual(places, sorted(tuple(pair.split(":", 1)) for pair in row["institution_counties"]))
        db = self.study_database()
        self.load_studies(db, [row])
        self.assertEqual(db.execute("SELECT keywords FROM research_listings").fetchone()[0], keys)
        self.assertFalse(any(refresh.plan(db)))
        db.close()
        # An already-sanitized display name must not bring back raw match evidence.
        row["sites"].append({**row["sites"][0], "display_name": "Example Clinic"})
        with tempfile.TemporaryDirectory() as directory:
            daily.write_rows(Path(directory) / "clinical-studies-extended.jsonl", [row])
            subprocess.run([sys.executable, "scripts/trials/export_tables.py", directory, directory],
                           cwd=daily.ROOT, check=True, capture_output=True)
            with gzip.open(Path(directory) / "study-sites.jsonl.gz", "rt") as stream:
                sites = [json.loads(line) for line in stream]
            self.assertEqual([s["facility"] for s in sites], ["Site not named"] * len(sensitive) + allowed + ["Example Clinic"])
            self.assertTrue(all(s["match"] is None for s in sites[:len(sensitive)]))
            self.assertTrue(all(s["match"] for s in sites[len(sensitive):-1]))
            self.assertIsNone(sites[-1]["match"])
            for raw in sensitive:
                self.assertNotIn(raw, keys)
                self.assertNotIn(raw, str(sites))

    def test_study_import_and_export_preserve_explicit_masks_even_for_place_words(self):
        import gzip
        row = extended_study(1)
        labels = ["Example Dental", "Example Surgery"]
        masks = ["Site not named", "Site name not published"]
        row["sites"] = [{**row["sites"][0], "facility": name, "display_name": mask, "match": {"evidence": name}}
                        for name, mask in zip(labels, masks)]
        old = {k: row[k] for k in daily.study_records.ORIGINAL}
        old["sites"] = [{k: site[k] for k in daily.study_records.SITE | {"display_name"}} for site in row["sites"]]
        for source in (old, row):
            db = self.study_database()
            self.addCleanup(db.close)
            self.load_studies(db, [source])
            stored, keys = db.execute("SELECT record,keywords FROM research_listings").fetchone()
            sites = json.loads(stored)["sites"]
            self.assertEqual([s["facility"] for s in sites], labels)
            self.assertEqual([s["display_name"] for s in sites], masks)
            for name in labels:
                self.assertNotIn(name, keys)
        with tempfile.TemporaryDirectory() as directory:
            daily.write_rows(Path(directory) / "clinical-studies-extended.jsonl", [row])
            subprocess.run([sys.executable, "scripts/trials/export_tables.py", directory, directory],
                           cwd=daily.ROOT, check=True, capture_output=True)
            with gzip.open(Path(directory) / "study-sites.jsonl.gz", "rt") as stream:
                sites = [json.loads(line) for line in stream]
            self.assertEqual([s["facility"] for s in sites], masks)
            self.assertEqual([s["display_name"] for s in sites], masks)
            self.assertTrue(all(s["match"] is None for s in sites))
            for name in labels:
                self.assertNotIn(name, str(sites))
        for unsupported in ("Example Clinic", "", None):
            with self.assertRaisesRegex(ValueError, "Invalid legacy site mask"):
                daily.study_records.split({**old, "sites": [{**old["sites"][0], "display_name": unsupported}]})

    def test_study_hide_only_correction_keeps_existing_overrides_and_search_private(self):
        import refresh_study_labels as refresh
        row = extended_study(1)
        labels = ["Example Dental", "Example Surgery", "Example Clinic", "EXAMPLE PERSON", "Person, Example"]
        row["sites"] = [{**row["sites"][0], "facility": name, "display_name": name} for name in labels]
        old = {k: row[k] for k in daily.study_records.ORIGINAL}
        old["sites"] = [{k: s[k] for k in daily.study_records.SITE} for s in row["sites"]]
        for source in (old, row):
            db = self.study_database()
            self.addCleanup(db.close)
            self.load_studies(db, [source])
            stored, = db.execute("SELECT record FROM research_listings").fetchone()
            prior = json.loads(stored)
            sites = prior["sites"]
            sites[0]["display_name"] = "Site not named"
            sites[1]["display_name"] = "Site name not published"
            sites[3].pop("display_name", None)
            sites[4]["display_name"] = labels[4]
            db.execute("UPDATE research_listings SET record=?, keywords=?", (json.dumps(prior), " ".join(labels)))
            statement, = refresh.plan(db, hide_only=True)
            self.assertEqual(db.execute(statement).rowcount, 1)
            self.assertEqual(db.execute(statement).rowcount, 0)
            self.assertFalse(any(refresh.plan(db, hide_only=True)))
            stored, keywords = db.execute("SELECT record,keywords FROM research_listings").fetchone()
            sites = json.loads(stored)["sites"]
            self.assertEqual([s["facility"] for s in sites], labels)
            self.assertEqual([s.get("display_name", s["facility"]) for s in sites],
                             ["Site not named", "Site name not published", "Example Clinic", "Site not named", "Site not named"])
            self.assertIn("Example Clinic", keywords)
            for term in ("dental", "surgery", "person"):
                self.assertNotIn(term, keywords.lower())
                self.assertEqual(db.execute("SELECT count(*) FROM research_search WHERE research_search MATCH ?", (term,)).fetchone(), (0,))
            # Never turn an unclassified, previously invisible facility into a public one by adding the version marker.
            prior.pop("site_labels_version")
            prior["sites"][2].pop("display_name", None)
            _, detail, _ = daily.study_records.split(source)
            updated, text = refresh.refreshed(json.dumps(prior), json.dumps(detail), hide_only=True)
            self.assertEqual(json.loads(updated)["sites"][2]["display_name"], "Site not named")
            self.assertNotIn("Example Clinic", text)
            self.assertEqual(refresh.refreshed(updated, json.dumps(detail), hide_only=True), (updated, text))
            prior["sites"][2]["display_name"] = "Example Clinic"
            self.assertEqual(refresh.refreshed(json.dumps(prior), json.dumps(detail), hide_only=True), (updated, text))

    def test_real_places_shaped_like_names_are_public_and_people_are_not(self):
        import refresh_study_labels as refresh
        hidden, unpublished = "Site not named", "Site name not published"
        # Registry labels and cities as filed. NCT03072927, NCT07112924 and NCT00032981 are the first three.
        places = [("Turks Head Surg Ctr", "West Chester"), ("Heart House", "Haddon Heights"), ("Rehab After Work", "Philadelphia"),
                  ("The Heart House Haddon Heights", "Haddon Heights"), ("Action Wellness", "Philadelphia"),
                  ("Genesis Counseling Centers", "Collingswood"), ("Detweiler Family Med", "Lansdale"),
                  ("Camilla Hall", "Malvern"), ("Casa Carmen Aponte", "Philadelphia"), ("Blockley Hall", "Philadelphia"),
                  ("Two Liberty Place", "Philadelphia"), ("Bordentown Family Dental", "Bordentown"),
                  ("Self-Help Movement", "Philadelphia")]
        people = [(label, "Philadelphia") for label in (
            "Office of Example Person", "The Office of Example Person", "Example Person Program Director", "Example Q Person Dental",
            "Example Person Counseling", "Example Hall", "Example House", "Example Place", "Example Temple", "Office: Example, Pe")]
        # Made-up names, with family names that are also words for places.
        people += [(f"{first} {last}", "Malvern") for first in ("Camille", "Horace", "Blakely", "Mary Ann", "Jean-Paul", "Rosa M.")
                   for last in ("Hall", "House", "Place", "Way", "Temple", "Church", "Heart", "Worker", "Wells", "Programme",
                                "O'Example", "McExample", "DeExample", "Example-Sample", "Exámple")]
        # A checked name is public only in the city it was checked for, and a repeated name proves nothing.
        people += [("Camilla Hall", "Trenton"), ("Jackson Place", "Camden"), ("Heart House", "Camden")] + [("Example Person", "Media")] * 4
        blanks = [("Relmada Site", "Philadelphia"), ("Example Device Study", "Philadelphia")]
        cases = [(p, c, p) for p, c in places] + [(p, c, hidden) for p, c in people] + [(p, c, unpublished) for p, c in blanks]
        row = extended_study(1)
        template = row["sites"][0]
        for label, city, wanted in cases:
            with self.subTest(label=label, city=city):
                site = {**template, "facility": label, "display_name": label, "city": city, "kind": "named"}
                self.assertEqual(daily.study_records.public_site_name(site), wanted)
                self.assertEqual(daily.study_records.legacy_site({"facility": label, "city": city})["display_name"], wanted)
        # Capitals inside a word do not make a clinic a person.
        for label in ("NorthEast Treatment Centers", "Willow Grove DaVita", "GoodNature Tempe"):
            self.assertEqual(daily.study_records.public_site_name({"facility": label, "city": "Philadelphia"}), label)
        # What an earlier load stored: every one of these masked. The refresh lifts the mask for places alone.
        row["sites"] = [{**template, "facility": label, "display_name": label, "city": city, "kind": "named"} for label, city, _ in cases]
        listing, detail, _ = daily.study_records.split(row)
        masked = {**listing, "sites": [{**{k: v for k, v in s.items()}, "display_name": hidden} for s in listing["sites"]]}
        updated, keys = refresh.refreshed(json.dumps(masked), json.dumps(detail))
        self.assertEqual([s.get("display_name", s["facility"]) for s in json.loads(updated)["sites"]], [wanted for _, _, wanted in cases])
        self.assertEqual(json.loads(updated), listing)
        self.assertIn("Turks Head Surg Ctr", keys)
        self.assertNotIn("Example Person", keys)
        # A label masked by hand stays masked when the rule never hid it.
        by_hand = {**listing, "sites": [{**listing["sites"][0], "facility": "Example Clinic", "display_name": hidden}]}
        self.assertEqual(json.loads(refresh.refreshed(json.dumps(by_hand), json.dumps(detail))[0])["sites"][0]["display_name"], hidden)

    def test_extended_study_rows_split_into_listing_details_and_places(self):
        db = self.study_database()
        original = {k: v for k, v in extended_study(1).items() if k in daily.study_records.ORIGINAL}
        original["sites"] = [{k: v for k, v in s.items() if k in daily.study_records.SITE} for s in original["sites"]]
        self.load_studies(db, [original])
        self.assertEqual(db.execute("SELECT count(*) FROM research_study_details").fetchone(), (0,))
        row = extended_study(1)
        self.load_studies(db, [row, extended_study(2, institution_counties=["Camden:cooper", "Philadelphia:penn-medicine"],
                                                  topic=None, topic_assigned_by=None, topic_basis=[])])
        listing = json.loads(db.execute("SELECT record FROM research_listings WHERE id='NCT00000001'").fetchone()[0])
        self.assertEqual(listing["sponsor"], {"name": "Example University", "class": "OTHER"})
        self.assertEqual(listing["enrollment"], {"count": 120, "type": "ESTIMATED"})
        self.assertEqual((listing["sites_total"], listing["countries_total"]), (9, 2))
        self.assertEqual([s.get("kind") for s in listing["sites"]], [None, "placeholder"])
        self.assertEqual(listing["sites"][0]["display_name"], "Penn Presbyterian Medical Center")
        self.assertNotIn("display_name", listing["sites"][1])
        for left_out in ("age", "interventions", "primary_outcomes", "conditions_mesh_ancestors", "topic_basis", "design"):
            self.assertNotIn(left_out, listing)
        details = json.loads(db.execute("SELECT record FROM research_study_details WHERE id='NCT00000001'").fetchone()[0])
        self.assertEqual(details["primary_outcomes"], ["Outcome 0", "Outcome 1", "Outcome 2"])
        self.assertEqual(details["topic_assigned_by"], "rule mesh-v1")
        self.assertNotIn("conditions_mesh_ancestors", details)
        self.assertEqual(db.execute("SELECT county,institution FROM research_study_places WHERE study_id='NCT00000002' "
                                    "ORDER BY 1,2").fetchall(), [("camden", "cooper"), ("philadelphia", "penn-medicine")])
        keywords = db.execute("SELECT keywords FROM research_listings WHERE id='NCT00000001'").fetchone()[0]
        self.assertIn("Bronchial Diseases", keywords)
        self.assertEqual(db.execute("SELECT value FROM research_facets WHERE id='NCT00000001' AND field='topic'").fetchall(),
                         [("disease-research",)])
        self.assertEqual(db.execute("SELECT count(*) FROM research_facets WHERE id='NCT00000002' AND field='topic'").fetchone(), (0,))
        # A replay writes nothing, and a changed row replaces its places.
        before = db.total_changes
        self.load_studies(db, [row, extended_study(2, institution_counties=["Camden:cooper", "Philadelphia:penn-medicine"],
                                                  topic=None, topic_assigned_by=None, topic_basis=[])])
        self.assertEqual(db.total_changes, before)
        self.load_studies(db, [extended_study(2, institution_counties=["Camden:cooper"], topic=None,
                                              topic_assigned_by=None, topic_basis=[])])
        self.assertEqual(db.execute("SELECT count(*) FROM research_study_places WHERE study_id='NCT00000002'").fetchone(), (1,))

    def test_extended_study_rows_are_checked_strictly(self):
        db = self.study_database()
        for name, row in {
            "unknown key": extended_study(3, eligibility="Adults only"),
            "contact": extended_study(3, contacts=[{"name": "A. Person"}]),
            "bad enrollment": extended_study(3, enrollment={"count": -1, "type": "ACTUAL"}),
            "bad class": extended_study(3, sponsor={"name": "X", "class": "SPACE"}),
            "unknown topic": extended_study(3, topic="Astrology"),
            "topic without rule": extended_study(3, topic_assigned_by=None),
            "bad site kind": extended_study(3, sites=[{**extended_study(3)["sites"][0], "kind": "wizard"}]),
            "site contact": extended_study(3, sites=[{**extended_study(3)["sites"][0], "contact": "x@example.org"}]),
        }.items():
            with self.subTest(name), self.assertRaises(ValueError):
                self.load_studies(db, [row])
        self.assertEqual(db.execute("SELECT count(*) FROM research_listings").fetchone(), (0,))

    def study_collect(self, rows, baseline, **flags):
        d1 = SimpleNamespace(rows=lambda _, label: [{"name": "t"}, {"name": "u"}] if label == "study detail schema" else [],
                             listings=lambda kind: baseline if kind == "study" else {}, inbox=lambda: iter([]))
        receipt = {"counts": {}}
        with tempfile.TemporaryDirectory() as directory:
            stage = Path(directory)
            with patch.object(daily, "refresh_projects", return_value=({}, 0, {})), \
                    patch.object(daily, "discover_projects", return_value=({}, 0)), \
                    patch.object(daily, "studies", return_value=(rows, 0, set(), 0)) as read, \
                    patch.object(daily, "roster_from_public", return_value={}), \
                    patch.object(daily, "gate"), patch.object(daily, "command", return_value=""):
                deltas, _, _ = daily.collect(d1, stage, stage, "2026-12-24", date(2026, 12, 24), date(2026, 12, 23),
                                             receipt, **flags)
        return deltas, receipt, read

    def test_daily_study_reload_keeps_prior_masks_through_comparison_and_actual_load(self):
        row = extended_study(1)
        labels = ["Example Dental", "Other Clinic", "Example Therapy", "Example Surgical"]
        row["sites"] = [{**row["sites"][0], "facility": label, "display_name": label} for label in labels]
        legacy = {k: row[k] for k in daily.study_records.ORIGINAL}
        legacy["sites"] = [{k: s[k] for k in daily.study_records.SITE} for s in row["sites"]]
        for source in (row, legacy):
            old = daily.study_records.split(source)[0]
            old["sites"][0]["display_name"] = "Site not named"
            old["sites"][2]["display_name"] = "Site name not published"
            old["sites"][3] = {**old["sites"][3], "kind": "person"}
            old["sites"][3].pop("display_name", None)
            raw = {**source, "last_updated": "2026-12-22", "sites": list(reversed(source["sites"]))}
            raw["sites"][-1] = {**raw["sites"][-1], "facility": "EXAMPLE DENTAL"}
            delta, _, _ = self.study_collect([raw], {row["id"]: old})
            protected = delta["study"][row["id"]]
            db = self.study_database()
            self.addCleanup(db.close)
            self.load_studies(db, [protected])
            record, keys = db.execute("SELECT record,keywords FROM research_listings").fetchone()
            updated = json.loads(record)
            self.assertEqual(updated["last_updated"], raw["last_updated"])
            self.assertEqual([daily.study_records.public_site_name(site) for site in updated["sites"]],
                             ["Site not named", "Site name not published", "Other Clinic", "Site not named"])
            self.assertIn("Other Clinic", keys)
            self.assertNotRegex(keys.lower(), "dental|therapy|surgical")
            self.assertEqual(self.study_collect([raw], {row["id"]: updated})[0]["study"], {})
            self.assertNotEqual(protected["sites"], raw["sites"])
            self.assertEqual(daily.study_records.preserve_study_masks(raw, None), raw)

    def test_daily_reload_cannot_replace_an_approved_alternate_with_its_source(self):
        row = extended_study(1)
        prior = daily.study_records.split(row)[0]
        self.assertNotEqual(prior["sites"][0]["facility"], prior["sites"][0]["display_name"])
        self.assertEqual(self.study_collect([row], {row["id"]: prior})[0]["study"], {})
        raw = {**row, "sites": [{**site, "display_name": site["facility"]} for site in row["sites"]]}
        delta, _, _ = self.study_collect([raw], {row["id"]: prior})
        public = daily.study_records.split(delta["study"][row["id"]])[0]
        self.assertEqual(public["sites"][0]["display_name"], "Site not named")
        self.assertNotIn(raw["sites"][0]["facility"], daily.study_records.listing_keywords(public))

    def test_study_correction_invalidates_a_prepared_import_inside_its_base_transaction(self):
        db = self.study_database()
        self.addCleanup(db.close)
        row = extended_study(1)
        self.load_studies(db, [row])
        db.executescript("CREATE TABLE directory_project_revision(id INTEGER PRIMARY KEY, response_revision TEXT);"
                         "INSERT INTO directory_project_revision VALUES(1,'base');")
        db.executescript((daily.ROOT / "migrations/0065_study_response_revision.sql").read_text())
        token, = db.execute(daily.STUDY_REVISION).fetchone()
        with tempfile.TemporaryDirectory() as directory:
            stage = Path(directory)
            daily.prepare_load(stage, {"project": {}, "publication": {}, "study": {row["id"]: row}},
                               [], "next", study_revision=token)
            statements = (stage / "load.sql").read_text()
        # Replay just the data phase. A response change unrelated to studies cannot stall a writer.
        base, _ = statements.split((daily.ROOT / "ops/research-summary.sql").read_text(), 1)
        db.execute("UPDATE directory_project_revision SET response_revision='other'")
        db.executescript("BEGIN;" + base + "ROLLBACK;")
        db.execute("UPDATE research_listings SET keywords='Site not named', "
                   "record=json_set(record,'$.sites[0].display_name','Site not named') WHERE kind='study'")
        db.commit()
        self.assertNotEqual(db.execute(daily.STUDY_REVISION).fetchone()[0], token)
        with self.assertRaises(sqlite3.IntegrityError):
            db.executescript("BEGIN;" + base + "COMMIT;")
        db.rollback()
        self.assertEqual(db.execute("SELECT keywords FROM research_listings WHERE kind='study'").fetchone()[0],
                         "Site not named")
        protected, = db.execute(daily.STUDY_REVISION).fetchone()
        db.execute("DELETE FROM research_listings WHERE kind='study'")
        empty, = db.execute(daily.STUDY_REVISION).fetchone()
        self.assertNotEqual(empty, protected)
        self.load_studies(db, [row])
        self.assertNotEqual(db.execute(daily.STUDY_REVISION).fetchone()[0], empty)
        self.load_studies(db, [extended_study(1, title="Changed registration")])
        self.assertNotEqual(db.execute(daily.STUDY_REVISION).fetchone()[0], token)

    def test_first_extended_night_is_held_above_the_study_change_limit(self):
        count = daily.STUDY_CHANGE_LIMIT + 1
        rows = [extended_study(n) for n in range(1, count + 1)]
        baseline = {row["id"]: daily.study_records.split(row)[0] for row in rows}
        old = {key: {k: v for k, v in row.items() if k not in ("sponsor", "enrollment", "sites_total", "countries_total", "topic")}
               for key, row in baseline.items()}
        for row in old.values():
            row["sites"] = [{k: v for k, v in s.items() if k in daily.study_records.SITE} for s in row["sites"]]
        deltas, receipt, read = self.study_collect(rows, old)
        self.assertTrue(read.call_args.args[3])
        self.assertEqual(deltas["study"], {})
        self.assertEqual(receipt["study_hold"]["changed"], count)
        self.assertIn("--allow-study-update", receipt["study_hold"]["reason"])
        self.assertEqual(receipt["counts"]["study"]["changed"], 0)
        deltas, receipt, _ = self.study_collect(rows, old, allow_study_update=True)
        self.assertEqual(len(deltas["study"]), count)
        self.assertNotIn("study_hold", receipt)
        self.assertIn("sponsor", deltas["study"]["NCT00000001"])
        # Rows already stored in the new shape are unchanged: nothing to hold or load.
        deltas, receipt, _ = self.study_collect(rows, baseline)
        self.assertEqual((deltas["study"], receipt.get("study_hold")), ({}, None))
        # A few changed rows load without the flag.
        deltas, receipt, _ = self.study_collect(rows[:5] + [extended_study(1, last_updated="2026-12-20")] * 0, {
            **baseline, "NCT00000001": {**baseline["NCT00000001"], "last_updated": "2026-01-01"}})
        self.assertEqual(list(deltas["study"]), ["NCT00000001"])
        self.assertNotIn("study_hold", receipt)

    def test_study_reads_the_extended_file_when_present_and_tables_exist(self):
        for extended, detail, expected in ((True, True, "extended"), (False, True, "original"), (True, False, "original")):
            with self.subTest(extended=extended, detail=detail), tempfile.TemporaryDirectory() as directory:
                run = Path(directory)

                def collector(*args, **kwargs):
                    folder = run / "clinical"
                    (folder / "clinical-studies.jsonl").write_text('{"id":"original"}\n')
                    if extended:
                        (folder / "clinical-studies-extended.jsonl").write_text('{"id":"extended"}\n')
                    return json.dumps({"confirmed_outside": [], "candidates": 1, "previous_missing": 0})
                with patch.object(daily, "command", side_effect=collector):
                    rows, *_ = daily.studies(run, {}, "2026-12-24", detail)
                self.assertEqual(rows[0]["id"], expected)

    def test_clinical_facility_aliases_are_scoped_to_philadelphia(self):
        from scripts.trials.collect import facility_refs, load_reference, project

        facilities = facility_refs(load_reference())
        for facility, expected in (
            ("The Trustees of the University of Pennsylvania", "upenn"),
            ("University of Pennsylvania/Abramson Cancer Center", "penn-medicine"),
        ):
            study = {"protocolSection": {
                "identificationModule": {"nctId": "NCT12345678", "briefTitle": "A study"},
                "designModule": {"studyType": "OBSERVATIONAL"},
                "statusModule": {"overallStatus": "COMPLETED"},
                "contactsLocationsModule": {"locations": [{
                    "facility": facility, "country": "United States", "state": "Pennsylvania",
                    "city": "Philadelphia", "zip": "19104",
                }]},
            }}
            projected = project(study, {"19104": {"42101"}}, facilities, "2026-11-29", {})
            self.assertEqual(projected["institutions"], [expected])
            self.assertEqual(projected["sites"][0]["facility"], facility)
            location = study["protocolSection"]["contactsLocationsModule"]["locations"][0]
            location.update(city="West Chester", zip="19380")
            projected = project(study, {"19380": {"42029"}}, facilities, "2026-11-29", {})
            self.assertEqual(projected["institutions"], [])

    def test_split_county_zip_requires_the_reviewed_campus_label_and_location(self):
        from scripts.trials.collect import county_for, facility_refs, load_reference, project

        facilities = facility_refs(load_reference())
        cases = (
            ("Lankenau Institute for Medical Research (LIMR)", "Wynnewood", "19096", "Montgomery", {"42045", "42091"}),
            ("Alliance Cancer Specialists, PC, Wynnewood", "Wynnewood", "19096", "Montgomery", {"42045", "42091"}),
            ("Christiana Care Health System-Concord Health Center", "Chadds Ford", "19317", "Delaware", {"42029", "42045"}),
            ("St. Luke's University Health Network - Upper Bucks", "Quakertown", "18951", "Bucks", {"42017", "42077"}),
        )
        for facility, city, postal, county, zctas in cases:
            with self.subTest(facility=facility):
                self.assertEqual(county_for(facility, city, "PA", postal, {postal: zctas}, facilities), county)
                self.assertIsNone(county_for(facility, "Other", "PA", postal, {postal: zctas}, facilities))
                self.assertIsNone(county_for(facility, city, "PA", postal, {postal: {"42001"}}, facilities))
                self.assertIsNone(county_for("Unlisted facility", city, "PA", postal, {postal: zctas}, facilities))
                self.assertIsNone(county_for(facility, city, "PA", "", {postal: zctas}, facilities))
        study = {"protocolSection": {
            "identificationModule": {"nctId": "NCT12345678", "briefTitle": "A study"},
            "designModule": {"studyType": "OBSERVATIONAL"},
            "statusModule": {"overallStatus": "COMPLETED"},
            "contactsLocationsModule": {"locations": [{
                "facility": cases[0][0], "country": "United States", "state": "Pennsylvania",
                "city": "Wynnewood", "zip": "19096",
            }]},
        }}
        projected = project(study, {"19096": cases[0][4]}, facilities, "2026-12-08", {})
        self.assertEqual(projected["institutions"], ["limr"])
        self.assertEqual(projected["sites"][0]["county"], "Montgomery")

    def test_incomplete_europe_pmc_holds_only_publications_and_leaves_cursor_for_retry(self):
        day = datetime(2026, 11, 26, 3, 10, tzinfo=daily.NY)
        expression = "FIRST_IDATE:[2026-11-25 TO 2026-11-25]"

        def search(endpoint, **params):
            self.assertIn(expression, params["query"])
            hits = int('AFF:"The Wistar Institute"' in params["query"])
            return {"hitCount": hits, "resultList": {"result": []}}

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            cursor = state / "cursor.json"
            cursor.write_text('{"loaded_through":"2026-11-24"}')
            (state / "hold-ids.txt").write_text("")
            (state / "production-rows-read.json").write_text('{"inbox_available":true}')
            records = json.loads((daily.ROOT / "src/content/public-directory-projects.json").read_text())[:20]
            projects = {row["id"]: row for row in records}
            old_id = records[0]["id"]
            kept = {identifier: row for identifier, row in projects.items() if identifier != old_id}
            d1 = SimpleNamespace(reads={}, unmeasured=set(), probe=lambda: "123", bookmark=lambda: "bookmark",
                                 listings=lambda kind: projects if kind == "project" else {},
                                 rows=lambda _, label: projection_rows(d1.current) if label == "snapshot projection" else
                                 [{"n": 1}] if label == "summary marker" else
                                 [] if label.endswith("removals") or label == "directory summary progress" else [{"enabled": 1}],
                                 inbox=lambda: iter([{"id": 5, "kind": "suggestion", "item_type": "publication",
                                                      "url": "https://pubmed.ncbi.nlm.nih.gov/12345678/"}]),
                                 current="live")
            d1.revision = lambda: d1.current
            def execute(flag, path, label):
                sql = path.read_text()
                self.assertIn(f"VALUES('{old_id}');", sql)
                self.assertNotIn("WHERE status='new' AND id=5", sql)
                self.assertEqual((path.parent / "publications.jsonl").read_text(), "")
                d1.current = re.findall(r"UPDATE research_summary_kinds SET first='([^']+)'", sql)[-1]
            d1.execute = Mock(side_effect=execute)
            def review_after_commit(state, d1, run_dir, receipt, records):
                self.assertFalse((state / "pending.json").exists())
                self.assertEqual(json.loads((run_dir / "receipt.json").read_text())["outcome"], "partial")
                self.assertEqual(json.loads(cursor.read_text())["loaded_through"], "2026-11-24")
                receipt["supplemental_discovery"] = {"sources": {"medrxiv": {"status": "failed"}}}

            sources = str(daily.ROOT / "scripts/publications")
            with patch.object(sys, "path", [sources, *sys.path]), \
                    patch.object(daily, "datetime") as clock, patch.object(daily, "live_checks", return_value={}), \
                    patch.object(daily, "refresh_projects", return_value=(kept, 0, {old_id: "999"})), \
                    patch.object(daily, "discover_projects", return_value=({}, 0)), \
                    patch.object(daily, "studies", return_value=([], 0, set(), 0)) as study, \
                    patch.object(daily, "roster_from_public", return_value={}), \
                    patch.object(daily, "snapshot", return_value="snapshot"), \
                    patch("sizing.Source.query", side_effect=search) as query, \
                    patch.object(daily, "review_discovery", side_effect=review_after_commit), \
                    patch.object(daily, "apply_load", side_effect=lambda d1, sql, *_: d1.execute("--file", sql, "test")), \
                    patch.object(daily, "report"):
                clock.now.return_value = day
                self.assertEqual(daily.run(state, d1, plan=False, scheduled=True), 0)
            self.assertGreater(query.call_count, 1)
            study.assert_called_once()
            d1.execute.assert_called_once()
            self.assertFalse((state / "pending.json").exists())
            self.assertEqual(json.loads(cursor.read_text())["loaded_through"], "2026-11-24")
            receipt = json.loads(next((state / "runs").glob("*/receipt.json")).read_text())
            self.assertEqual((receipt["outcome"], receipt["snapshot"]), ("partial", "snapshot"))
            self.assertIn("medrxiv review failed", daily.daily_line(receipt))
            self.assertEqual(receipt["publication_hold"]["error"], "EuropePmcCoverageError")
            self.assertEqual(receipt["publication_hold"]["from"], "2026-11-25")
            self.assertEqual(receipt["loaded_through"], "2026-11-24")
            self.assertEqual(receipt["counts"]["project"]["removed"], 1)
            self.assertIn("Publications held 2026-11-25 through 2026-11-25", daily.daily_line(receipt))

    def snapshot_checkout(self, root):
        remote = root / "remote.git"
        checkout = root / "checkout"
        subprocess.run(["git", "init", "--bare", "--quiet", remote], check=True)
        subprocess.run(["git", "init", "--quiet", checkout], check=True)
        for key, value in (("user.name", "Directory test"), ("user.email", "directory@example.test")):
            subprocess.run(["git", "-C", checkout, "config", key, value], check=True)
        subprocess.run(["git", "-C", checkout, "remote", "add", "origin", remote], check=True)
        return checkout

    def publish_snapshot(self, checkout, root, records):
        revision = "d" * 32
        guard = daily_d1.snapshot_guard(SimpleNamespace(rows=lambda *_: projection_rows(revision)), revision)
        return daily_d1.snapshot(checkout, root, "2026-12-03", records, guard=guard)

    def test_snapshot_guard_requires_one_valid_projection_for_the_committed_batch(self):
        revision = "d" * 32
        valid = projection_rows(revision)
        d1 = Mock()
        for invalid in ([], valid * 2, [{}], [{**valid[0], "revision": "e" * 32}],
                        [{**valid[0], "study_revision": None}], [{**valid[0], "response_revision": "x" * 32}],
                        [{**valid[0], "generation": "123"}]):
            d1.rows.side_effect = [invalid, valid, invalid]
            with self.assertRaises(RuntimeError):
                daily_d1.snapshot_guard(d1, revision)
            guard = daily_d1.snapshot_guard(d1, revision)
            with self.assertRaises(RuntimeError):
                guard()

    def test_snapshot_guard_blocks_stale_push_and_preserves_committed_retry_after_push_race(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            checkout = self.snapshot_checkout(state)
            day, revision = "2026-12-03", "d" * 32
            first = self.publish_snapshot(checkout, state, {"project": {"1": {"id": "1"}}})
            run_dir = state / "runs" / (day + "-" + revision)
            run_dir.mkdir(parents=True)
            (run_dir / "load.sql").write_bytes(b"")
            cursor, pending = state / "cursor.json", state / "pending.json"
            daily.save(cursor, {"loaded_through": "2026-12-01"})
            daily.save(state / "production-rows-read.json", {"inbox_available": True})
            daily.save(pending, {"revision": revision, "base_revision": "e" * 32, "day": day,
                                "study_label_policy": daily.STUDY_LABEL_POLICY, "rows_read": {}, "counts": {},
                                "scheduled": False, "loaded_through": "2026-12-02", "sql_sha256": daily.sha256(b"").hexdigest()})
            projection = projection_rows(revision)
            git = daily_d1.git

            def tip():
                return git(state / "remote.git", "rev-parse", daily_d1.SNAPSHOT_REF)

            def rows(sql, label):
                if sql == daily_d1.SNAPSHOT_VERSION:
                    return projection
                return [{"n": 1}] if sql == daily.SUMMARY_MARKER else [{"enabled": 1}]

            def listings(kind):
                if boundary == "inventory":
                    projection[0][field] = "f" * 32
                return {identifier: {"id": identifier}} if kind == "project" else {}

            def change_at_git_boundary(root, action, *args, **kwargs):
                result = git(root, action, *args, **kwargs)
                if action == boundary:
                    projection[0][field] = "f" * 32
                return result

            d1 = SimpleNamespace(reads={}, unmeasured=set(), probe=lambda: "123", revision=lambda: revision,
                                 rows=rows, listings=listings)
            with patch.object(daily, "ROOT", checkout), patch.object(daily, "live_checks", return_value={}), \
                    patch.object(daily, "report"), patch.object(daily, "keep_summary_current"), \
                    patch.object(daily, "similar_lists"), patch.object(daily, "apply_load") as load, \
                    patch.object(daily_d1, "git", side_effect=change_at_git_boundary):
                # Same-day reuse, a late hold, a re-mask and a race during the push itself.
                for identifier, boundary, field in (("2", "inventory", "study_revision"), ("1", "show", "generation"),
                                                    ("2", "commit-tree", "response_revision"),
                                                    ("2", "commit-tree", "study_revision"), ("2", "push", "generation")):
                    projection = projection_rows(revision)
                    self.assertEqual(daily.run(state, d1, plan=False, scheduled=False), 1)
                    failed = json.loads(pending.read_text())
                    self.assertEqual((failed["outcome"], failed["stage"]), ("failed", "snapshot"))
                    self.assertNotIn("snapshot", failed)
                    self.assertEqual(json.loads(cursor.read_text())["loaded_through"], "2026-12-01")
                    self.assertEqual(tip() == first, boundary != "push")
                # Recapture the new projection and inventory without replaying the import.
                identifier, boundary = "3", None
                self.assertEqual(daily.run(state, d1, plan=False, scheduled=False), 0)
                load.assert_not_called()
                self.assertFalse(pending.exists())
                self.assertEqual(json.loads(cursor.read_text())["loaded_through"], "2026-12-02")
                self.assertEqual(json.loads(git(checkout, "show", tip() + ":projects.jsonl")), {"id": "3"})

    def test_snapshot_projects_study_sites_before_writing_blobs_and_keeps_source_private(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkout = self.snapshot_checkout(root)
            site = {"facility": "PRIVATE registry text", "city": "Example", "state": "PA", "zip": "19104",
                    "county": "Philadelphia", "status": "RECRUITING", "match": "PRIVATE evidence"}
            current = extended_study(1, site_labels_version=1, matching_sites=[site], keywords="PRIVATE index",
                                     sites=[{**site, "kind": "person", "display_name": "PRIVATE copy"},
                                            {**site, "kind": "placeholder"},
                                            {**site, "display_name": "Site not named"},
                                            {**site, "display_name": "Example Research Hospital"},
                                            {**site, "facility": "Example Regional Clinic"},
                                            {**site, "facility": "Example Tester, MD"},
                                            {**site, "kind": "office", "display_name": {"raw": "PRIVATE"}},
                                            {**site, "display_name": ""},
                                            {**site, "kind": ["PRIVATE"]}])
            current["sponsor"]["match"] = site
            current["enrollment"]["evidence"] = site
            legacy = extended_study(2, enrollment=None, topic=None, sites=[{**site, "display_name": "PRIVATE legacy copy"},
                                              {**site, "kind": "placeholder"}])
            invalid = extended_study(3, site_labels_version=True, sites=[site])
            records = {"study": {r["id"]: r for r in (current, legacy, invalid)}}
            original = daily_d1.compact(records)
            first = self.publish_snapshot(checkout, root, records)
            self.assertEqual(daily_d1.compact(records), original)
            blob = daily_d1.git(root / "remote.git", "show", first + ":studys.jsonl")
            for private in ("PRIVATE", "Example Tester", "site_labels_version", "matching_sites", "topic_basis"):
                self.assertNotIn(private, blob)
            rows = [json.loads(line) for line in blob.splitlines()]
            hidden, placeholder = "Site not named", "Site name not published"
            labels = [[hidden, placeholder, hidden, "Example Research Hospital", "Example Regional Clinic",
                       hidden, hidden, hidden, hidden], [hidden, placeholder], [hidden]]
            self.assertEqual([r["id"] for r in rows], list(records["study"]))
            for row, expected in zip(rows, labels):
                for field in ("facility", "display_name"):
                    self.assertEqual([s[field] for s in row["sites"]], expected)
            self.assertEqual(rows[0]["sites"][0], {"kind": "person", "city": "Example", "state": "PA",
                             "county": "Philadelphia", "zip": "19104", "status": "RECRUITING",
                             "facility": hidden, "display_name": hidden})
            self.assertEqual(rows[0]["sponsor"], {"name": "Example University", "class": "OTHER"})
            self.assertEqual(rows[0]["enrollment"], {"count": 120, "type": "ESTIMATED"})
            self.assertIsNone(rows[1]["enrollment"])
            self.assertIsNone(rows[1]["topic"])
            current["sites"][0]["facility"] = "PRIVATE changed source"
            self.assertEqual(self.publish_snapshot(checkout, root, records), first)
            current["sites"][3]["display_name"] = hidden
            second = self.publish_snapshot(checkout, root, records)
            self.assertNotEqual(second, first)
            updated = daily_d1.git(root / "remote.git", "show", daily_d1.SNAPSHOT_REF + ":studys.jsonl")
            self.assertNotIn("Example Research Hospital", updated)
            self.assertNotIn("PRIVATE", updated)

    def test_malformed_study_snapshot_cannot_publish_a_partial_tree(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkout = self.snapshot_checkout(root)
            records = {"project": {"1": {"id": "1"}}}
            first = self.publish_snapshot(checkout, root, records)
            private = {"facility": "PRIVATE"}
            for changes in ({"sites": None}, {"sites": []}, {"sites": private}, {"sites": ["PRIVATE"]},
                            {"sites": [{"city": private}]}, {"conditions": [private]}, {"title": private},
                            {"sponsor": {"name": private, "class": "OTHER"}},
                            {"enrollment": {"count": 2, "type": private}}, {"sites_total": private}):
                records["study"] = {"NCT00000001": extended_study(1, **changes)}
                with self.assertRaisesRegex(ValueError, "^Invalid study snapshot "):
                    self.publish_snapshot(checkout, root, records)
                self.assertEqual(daily_d1.git(root / "remote.git", "rev-parse", daily_d1.SNAPSHOT_REF), first)

    def test_retry_replaces_a_same_day_partial_snapshot_only_when_the_tree_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkout = self.snapshot_checkout(root)
            partial = {"project": {"1": {"id": "1"}}, "publication": {}}
            complete = {**partial, "publication": {"pmid:1": {"id": "pmid:1", "published": "2026"}}}
            first = self.publish_snapshot(checkout, root, partial)
            second = self.publish_snapshot(checkout, root, complete)
            self.assertNotEqual(first, second)
            self.assertEqual(daily_d1.git(checkout, "rev-parse", second + "^"), first)
            self.assertEqual(self.publish_snapshot(checkout, root, complete), second)

    def test_inbox_publication_source_failure_defers_only_unresolved_suggestions(self):
        existing = {"id": "pmid:12345678", "pmid": "12345678"}
        entries = [
            {"id": 1, "kind": "suggestion", "item_type": "publication",
             "url": "https://pubmed.ncbi.nlm.nih.gov/12345678/"},
            {"id": 2, "kind": "suggestion", "item_type": "publication",
             "url": "https://pubmed.ncbi.nlm.nih.gov/12345679/"},
            {"id": 3, "kind": "feedback"},
        ]
        records = {"project": {}, "study": {}, "publication": {existing["id"]: existing}}
        receipt = {}
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(daily, "roster_from_public", return_value={}), \
                patch.object(daily, "collect_publications", side_effect=RuntimeError("Source unavailable")):
            state = Path(directory)
            projects, papers, decisions = daily.inbox(
                SimpleNamespace(inbox=lambda: iter(entries)), state, state, "2026-12-03",
                records, {kind: set() for kind in records}, receipt=receipt)
        self.assertEqual((projects, papers), ({}, []))
        self.assertEqual([(row_id, status) for row_id, status, _, _ in decisions], [(1, "added"), (3, "reviewed")])
        self.assertEqual(receipt["publication_inbox_hold"]["error"], "RuntimeError")
        self.assertNotIn("publication_hold", receipt)

    def test_failed_run_keeps_a_private_error_detail_out_of_the_log_and_alerts(self):
        day = datetime(2026, 12, 1, 3, 10, tzinfo=daily.NY)
        failure = RuntimeError("GitHub request failed for /users/lab/repos?page=1: "
                               "gh: Server Error (HTTP 502)\nAuthorization: token ghp_" + "a" * 36)
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "cursor.json").write_text('{"loaded_through":"2026-11-30"}')
            (state / "hold-ids.txt").write_text("")
            (state / "production-rows-read.json").write_text('{"inbox_available":true}')
            (state / "discovery-sources.json").write_text('{"review_institutional_sources":true}')
            d1 = SimpleNamespace(reads={}, unmeasured=set(), probe=lambda: "123", listings=lambda *_: {},
                                 rows=lambda _, label: [{"n": 1}] if label == "summary marker" else
                                 [] if label.endswith("removals") or label == "directory summary progress" else [{"enabled": 1}],
                                 revision=lambda: "live", execute=Mock())
            with patch.object(daily, "datetime") as clock, patch.object(daily, "live_checks"), \
                    patch.object(daily, "refresh_projects", return_value=({}, 0, {})), \
                    patch.object(daily, "discover_projects", side_effect=failure), \
                    patch.object(daily.daily_institutional_research, "run", return_value={"status": "checked"}) as review, \
                    patch.object(daily, "prepare_load") as load:
                clock.now.return_value = day
                self.assertEqual(daily.run(state, d1, plan=False, scheduled=True), 1)
            load.assert_not_called()
            receipt = json.loads(next((state / "runs").glob("*/receipt.json")).read_text())
            review.assert_called_once_with(next((state / "runs").glob("*/")), day.date(), d1=d1)
            self.assertEqual(receipt["institutional_research"], {"status": "checked"})
            self.assertEqual((receipt["outcome"], receipt["error"]), ("failed", "GitHub discovery (RuntimeError)"))
            self.assertEqual(receipt["error_detail"],
                             "RuntimeError: GitHub request failed for /users/lab/repos?page=1: "
                             "gh: Server Error (HTTP 502) Authorization: [redacted]")
            public = (state / "daily.log").read_text() + "".join(
                notice.read_text() for notice in (state / "notices").glob("*.json"))
            self.assertIn("GitHub discovery (RuntimeError)", public)
            self.assertNotIn("HTTP 502", public)
            self.assertNotIn("ghp_", public)

    def test_error_detail_names_the_cause_and_redacts_credentials(self):
        try:
            try:
                raise ValueError("bad json from github_pat_" + "b" * 30)
            except ValueError as cause:
                raise RuntimeError("GitHub GraphQL request failed") from cause
        except RuntimeError as error:
            detail = daily.error_detail(error)
        self.assertEqual(detail, "RuntimeError: GitHub GraphQL request failed "
                                 "(caused by ValueError: bad json from [redacted])")
        self.assertLessEqual(len(daily.error_detail(RuntimeError("x" * 2000))), 600)

    def test_next_scheduled_window_stops_before_load_on_future_date(self):
        day = datetime(2026, 11, 26, 3, 10, tzinfo=daily.NY)
        bad = {"publication": {"sample": {"published": "2027-01"}}}
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            cursor = state / "cursor.json"
            cursor.write_text('{"loaded_through":"2026-11-24"}')
            (state / "production-rows-read.json").write_text('{"inbox_available":true}')
            d1 = SimpleNamespace(reads={}, unmeasured=set(), probe=lambda: "123",
                                 rows=lambda _, label: {"directory summary progress": [], "summary marker": [{"n": 1}]}.get(label, [{"enabled": 1}]), revision=lambda: "live")
            with patch.object(daily, "datetime") as clock, patch.object(daily, "live_checks"), \
                    patch.object(daily, "collect", return_value=(bad, [], set())) as collect, \
                    patch.object(daily, "prepare_load") as load, patch.object(daily, "report"):
                clock.now.return_value = day
                self.assertEqual(daily.run(state, d1, plan=False, scheduled=True), 1)
            self.assertEqual(collect.call_args.args[4:6], (date(2026, 11, 25), date(2026, 11, 25)))
            load.assert_not_called()
            self.assertFalse((state / "pending.json").exists())
            self.assertEqual(json.loads(cursor.read_text())["loaded_through"], "2026-11-24")
            receipt = json.loads(next((state / "runs").glob("*/receipt.json")).read_text())
            self.assertEqual((receipt["outcome"], receipt["error"]), ("stopped", "Future publication published date"))

    def test_similar_lists_run_after_the_import_is_recorded_and_never_change_its_outcome(self):
        import re
        from datetime import timedelta

        class FakeD1:
            reads, unmeasured, current = {}, set(), "old-revision"
            def probe(self): return "123"
            def revision(self): return self.current
            def bookmark(self): return "bookmark"
            def listings(self, kind): return {}
            def rows(self, sql, label):
                if sql == daily_d1.SNAPSHOT_VERSION:
                    return projection_rows(self.current)
                return {"study visibility": [{"enabled": 1}], "summary marker": [{"n": 1}], "directory summary progress": []}.get(label, [{"name": "reader_inbox"}])
            def execute(self, flag, path, label):
                self.current = re.findall(r"UPDATE research_summary_kinds SET first='([^']+)'", Path(path).read_text())[-1]
                return [{"success": True}]

        def collected(d1, state, run_dir, day, first, last, receipt):
            return {"project": {}, "publication": {}, "study": {}}, [], set()

        for enabled, result in ((False, None), (True, RuntimeError("D1 overloaded")), (True, '{"status":"ready"}')):
            with self.subTest(enabled=enabled, result=result), tempfile.TemporaryDirectory() as directory:
                state = Path(directory)
                yesterday = (datetime.now(daily.NY).date() - timedelta(days=1)).isoformat()
                (state / "cursor.json").write_text(json.dumps({"loaded_through": yesterday}))
                (state / "production-rows-read.json").write_text('{"inbox_available": true}')
                (state / "similar-lists.json").write_text(json.dumps({"enabled": enabled}))

                real = daily.command

                def lists(root, *args, label, timeout=600, **options):
                    if label != "similar research lists":
                        return real(root, *args, label=label, timeout=timeout, **options)
                    self.assertEqual((args[1:3], label, timeout), (("ops/similar_lists.py", "--write"), "similar research lists", 1200))
                    # The import is already recorded as done and its pending batch removed.
                    self.assertIn(" manual-complete ", (state / "daily.log").read_text())
                    self.assertFalse((state / "pending.json").exists())
                    if isinstance(result, Exception):
                        raise result
                    return result

                with patch.object(daily, "apply_load", side_effect=lambda d1, sql, *_: not d1.execute("--file", sql, "test")), patch.object(daily, "collect", side_effect=collected), patch.object(daily, "live_checks", return_value={}), \
                        patch.object(daily, "snapshot", return_value={}), patch.object(daily, "report"), \
                        patch.object(daily, "supplemental_refresh"), patch.object(daily, "command", side_effect=lists) as call:
                    self.assertEqual(daily.run(state, FakeD1(), plan=False, scheduled=False), 0)
                self.assertEqual(sum(c.kwargs["label"] == "similar research lists" for c in call.call_args_list), int(enabled))
                receipt = json.loads(next((state / "runs").glob("*/receipt.json")).read_text())
                self.assertEqual(receipt["outcome"], "manual-complete")
                if not enabled:
                    self.assertNotIn("similar_lists", receipt)
                elif isinstance(result, Exception):
                    self.assertEqual(receipt["similar_lists"]["status"], "failed")
                    self.assertIn("similar_lists failed", daily.daily_line(receipt))
                else:
                    self.assertEqual(receipt["similar_lists"], {"status": "ready"})

    def test_staged_dates_preserve_partial_precision_and_reject_invalid_days(self):
        daily.check_staged_dates({
            "publication": {"one": {"published": "2026-11"}, "two": {"published": None}},
            "dataset": {"data": {"released": "2025"}},
            "project": {"repo": {"created": "2026-11-24", "pushed": "2026-11-23"}},
        }, "2026-11-26")
        with self.assertRaisesRegex(daily.StopRun, "Invalid study last_updated date"):
            daily.check_staged_dates({"study": {"trial": {"last_updated": "2026-02-30"}}}, "2026-11-26")

    def test_live_checks_verify_detail_ids_for_every_public_kind(self):
        records = {
            "publication": {"doi:10.1234/paper": {"id": "doi:10.1234/paper"}},
            "study": {"NCT12345678": {"id": "NCT12345678"}},
            "dataset": {"doi:10.1234/data": {"id": "doi:10.1234/data"}},
            "regional-data": {"regional:example": {"id": "regional:example"}},
        }
        keys = {"publications": "publication", "studies": "study", "datasets": "dataset",
                "regional-data": "regional_data"}

        def read(_, *args, **kwargs):
            if "--output" in args:
                return "HTTP/2 200\nx-directory-project-source: d1\n"
            endpoint, identifier = args[-1].split("?")[0].rsplit("/", 2)[-2:]
            return "HTTP/2 200\n\n" + json.dumps({keys[endpoint]: {"id": unquote(identifier)}})

        with patch.object(daily_d1, "command", side_effect=read):
            statuses = daily_d1.live_checks(Path("."), "123", records=records)
        self.assertEqual(len(statuses), 8)
        self.assertTrue(all(status == 200 for status in statuses.values()))

    def test_five_percent_is_inclusive_and_removals_count(self):
        before = {str(i): {} for i in range(20)}
        daily.gate("project", before, {"added": 0, "semantic_changed": 1, "removed": 0})
        with self.assertRaisesRegex(daily.StopRun, "2 of 20"):
            daily.gate("project", before, {"added": 0, "semantic_changed": 1, "removed": 1})

    def test_metadata_is_applied_but_excluded_from_guard(self):
        before = {str(i): {"id": str(i), "name": "A", "stars": 1, "license": "MIT"} for i in range(20)}
        rows = [{**row, "stars": 2, "description": "new"} for row in before.values()]
        rows[0]["license"] = "BSD-3-Clause"
        delta, count = daily.changes(before, rows, set(), 0)
        self.assertEqual(len(delta), 20)
        self.assertEqual(count["semantic_changed"], 1)
        self.assertEqual(count["metadata_only"], 19)
        self.assertEqual(count["semantic_fields"], {"license": 1})
        self.assertEqual(count["metadata_fields"]["stars"], 20)
        daily.gate("project", before, count)
        count["added"] = 1
        with self.assertRaises(daily.StopRun):
            daily.gate("project", before, count)

    def test_title_plural_affiliations_and_removal_cap(self):
        changed = daily.semantic_changes({"title": "A", "institutions": [], "counties": []},
                                         {"title": "B", "institutions": ["wistar"], "counties": ["Philadelphia"]})
        self.assertEqual(changed, {"name", "institution", "county"})
        with self.assertRaisesRegex(daily.StopRun, "limit 25"):
            daily.gate("study", {str(i): {} for i in range(1000)},
                       {"added": 0, "semantic_changed": 0, "removed": 26})

    def test_clinical_suppression_requires_a_matching_record_and_unambiguous_sites(self):
        source = daily.ROOT / "scripts/trials/collect.py"
        registry_spec = importlib.util.spec_from_file_location("trial_collector", source)
        registry = importlib.util.module_from_spec(registry_spec)
        registry_spec.loader.exec_module(registry)
        identity = "NCT99999999"
        site = {"country": "United States", "state": "Pennsylvania", "city": "Pittsburgh", "zip": "15213"}
        study = {"protocolSection": {"identificationModule": {"nctId": identity},
                                     "contactsLocationsModule": {"locations": [site]}}}
        self.assertTrue(registry.confirmed_outside(study, identity, {"15213": {"42003"}}))
        self.assertFalse(registry.confirmed_outside(study, identity, {"15213": {"42003", "42101"}}))
        self.assertFalse(registry.confirmed_outside(study, identity, {}))
        with self.assertRaises(ValueError):
            registry.confirmed_outside(study, "NCT00000001", {})

    def test_rechecks_removals_when_loading_without_pruning(self):
        root = daily.ROOT
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(":memory:") as db:
            stage = Path(directory)
            files = ["ops/directory-removals.sql", "migrations/0046_research_directory.sql",
                     "migrations/0047_clinical_studies.sql", "migrations/0049_reader_inbox.sql"]
            for name in files:
                db.executescript((root / name).read_text())
            db.execute("INSERT INTO reader_inbox(id,kind,received_at) VALUES (1,'suggestion','2026-11-23'),"
                       "(2,'suggestion','2026-11-23')")
            one, two, three = json.loads((root / "src/content/public-directory-projects.json").read_text())[:3]
            baseline = {one["id"]: one, two["id"]: two}
            start = {"project": baseline, "publication": {}, "study": {}}
            daily.prepare_load(stage, start, [], "first")
            db.executescript((stage / "load.sql").read_text())

            db.execute("INSERT OR IGNORE INTO public_directory_removals(github_id) VALUES (?)", (three["id"],))
            update = {**one, "stars": 42, "added": "2030-01-01"}
            delta = {"project": {one["id"]: update, three["id"]: three}, "publication": {}, "study": {}}
            decisions = [(1, "added", "", ("project", one["id"])), (2, "added", "", ("project", three["id"]))]
            daily.prepare_load(stage, delta, decisions, "second")
            sql = (stage / "load.sql").read_text()
            db.executescript(sql)
            db.executescript(sql)
            records = [json.loads(row[0]) for row in db.execute("SELECT record FROM research_listings ORDER BY id")]
            self.assertEqual({row["id"] for row in records}, set(baseline))
            revised = next(row for row in records if row["id"] == one["id"])
            self.assertEqual(revised["added"], one.get("added") or "")
            self.assertEqual(revised["stars"], 42)
            self.assertEqual(db.execute("SELECT status FROM reader_inbox ORDER BY id").fetchall(),
                             [("added",), ("declined",)])
            self.assertEqual(db.execute(
                             "SELECT first FROM research_summary_kinds WHERE scope_field='data'").fetchone(), ("second",))

    def test_reused_github_path_is_removed_in_the_guarded_load(self):
        root = daily.ROOT
        baseline = {row["id"]: row for row in
                    json.loads((root / "src/content/public-directory-projects.json").read_text())[:20]}
        old_id, control_id = list(baseline)[:2]
        projection = {identifier: row for identifier, row in baseline.items() if identifier != old_id}
        suggestion = {"id": 1, "kind": "suggestion", "item_type": "software", "url": baseline[old_id]["code"]}
        d1 = SimpleNamespace(rows=lambda *_: [], listings=lambda kind: baseline if kind == "project" else {},
                             inbox=lambda: iter([suggestion]))
        receipt = {"counts": {}}
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(":memory:") as db:
            stage = Path(directory)
            for name in ("ops/directory-removals.sql", "migrations/0046_research_directory.sql",
                         "migrations/0047_clinical_studies.sql", "migrations/0049_reader_inbox.sql"):
                db.executescript((root / name).read_text())
            db.execute("INSERT INTO reader_inbox(id,kind,received_at) VALUES (1,'suggestion','2026-12-03')")
            daily.prepare_load(stage, {"project": baseline, "publication": {}, "study": {}}, [], "first")
            db.executescript((stage / "load.sql").read_text())

            with patch.object(daily, "refresh_projects", return_value=(projection, 0, {old_id: "999"})), \
                    patch.object(daily, "discover_projects", return_value=({}, 0)) as discover, \
                    patch.object(daily, "studies", return_value=([], 0, set(), 0)), \
                    patch.object(daily, "roster_from_public", return_value={}), \
                    patch.object(daily, "qualify_repository", return_value=(None, "unqualified")):
                deltas, decisions, removals = daily.collect(
                    d1, stage, stage, "2026-12-03", date(2026, 12, 3), date(2026, 12, 2), receipt)
            self.assertIn(old_id, discover.call_args.args[2])
            self.assertEqual(receipt["github_reused_paths"], {old_id: "999"})
            self.assertEqual(receipt["counts"]["project"]["removed"], 1)
            self.assertEqual(decisions[0][1], "declined")
            daily.prepare_load(stage, deltas, decisions, "second", removals)
            sql = (stage / "load.sql").read_text()
            db.executescript(sql)
            db.executescript(sql)
            self.assertEqual(db.execute("SELECT github_id FROM public_directory_removals").fetchall(), [(old_id,)])
            self.assertEqual(db.execute("SELECT id FROM research_listings WHERE id=?", (old_id,)).fetchone(), (old_id,))
            self.assertIsNone(db.execute("SELECT id FROM research_visible WHERE id=?", (old_id,)).fetchone())
            self.assertEqual(db.execute("SELECT id FROM research_visible WHERE id=?", (control_id,)).fetchone(),
                             (control_id,))

    def test_inbox_checks_canonical_source_and_emits_no_reader_text(self):
        reader = "reader-input sentinel"
        input_rows = [
            {"id": 1, "kind": "feedback", "item_type": None, "url": None, "message": reader},
            {"id": 2, "kind": "suggestion", "item_type": "software", "url": "https://github.com@external.example/owner/repo"},
            {"id": 3, "kind": "suggestion", "item_type": "software", "url": "https://github.com/owner/repo?email=private"},
        ]
        d1 = SimpleNamespace(inbox=lambda: iter(input_rows))
        expected = {"project": {}, "publication": {}, "study": {}}
        with tempfile.TemporaryDirectory() as directory, patch.object(daily, "roster_from_public", return_value={}), \
                patch.object(daily, "qualify_repository", return_value=({"id": "1"}, None)) as qualify:
            additions, papers, decisions = daily.inbox(d1, Path(directory), Path(directory), "2026-11-23",
                                                      expected, {k: set() for k in expected})
        self.assertEqual(set(additions), {"1"})
        self.assertFalse(papers)
        self.assertEqual([row[1] for row in decisions], ["reviewed", "declined", "added"])
        self.assertEqual(qualify.call_count, 1)
        self.assertEqual(qualify.call_args.args[0], "https://github.com/owner/repo")
        self.assertNotIn(reader, str(decisions))

    def test_report_after_three_consecutive_completed_dates_only(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            for day, outcome in ((19, "complete"), (20, "manual-complete"), (21, "failed"), (22, "complete"),
                                 (23, "complete"), (24, "complete"), (25, "complete")):
                daily.report(state, {"day": f"2026-11-{day}", "outcome": outcome, "counts": {},
                                    "rows_read": {"test": day}, "unmeasured": []})
                self.assertEqual((state / "first-three-nights.txt").exists(), day >= 24)
            report = (state / "first-three-nights.txt").read_text().splitlines()
            self.assertEqual([line[:10] for line in report], ["2026-11-22", "2026-11-23", "2026-11-24"])
            kinds = [json.loads(note.read_text())["kind"] for note in (state / "notices").glob("*.json")]
            self.assertCountEqual(kinds, ["failed", "three-nights"])

    def test_retirement_requires_a_fresh_publications_load_and_runs_once(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(daily, "command") as call:
            state = Path(directory)
            receipt = {"day": "2026-11-23", "loaded_through": "2026-11-22",
                       "publication_window": True, "counts": {"publication": {"added": 0}}}
            daily.retire_weekly(state, receipt)
            call.assert_not_called()
            receipt["counts"]["publication"]["added"] = 1
            daily.retire_weekly(state, receipt)
            daily.retire_weekly(state, receipt)
            self.assertEqual(call.call_count, 1)
            self.assertIn("valley-desk-publications.timer", call.call_args.args)


if __name__ == "__main__":
    unittest.main()

class SummaryMemoryTests(unittest.TestCase):
    """D1 stops a statement that needs more than its small fixed memory. The base refresh runs in one import."""

    SCRIPT = """
import json, sqlite3, sys
from pathlib import Path
sys.path.insert(0, "ops")
import daily_summary
db = sqlite3.connect(sys.argv[1], isolation_level=None)
db.execute("PRAGMA temp_store=MEMORY")
db.execute("PRAGMA cache_size=-2000")
db.executescript(Path("ops/directory-removals.sql").read_text())
for path in sorted(Path("migrations").glob("*.sql")):
    if path.name >= "0046":
        db.executescript(path.read_text())
# Seed the disposable fixture in one transaction. The measured refresh
# below starts its own transaction under the original SQLite heap limit.
db.execute("BEGIN")
for number in range(3000):
    # Long records with few distinct facts: only a sort that carries whole records gets large.
    record = {"id": f"doi:10.1000/{number}", "title": f"Paper {number}", "type": "article", "filler": "x" * 12000}
    facets = {"county": ["philadelphia", "camden"], "institution": ["a", "b", "c"], "topic": ["t"]}
    db.execute("INSERT INTO research_listings(id,kind,title,added,activity,topic,work_id,keywords,record,facets) VALUES(?,?,?,?,?,?,?,?,?,?)",
               (record["id"], "publication", record["title"], "2026-01-01", "2026-01-01", "t", record["id"], "", json.dumps(record), json.dumps(facets)))
db.execute("COMMIT")
base, _ = daily_summary.partition(Path("ops/research-summary.sql").read_text())
db.execute("PRAGMA hard_heap_limit=40000000")
db.executescript("BEGIN;" + base + "COMMIT;")
print(db.execute("SELECT n FROM research_summary_facets WHERE scope_field='county' AND scope_value='camden' AND field='type' AND value='article'").fetchone()[0])
"""

    def test_the_base_refresh_never_sorts_whole_records(self):
        with tempfile.TemporaryDirectory() as folder:
            result = subprocess.run([sys.executable, "-c", self.SCRIPT, str(Path(folder) / "d.sqlite")], cwd=daily.ROOT,
                                    capture_output=True, text=True, timeout=120)
        self.assertEqual((result.returncode, result.stdout.strip()), (0, "3000"), result.stderr[-400:])


class SummaryMarkerTests(unittest.TestCase):
    """The real migrations, so a trigger change that clears the marker differently fails here."""

    DATASET = "regional:example"
    GAP_FIELDS = {"gap_ms", "pace_ms", "pace_requested_ms", "read_ms", "reads", "retry_wait_ms", "retries", "other_ms"}

    def setUp(self):
        self.enterContext(patch("daily_summary.sleep"))

    class LocalD1:
        def __init__(self, db, *, commit=True, lose_response=False):
            self.db, self.commit, self.lose_response = db, commit, lose_response
            self.reads, self.unmeasured, self.refreshes = {}, set(), 0
        def rows(self, sql, label):
            cursor = self.db.execute(sql)
            return [dict(zip([c[0] for c in cursor.description], row)) for row in cursor.fetchall()]
        def revision(self):
            found = self.rows(daily_d1.VERSION, "directory revision")
            return found[0]["first"] if found else None
        def bookmark(self):
            return "bookmark"
        def execute(self, flag, path, label):
            self.refreshes += 1
            if self.commit:
                try:
                    if flag == "--file":
                        self.db.executescript("BEGIN;\n" + Path(path).read_text() + "\nCOMMIT;")
                    else:
                        self.db.execute(path)
                        self.db.commit()
                except sqlite3.Error:
                    self.db.rollback()
                    raise
            if not self.commit or (self.lose_response and (flag == "--file" or label.endswith("-checkpoint"))):
                raise RuntimeError("Not currently importing anything")
            return [{"success": True}]

    def database(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        root = daily.ROOT
        db.executescript((root / "ops/directory-removals.sql").read_text())
        names = ["0046", "0047", "0049", "0050", "0052", "0053", "0054", "0055", "0056", "0057"]
        for path in sorted((root / "migrations").glob("*.sql")):
            if path.name[:4] in names:
                db.executescript(path.read_text())
        db.executescript(daily.summary_sql("seed"))
        for name in ("0058", "0059"):
            db.executescript(next((root / "migrations").glob(name + "*.sql")).read_text())
        db.execute("UPDATE regional_data_visibility SET enabled=1")
        record = json.dumps({"id": self.DATASET, "title": "Example"})
        db.execute("INSERT INTO research_listings(id,kind,title,added,activity,topic,work_id,keywords,record,facets) "
                   "VALUES(?,'regional-data','Example','2026-12-01','','','','',?,'{}')", (self.DATASET, record))
        db.executescript(daily.summary_sql("live-revision"))
        return db

    def check(self, db, day, updated):
        db.execute("INSERT INTO regional_data_checks(id,attempted,checked,publisher_updated,review_reason) VALUES(?,?,?,?,NULL) "
                   "ON CONFLICT(id) DO UPDATE SET attempted=excluded.attempted,checked=excluded.checked,"
                   "publisher_updated=excluded.publisher_updated,review_reason=excluded.review_reason "
                   "WHERE excluded.attempted > regional_data_checks.attempted", (self.DATASET, day, day, updated))

    def keep(self, d1):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        state = Path(directory.name)
        receipt = {"day": "2026-12-16", "bookmarks": []}
        daily.keep_summary_current(state, d1, state, receipt)
        return receipt, [json.loads(p.read_text()) for p in (state / "notices").glob("*.json")]

    def marker(self, db):
        return db.execute(daily.SUMMARY_MARKER).fetchone()[0]

    def test_mirrored_facet_counts_respect_visibility_versions_and_dataset_only_pairs(self):
        db = self.database()
        db.execute("UPDATE dataset_visibility SET enabled=1")
        for identifier, kind, group_id, topics in (
                ("first", "publication", "group", ["a", "b"]),
                ("second", "publication", "group", ["a", "b"]),
                ("removed", "publication", "removed", ["a", "c"]),
                ("data", "dataset", "data", ["a", "c"])):
            facets = json.dumps({"county": ["camden"], "topic": topics})
            db.execute("INSERT INTO research_listings(id,kind,title,added,activity,topic,work_id,keywords,record,facets) "
                       "VALUES(?,?,'Example','2026-12-01','','',?,'','{}',?)", (identifier, kind, group_id, facets))
        db.execute("INSERT INTO publication_removals(id) VALUES('removed')")
        for enabled in (1, 0):
            db.execute("UPDATE dataset_visibility SET enabled=?", (enabled,))
            db.executescript(daily.summary_sql("current"))
            for table, exclude in (("research_summary_facets", ""), ("research_summary_facets_without_datasets",
                                                                     " AND v.kind<>'dataset'")):
                with self.subTest(visible=enabled, table=table):
                    direct = db.execute(
                        "SELECT s.field,s.value,f.field,f.value,count(DISTINCT v.group_id) FROM research_facets s "
                        "JOIN research_visible v ON v.id=s.id JOIN research_facets f ON f.id=s.id "
                        "WHERE s.field IN ('county','institution','topic') AND f.field IN ('county','institution','topic')"
                        + exclude + " GROUP BY 1,2,3,4").fetchall()
                    self.assertGreater(len(direct), 0)
                    self.assertCountEqual(db.execute(f"SELECT * FROM {table} WHERE scope_field<>''").fetchall(), direct)
                    totals = db.execute(
                        "SELECT f.field,f.value,count(DISTINCT v.group_id) FROM research_facets f "
                        "JOIN research_visible v ON v.id=f.id WHERE f.field IN ('county','institution','topic')"
                        + exclude + " GROUP BY 1,2").fetchall()
                    self.assertCountEqual(db.execute(
                        f"SELECT field,value,n FROM {table} WHERE scope_field='' AND scope_value='' "
                        "AND field IN ('county','institution','topic')").fetchall(), totals)
                    self.assertEqual(db.execute(f"SELECT n FROM {table} WHERE scope_field='' AND field='topic' "
                                                "AND value='a'").fetchone(), (1 + int(enabled and not exclude),))

    def test_a_changed_publisher_date_clears_the_marker_and_the_run_restores_it(self):
        db = self.database()
        self.assertEqual(self.marker(db), 1)
        self.check(db, "2026-12-15", None)
        self.check(db, "2026-12-16", "2026-12-15")
        self.assertEqual(self.marker(db), 0)
        for lost in (False, True):
            with self.subTest(lost=lost):
                d1 = self.LocalD1(db, lose_response=lost)
                receipt, notices = self.keep(d1)
                self.assertEqual((receipt["summary"], receipt["bookmarks"], notices), ("refreshed", ["bookmark"], []))
                self.assertEqual(self.marker(db), 1)
                # A staged batch resumes only against the revision it was built from.
                self.assertEqual(d1.revision(), "live-revision")
                self.assertEqual(db.execute("SELECT last FROM research_summary_kinds WHERE scope_field='' "
                                            "AND kind='regional-data'").fetchone()[0], "2026-12-15")
                db.execute("UPDATE research_listings SET title=title")
        db.executescript(daily.summary_sql("live-revision"))
        d1 = self.LocalD1(db)
        receipt, _ = self.keep(d1)
        self.assertEqual((receipt["summary"], d1.refreshes, receipt["bookmarks"]), ("current", 0, []))

    def test_a_refresh_that_does_not_commit_sends_a_notice(self):
        db = self.database()
        db.execute("UPDATE research_listings SET title=title")
        receipt, notices = self.keep(self.LocalD1(db, commit=False))
        self.assertEqual(receipt["summary"], "failed")
        self.assertEqual([n["kind"] for n in notices], ["failed"])
        self.assertIn("counts are not current", notices[0]["text"])
        self.assertEqual(self.marker(db), 0)

    def test_writer_timings_separate_acknowledgment_from_commit_without_record_contents(self):
        db = self.database()
        d1 = self.LocalD1(db, lose_response=True)
        d1.summary_timings = [{"phase": "older"}] * 256
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "load.sql"
            path.write_text(daily.summary_sql("private-revision"))
            self.assertTrue(daily.apply_load(d1, path, "private-revision", "live-revision"))
        self.assertEqual(d1.revision(), "private-revision")
        self.assertEqual(len(d1.summary_timings), 256)
        *events, end = d1.summary_timings[-d1.refreshes - 1:]
        self.assertEqual(set(end), {"phase", "summary_only", "start"} | self.GAP_FIELDS)
        self.assertEqual((end["phase"], end["summary_only"]), ("end", False))
        self.assertEqual([e["phase"] for e in events if e["import"]], ["base", "pair-00", "publish"])
        self.assertEqual(events[2]["phase"], "pair-01")
        self.assertTrue(events[2]["acknowledged"])
        self.assertFalse(events[3]["acknowledged"])
        self.assertFalse(events[-1]["acknowledged"])
        for event in events:
            self.assertEqual(set(event), {"phase", "summary_only", "import", "start", "acknowledged", "elapsed_ms",
                                          "d1_ms", "rows_read", "rows_written"} | self.GAP_FIELDS)
            self.assertFalse(event["summary_only"])
            self.assertEqual(datetime.fromisoformat(event["start"]).utcoffset().total_seconds(), 0)
            self.assertGreaterEqual(event["elapsed_ms"], 0)
        self.assertNotRegex(json.dumps([*events, end]), r"private-revision|currently importing|SELECT|load\.sql")

    class Clock:
        """Whole milliseconds. Each sleep overruns its request by 7 ms."""
        def __init__(self):
            self.ms, self.slept = 5_000_000, []
        def __call__(self):
            return self.ms / 1000
        def sleep(self, seconds):
            self.slept.append(seconds)
            self.ms += round(seconds * 1000) + 7

    class TimedD1(LocalD1):
        """Reads take 200 ms and writes 1,000 ms of fake time. `statements` keeps every call in order."""
        def __init__(self, db, clock, *, timings=True, meta=lambda name: None, **options):
            super().__init__(db, **options)
            self.clock, self.meta, self.statements, self.failures = clock, meta, [], []
            self.read_events = []
            if timings:
                self.summary_timings = []
        def rows(self, sql, label):
            def read():
                self.statements.append(("read", sql, label))
                self.clock.ms += 200
                if self.failures:
                    raise self.failures.pop(0)
                return super(SummaryMarkerTests.TimedD1, self).rows(sql, label)
            return nightly_retry.read_with_retry(read, label, self.read_events)
        def execute(self, flag, value, label):
            self.statements.append((flag, Path(value).read_text() if flag == "--file" else value, label))
            self.clock.ms += 1000
            result = super().execute(flag, value, label)
            meta = self.meta(label.rsplit(" ", 1)[-1])
            return result if meta is None else [{"success": True, "meta": item} for item in meta]

    def timed(self, db, **options):
        clock = self.Clock()
        self.enterContext(patch("daily_summary.monotonic", clock))
        self.enterContext(patch("daily_summary.sleep", clock.sleep))
        self.enterContext(patch("nightly_retry.time", SimpleNamespace(sleep=clock.sleep)))
        return clock, self.TimedD1(db, clock, **options)

    def load(self, d1, revision="next", base="live-revision"):
        """Run one load and return its fake duration in ms."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "load.sql"
            path.write_text(daily.summary_sql(revision))
            start = d1.clock.ms
            try:
                daily.apply_load(d1, path, revision, base)
            finally:
                self.took = d1.clock.ms - start
        return self.took

    def reconcile(self, events, took):
        self.assertEqual(events[-1]["phase"], "end")
        self.assertEqual([e["phase"] for e in events].count("end"), 1)
        for event in events:
            self.assertEqual(event["gap_ms"], event["pace_ms"] + event["read_ms"] + event["other_ms"])
            self.assertGreaterEqual(event["other_ms"], 0)
        self.assertEqual(sum(e["gap_ms"] + e.get("elapsed_ms", 0) for e in events), took)

    def test_gap_timings_separate_pacing_and_reads_and_account_for_the_whole_load(self):
        def meta(name):
            # The slowest result sets the pace. The receipt sums them.
            durations = (600, 60) if name == "pair-02" else (120,)
            return [{"duration": d, "rows_read": 10, "rows_written": 2} for d in durations]

        clock, d1 = self.timed(self.database(), meta=meta)
        took = self.load(d1)
        events = d1.summary_timings
        self.reconcile(events, took)
        shards = sum(e["phase"].startswith("pair-") and not e["phase"].endswith("-checkpoint") for e in events)
        self.assertGreater(shards, 4)
        self.assertEqual(clock.slept, [3, 3, 3, 5] + [3] * (shards - 3))
        by_phase = {e["phase"]: e for e in events}
        def gap(name):
            return tuple(by_phase[name][k] for k in ("gap_ms", "pace_ms", "pace_requested_ms", "read_ms", "reads", "other_ms"))
        self.assertEqual(gap("base"), (200, 0, 0, 200, 1, 0))
        self.assertEqual(gap("pair-00"), (3407, 3007, 3000, 400, 2, 0))
        self.assertEqual(gap("pair-02"), (3207, 3007, 3000, 200, 1, 0))
        self.assertEqual(gap("pair-02-checkpoint"), (0, 0, 0, 0, 0, 0))
        self.assertEqual(gap("pair-03"), (5207, 5007, 5000, 200, 1, 0))
        self.assertEqual(gap("publish"), (3407, 3007, 3000, 400, 2, 0))
        self.assertEqual(gap("end"), (400, 0, 0, 400, 2, 0))
        self.assertEqual(sum(e["reads"] for e in events), sum(s[0] == "read" for s in d1.statements))
        self.assertEqual([(by_phase[n]["d1_ms"], by_phase[n]["rows_read"], by_phase[n]["rows_written"])
                          for n in ("pair-01", "pair-02")], [(120, 10, 2), (660, 20, 4)])
        self.assertTrue(all((e["retry_wait_ms"], e["retries"]) == (0, 0) for e in events))

    def test_missing_or_partial_result_meta_is_null(self):
        def meta(name):
            return {"pair-00": [{"duration": 5, "rows_read": 1}, {}], "publish": [None]}.get(name)

        _, d1 = self.timed(self.database(), meta=meta)
        self.reconcile(d1.summary_timings, self.load(d1))
        for event in d1.summary_timings[:-1]:
            self.assertEqual((event["d1_ms"], event["rows_read"], event["rows_written"]), (None, None, None))

    def test_retry_backoff_is_nested_in_read_time_and_earlier_events_are_ignored(self):
        clock, d1 = self.timed(self.database())
        d1.read_events.append({"check": "earlier", "attempt": 1, "reason": "x", "wait_seconds": 45})
        d1.failures = [nightly_retry.ReadFailure("private reason", transient=True) for _ in range(2)]
        self.reconcile(d1.summary_timings, self.load(d1))
        base, *rest = d1.summary_timings
        # Three attempts at 200 ms plus sleeps of 15 and 45 s, each overrunning by 7 ms.
        self.assertEqual((base["read_ms"], base["reads"], base["gap_ms"], base["other_ms"]), (60614, 1, 60614, 0))
        self.assertEqual((base["retry_wait_ms"], base["retries"], base["pace_ms"]), (60000, 2, 0))
        self.assertEqual({(e["retry_wait_ms"], e["retries"]) for e in rest}, {(0, 0)})
        self.assertEqual(clock.slept[:3], [15, 45, 3])
        self.assertNotIn("private reason", json.dumps(d1.summary_timings))

    def test_failures_close_the_timings_and_raise_the_original_error(self):
        def failed_read(d1):
            d1.rows = Mock(side_effect=error)

        def uncommitted(d1):
            d1.execute = Mock(return_value=[{"success": True}])

        def rejected(d1):
            d1.execute = Mock(side_effect=error)

        def staged(d1):
            d1.db.execute("INSERT INTO research_summary_kinds SELECT 'refresh','','directory',0,'other',generation,NULL,0 "
                          "FROM research_current_snapshot")

        error = RuntimeError("private detail")
        for prepare, message, phases, reads in (
                (failed_read, None, ["end"], [1]),
                (staged, "Another directory refresh is staged", ["end"], [1]),
                (rejected, None, ["base", "end"], [1, 1]),
                (uncommitted, "Directory summary base did not commit", ["base", "end"], [1, 1])):
            with self.subTest(prepare.__name__):
                _, d1 = self.timed(self.database())
                prepare(d1)
                with self.assertRaises(RuntimeError) as raised:
                    self.load(d1)
                if message is None:
                    self.assertIs(raised.exception, error)
                else:
                    self.assertEqual(str(raised.exception), message)
                self.reconcile(d1.summary_timings, self.took)
                self.assertEqual([e["phase"] for e in d1.summary_timings], phases)
                self.assertEqual([e["reads"] for e in d1.summary_timings], reads)
                self.assertNotRegex(json.dumps(d1.summary_timings), "private|staged|commit")

    def test_lost_acknowledgements_keep_their_time_and_a_closing_event(self):
        _, d1 = self.timed(self.database(), lose_response=True)
        self.reconcile(d1.summary_timings, self.load(d1))
        self.assertEqual(d1.revision(), "next")
        for event in d1.summary_timings[:-1]:
            lost = event["import"] or event["phase"].endswith("-checkpoint")
            self.assertEqual((event["acknowledged"], event["elapsed_ms"]), (not lost, 1000))

    def test_resumed_load_starts_a_fresh_gap(self):
        clock, d1 = self.timed(self.database())
        execute = d1.execute

        def interrupted(flag, value, label):
            result = execute(flag, value, label)
            if label.endswith(" pair-03"):
                raise RuntimeError("storage operation timed out")
            return result

        d1.execute = interrupted
        with self.assertRaisesRegex(RuntimeError, "storage operation timed out"):
            self.load(d1)
        first = list(d1.summary_timings)
        self.reconcile(first, self.took)
        self.assertEqual([e["phase"] for e in first[-2:]], ["pair-03", "end"])
        d1.execute = execute
        clock.ms += 36_000_000
        took = self.load(d1)
        resumed = d1.summary_timings[len(first):]
        self.reconcile(resumed, took)
        self.assertEqual((resumed[0]["phase"], resumed[0]["gap_ms"], resumed[0]["reads"]), ("pair-03", 3207, 1))

    def test_timings_never_change_the_statements_pacing_or_result(self):
        class Broken(list):
            def append(self, event):
                raise RuntimeError("receipt failure")

        def meta(name):
            return [{"duration": 600 if name == "pair-02" else 1}]

        runs = []
        for variant in ("off", "on", "no read events", "broken receipt"):
            db = self.database()
            clock, d1 = self.timed(db, timings=variant != "off", meta=meta)
            if variant == "no read events":
                rows = d1.rows
                d1.rows = lambda sql, label: rows(sql, label)
                d1.read_events = None
            elif variant == "broken receipt":
                d1.summary_timings = Broken()
            self.load(d1)
            self.assertEqual(d1.revision(), "next")
            # Each database has its own random snapshot generation.
            generation = db.execute("SELECT generation FROM research_current_snapshot").fetchone()[0]
            runs.append(([(flag, sql.replace(generation, "generation"), label) for flag, sql, label in d1.statements],
                         clock.slept))
            if variant == "no read events":
                self.assertEqual({(e["retry_wait_ms"], e["retries"]) for e in d1.summary_timings}, {(None, None)})
        self.assertGreater(len(runs[0][0]), 20)
        for run in runs[1:]:
            self.assertEqual(run, runs[0])

    def test_rounded_parts_always_add_up(self):
        import daily_summary

        d1 = SimpleNamespace(summary_timings=[], read_events=[])
        with patch("daily_summary.monotonic", return_value=0):
            gap = daily_summary.Gap(d1)
            for paced, reading, total in ((.0005001, .0005001, .0010002), (.0016, .0016, .0032), (.0026, .0026, .0053)):
                gap.paced, gap.reading = paced, reading
                gap.record({"phase": "example"}, total)
        self.assertEqual([(e["gap_ms"], e["pace_ms"], e["read_ms"], e["other_ms"]) for e in d1.summary_timings],
                         [(1, 1, 0, 0), (3, 2, 1, 0), (5, 3, 2, 0)])

    def test_frozen_load_resumes_from_last_shard_and_recounts_after_membership_change(self):
        from hashlib import sha256

        for invalidate in (False, True):
            with self.subTest(invalidate=invalidate), tempfile.TemporaryDirectory() as directory:
                db = self.database()
                d1 = self.LocalD1(db)
                frozen = Path(directory) / "load.sql"
                # An audit row detects replaying a listing-side statement.
                db.execute("CREATE TABLE import_audit(note TEXT)")
                frozen.write_text("INSERT INTO import_audit VALUES('loaded');\n" + daily.summary_sql("next"))
                digest = sha256(frozen.read_bytes()).hexdigest()
                execute = d1.execute
                first_attempt = []

                def interrupted(flag, path, label):
                    first_attempt.append(label.rsplit(" ", 1)[-1])
                    result = execute(flag, path, label)
                    if label.endswith(" pair-03"):
                        raise RuntimeError("storage operation timed out")
                    return result

                d1.execute = interrupted
                with self.assertRaisesRegex(RuntimeError, "storage operation timed out"):
                    daily.apply_load(d1, frozen, "next", "live-revision")
                self.assertEqual(d1.revision(), "live-revision")
                self.assertEqual(d1.rows(daily.PROGRESS, "")[0]["step"], 3)
                self.assertEqual(self.marker(db), 1)
                if invalidate:
                    self.check(db, "2026-12-16", "2026-12-15")
                    self.assertEqual(self.marker(db), 0)
                replay = []

                def resume(flag, path, label):
                    replay.append(label.rsplit(" ", 1)[-1])
                    result = execute(flag, path, label)
                    if label.endswith(" publish"):
                        raise RuntimeError("Lost final response")
                    return result

                d1.execute = resume
                self.assertTrue(daily.apply_load(d1, frozen, "next", "live-revision"))
                self.assertEqual(replay[0], "base" if invalidate else "pair-03")
                self.assertEqual(db.execute("SELECT count(*) FROM import_audit").fetchone()[0], 1)
                self.assertEqual(d1.revision(), "next")
                self.assertEqual(self.marker(db), 1)
                self.assertEqual(d1.rows(daily.PROGRESS, ""), [])
                self.assertEqual(sha256(frozen.read_bytes()).hexdigest(), digest)

    def test_paced_single_scope_blocks_match_direct_refresh_and_resume(self):
        db = self.database()
        facets = json.dumps({"institution": ["upenn"], "topic": ["clinical-care"], "county": ["philadelphia"]})
        db.executemany("INSERT INTO research_listings(id,kind,title,added,activity,topic,work_id,keywords,record,facets) "
                       "VALUES(?,'publication','Example',?,?, '',?,'','{}',?)",
                       ((str(i), str(i % 7), str(i % 11), str(i), facets) for i in range(5001)))
        db.executescript(daily.summary_sql("baseline"))
        def projections():
            return (db.execute("SELECT field,value,kind,block,ids,added_ids FROM research_list_pages "
                               "ORDER BY 1,2,3,4").fetchall(),
                    db.execute("SELECT kind,part,first_id FROM research_sitemap_starts ORDER BY 1,2").fetchall())
        expected = projections()
        self.assertEqual(len(expected[0]), 24)
        self.assertEqual(len(expected[1]), 2)
        db.executescript("DROP TABLE research_list_pages; DROP TABLE research_sitemap_starts;")
        d1 = self.LocalD1(db)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "load.sql"
            path.write_text(daily.summary_sql("next"))
            execute = d1.execute

            def interrupted(flag, content, label):
                result = execute(flag, content, label)
                if flag == "--command" and "INSERT OR REPLACE INTO research_list_pages_next" in content:
                    raise RuntimeError("timeout after block commit")
                return result

            d1.execute = interrupted
            with self.assertRaisesRegex(RuntimeError, "timeout after block commit"):
                daily.apply_load(d1, path, "next", "baseline")
            self.assertEqual(d1.revision(), "baseline")
            d1.execute = execute
            daily.apply_load(d1, path, "next", "baseline")
            self.assertEqual(d1.revision(), "next")
            self.assertEqual(projections(), expected)
            self.assertEqual(db.execute("SELECT count(*) FROM research_list_pages "
                                        "WHERE generation<>(SELECT generation FROM research_current_snapshot)").fetchone()[0], 0)

    def test_initial_refresh_seeds_the_missing_directory_revision(self):
        db = self.database()
        db.execute("DELETE FROM research_summary_kinds WHERE scope_field IN ('data','snapshot')")
        d1 = self.LocalD1(db)
        self.assertIsNone(d1.revision())
        receipt, notices = self.keep(d1)
        self.assertEqual((receipt["summary"], notices), ("refreshed", []))
        self.assertRegex(d1.revision(), r"^[0-9a-f]{32}$")
        self.assertEqual(self.marker(db), 1)

    def test_unknown_marker_does_not_claim_live_scans_or_start_an_import(self):
        d1 = Mock()
        d1.rows.side_effect = RuntimeError("access error")
        receipt, notices = self.keep(d1)
        self.assertEqual(receipt["summary"], "failed")
        self.assertIn("Could not verify", notices[0]["text"])
        self.assertNotIn("counting live", notices[0]["text"])
        d1.execute.assert_not_called()

    def test_a_run_stopped_at_preflight_still_restores_the_marker(self):
        db = self.database()
        d1 = self.LocalD1(db)
        db.execute("UPDATE research_listings SET title=title")
        def probe():
            self.assertEqual(self.marker(db), 1)
            return "123"
        d1.probe = probe
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "cursor.json").write_text('{"loaded_through":"2026-12-14"}')
            (state / "production-rows-read.json").write_text('{"inbox_available":true}')
            with patch.object(daily, "regional_freshness", side_effect=lambda *_, **__: self.check(db, "2026-12-16", "2026-12-15")), \
                    patch.object(daily, "live_checks", side_effect=RuntimeError("Live directory smoke failed")):
                self.assertEqual(daily.run(state, d1, plan=False, scheduled=False), 1)
            receipt = json.loads(next((state / "runs").glob("*/receipt.json")).read_text())
        self.assertEqual(receipt["preflight_summary"], "refreshed")
        self.assertIn("Live directory smoke failed", receipt["error_detail"])
        self.assertEqual((receipt["outcome"], receipt["summary"]), ("failed", "refreshed"))
        self.assertEqual(self.marker(db), 1)


class DatasetDailyIntegrationTests(unittest.TestCase):
    def test_dataset_suggestion_never_enters_publication_handler(self):
        entry = {"id": 8, "kind": "suggestion", "item_type": "dataset", "url": "https://doi.org/10.1234/example?email=private"}
        d1 = SimpleNamespace(inbox=lambda: iter([entry]))
        records = {"project": {}, "publication": {}, "study": {}}
        suggestions = []
        with tempfile.TemporaryDirectory() as directory, patch.object(daily, "roster_from_public", return_value={}), patch.object(daily, "collect_publications") as collect:
            _, _, decisions = daily.inbox(d1, Path(directory), Path(directory), "2026-11-23", records, {k: set() for k in records}, suggestions)
        collect.assert_not_called()
        self.assertEqual(suggestions, [(8, None)])
        self.assertEqual(decisions, [])

    def test_dataset_collection_stages_in_same_loader_and_revision(self):
        from datetime import date
        dataset = {"id": "doi:10.1234/new", "title": "A dataset", "summary": "A public dataset.", "data_type": "other", "access": "open", "repository": "Example", "accessions": ["10.1234/new"], "url": "https://doi.org/10.1234/new", "institutions": ["upenn"], "counties": [], "label": "Verified", "connection": "A source lists a regional creator.", "source": "https://api.datacite.org/dois/10.1234/new", "papers": [], "topic": "Research data", "released": "2026", "added": "2026-11-23", "checked": "2026-11-23", "size": None, "format": None, "license": None}
        baseline = {f"doi:10.1234/{i}": {**dataset, "id": f"doi:10.1234/{i}", "accessions": [f"10.1234/{i}"]} for i in range(20)}
        conflicting = {**dataset, "id": "doi:10.1234/conflict", "accessions": ["10.1234/0"]}
        publication = {"id": "pmid:123", "pmcid": "PMC123"}
        class FakeD1:
            def rows(self, sql, label):
                return [{"enabled": 1}] if label == "dataset visibility" else []
            def listings(self, kind):
                return baseline if kind == "dataset" else {}
            def inbox(self):
                return iter([{"id": 9, "kind": "suggestion", "item_type": "dataset", "url": "https://doi.org/10.1234/new"}])
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "datasets-config.json").write_text(json.dumps({"enabled": True, "first_public_load_confirmed": True}))
            (state / "datasets-cursor.json").write_text(json.dumps({"datacite_through": "2026-11-20T00:00:00Z"}))
            receipt = {"counts": {}}
            with patch.object(daily, "refresh_projects", return_value=({}, 0, {})), patch.object(daily, "discover_projects", return_value=({}, 0)), patch.object(daily, "collect_publications", return_value=([publication], 0)), patch.object(daily, "studies", return_value=([], 0, set(), 0)), patch.object(daily, "roster_from_public", return_value={}), patch.object(daily, "command", return_value="SELECT 1;"), patch.object(daily.daily_datasets, "collect_phase_one", return_value=[dataset, conflicting]) as source:
                # Give the ordinary publication gate enough baseline for one new paper.
                fake = FakeD1()
                fake.listings = lambda kind: baseline if kind == "dataset" else ({f"pmid:{i}": {"id": f"pmid:{i}"} for i in range(20)} if kind == "publication" else {})
                deltas, decisions, removals = daily.collect(fake, state, state, "2026-11-23", date(2026, 11, 22), date(2026, 11, 23), receipt)
                daily.prepare_load(state, deltas, decisions, "new-revision", removals)
            self.assertEqual([p["id"] for p in source.call_args.args[2]], [publication["id"]])
            self.assertEqual(receipt["counts"]["dataset"]["added"], 1)
            self.assertEqual(receipt["counts"]["dataset"]["skipped"], 1)
            self.assertNotIn(conflicting["id"], deltas["dataset"])
            self.assertIn(("dataset", "doi:10.1234/new"), [d[3] for d in decisions])
            self.assertIn("new-revision", (state / "load.sql").read_text())
            self.assertIn("doi:10.1234/new", (state / "datasets.jsonl").read_text())
            self.assertEqual(json.loads((state / "datasets-cursor.json").read_text())["datacite_through"], "2026-11-20T00:00:00Z")

    def test_nightly_dataset_update_keeps_listed_papers(self):
        old = {"papers": ["doi:10.1/a"], "paper_provenance": [{"paper": "doi:10.1/a", "relation": "linked"}]}
        # A DataCite-only rebuild knows no papers; the listed link and its relation stay.
        candidate = {"papers": [], "paper_provenance": None}
        daily.keep_listed_papers(old, candidate)
        self.assertEqual(candidate, old)
        # New papers are added after the listed ones, and a listed relation is not relabelled.
        candidate = {"papers": ["doi:10.1/b", "doi:10.1/a"], "paper_provenance": [
            {"paper": "doi:10.1/b", "relation": "produced"}, {"paper": "doi:10.1/a", "relation": "produced"}]}
        daily.keep_listed_papers(old, candidate)
        self.assertEqual(candidate["papers"], ["doi:10.1/a", "doi:10.1/b"])
        self.assertEqual(candidate["paper_provenance"], [
            {"paper": "doi:10.1/a", "relation": "linked"}, {"paper": "doi:10.1/b", "relation": "produced"}])
        # A listing without papers leaves the candidate as built.
        candidate = {"papers": ["doi:10.1/b"]}
        daily.keep_listed_papers({"papers": []}, candidate)
        self.assertEqual(candidate, {"papers": ["doi:10.1/b"]})

    def test_real_loader_dataset_sql_replays_and_respects_removal(self):
        dataset = {"id": "doi:10.1234/new", "title": "A dataset", "summary": "A public dataset.", "data_type": "other", "access": "open", "repository": "Example", "accessions": ["10.1234/new"], "url": "https://doi.org/10.1234/new", "institutions": ["upenn"], "counties": [], "label": "Verified", "connection": "A source lists a regional creator.", "source": "https://api.datacite.org/dois/10.1234/new", "papers": [], "topic": "Research data", "released": "2026", "added": "2026-11-23", "checked": "2026-11-23", "size": None, "format": None, "license": None}
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(":memory:") as db:
            for name in ("ops/directory-removals.sql", "migrations/0046_research_directory.sql", "migrations/0047_clinical_studies.sql", "migrations/0049_reader_inbox.sql", "migrations/0050_datasets.sql"):
                db.executescript((daily.ROOT / name).read_text())
            db.execute("UPDATE dataset_visibility SET enabled=1 WHERE id=1")
            stage = Path(directory)
            daily.prepare_load(stage, {"project": {}, "publication": {}, "study": {}, "dataset": {dataset["id"]: dataset}}, [], "dataset-revision")
            sql = (stage / "load.sql").read_text()
            db.executescript(sql)
            db.executescript(sql)
            self.assertEqual(db.execute("SELECT count(*) FROM research_visible WHERE kind='dataset'").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT first FROM research_summary_kinds WHERE scope_field='data' AND kind='directory'").fetchone()[0], "dataset-revision")
            db.execute("INSERT INTO dataset_removals(id) VALUES (?)", (dataset["id"],))
            db.executescript(sql)
            self.assertEqual(db.execute("SELECT count(*) FROM research_visible WHERE kind='dataset'").fetchone()[0], 0)

    def test_checkpoint_waits_for_confirmed_revision_and_recovers_lost_response(self):
        import re
        from collections import defaultdict
        from datetime import datetime, timedelta
        class FakeD1:
            def __init__(self, commit):
                self.current = "old-revision"
                self.commit = commit
                self.reads = defaultdict(int)
                self.unmeasured = set()
            def probe(self): return "123"
            def revision(self): return self.current
            def bookmark(self): return "bookmark"
            def rows(self, sql, label):
                if sql == daily_d1.SNAPSHOT_VERSION:
                    return projection_rows(self.current)
                return {"study visibility": [{"enabled": 1}], "summary marker": [{"n": 1}], "directory summary progress": []}.get(label, [{"name": "reader_inbox"}])
            def listings(self, kind): return {}
            def execute(self, flag, path, label):
                if self.commit:
                    self.current = re.findall(r"UPDATE research_summary_kinds SET first='([^']+)'", Path(path).read_text())[-1]
                raise RuntimeError("Lost response")
        def apply(d1, sql, revision, _base_revision):
            try:
                d1.execute("--file", sql, "test")
            except RuntimeError:
                if d1.revision() != revision:
                    raise
                return True
        def fake_collect(d1, state, run_dir, day, first, last, receipt):
            receipt["dataset_through"] = "2026-11-23T00:00:00Z"
            return {"project": {}, "publication": {}, "study": {}, "dataset": {}}, [], set()
        for committed in (False, True):
            with self.subTest(committed=committed), tempfile.TemporaryDirectory() as directory:
                state = Path(directory)
                yesterday = (datetime.now(daily.NY).date() - timedelta(days=1)).isoformat()
                (state / "cursor.json").write_text(json.dumps({"loaded_through": yesterday}))
                (state / "datasets-cursor.json").write_text(json.dumps({"datacite_through": "2026-11-20T00:00:00Z"}))
                (state / "production-rows-read.json").write_text('{"inbox_available": true}')
                def supplemental(state, d1, run_dir, today, receipt, **kwargs):
                    self.assertEqual((state / "pending.json").exists(), not committed)
                    saved = json.loads((run_dir / "receipt.json").read_text())
                    self.assertEqual(saved["outcome"], "manual-complete" if committed else "failed")
                    if committed:
                        self.assertIn("manual-complete", (state / "daily.log").read_text())

                with patch.object(daily, "apply_load", side_effect=apply), patch.object(daily, "collect", side_effect=fake_collect), patch.object(daily, "live_checks", return_value={}), patch.object(daily, "snapshot", return_value={}), patch.object(daily, "report"), patch.object(daily, "supplemental_refresh", side_effect=supplemental) as refresh:
                    code = daily.run(state, FakeD1(committed), plan=False, scheduled=False)
                refresh.assert_called_once()
                self.assertEqual(code, 0 if committed else 1)
                cursor = json.loads((state / "datasets-cursor.json").read_text())["datacite_through"]
                self.assertEqual(cursor, "2026-11-23T00:00:00Z" if committed else "2026-11-20T00:00:00Z")

    def test_old_staged_writer_stops_before_probes_or_retry_and_keeps_the_pending_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "cursor.json").write_text('{"loaded_through":"2026-12-22"}')
            for policy in ({}, {"study_label_policy": "different-policy"}):
                pending = state / "pending.json"
                original = json.dumps({"revision": "private-revision", **policy})
                pending.write_text(original)
                db = Mock()
                with patch.object(daily, "apply_load") as apply, patch("sys.stderr") as err:
                    self.assertEqual(daily.run(state, db, plan=False, scheduled=True), 1)
                self.assertIn("study label policy", str(err.write.call_args_list))
                self.assertNotIn("private-revision", str(err.write.call_args_list))
                apply.assert_not_called()
                self.assertFalse(db.mock_calls)
                self.assertEqual(pending.read_text(), original)
                self.assertFalse((state / "runs").exists())
