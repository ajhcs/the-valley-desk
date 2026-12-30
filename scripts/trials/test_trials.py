import sys
import unittest
from unittest.mock import patch
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect
import trial_detail
from trial_sites import SiteNames, clean_city

NAMES = SiteNames()


def study(facility, city="Philadelphia", zip_code="19104", state="Pennsylvania", sponsor="Acme Pharma", **extra):
    protocol = {
        "identificationModule": {"nctId": "NCT12345678", "briefTitle": "A study"},
        "designModule": {"studyType": "INTERVENTIONAL", "designInfo": {"primaryPurpose": "TREATMENT"},
                         "enrollmentInfo": {"count": 12, "type": "ACTUAL"}},
        "statusModule": {"overallStatus": "RECRUITING", "lastUpdatePostDateStruct": {"date": "2024-01-05"}},
        "sponsorCollaboratorsModule": {"leadSponsor": {"name": sponsor, "class": "INDUSTRY"}},
        "eligibilityModule": {"minimumAge": "18 Years", "sex": "ALL", "eligibilityCriteria": "Call 215-555-0100 or a@b.org"},
        "contactsLocationsModule": {"locations": [{"facility": facility, "country": "United States", "state": state,
                                                    "city": city, "zip": zip_code, "contacts": [{"email": "x@y.org"}]}]},
    }
    protocol.update(extra)
    return {"protocolSection": protocol, "derivedSection": {"conditionBrowseModule": {"meshes": [{"term": "Epilepsy"}],
            "ancestors": [{"term": "Nervous System Diseases"}]}}, "hasResults": False}


class TrialDetailTests(unittest.TestCase):
    def test_previous_mask_reaches_both_collector_outputs_and_the_flat_export(self):
        import gzip
        import json
        from tempfile import TemporaryDirectory
        from export_tables import main as export
        source = study("Example Dental")
        # The collector requires three observations for city/ZIP support.
        source["protocolSection"]["contactsLocationsModule"]["locations"] *= 3
        previous = {"id": "NCT12345678", "added": "2026-10-01", "site_labels_version": 1,
                    "sites": [{"facility": "Example Dental", "display_name": "Site not named"}]}
        with TemporaryDirectory() as directory:
            root = Path(directory)
            prior = root / "previous.jsonl"
            prior.write_text(json.dumps(previous) + "\n")
            with patch.object(sys, "argv", ["collect", directory, "--previous", str(prior), "--date", "2026-12-23"]), \
                    patch.object(collect, "fetch", return_value=b"{}"), \
                    patch.object(collect, "county_sets", return_value={"19104": {"42101"}}), \
                    patch.object(collect, "studies", return_value=[(previous["id"], source)]), patch("builtins.print"):
                collect.main()
            for path in ("clinical-studies.jsonl", "clinical-studies-extended.jsonl"):
                row = json.loads((root / path).read_text())
                self.assertEqual(row["added"], previous["added"])
                self.assertEqual(row["sites"][0]["facility"], "Example Dental")
                self.assertEqual(row["sites"][0]["display_name"], "Site not named")
            export(root, root)
            with gzip.open(root / "study-sites.jsonl.gz", "rt") as stream:
                site = json.load(stream)
            self.assertEqual(site["facility"], "Site not named")
            self.assertNotIn("Example Dental", str(site))

    def build(self, *args, **kwargs):
        facilities = collect.facility_refs(collect.load_reference())
        return collect.build(study(*args, **kwargs), {"19104": {"42101"}}, facilities, "2026-12-23", {},
                             matcher=NAMES, as_of=date(2026, 12, 22))

    def test_original_shape_is_unchanged_without_a_matcher(self):
        facilities = collect.facility_refs(collect.load_reference())
        row = collect.project(study("Hospital of the University of Pennsylvania"), {"19104": {"42101"}}, facilities, "2026-12-23", {})
        self.assertEqual(sorted(row), sorted("id title type status phases first_posted last_updated conditions sites institutions "
                                             "counties source url label connection added checked".split()))
        self.assertEqual(sorted(row["sites"][0]), ["city", "county", "facility", "state", "status", "zip"])

    def test_extended_row_adds_fields_and_no_contacts(self):
        row, more = self.build("Hospital of the University of Pennsylvania")
        self.assertEqual(more["sponsor"], {"name": "Acme Pharma", "class": "INDUSTRY"})
        self.assertEqual(more["enrollment"]["count"], 12)
        self.assertEqual(more["age"]["min_years"], 18.0)
        self.assertTrue(more["stale_recruiting"])
        self.assertIn("penn-medicine", more["sites"][0]["institution_ids"])
        self.assertEqual(more["institution_counties"].count("Philadelphia:penn-medicine"), 1)
        self.assertEqual(more["topic"], "Neuroscience")
        text = str(more) + trial_detail.eligibility_text(study("x")["protocolSection"])
        self.assertNotIn("@", text)
        self.assertNotIn("555-0100", text)

    def test_person_and_placeholder_sites(self):
        _, person = self.build("Elise Nelson")
        self.assertEqual(person["sites"][0]["display_name"], "Site not named")
        _, placeholder = self.build("GSK Investigational Site", sponsor="GlaxoSmithKline")
        self.assertEqual(placeholder["sites"][0]["kind"], "placeholder")
        _, own = self.build("University of Pennsylvania", sponsor="University of Pennsylvania")
        self.assertEqual(own["sites"][0]["kind"], "named")

    def test_abington_carries_jefferson_health(self):
        for text in ("Abington Memorial Hospital", "Jefferson Abington Hospital", "Abington Memorial Hosptial"):
            with self.subTest(text=text):
                self.assertIn("jefferson-health", NAMES.credit(NAMES.match(text)["entities"])[0])

    def test_city_repair_and_conflict(self):
        known = {"philadelphia": (500, "Philadelphia"), "phildelphia": (3, "Phildelphia")}
        self.assertEqual(clean_city("Phildelphia", known), ("Philadelphia", True))
        self.assertEqual(clean_city("Philadelphia, PA 19123", known), ("Philadelphia", True))
        places = collect.Places()
        for _ in range(6):
            places.add("PA", "Pittsburgh", "15213", {"42003"})
        places.freeze()
        facilities = collect.facility_refs(collect.load_reference())
        zips = {"19104": {"42101"}}
        self.assertIsNone(collect.county_for("Study Site", "Pittsburgh", "PA", "19104", zips, facilities, places))
        self.assertEqual(collect.county_for("Study Site", "Pittsburgh", "PA", "19104", zips, facilities), "Philadelphia")

    def test_topic_rule_needs_a_heading(self):
        row = {"conditions_mesh": [], "conditions_mesh_ancestors": [], "design": {}, "interventions": [], "type": "OBSERVATIONAL",
               "healthy_volunteers": None}
        self.assertEqual(trial_detail.topic(row)[0], None)


if __name__ == "__main__":
    unittest.main()
