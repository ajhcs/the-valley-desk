import unittest

from network_confirmation import attach_confirmations, highmark_family_links, horizon_family_links


FILE_A = "https://payer.example/a.json.gz"
FILE_B = "https://payer.example/b.json.gz"
SITE = "nj:example"
LABEL = ("Horizon", "OMNIA")
SHA = "a" * 64
PAIR = ("123456789", "1234567890")
TERM = {
    "payer": "horizon", "payer_name": LABEL[0], "plan_name": LABEL[1],
    "families": ["omnia"], "sources": [{"url": "https://payer.example/toc", "detail": "OMNIA row"}],
}
ALIAS = {
    "canonical_payer": "horizon", "hospital_payer_name": LABEL[0], "hospital_plan_name": LABEL[1],
    "hospital_source_sha256s": [SHA], "scope_classification": True,
    "network_candidates": [{"status": "candidate"}], "confirmed_networks": [],
}


def index_set(*urls, structure=0):
    return {"payer": "horizon", "family": "omnia", "index_sha256": SHA,
            "plan_pointer": f"/reporting_structure/{structure}/reporting_plans/0", "plan_name": "OMNIA",
            "files": [{"file_url": url, "pointer": f"/reporting_structure/{structure}/in_network_files/{i}"}
                      for i, url in enumerate(urls)]}


def membership(a="present", b="absent", *, incomplete=False, no_digest=False):
    return {
        "files": [{
            "file_url": url, "source_payer": "horizon",
            "provider_coverage": "incomplete_provider_groups" if incomplete and url == FILE_B
            else "complete_provider_groups",
            "embedded_labels": {f"OMNIA-{i}": "/provider_references/0/network_name/0"},
            "payload_updated_on": "2026-11-02",
            "compressed_prefix_sha256": None if no_digest else SHA,
            "compressed_bytes_read": 100,
        } for i, url in enumerate((FILE_A, FILE_B), 1)],
        "site_file_membership": [{"file_url": url, "site_id": SITE, "strict_status": status}
                                 for url, status in zip((FILE_A, FILE_B), (a, b))],
        "matched_memberships": [{
            "file_url": url, "site_ids": [SITE], "ein": PAIR[0], "npi": PAIR[1],
            "group_id": 7, "provider_pointer": "/provider_references/0/provider_groups/0",
        } for url, status in zip((FILE_A, FILE_B), (a, b)) if status == "present"],
    }


def assign(report, sets=None, terms=None, scope=None):
    rows, ledger = attach_confirmations(
        [ALIAS], [TERM] if terms is None else terms, [index_set(FILE_A, FILE_B)] if sets is None else sets,
        report, {SHA: scope or {"site_ids": [SITE], "pairs": [PAIR]}}, cohort="nov02",
    )
    return rows[0], ledger


class NetworkConfirmationTests(unittest.TestCase):
    def test_complete_absence_in_other_tier_allows_confirmation(self):
        row, ledger = assign(membership())
        assignment, = row["confirmed_networks"]
        self.assertEqual(assignment["status"], "confirmed")
        self.assertEqual([file["file_url"] for file in assignment["files"]], [FILE_A])
        self.assertEqual(assignment["file_evidence"][1]["membership"], "absent")
        self.assertEqual(ledger["outcomes"], {"confirmed": 1})
        self.assertEqual(ALIAS["network_candidates"], row["network_candidates"])

    def test_complete_membership_in_colisted_files_confirms_a_set(self):
        row, _ = assign(membership(b="present"))
        registered, = row["confirmed_networks"]
        self.assertEqual(registered["status"], "confirmed_set")
        self.assertEqual(len(registered["files"]), 2)
        row, _ = assign(membership(b="present"), [index_set(FILE_A), index_set(FILE_B, structure=1)])
        self.assertEqual(row["network_assignments"][0]["reason"], "remaining_files_not_colisted")
        self.assertFalse(row["confirmed_networks"])

    def test_unverified_alternative_keeps_assignment_unverified(self):
        row, _ = assign(membership(b="present", incomplete=True))
        self.assertEqual(row["network_assignments"][0]["reason"], "unverified_candidate_membership")
        self.assertFalse(row["confirmed_networks"])
        row, _ = assign(membership(no_digest=True))
        self.assertFalse(row["confirmed_networks"])

    def test_different_billing_pair_does_not_confirm(self):
        row, _ = assign(membership(), scope={"site_ids": [SITE], "pairs": [("000000000", PAIR[1])]})
        self.assertFalse(row["confirmed_networks"])

    def test_literal_wording_and_single_family_are_required(self):
        row, _ = assign(membership(), terms=[TERM | {"plan_name": "Omnia"}])
        self.assertEqual(row["network_assignments"][0]["reason"], "no_terminology_row")
        row, _ = assign(membership(), terms=[TERM | {"families": ["indemnity", "ppo"]}])
        self.assertEqual(row["network_assignments"][0]["reason"], "ambiguous_terminology")
        row, _ = assign(membership(), sets=[])
        self.assertEqual(row["network_assignments"][0]["reason"], "no_applicable_index_links")

    def test_horizon_links_keep_reporting_plan_file_sets_and_dates(self):
        def file(url, date, pointer):
            return {"unsigned_url": url, "filename_date": date, "current": True, "index_file_pointer": pointer}
        common = {"payer": "horizon", "index_sha256": SHA, "current_file_set_keys": ["OMT1", "OMT2"],
                  "plan_name": "OMNIA", "identity_status": "complete"}
        rows = horizon_family_links([
            common | {"plan_pointer": "/reporting_structure/0/reporting_plans/0",
                      "files": [file(FILE_A, "2026-11-02", "/reporting_structure/0/in_network_files/0"),
                                file(FILE_B, "2026-11-24", "/reporting_structure/0/in_network_files/1")]},
            common | {"plan_pointer": "/reporting_structure/1/reporting_plans/0",
                      "files": [file(FILE_B, "2026-11-02", "/reporting_structure/1/in_network_files/0")]},
        ], {"2026-11-02"})
        self.assertEqual([r["family"] for r in rows], ["omnia", "omnia"])
        self.assertEqual([[p["file_url"] for p in r["files"]] for r in rows], [[FILE_A], [FILE_B]])

    def test_highmark_family_requires_the_plan_code_on_its_linked_file(self):
        row = {"payer": "highmark", "identity_status": "complete", "status": "agreeing_local_code",
               "network_code": "000000123", "product_name": "PPO BLUE", "plan_name": "PPO BLUE:Highmark:378000000123",
               "index_sha256": SHA, "plan_pointer": "/reporting_structure/0/reporting_plans/0",
               "files": [{"filename_date": "2026-11-24", "file_code": code, "unsigned_url": url,
                          "index_file_pointer": f"/reporting_structure/0/in_network_files/{number}"}
                         for number, (code, url) in enumerate((("000000123", FILE_A), ("000000124", FILE_B)))]}
        link, = highmark_family_links([row], {"2026-11-24"})
        self.assertEqual(link["family"], "PPO BLUE")
        self.assertEqual([f["file_url"] for f in link["files"]], [FILE_A])

    def test_files_from_different_reporting_structures_cannot_form_a_confirmed_set(self):
        stitched = index_set(FILE_A, FILE_B)
        stitched["files"][1]["pointer"] = "/reporting_structure/1/in_network_files/0"
        with self.assertRaisesRegex(ValueError, "same reporting structure"):
            assign(membership(b="present"), [stitched])

    def test_one_index_file_pointer_cannot_identify_two_urls(self):
        first = index_set(FILE_A)
        second = index_set(FILE_B) | {"plan_pointer": "/reporting_structure/0/reporting_plans/1"}
        with self.assertRaisesRegex(ValueError, "conflicting file URL"):
            assign(membership(b="present"), [first, second])
