import unittest

from network_aliases import alias_evidence, candidate_inputs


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


class NetworkAliasTests(unittest.TestCase):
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
