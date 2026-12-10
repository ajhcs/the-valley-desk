import unittest

from index_network_joins import highmark_joins, horizon_joins, horizon_label_evidence
from payer_index import index_tables


def plan(name):
    return {"plan_name": name, "issuer_name": "Fixture", "plan_id_type": "ein",
            "plan_id": "000000001", "plan_market_type": "group"}


def entry(name, files):
    return {"reporting_plans": [plan(name)], "in_network_files": files}


def local(code, part=1, host="mrfdata.hmhs.com", description="Local In-Network Negotiated Rates File"):
    return {"description": description,
            "location": f"https://{host}/2026-11-25_{code}_in-network-rates_{part}.json.gz"}


def horizon(filename):
    return {"location": f"https://horizonblue.sapphiremrfhub.com/{filename}"}


def tables(entries, index_id, payloads=None):
    doc = {"reporting_structure": entries, "version": "2.0.0"}
    return doc, index_tables(doc, {"sha256": "fixture", "index_id": index_id}, payloads or {})


def receipt(file, labels, complete=True):
    return {
        "source_url": file["location"], "acquisition_url": file["location"],
        "acquisition_status": "accepted",
        "provider_references_complete": complete, "read_complete": False,
        "network_labels": {label: f"/provider_references/{i}/network_name/0" for i, label in enumerate(labels)},
    }


class CodeAndHostedFileJoinTests(unittest.TestCase):
    def test_label_scope_unknown_or_rejected_cannot_supply_embedded_labels(self):
        source_file = horizon("fixture.json.gz")
        unresolved = receipt(source_file, ["Provisional"]) | {"network_status": "unknown"}
        self.assertEqual(horizon_label_evidence(unresolved)["label_status"], "provider_scope_unresolved")
        self.assertFalse(horizon_label_evidence(unresolved)["embedded_labels"])
        rejected = receipt(source_file, ["Provisional"]) | {"acquisition_status": "set_aside"}
        self.assertEqual(horizon_label_evidence(rejected)["label_status"], "acquisition_set_aside")
        self.assertFalse(horizon_label_evidence(rejected)["embedded_labels"])

    def test_highmark_counts_one_file_set_and_retains_conflict_locators(self):
        code = "000000321"
        name = f"Product:Highmark, Inc.:378{code}"
        retained = local(code, 1)["location"]
        document, table = tables([
            entry(name, [local(code, 1), local(code, 2), local("000000246", description="National")]),
            entry(name, [local("000000123")]),
            entry(name, [local(code), local("000000123")]),
            entry(name, [local(code, host="mirror.invalid")]),
            entry(name, [local(code, description="National")]),
            entry("Unsuffixed:Highmark, Inc.", [local(code)]),
        ], "highmark", {
            retained: {
                "family": "highmark-pa", "embedded_labels": {"Network": "/provider_references/0/network_name/0"},
                "payload_sha256": "json", "compressed_sha256": "gzip", "payload_updated_on": "2026-11-20",
            }
        })
        rows, counts = highmark_joins(document, table)
        self.assertEqual(counts["plan_occurrences"], {
            "input": 6, "emitted": 1, "set_aside": {
                "different_local_file_code": 1, "multiple_local_file_codes": 1, "unparsed_local_file_code": 1,
                "coded_without_local_file": 1, "no_code_suffix": 1,
            },
        })
        self.assertEqual(rows[0]["product_name"], "Product")
        self.assertEqual(rows[0]["network_code"], code)
        self.assertEqual(len(rows[0]["files"]), 2)
        self.assertEqual(rows[0]["files"][0]["embedded_labels"], {
            "Network": "/provider_references/0/network_name/0",
        })
        self.assertEqual(rows[1]["plan_pointer"], "/reporting_structure/1/reporting_plans/0")
        self.assertEqual(rows[1]["files"][0]["index_file_pointer"], "/reporting_structure/1/in_network_files/0")
        self.assertEqual(rows[1]["local_file_set_codes"], ["000000123"])
        self.assertEqual(rows[2]["local_file_set_codes"], ["000000123", code])

    def test_horizon_uses_exact_urls_file_codes_and_complete_provider_sections(self):
        combined = horizon("2026-11-01_Horizon-Healthcare-Services-Inc_Group-Omnia-OMT1-2_in-network-rates.json.gz")
        ppo = horizon("2026-11-02_Horizon-BCBSNJ_PPO-Horizon-Healthcare-Services-Inc_TRAD_in-network-rates_1_of_1.json.gz")
        indemnity = horizon("2026-11-02_Horizon-BCBSNJ_INDEMNITY-Horizon-Healthcare-Services-Inc_TRAD_in-network-rates_1_of_1.json.gz")
        previous = horizon("2025-12-01_Horizon-Healthcare-Services-Inc_Group-MGCN_in-network-rates.json.gz")
        label_free = horizon("2026-11-01_Horizon-Healthcare-Services-Inc_Group-MCEX_in-network-rates.json.gz")
        doc, table = tables([
            entry("Product name without hints", [combined, horizon("")]),
            entry("PPO and indemnity", [ppo, indemnity]),
            entry("Previous only", [previous]),
            entry("Provider section could be empty", [label_free]),
        ], "horizon")
        rows, files, families, result = horizon_joins(table, doc, [
            receipt(combined, ["Actual combined name"]),
            receipt(ppo, ["Provisional PPO"], complete=False),
            receipt(indemnity, ["Label A", "label a"]),
            receipt(label_free, []),
        ])
        self.assertEqual(result["host_locations"], {
            "input": 6, "emitted": 5, "set_aside": {"not_an_exact_hosted_network_file": 1},
        })
        self.assertEqual(result["file_labels"]["all_hosted"], {
            "input": 5, "emitted": 1, "set_aside": {
                "provider_section_incomplete": 1, "multiple_labels": 1, "unread": 1, "no_labels": 1,
            },
        })
        self.assertEqual(rows[0]["current_file_set_keys"], ["OMT1", "OMT2"])
        self.assertEqual(rows[1]["current_file_set_keys"], ["TRAD:INDEMNITY", "TRAD:PPO"])
        self.assertEqual(rows[2]["status"], "historical_file_links_only")
        self.assertEqual(result["literal_plan_names_by_current_file_sets"], {
            "OMT1|OMT2": 1, "TRAD:INDEMNITY|TRAD:PPO": 1, "MCEX": 1, "no_current_code": 1,
        })
        self.assertEqual(len(families), 4)
        self.assertEqual(len(result["readable_files_with_label_disagreement"]), 2)
        self.assertFalse(next(file for file in files if file["unsigned_url"] == ppo["location"])["embedded_labels"])
        wrong_url = {**receipt(combined, ["Wrong"]), "acquisition_url": previous["location"]}
        _, redirected, _, _ = horizon_joins(table, doc, [wrong_url, receipt(ppo, ["Unaffected"])])
        scoped = {row["unsigned_url"]: row for row in redirected}
        self.assertEqual(scoped[combined["location"]]["acquisition_set_aside_reason"], "acquisition_url_not_exact")
        self.assertFalse(scoped[combined["location"]]["embedded_labels"])
        self.assertEqual(scoped[ppo["location"]]["label_status"], "single_label")
        mirror_url = receipt({"location": combined["location"].replace("horizonblue.sapphiremrfhub.com", "mirror.invalid")}, ["Wrong"])
        with self.assertRaisesRegex(ValueError, "not uniquely admitted"):
            horizon_joins(table, doc, [mirror_url])


if __name__ == "__main__":
    unittest.main()
