from copy import deepcopy
import gzip
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from payer_network_membership import build_roster
from payer_index import index_tables
from schedule_world_assignment import (
    assign, check_assignments, check_candidate_scope, documented_membership, read_provider_file, read_snapshot,
)


SITE = "pa:123"
EIN = "123456789"
NPI = "1234567890"
UNKNOWN_NPI = "1234567891"
ISSUER = "horizon"
ORIGIN = "https://horizonblue.sapphiremrfhub.com"
INDEX = f"{ORIGIN}/2026-12-01_horizon-index.json"
OLD = f"{ORIGIN}/2026-11-02_example_OMT1_in-network-rates_1_of_1.json.gz"
NEW = f"{ORIGIN}/2026-11-24_example_OMT2_in-network-rates_1_of_1.json.gz"
PPO = f"{ORIGIN}/2026-11-02_example_PPO-Horizon-Healthcare-Services-Inc_TRAD_in-network-rates.json.gz"
HOSPITAL = {
    "hospital_sha256": "a" * 64, "hospital_posted_on": "2026-10-15",
    "source_url": "https://hospital.example/price.json",
    "site_ids": [SITE], "billing_pairs": [[EIN, NPI]],
    "payer_name": "Horizon", "plan_name": "Literal Omnia",
}
TERM = {
    "payer": ISSUER, "payer_name": "Horizon", "plan_name": "Literal Omnia",
    "families": ["omnia"], "sources": [{"url": INDEX, "detail": "Cited plan wording"}],
}
IDENTITY = {"issuer_name": "Example Health", "plan_id_type": "HIOS", "plan_id": "P1234",
            "plan_market_type": "group", "plan_sponsor_name": "Employer"}


def plan(name="Test Group Plan", **identity):
    return {"plan_name": name, **IDENTITY, **identity}


def entry(plans, *files):
    return {"reporting_plans": plans, "in_network_files": [{"location": url} for url in files]}


def snapshot(*entries, issuer=ISSUER, versioned=True):
    document = {"reporting_entity_name": "Example Publisher", "last_updated_on": "2026-11-29",
                "reporting_structure": entries}
    if versioned:
        document["version"] = "2.1.0"
    raw = json.dumps(document).encode("utf-8")
    return read_snapshot(raw, issuer=issuer, url=INDEX, sha256=sha256(raw).hexdigest(), posted_on="2026-12-01")


def reference(group_id, name, *, ein=EIN, npi=NPI):
    return {"provider_group_id": group_id, "network_name": [name],
            "provider_groups": [{"tin": {"type": "ein", "value": ein}, "npi": [npi]}]}


class ScheduleWorldAssignmentTests(unittest.TestCase):
    def setUp(self):
        self.roster = build_roster(
            [{"site_id": SITE, "in_hospital_denominator": True, "state": "PA"}],
            [{"site_id": SITE, "namespace": "ein", "identifier": EIN},
             {"site_id": SITE, "namespace": "npi", "identifier": NPI}],
            source_hashes={"roster_sites_sha256": "b" * 64, "roster_identifiers_sha256": "c" * 64},
        )
        self.work = TemporaryDirectory()
        self.addCleanup(self.work.cleanup)

    def provider(self, url, *refs, version=None, in_network=(), issuer=ISSUER):
        payload = {"reporting_entity_name": "Example Health", "last_updated_on": "2026-11-24",
                   "provider_references": refs, "in_network": list(in_network)}
        raw = gzip.compress(json.dumps(payload).encode("utf-8"), mtime=0)
        path = Path(self.work.name) / "provider.json.gz"
        path.write_bytes(raw)
        return read_provider_file(path, url=url, issuer=issuer, sha256=version or sha256(raw).hexdigest(),
                                  roster=self.roster)

    def derive(self, index, providers=None, terms=None):
        result, = assign(index, [HOSPITAL], [TERM] if terms is None else terms,
                         {} if providers is None else providers, self.roster)
        return result

    def test_full_index_candidate_scope_and_independent_dates(self):
        later_plan = plan("Test Individual Plan", plan_id="Q0070", plan_market_type="individual")
        index = snapshot(entry([plan()], OLD), entry([later_plan], NEW), entry([plan("Not OMNIA")], PPO))
        evidence = {OLD: self.provider(OLD, reference(11, "OMNIA Group")),
                    NEW: self.provider(NEW, reference(12, "OMNIA Individual", ein="202020202"))}
        broad = self.derive(index, evidence)
        self.assertEqual(broad["status"], "confirmed_file")
        self.assertEqual(broad["selected_files"], [OLD])
        self.assertEqual({item["url"] for item in broad["candidates"]}, {OLD, NEW})
        self.assertEqual(broad["snapshot"]["posted_on"], "2026-12-01")
        self.assertEqual(broad["snapshot"]["publisher_updated_on"], "2026-11-29")
        self.assertEqual(broad["hospital"]["posted_on"], "2026-10-15")
        self.assertEqual(broad["candidates"][0]["file_version"]["payload_updated_on"], "2026-11-24")
        exact_term = TERM | {"index_plan_identity": IDENTITY, "index_plan_name": "Test Group Plan"}
        exact = self.derive(index, evidence, [exact_term])
        self.assertEqual([item["url"] for item in exact["candidates"]], [OLD])
        self.assertEqual(exact["supporting_plan_pointers"], ["/reporting_structure/0/reporting_plans/0"])
        check_assignments([broad], index, [HOSPITAL], [TERM], evidence, self.roster)
        for key, bad in (("candidates", broad["candidates"][1:]), ("selected_files", [NEW]),
                         ("snapshot", broad["snapshot"] | {"posted_on": "2026-11-24"})):
            with self.subTest(field=key), self.assertRaisesRegex(ValueError, "differs"):
                check_assignments([broad | {key: bad}], index, [HOSPITAL], [TERM], evidence, self.roster)

    def test_every_candidate_state_is_derived_over_exact_colisting(self):
        index = snapshot(entry([plan(), plan("Same file set", plan_id="Other")], OLD, NEW))
        present = self.provider(OLD, reference(11, "Group"))
        other = self.provider(NEW, reference(12, "Tier Two"))
        absent_old = self.provider(OLD, reference(13, "Elsewhere", ein="202020202"))
        absent_new = self.provider(NEW, reference(14, "Elsewhere", ein="202020202"))
        for providers, expected in [
            ({OLD: present, NEW: other}, "confirmed_set"),
            ({OLD: present}, "unverified"),
            ({OLD: absent_old}, "unverified"),
            ({OLD: absent_old, NEW: absent_new}, "all_excluded"),
            ({OLD: present, NEW: absent_new}, "confirmed_file"),
            ({}, "unverified"),
        ]:
            with self.subTest(outcome=expected, count=len(providers)):
                actual = self.derive(index, providers)
                self.assertEqual(actual["status"], expected)
        self.assertEqual(len(self.derive(index, {OLD: present, NEW: other})["supporting_plan_pointers"]), 2)
        split = snapshot(entry([plan()], OLD), entry([plan(plan_id="Q77")], NEW))
        self.assertEqual(self.derive(split, {OLD: present, NEW: other})["status"], "ambiguous")

    def test_one_possible_file_needs_complete_positive_evidence(self):
        index = snapshot(entry([plan()], OLD))
        source = self.provider(OLD, reference(11, "Network", npi=UNKNOWN_NPI))
        receipt = self.derive(index, {OLD: source})
        self.assertEqual((receipt["status"], receipt["candidates"][0]["reason"]),
                         ("unverified", "listed_ein_without_admitted_pair"))
        external = self.provider(OLD, reference(11, "Network"), {"location": "https://example.com/group"})
        receipt = self.derive(index, {OLD: external})
        self.assertEqual((receipt["status"], receipt["candidates"][0]["reason"]),
                         ("unverified", "unverified_provider_section"))
        with self.assertRaisesRegex(ValueError, "exact indexed"):
            self.derive(index, {OLD: self.provider(NEW, reference(11, "Other source"))})

    def test_unusable_index_link_and_ambiguous_documentary_name_do_not_confirm(self):
        source = self.provider(OLD, reference(11, "Network"))
        index = snapshot(entry([plan()], OLD, "file:///unusable.json.gz"))
        unverified = self.derive(index, {OLD: source})
        self.assertEqual((unverified["status"], unverified["reason"]),
                         ("unverified", "unusable_index_file_link"))
        index = snapshot(entry([plan(), plan(plan_id="Q003")], OLD))
        named = TERM | {"index_plan_name": "Test Group Plan"}
        self.assertEqual(self.derive(index, {OLD: source}, [named])["reason"],
                         "documented_plan_name_does_not_resolve_one_identity")

    def test_occurrence_with_only_unusable_links_cannot_disappear_from_family_scope(self):
        evidence = {OLD: self.provider(OLD, reference(11, "Network"))}
        for title in ("OMNIA group variant", "Unclassified plan"):
            index = snapshot(entry([plan()], OLD),
                             entry([plan(title, plan_id="variant")], "file:///bad-network-file"))
            with self.subTest(title=title):
                receipt = self.derive(index, evidence)
                self.assertEqual(receipt["status"], "unverified")
                self.assertEqual(receipt["unusable_file_pointers"],
                                 ["/reporting_structure/1/in_network_files/0"])
                self.assertEqual(len(receipt["scoped_plan_occurrences"]), 2)
        distinct = snapshot(entry([plan()], OLD),
                            entry([plan("Horizon Indemnity", plan_id="variant")], "file:///bad-network-file"))
        self.assertEqual(self.derive(distinct, evidence)["status"], "confirmed_file")

    def test_exact_scope_preserves_issuer_and_holds_incomplete_identity(self):
        evidence = {OLD: self.provider(OLD, reference(11, "Group"))}
        external = entry([plan(issuer_name="Different legal issuer")], NEW)
        scoped = TERM | {"index_plan_identity": IDENTITY, "index_plan_name": "Test Group Plan"}
        index = snapshot(entry([plan()], OLD), external)
        self.assertEqual(self.derive(index, evidence, [scoped])["selected_files"], [OLD])
        literal = TERM | {"index_plan_name": "Test Group Plan"}
        self.assertEqual(self.derive(index, evidence, [literal])["status"], "unverified")
        incomplete = plan()
        del incomplete["issuer_name"]
        held = snapshot(entry([plan()], OLD), external, entry([incomplete], NEW))
        receipt = self.derive(held, evidence, [scoped])
        self.assertEqual(receipt["status"], "unverified")
        self.assertEqual(receipt["reason"], "incomplete_index_identity_could_be_in_scope")
        self.assertEqual({candidate["url"] for candidate in receipt["candidates"]}, {OLD, NEW})

    def test_group_scope_keeps_each_matched_reference_network(self):
        index = snapshot(entry([plan()], OLD))
        source = self.provider(OLD, reference(1, "PPO"), reference(2, "PPO"), reference(3, "Alternate"))
        receipt = self.derive(index, {OLD: source})
        groups = receipt["candidates"][0]["matched_groups"]
        self.assertEqual([group["group_id"] for group in groups], ["1", "2", "3"])
        self.assertEqual([next(iter(group["networks"].values())) for group in groups],
                         [f"/provider_references/{i}/network_name/0" for i in range(3)])
        self.assertEqual(len(receipt["candidates"][0]["network_labels"]), 2)
        self.assertEqual(receipt, json.loads(json.dumps(receipt)))

    def test_pinned_revision_roster_and_documented_scope_are_required(self):
        index = snapshot(entry([plan()], OLD))
        with self.assertRaisesRegex(ValueError, "compressed file"):
            self.provider(OLD, reference(1, "Network"), version="a" * 64)
        with self.assertRaisesRegex(ValueError, "Duplicate hospital"):
            assign(index, [HOSPITAL, HOSPITAL], [TERM], {}, self.roster)
        with self.assertRaisesRegex(ValueError, "outside its admitted roster"):
            assign(index, [HOSPITAL | {"billing_pairs": [[EIN, UNKNOWN_NPI]]}], [TERM], {}, self.roster)
        self.assertEqual(self.derive(index, terms=[])["status"], "unmapped")
        self.assertEqual(self.derive(index, terms=[TERM | {"families": ["managed_care"]}])["status"], "no_candidates")
        term = deepcopy(TERM)
        term["sources"] = []
        with self.assertRaisesRegex(ValueError, "documentary sources"):
            self.derive(index, terms=[term])

    def test_qcc_generic_ppo_plan_is_retained_without_issuer_level_plan_identity(self):
        row = plan("COMMERCIAL PPO")
        del row["issuer_name"]
        index = snapshot(entry([row, row | {"plan_id": "Other"}], OLD, NEW), issuer="independence", versioned=False)
        term = TERM | {"payer": "independence", "families": ["personal_choice_ppo"]}
        receipt = self.derive(index, terms=[term])
        self.assertEqual(receipt["status"], "unverified")
        self.assertEqual(len(receipt["candidates"]), 2)
        self.assertTrue(all(row["identity"] is None for row in receipt["scoped_plan_occurrences"]))
        self.assertEqual(len(receipt["scoped_plan_occurrences"]), 2)
        self.assertIsNone(receipt["snapshot"]["schema_version"])

    def test_horizon_hmo_literal_plan_rows_keep_undated_linked_files(self):
        no_release_date = f"{ORIGIN}/network-rates.json.gz"
        index = snapshot(entry([plan("Horizon HMO")], no_release_date), entry([plan()], OLD))
        receipt = self.derive(index, terms=[TERM | {"families": ["hmo"]}])
        self.assertEqual(receipt["status"], "unverified")
        self.assertEqual([candidate["url"] for candidate in receipt["candidates"]], [no_release_date])

    def test_documentary_locator_preserves_fragment_without_changing_file_identity(self):
        citation = "https://publisher.example/terms.pdf#page=8"
        index = snapshot(entry([plan()], OLD))
        term = TERM | {"sources": [{"url": citation}]}
        receipt = self.derive(index, terms=[term])
        self.assertEqual(receipt["terminology"]["sources"], term["sources"])
        with self.assertRaisesRegex(ValueError, "exact unsigned"):
            documented_membership(index, f"{OLD}#page=8", None, HOSPITAL, self.roster)

    def test_documented_comparison_verifies_membership_for_outside_family_indexed_file(self):
        index = snapshot(entry([plan()], OLD), entry([plan("Outside family")], PPO))
        provider = self.provider(PPO, reference(11, "PPO Group"))
        self.assertEqual([row["url"] for row in self.derive(index)["candidates"]], [OLD])
        receipt = documented_membership(index, PPO, provider, HOSPITAL, self.roster)
        self.assertEqual(receipt["membership"], "true")
        self.assertEqual(receipt["index_links"], [{"plan_pointer": "/reporting_structure/1/reporting_plans/0",
                                                   "file_pointer": "/reporting_structure/1/in_network_files/0"}])
        with self.assertRaisesRegex(ValueError, "absent from the pinned snapshot"):
            documented_membership(index, NEW, None, HOSPITAL, self.roster)

    def test_all_nine_two_file_membership_states_over_one_colisted_set(self):
        index = snapshot(entry([plan(), plan("Same file set", plan_id="Other")], OLD, NEW))
        states = {
            "true": {OLD: self.provider(OLD, reference(11, "Group")),
                     NEW: self.provider(NEW, reference(12, "Group"))},
            "false": {OLD: self.provider(OLD, reference(13, "Elsewhere", ein="202020202")),
                      NEW: self.provider(NEW, reference(14, "Elsewhere", ein="202020202"))},
            "unknown": {},
        }
        expected = {
            ("true", "true"): "confirmed_set", ("true", "false"): "confirmed_file",
            ("true", "unknown"): "unverified", ("false", "true"): "confirmed_file",
            ("false", "false"): "all_excluded", ("false", "unknown"): "unverified",
            ("unknown", "true"): "unverified", ("unknown", "false"): "unverified",
            ("unknown", "unknown"): "unverified",
        }
        for (old, new), outcome in expected.items():
            providers = {url: states[state][url] for url, state in ((OLD, old), (NEW, new))
                         if url in states[state]}
            with self.subTest(old=old, new=new):
                receipt = self.derive(index, providers)
                self.assertEqual(receipt["status"], outcome)
                self.assertEqual([row["membership"] for row in receipt["candidates"]], [old, new])

    def test_exact_identity_applies_within_the_documented_family(self):
        hmo = "https://ibx.example/keystone-hmo.json.gz"
        ppo = "https://ibx.example/personal-choice-ppo.json.gz"
        literal = "https://ibx.example/employer-plan.json.gz"
        index = snapshot(entry([plan("Keystone HMO")], hmo), entry([plan("Personal Choice PPO")], ppo),
                         issuer="independence")
        evidence = {hmo: self.provider(hmo, reference(1, "HMO", ein="202020202"), issuer="independence"),
                    ppo: self.provider(ppo, reference(2, "PPO"), issuer="independence")}
        term = TERM | {"payer": "independence", "families": ["keystone_hmo"], "index_plan_identity": IDENTITY}
        receipt = self.derive(index, evidence, [term])
        self.assertEqual(receipt["status"], "all_excluded")
        self.assertEqual([row["url"] for row in receipt["candidates"]], [hmo])
        self.assertEqual([row["plan_name"] for row in receipt["scoped_plan_occurrences"]], ["Keystone HMO"])
        check_assignments([receipt], index, [HOSPITAL], [term], evidence, self.roster)
        # A literal title is not a recognized family, so the exact identity keeps it in scope.
        titled = snapshot(entry([plan("Keystone HMO")], hmo), entry([plan("Employer plan")], literal),
                          issuer="independence")
        held = self.derive(titled, {hmo: evidence[hmo]}, [term])
        self.assertEqual({row["url"] for row in held["candidates"]}, {hmo, literal})
        self.assertEqual(held["status"], "unverified")

    def test_e4_rejects_a_candidate_outside_the_documented_family(self):
        hmo = "https://ibx.example/keystone-hmo.json.gz"
        ppo = "https://ibx.example/personal-choice-ppo.json.gz"
        index = snapshot(entry([plan("Keystone HMO")], hmo), entry([plan("Personal Choice PPO")], ppo),
                         issuer="independence")
        term = TERM | {"payer": "independence", "families": ["keystone_hmo"], "index_plan_identity": IDENTITY}
        receipt = self.derive(index, terms=[term])
        check_candidate_scope(receipt, index)
        widened = deepcopy(receipt)
        widened["candidates"].append(widened["candidates"][0] | {"url": ppo})
        with self.assertRaisesRegex(ValueError, "E4: candidate receipt"):
            check_candidate_scope(widened, index)
        extra = deepcopy(receipt)
        extra["scoped_plan_occurrences"].append({"pointer": "/reporting_structure/1/reporting_plans/0"})
        with self.assertRaisesRegex(ValueError, "E4: plan occurrence receipt"):
            check_candidate_scope(extra, index)
        with self.assertRaisesRegex(ValueError, "E4"):
            check_assignments([widened], index, [HOSPITAL], [term], {}, self.roster)

    def test_occurrence_with_unknown_family_stays_in_scope_when_its_link_is_usable(self):
        uncoded = f"{ORIGIN}/network-rates.json.gz"
        evidence = {OLD: self.provider(OLD, reference(11, "Network"))}
        for title in ("OMNIA group variant", "Unclassified plan"):
            index = snapshot(entry([plan()], OLD), entry([plan(title, plan_id="variant")], uncoded))
            with self.subTest(title=title):
                receipt = self.derive(index, evidence)
                self.assertEqual({row["url"] for row in receipt["candidates"]}, {OLD, uncoded})
                self.assertEqual(receipt["status"], "ambiguous")
                check_candidate_scope(receipt, index)
        named = snapshot(entry([plan("Horizon Indemnity", plan_id="variant")], uncoded), entry([plan()], OLD))
        self.assertEqual(self.derive(named, evidence)["status"], "confirmed_file")
        highmark = snapshot(entry([plan("Unparsed plan title")], "https://highmark.example/rates.json.gz"),
                            issuer="highmark")
        term = TERM | {"payer": "highmark", "families": ["PPO Blue"]}
        self.assertEqual(len(self.derive(highmark, terms=[term])["candidates"]), 1)

    def test_unread_or_unreadable_provider_groups_leave_membership_unknown(self):
        index = snapshot(entry([plan()], OLD))
        inline = [{"negotiation_arrangement": "ffs", "name": "Case", "billing_code_type": "MS-DRG",
                   "billing_code": "470", "negotiated_rates": [{
                       "provider_groups": [{"tin": {"type": "ein", "value": EIN}, "npi": [NPI]}],
                       "negotiated_prices": [{"negotiated_type": "negotiated", "negotiated_rate": 10,
                                              "expiration_date": "9999-12-31", "billing_class": "institutional",
                                              "setting": "inpatient"}]}]}]
        other = reference(1, "Other", ein="202020202")
        cases = {
            "inline": self.provider(OLD, other, in_network=inline),
            "type": self.provider(OLD, other | {"provider_groups": [{"tin": {"type": "EIN", "value": EIN},
                                                                      "npi": [NPI]}]}),
            "value": self.provider(OLD, other | {"provider_groups": [{"tin": {"type": "ein", "value": "12 3456789"},
                                                                       "npi": [NPI]}]}),
        }
        for name, source in cases.items():
            with self.subTest(case=name):
                receipt = self.derive(index, {OLD: source})
                self.assertEqual((receipt["status"], receipt["candidates"][0]["membership"],
                                  receipt["candidates"][0]["reason"]),
                                 ("unverified", "unknown", "provider_groups_not_fully_read"))
        npi_tin = self.provider(OLD, other | {"provider_groups": [{"tin": {"type": "npi", "value": NPI},
                                                                    "npi": [NPI]}]})
        self.assertEqual(self.derive(index, {OLD: npi_tin})["status"], "all_excluded")

    def test_unversioned_index_is_accepted_only_by_the_schedule_world_reader(self):
        document = {"reporting_entity_name": "QCC", "reporting_structure": []}
        with self.assertRaisesRegex(ValueError, "CMS v2"):
            index_tables(document, {"sha256": "a" * 64}, {})
        index_tables(document, {"sha256": "a" * 64}, {}, allow_unversioned=True)
        for version in ("1.0.0", ""):
            with self.subTest(version=version), self.assertRaisesRegex(ValueError, "CMS v2"):
                index_tables(document | {"version": version}, {"sha256": "a" * 64}, {}, allow_unversioned=True)


if __name__ == "__main__":
    unittest.main()
