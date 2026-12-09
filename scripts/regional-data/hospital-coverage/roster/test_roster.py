"""Offline checks on reviewed facility, campus, and reporting-unit identities."""
import io
import json
import unittest
import zipfile
from collections import Counter

from collect import HERE, NJ, PA, read_lines
from provider_identities import (PARENT_NPI, UNPUBLISHED_RELATIONSHIPS, practice_address, price_npis, snapshot_registry,
                                 valid_ein, valid_npi, validate_provider_identities)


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

    def test_published_provider_ids_have_registry_and_format_evidence(self):
        snapshot = json.loads((HERE / "snapshot.json").read_text())
        validate_provider_identities(self.ids, self.sites, snapshot)
        npis = [row for row in self.ids if row["namespace"] == "npi"]
        eins = [row for row in self.ids if row["namespace"] == "ein"]
        self.assertTrue(npis)
        self.assertTrue(eins)
        registry = snapshot_registry(snapshot)
        for row in npis:
            self.assertEqual(registry[row["identifier"]]["enumeration_type"], "NPI-2")
            if row["relationship"] == PARENT_NPI:
                # A campus billed under a parent's enrollment cites that enrollment.
                with self.assertRaisesRegex(ValueError, "CMS enrollment"):
                    validate_provider_identities([dict(row, source_locator="NPPES only")], self.sites, snapshot)
                continue
            # A correctly checksummed ID still needs a practice address at its own site.
            wrong_site = dict(self.sites[row["site_id"]], address="999999 Unrelated Street")
            with self.assertRaisesRegex(ValueError, "NPPES"):
                validate_provider_identities([row], {row["site_id"]: wrong_site}, snapshot)
            self.assertEqual(registry[row["identifier"]]["enumeration_type"], "NPI-2")

    def test_pending_conflicts_are_excluded_from_identities(self):
        pending = [r for r in read_lines(HERE / "reviewed-additional.jsonl") if r["relationship"] in UNPUBLISHED_RELATIONSHIPS]
        self.assertTrue(pending)
        for r in pending:
            self.assertNotIn(r["site_id"], self.related(r["namespace"], r["identifier"]))
        # The Voorhees NPI is registered at Voorhees only. Marlton is a practice
        # address of the same CMS enrollment and carries the parent-billing link.
        links = {r["site_id"]: r["relationship"] for r in self.ids if (r["namespace"], r["identifier"]) == ("npi", "1528064409")}
        self.assertEqual(links, {"nj:NJ310022": "organizational-npi", "nj:NJ10302": PARENT_NPI})

    def test_parent_billing_links_keep_registered_sites_distinct(self):
        parent = [r for r in self.ids if r["relationship"] == PARENT_NPI]
        self.assertTrue(parent)
        registry = snapshot_registry(json.loads((HERE / "snapshot.json").read_text()))
        for row in parent:
            self.assertEqual(row["namespace"], "npi")
            # A registered practice at the site would make it an organizational link.
            self.assertIsNone(practice_address(registry[row["identifier"]], self.sites[row["site_id"]]))

    def test_reviewed_address_variant_is_specific_to_the_site(self):
        records = snapshot_registry(json.loads((HERE / "snapshot.json").read_text()))
        main = self.sites["pa:550401"]
        npi = records["1215921457"]
        self.assertTrue(practice_address(npi, main))
        self.assertIsNone(practice_address(npi, {**main, "site_id": "unreviewed-site"}))
        self.assertIsNone(practice_address(npi, {**main, "address": "3501 Civic Center Boulevard"}))

    def test_identifier_checks(self):
        self.assertTrue(valid_npi("1234567893"))
        self.assertFalse(valid_npi("1234567890"))
        self.assertFalse(valid_npi("٢٢٣٤٥٦٧٨٩٣"))
        self.assertTrue(valid_ein("012345678"))
        self.assertFalse(valid_ein("000000000"))
        self.assertFalse(valid_ein("12-3456789"))
        self.assertFalse(valid_ein(123456789))

    def test_npi_extraction_is_limited_to_the_hospital_metadata(self):
        data = b'hospital_name,type_2_npi\nExample Hospital,1234567893|1234567890\n'
        self.assertEqual(price_npis(data), ["1234567893"])
        self.assertEqual(price_npis(b'{"standard_charge_information":[{"type_2_npi":[1234567893]}]}'), [])
        self.assertEqual(price_npis(b'{"hospital_name":"Example","type_2_npi":[1234567893],"standard_charge_information":['),
                         ["1234567893"])
        zipped = io.BytesIO()
        with zipfile.ZipFile(zipped, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("test_standardcharges.csv", data)
        self.assertEqual(price_npis(zipped.getvalue()), ["1234567893"])


if __name__ == "__main__":
    unittest.main()
