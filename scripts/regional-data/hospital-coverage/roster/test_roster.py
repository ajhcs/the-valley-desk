"""Offline checks on reviewed facility, campus, and reporting-unit identities."""
import unittest
from collections import Counter

from collect import HERE, NJ, PA, read_lines


class HospitalRosterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rows = read_lines(HERE / "sites.jsonl")
        cls.sites = {r["site_id"]: r for r in rows}
        cls.ids = read_lines(HERE / "identities.jsonl")
        assert len(rows) == len(cls.sites)

    def related(self, namespace, identifier):
        return {r["site_id"] for r in self.ids if (r["namespace"], r["identifier"]) == (namespace, identifier)}

    def test_all_counties_and_source_evidence(self):
        current = [r for r in self.sites.values() if r["in_hospital_denominator"]]
        self.assertEqual({r["county_fips"] for r in current}, set(PA.values()) | set(NJ.values()))
        for r in self.sites.values():
            self.assertTrue(all(r[k] for k in ("name", "state", "county_fips", "address", "city", "zip", "source_url", "source_locator")))
            self.assertTrue(r["source_url"].startswith("https://"))
            if r["in_hospital_denominator"]:
                self.assertIn(r["site_kind"], {"hospital","campus"})
                self.assertIn(r["status"], {"open","listed"})

    def test_regional_license_directory_ids_are_preserved(self):
        self.assertIn("pa:04830100", self.sites)
        self.assertEqual(self.sites["pa:24500101"]["county_fips"],"42101")
        self.assertEqual(self.sites["pa:14650101"]["county_fips"],"42029")
        self.assertEqual(self.sites["nj:NJ10802-1"]["state_facility_id"], "NJ10802-1")
        self.assertEqual(Counter(r["state"] for r in self.sites.values() if r["state_facility_id"] and r["state"]=="NJ"), {"NJ":21})
        self.assertFalse(self.sites["pa:GYJQ0101"]["in_hospital_denominator"])

    def test_current_and_terminated_providers_at_same_address_are_distinct(self):
        self.assertEqual(self.related("cms-ccn","390431"), {"pa:51440101"})
        self.assertEqual(self.related("cms-ccn","390220"), {"pa:historical-jennersville"})
        self.assertFalse(self.sites["pa:historical-jennersville"]["in_hospital_denominator"])
        self.assertEqual(self.related("cms-ccn","390080"), {"pa:historical-jeanes"})
        self.assertNotIn("pa:historical-jeanes", self.related("cms-ccn", "390027"))

    def test_shared_reporting_ids_do_not_move_the_campus(self):
        self.assertEqual(self.related("cms-ccn","310086"), {"nj:NJ10401","nj:NJ10403","nj:NJ10802-1"})
        self.assertEqual(self.sites["nj:NJ10802-1"]["county_fips"],"34015")
        self.assertEqual(self.related("cms-ccn","310069"), {"nj:NJ310069"})
        self.assertEqual(self.sites["nj:state-ancora"]["county_fips"],"34007")
        self.assertIn("pa:campus-jefferson-bucks",self.related("cms-ccn","390115"))
        self.assertEqual(self.related("va-station","642"),{"pa:7401VA"})

    def test_same_address_different_hospitals(self):
        self.assertEqual(self.related("cms-ccn","313032"), {"nj:NJ313032"})
        self.assertEqual(self.related("cms-ccn","313302"), {"nj:NJ22345C"})
        self.assertEqual(self.related("price-file","price-file:temple-university-hospital-fox-chase"), {"pa:outpatient-temple-fox-chase"})
        self.assertEqual(self.related("price-file","price-file:fox-chase-cancer-center"), {"pa:012901"})
        self.assertEqual(self.related("price-file","price-file:philadelphia-post-acute-partners-llc"), {"pa:22460101"})
        self.assertNotIn("pa:22460101",self.related("price-file","price-file:hospital-of-the-university-of-pennsylvania"))

    def test_every_identity_has_single_reviewed_basis(self):
        keys = [(r["site_id"],r["namespace"],r["identifier"]) for r in self.ids]
        self.assertEqual(len(keys),len(set(keys)))
        self.assertTrue(all(r["site_id"] in self.sites and r["source_url"].startswith("https://") and r["source_locator"] for r in self.ids))


if __name__ == "__main__":
    unittest.main()
