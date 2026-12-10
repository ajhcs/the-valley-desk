import unittest

from network_aliases import HERE, alias_evidence, candidate_inputs, joined_network_inputs, jsonl, reviewed_context


def hospital(name, payer="highmark", status="matched", scope=True, source="hospital", candidates=(), payer_text=None):
    row = {
        "payer_name": payer_text or payer or "Conflicting alias", "plan_name": name, "payer": payer, "status": status,
        "line": "commercial" if scope else "other", "in_payer_file_scope": scope,
        "files": 1, "candidates": list(candidates),
    }
    observation = {"payer_name": row["payer_name"], "plan_name": name, "source_sha256": source}
    return row, observation


def file_row(url, family, labels):
    return {
        "index_sha256": "publisher-index", "unsigned_url": url,
        "retained_payload": {
            "family": family, "payload_sha256": "payload",
            "embedded_labels": {name: f"/provider_references/0/network_name/{i}" for i, name in enumerate(labels)},
        },
    }


def plan_row(key, name):
    return {
        "plan_key": key, "plan_name": name, "index_sha256": "publisher-index",
        "issuer_name": "Publisher", "identity_status": "complete",
    }


def join_file(code, network, *, url=None, file_set_key=None, verified=True):
    key = file_set_key or code
    return {
        "unsigned_url": url or f"https://fixture.invalid/{key}/part-one.json.gz",
        "index_file_pointer": "/reporting_structure/0/in_network_files/1",
        "file_code": code,
        "file_codes": [code],
        "file_set_key": key,
        "file_set_keys": [key],
        "current": True,
        "label_status": "single_label" if verified else "unread",
        "embedded_labels": {network: "/provider_references/0/network_name/0"} if verified else {},
        "payload_sha256": "synthetic-digest" if verified else None,
        "provider_references_complete": verified,
        "read_complete": verified,
    }


def join_plan(payer, number, name, files, *, status=None, code=None):
    return {
        "payer": payer,
        "plan_key": f"plan-{number}",
        "plan_name": name,
        "product_name": name.split(":")[0],
        "index_sha256": "publisher-index",
        "plan_pointer": f"/reporting_structure/{number}/reporting_plans/0",
        "identity_status": "complete",
        "status": status or ("agreeing_local_code" if payer == "highmark" else "current_file_links"),
        "network_code": code,
        "files": files,
    }


def original_reviewed_alias():
    decision = next(row for row in jsonl(HERE / "reviewed.jsonl")
                    if (row["payer_name"], row["plan_name"]) == ("IBC", "JCC001 PPO"))
    alias, _ = hospital(decision["plan_name"], payer=decision["payer"],
                        payer_text=decision["payer_name"], status="reviewed")
    comparison = {
        **decision["rate_comparison"], "source_url": decision["source_url"], "basis": decision["basis"],
    }
    return alias | {"rate_comparison": comparison}, comparison


class NetworkAliasTests(unittest.TestCase):
    def test_reviewed_fixed_offset_context_retains_original_panel_basis(self):
        alias, comparison = original_reviewed_alias()
        source = comparison["hospital_source_sha256"]
        context, = reviewed_context(alias, ["unrelated-hospital-source", source])
        self.assertEqual(context["hospital_source_sha256"], source)
        self.assertEqual(context["fixed_offset"], comparison["fixed_offset"])
        self.assertEqual(context["payer_file_scope"], "other-blue-members")
        self.assertIn("reviewed_comparison_basis", context.keys())
        basis = context["reviewed_comparison_basis"]
        self.assertEqual(basis, comparison["basis"])
        for phrase in ("group 362779", "October 31, 2026", "September 15",
                       "eight of ten comparable MS-DRGs", "cause is unidentified"):
            self.assertIn(phrase, basis)

    def test_copied_fixed_offset_cannot_escape_original_reviewed_scope(self):
        alias, comparison = original_reviewed_alias()
        source = comparison["hospital_source_sha256"]
        alternate_aliases = {
            "hospital plan name": {"plan_name": "Other PPO"},
            "hospital payer name": {"payer_name": "IBC Affiliate"},
            "canonical payer": {"payer": "highmark"},
            "review status": {"status": "matched"},
            "line": {"line": "exchange"},
            "file scope": {"in_payer_file_scope": False},
        }
        alternate_evidence = {
            "payer index source": {"source_url": "https://fixture.invalid/interplan"},
            "payer file scope": {"payer_file_scope": "own-members"},
            "network label": {"compared_network": "Other PPO"},
            "reviewed assessment": {"assessment": "different-network"},
            "reviewed basis": {"basis": "A different scope."},
            "offset qualifier": {"fixed_offset": comparison["fixed_offset"] | {"approximate": False}},
        }
        unapproved = [
            (change, alias | alternative, [source]) for change, alternative in alternate_aliases.items()
        ] + [
            (change, alias | {"rate_comparison": comparison | alternative}, [source])
            for change, alternative in alternate_evidence.items()
        ]
        different_hospital = "unrelated-hospital-source"
        unapproved.append((
            "hospital digest",
            alias | {"rate_comparison": comparison | {"hospital_source_sha256": different_hospital}},
            [different_hospital],
        ))
        for change, alternate, scopes in unapproved:
            with self.subTest(change=change):
                for context in reviewed_context(alternate, scopes):
                    self.assertNotIn("fixed_offset", context.keys())
                    self.assertNotIn("payer_file_scope", context.keys())
                    self.assertNotIn("reviewed_comparison_basis", context.keys())

    def test_horizon_unread_alternative_does_not_yield_singleton(self):
        tier1 = join_file("OMT1", "OMNIA tier one")
        unread_tier = join_file("OMT2", "Unobserved tier", verified=False)
        plan = join_plan("horizon", 1, "OMNIA", [tier1, unread_tier])
        alias, observed = hospital("OMNIA", payer="horizon")
        rows, _, counts = alias_evidence(
            [alias], [observed], candidate_inputs([], [], []), joined_network_inputs([plan]),
        )
        row, = rows
        self.assertEqual(row["outcome"], "incomplete_candidate_scope")
        self.assertEqual(row["reason"], "unresolved_linked_network_files")
        self.assertEqual([lead["network_label"] for lead in row["network_candidates"]], ["OMNIA tier one"])
        self.assertEqual(row["confirmed_networks"], [])
        self.assertEqual(row["unresolved_network_files"], [{
            "index_sha256": plan["index_sha256"],
            "unsigned_url": unread_tier["unsigned_url"],
            "file_set_keys": ["OMT2"],
            "label_status": "unread",
            "index_file_pointers": [unread_tier["index_file_pointer"]],
            "plan_pointers": [plan["plan_pointer"]],
        }])
        self.assertEqual(counts["payers"]["horizon"]["outcomes"],
                         {"incomplete_candidate_scope": 1, "one_confirmed": 0})

    def test_highmark_unread_agreeing_code_file_does_not_yield_singleton(self):
        local_code = "000008010"
        first = join_file(local_code, "PremierBlue Shield")
        unread_url = "https://fixture.invalid/part-two.json.gz"
        unread = join_file(local_code, "Unobserved label", url=unread_url, verified=False)
        plan = join_plan("highmark", 1, "PPO BLUE:Issuer:378000008010", [first, unread], code=local_code)
        alias, observed = hospital("PPO Blue")
        indexes = candidate_inputs([], [], [])
        rows, _, _ = alias_evidence([alias], [observed], indexes, joined_network_inputs([plan]))
        self.assertEqual(rows[0]["outcome"], "incomplete_candidate_scope")
        self.assertEqual(rows[0]["unresolved_network_files"][0]["unsigned_url"], unread_url)
        self.assertEqual(len(rows[0]["network_candidates"]), 1)

        plan["files"][1] = join_file(local_code, "PremierBlue Shield", url=unread_url)
        rows, _, _ = alias_evidence([alias], [observed], indexes, joined_network_inputs([plan]))
        self.assertEqual(rows[0]["outcome"], "one_unconfirmed")
        self.assertEqual(rows[0]["network_candidates"][0]["source_file_count"], 2)
        self.assertFalse(rows[0].get("unresolved_network_files"))

    def test_horizon_named_tier_and_historical_scope_exclude_unread_files(self):
        tier1 = join_file("OMT1", "OMNIA tier one")
        unread_tier = join_file("OMT2", "Unobserved tier", verified=False)
        historical = join_file("OMT1", "Unobserved historical label",
                               url="https://fixture.invalid/previous.html", verified=False)
        historical["current"] = False
        plan = join_plan("horizon", 1, "OMNIA", [tier1, unread_tier, historical])
        alias, observed = hospital("OMNIA Tier 1", payer="horizon")
        rows, _, _ = alias_evidence(
            [alias], [observed], candidate_inputs([], [], []), joined_network_inputs([plan]),
        )
        self.assertEqual(rows[0]["outcome"], "one_unconfirmed")
        self.assertFalse(rows[0].get("unresolved_network_files"))

    def test_highmark_products_follow_agreeing_codes_without_a_network_text_join(self):
        premier = join_file("000008010", "PremierBlue Shield")
        narrow = join_file("000009020", "Different Network")
        other = join_file("000008010", "Contradicted network", url="https://fixture.invalid/conflict")
        unread = join_file("000008091", "Speculative network", verified=False)
        joins = [
            join_plan("highmark", 1, "PPO BLUE:Issuer:378000008010", [premier], code="000008010"),
            join_plan("highmark", 2, "PPO BLUE:Issuer:378000009020", [narrow], code="000009020"),
            join_plan("highmark", 3, "PPO BLUE:Issuer:378000008091", [other], status="conflicting_local_code",
                      code="000008091"),
            join_plan("highmark", 4, "PPO BLUE:Issuer:378000008091", [unread], code="000008091"),
        ]
        aliases, observed = zip(hospital("Highmark PPO Blue"), hospital("PremierBlue Shield"))
        old = candidate_inputs([], [file_row("https://fixture.invalid/old", "highmark-pa", ["PremierBlue Shield"])], [])
        rows, _, counts = alias_evidence(aliases, observed, old, joined_network_inputs(joins))
        outcomes = {row["hospital_plan_name"]: row for row in rows}
        self.assertEqual(outcomes["PremierBlue Shield"]["outcome"], "none")
        coded = outcomes["Highmark PPO Blue"]
        self.assertEqual(coded["outcome"], "several_candidates")
        self.assertEqual({lead["network_label"] for lead in coded["network_candidates"]},
                         {"PremierBlue Shield", "Different Network"})
        self.assertEqual(len(coded["candidate_index_plans"]), 4)
        self.assertFalse(coded["confirmed_networks"])
        witness = next(lead["evidence"][0] for lead in coded["network_candidates"]
                       if lead["network_label"] == "PremierBlue Shield")
        self.assertEqual(witness["product_name"], "PPO BLUE")
        self.assertEqual(witness["network_code"], "000008010")
        self.assertEqual(witness["unsigned_url"], premier["unsigned_url"])
        self.assertEqual(witness["index_file_pointer"], premier["index_file_pointer"])
        self.assertEqual(witness["plan_pointer"], joins[0]["plan_pointer"])
        self.assertEqual(witness["provider_label_pointer"], premier["embedded_labels"]["PremierBlue Shield"])
        self.assertEqual(counts["payers"]["highmark"]["resolved_aliases"], 2)

    def test_horizon_managed_and_omnia_follow_exact_file_set_families(self):
        mcgn, mcex = join_file("MGCN", "Managed general"), join_file("MCEX", "Managed exchange")
        tier1, tier2 = join_file("OMT1", "OMNIA tier one"), join_file("OMT2", "OMNIA tier two")
        unread = join_file("AEPO", "Unverified", verified=False)
        joins = [
            join_plan("horizon", 1, "Similar names", [mcgn]),
            join_plan("horizon", 2, "Similar names", [mcex]),
            join_plan("horizon", 3, "Different title", [mcgn]),
            join_plan("horizon", 4, "Product title", [tier1, tier2]),
            join_plan("horizon", 5, "Advantage EPO", [unread]),
        ]
        aliases, observed = zip(*(
            hospital(name, payer="horizon")
            for name in ("Managed", "OMNIA", "OMNIA Tier 1", "All plans", "Advantage EPO", "Similar names")
        ))
        rows, _, counts = alias_evidence(aliases, observed, candidate_inputs([], [], []), joined_network_inputs(joins))
        names = {row["hospital_plan_name"]: row for row in rows}
        self.assertEqual({lead["network_label"] for lead in names["Managed"]["network_candidates"]},
                         {"Managed general", "Managed exchange"})
        self.assertEqual(names["Managed"]["context"][-1]["hospital_terminology"]["ambiguity"], "broad")
        self.assertEqual(names["Similar names"]["outcome"], "several_candidates")
        self.assertEqual({
            tuple(witness["file_family_keys"])
            for lead in names["Similar names"]["network_candidates"] for witness in lead["evidence"]
        }, {("MGCN",), ("MCEX",)})
        self.assertEqual({lead["network_label"] for lead in names["OMNIA"]["network_candidates"]},
                         {"OMNIA tier one", "OMNIA tier two"})
        self.assertEqual(names["OMNIA"]["context"][-1]["hospital_terminology"]["ambiguity"], "tier_unspecified")
        self.assertEqual(names["OMNIA Tier 1"]["network_candidates"][0]["network_label"], "OMNIA tier one")
        self.assertEqual(names["OMNIA Tier 1"]["outcome"], "one_unconfirmed")
        self.assertEqual(names["All plans"]["outcome"], "none")
        self.assertEqual(names["Advantage EPO"]["outcome"], "none")
        self.assertEqual(names["Advantage EPO"]["candidate_index_plans"][0]["plan_key"], "plan-5")
        self.assertTrue(all(not row["confirmed_networks"] for row in rows))
        self.assertEqual(counts["payers"]["horizon"]["resolved_aliases"], 6)

    def test_join_bundle_preserves_independence_output_rows(self):
        alias, observed = hospital("Keystone HMO Proactive", payer="independence")
        files = [file_row("https://fixture.invalid/ibx", "independence", ["Independence HMO Proactive Preferred"])]
        indexes = candidate_inputs([], files, [])
        legacy, _, _ = alias_evidence([alias], [observed], indexes)
        revised, _, _ = alias_evidence([alias], [observed], indexes, joined_network_inputs([]))
        self.assertEqual(revised, legacy)

    def test_horizon_file_witness_keeps_one_verified_label_and_membership_is_not_confirmation(self):
        first = join_file("OMT1", "Preferred")
        first["provider_section_sha256"] = "verified-provider-section"
        first["membership"] = {"same_group_billing_pairs": 1}
        first["embedded_labels"]["Second label"] = "/provider_references/0/network_name/1"
        row = join_plan("horizon", 1, "OMNIA", [first])
        alias, observed = hospital("OMNIA", payer="horizon")
        indexes = candidate_inputs([], [], [])
        with self.assertRaisesRegex(ValueError, "single Horizon network label"):
            alias_evidence([alias], [observed], indexes, joined_network_inputs([row]))
        del first["embedded_labels"]["Second label"]
        rows, _, _ = alias_evidence([alias], [observed], indexes, joined_network_inputs([row]))
        lead = rows[0]["network_candidates"][0]
        self.assertFalse(rows[0]["confirmed_networks"])
        self.assertEqual(lead["status"], "candidate")
        self.assertEqual(lead["evidence"][0]["provider_section_sha256"], "verified-provider-section")

    def test_horizon_terminology_selects_family_without_removing_other_linked_files(self):
        aepo = join_file("AEPO", "Advantage EPO labeled network")
        mcgn = join_file("MGCN", "Managed general")
        incomplete = join_file("AEPO", "Unverified match")
        incomplete["provider_references_complete"] = False
        incomplete["read_complete"] = False
        row = join_plan("horizon", 1, "Advantage EPO", [aepo, mcgn, incomplete])
        alias, observed = hospital("Advantage EPO", payer="horizon")
        rows, _, _ = alias_evidence([alias], [observed], candidate_inputs([], [], []), joined_network_inputs([row]))
        self.assertEqual({lead["network_label"] for lead in rows[0]["network_candidates"]},
                         {"Advantage EPO labeled network", "Managed general"})
        for lead in rows[0]["network_candidates"]:
            self.assertIs(lead["evidence"][0]["provider_references_complete"], True)
            self.assertIs(lead["evidence"][0]["read_complete"], True)
            self.assertEqual(lead["evidence"][0]["file_family_keys"], ["AEPO", "MGCN"])

    def test_each_alias_keeps_its_scope_and_leads_never_confirm_a_network(self):
        plans = [plan_row("a", "Employer plan"), plan_row("g", "PPO"), plan_row("u", "Label-free plan")]
        files = [
            file_row("https://fixture.invalid/labels", "highmark-pa", ["Network One", "Network Two"]),
            file_row("https://fixture.invalid/label-free", "highmark-pa", []),
            file_row("https://fixture.invalid/interplan", "independence",
                     ["Independence HMO Proactive Preferred", "Independence HMO Proactive Enhanced"]),
        ]
        links = [
            {"index_sha256": "publisher-index", "plan_key": key, "unsigned_url": files[i]["unsigned_url"]}
            for key, i in (("a", 0), ("g", 0), ("u", 1))
        ]
        aliases, observations = zip(
            hospital("Employer plan"), hospital("Network One"), hospital("PPO"), hospital("Label-free plan"),
            hospital("Keystone HMO Proactive", payer="independence"),
            hospital("Ambiguous", payer=None, status="conflict", candidates=("independence", "other")),
            hospital("Network Two", scope=False),
        )
        rows, conflicts, counts = alias_evidence(aliases, observations, candidate_inputs(plans, files, links))
        by_name = {row["hospital_plan_name"]: row for row in rows}
        self.assertEqual(counts["aliases"], {"input": 7, "emitted": 6, "set_aside": {"unresolved_payer": 1}})
        self.assertEqual(by_name["Employer plan"]["outcome"], "several_candidates")
        self.assertEqual(by_name["Employer plan"]["candidate_index_plans"][0]["plan_key"], "a")
        self.assertEqual(by_name["Network One"]["outcome"], "one_unconfirmed")
        self.assertEqual(by_name["PPO"]["outcome"], "none")
        self.assertEqual(by_name["Network Two"]["reason"], "explicit_other_line")
        self.assertEqual(by_name["Label-free plan"]["outcome"], "none")
        self.assertEqual(by_name["Label-free plan"]["candidate_index_plans"][0]["plan_key"], "u")
        self.assertEqual(by_name["Keystone HMO Proactive"]["outcome"], "several_candidates")
        self.assertEqual(
            by_name["Keystone HMO Proactive"]["context"][0]["documented_tiers_without_matching_retained_label"],
            ["Standard"],
        )
        self.assertEqual(conflicts[0]["status"], "unresolved_payer")
        self.assertTrue(all(not row["confirmed_networks"] for row in rows))
        self.assertTrue(all(
            evidence["provider_label_pointer"] for row in rows
            for candidate in row["network_candidates"] for evidence in candidate["evidence"]
        ))

    def test_same_literal_plan_name_keeps_mixed_source_pair_outcomes(self):
        aliases, observations = zip(
            hospital("Network One"),
            hospital("Network One", scope=False, payer_text="Other Highmark alias"),
        )
        files = [file_row("https://fixture.invalid/network", "highmark-pa", ["Network One"])]
        rows, _, counts = alias_evidence(aliases, observations, candidate_inputs([], files, []))
        highmark = counts["payers"]["highmark"]
        self.assertEqual({row["outcome"] for row in rows}, {"one_unconfirmed", "none"})
        self.assertEqual(highmark["outcomes"], {"one_confirmed": 0, "one_unconfirmed": 1, "none": 1})
        self.assertEqual(highmark["literal_plan_name_rollup"], {
            "aliases_to_literal_names": {
                "input": 2, "emitted": 1, "set_aside": {"additional_alias_same_literal_name": 1},
            },
            "outcomes": {"mixed_alias_outcomes": 1},
        })


if __name__ == "__main__":
    unittest.main()
