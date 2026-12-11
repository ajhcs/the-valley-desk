"""Exercise the retained-input CLI through the native archive and TOC readers."""

from contextlib import redirect_stderr, redirect_stdout
import csv
from decimal import Decimal
import gzip
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cms_weight_tables import SOURCES, WEIGHTS, load_weight_tables
import schedule_world
from schedule_world import main


POSTING = "2026-09-15"
SNAPSHOT = "2026-12-01"
PAYER_DATE = "2026-11-30"
BASE_URL = "https://payer.example/"
HOSPITAL_URL = "https://hospital.example/source.csv"
EIN = "123456789"
NPI = 1234567890


def pinned(path):
    return {"path": str(path), "sha256": sha256(path.read_bytes()).hexdigest()}


def write_json(path, value, *, lines=False):
    text = ("".join(json.dumps(item) + "\n" for item in value) if lines
            else json.dumps(value))
    path.write_text(text, encoding="utf-8")
    return pinned(path)


def read_rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def archive_hospital(root, amounts):
    builder_path = Path(__file__).resolve().parents[1] / "hospital-full-prices/archive.py"
    spec = spec_from_file_location("schedule_world_fixture_archive", builder_path)
    builder = module_from_spec(spec)
    spec.loader.exec_module(builder)
    source = root / "hospital.csv"
    with source.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerows((
            ("hospital_name", "last_updated_on"), ("Synthetic Hospital", POSTING),
            ("code|1", "code|1|type", "setting", "billing_class", "payer_name", "plan_name",
             "standard_charge|negotiated_dollar", "standard_charge|methodology"),
        ))
        for plan in ("A", "B"):
            for code, amount in amounts.items():
                writer.writerow((code, "MS-DRG", "inpatient", "facility", "Synthetic",
                                 plan, str(amount), "case rate"))
    revision = pinned(source)["sha256"]
    folder = root / revision
    builder.build_rows({"sha256": revision}, source, folder)
    receipt = write_json(root / "archive-receipt.json", {
        "builder_sha256": pinned(builder_path)["sha256"],
        "summary": builder.verify(folder, revision),
    })
    return revision, pinned(folder / "meta.json.gz"), receipt


def write_provider(root, label, amounts, *, gap):
    path = root / f"plan-{label}.json.gz"
    blob = {
        "reporting_entity_name": "Synthetic Issuer",
        "reporting_entity_type": "health insurance issuer",
        "last_updated_on": PAYER_DATE,
        "version": "2.0.0",
        "provider_references": [{
            "provider_group_id": 1, "network_name": [f"Network {label}"],
            "provider_groups": [{"tin": {"type": "ein", "value": EIN}, "npi": [NPI]}],
        }],
        "in_network": [{
            "name": "Synthetic inpatient case", "description": "Synthetic inpatient case",
            "billing_code": code, "billing_code_type": "MS-DRG", "billing_code_type_version": "35",
            "negotiation_arrangement": "ffs",
            "negotiated_rates": [{
                "provider_references": [1],
                "negotiated_prices": [{
                    "billing_class": "institutional", "setting": "inpatient",
                    "negotiated_type": "negotiated", "negotiated_rate": float(amount + gap),
                    "expiration_date": "2027-12-31",
                }],
            }],
        } for code, amount in amounts.items()],
    }
    path.write_bytes(gzip.compress(json.dumps(blob).encode(), mtime=0))
    return {"url": BASE_URL + path.name, "payload": pinned(path)}


def fixture(root, *, missing_file=False):
    tables = load_weight_tables()
    # Codes held only in v35 make the inferred version distinguishable from every runner-up.
    only_v35 = set(tables["35"]).difference(*(t for v, t in tables.items() if v != "35"))
    amounts = {code.split(":")[1]: tables["35"][code].quantize(Decimal("0.0001")) * 1000
               for code in sorted(only_v35)}
    revision, meta, receipt = archive_hospital(root, amounts)
    providers = [write_provider(root, "A", amounts, gap=0), write_provider(root, "B", amounts, gap=500)]
    structure = [{
        "reporting_plans": [{
            "plan_name": f"Plan {name}", "issuer_name": "Synthetic Issuer",
            "plan_id_type": "HIOS", "plan_id": f"P{name}", "plan_market_type": "group",
        }],
        "in_network_files": [{"location": slot["url"]}],
    } for name, slot in zip(("A", "B"), providers)]
    if missing_file:
        structure[0]["in_network_files"].append({"location": BASE_URL + "unavailable.json.gz"})
    index = write_json(root / "index.json", {
        "reporting_entity_name": "Synthetic Issuer", "reporting_entity_type": "health insurance issuer",
        "version": "2.0.0", "last_updated_on": SNAPSHOT, "reporting_structure": structure,
    })
    sites = write_json(root / "sites.jsonl", [{
        "site_id": "pa:synthetic", "name": "Synthetic Hospital", "state": "PA",
        "in_hospital_denominator": True,
    }], lines=True)
    identifiers = write_json(root / "identities.jsonl", [
        {"site_id": "pa:synthetic", "namespace": "ein", "identifier": EIN},
        {"site_id": "pa:synthetic", "namespace": "npi", "identifier": str(NPI)},
    ], lines=True)
    source_url = BASE_URL + "plan-document.json"
    terms = write_json(root / "terminology.jsonl", [{
        "payer": "synthetic", "payer_name": "Synthetic", "plan_name": name,
        "families": [f"Plan {name}"], "sources": [{"url": source_url, "detail": f"Synthetic plan {name}"}],
    } for name in ("A", "B")], lines=True)
    scope_doc = write_json(root / "plan-document.json", {
        "scope": "The enrolled test network's institutional inpatient amounts in each listed group are case rates.",
    })
    scopes = write_json(root / "scope.json", [{
        "label": name, "hospital_sha256": revision, "snapshot_sha256": index["sha256"],
        "file_url": slot["url"], "file_sha256": slot["payload"]["sha256"],
        "source": {"url": source_url, "locator": "/scope", "document": scope_doc},
        "networks": [f"Network {name}"], "case_units": [{"group_id": 1, "network": f"Network {name}"}],
    } for name, slot in zip(("A", "B"), providers)])
    inventory = write_json(root / "inventory.json", [{
        "source_sha256": revision, "source_url": HOSPITAL_URL, "date": POSTING,
        "site_ids": ["pa:synthetic"],
        "identifiers": [{"ein": EIN, "npi": str(NPI), "site_ids": ["pa:synthetic"]}],
    }])
    return {
        "version": 1,
        "snapshot": {"issuer": "synthetic", "url": BASE_URL + "index.json",
                     "posted_on": SNAPSHOT, "document": index},
        "roster": {"sites": sites, "identifiers": identifiers},
        "terminology": terms, "hospital_inventory": inventory,
        "hospitals": [{"sha256": revision, "meta": meta, "archive_receipt": receipt,
                       "labels": [{"id": name, "payer_name": "Synthetic", "plan_name": name}
                                  for name in ("A", "B")]}],
        "providers": providers, "scope_documents": scopes,
        "requests": [
            {"id": "same", "form": "same_schedule", "labels": ["A"], "identity": "exact"},
            {"id": "method", "form": "shared_method", "labels": ["A"], "base": "equal_base"},
            {"id": "gap", "form": "fixed_difference", "labels": ["B"], "gap": "500"},
            {"id": "different", "form": "disagreement", "labels": ["A", "B"]},
        ],
    }


class ScheduleWorldIntegration(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.manifest = self.root / "manifest.json"

    def run_cli(self, command, output, *, failure=None):
        with redirect_stdout(StringIO()), redirect_stderr(StringIO()) as error:
            args = [command, "--manifest", str(self.manifest), "--output", str(output)]
            if failure is None:
                try:
                    self.assertEqual(main(args), 0)
                except SystemExit as exc:
                    self.fail(f"{command} exited {exc.code}: {error.getvalue()}")
            else:
                with self.assertRaises(SystemExit) as raised:
                    main(args)
                self.assertEqual(raised.exception.code, 1)
                self.assertIn(failure, error.getvalue())

    def test_four_statement_forms_and_tamper_rejection(self):
        run = fixture(self.root)
        write_json(self.manifest, run)
        preliminary = self.root / "preliminary"
        self.run_cli("build", preliminary)
        claims = {row["id"]: row for row in read_rows(preliminary / "claims.jsonl")}
        self.assertEqual(claims["gap"]["reason"], "gap_approval_missing")
        scopes = {row["id"]: row["fixed_difference_scope_sha256"] for row in read_rows(preliminary / "scopes.jsonl")}
        run["approvals"] = write_json(self.root / "approval.json", [{
            "rule": "schedule-world-draft-3", "form": "fixed_difference",
            "scope_sha256": scopes["B"], "gap": "500", "approval_ref": "synthetic approval",
        }])
        write_json(self.manifest, run)
        final = self.root / "final"
        self.run_cli("build", final)
        self.run_cli("check", final)
        claims = {row["id"]: row for row in read_rows(final / "claims.jsonl")}
        self.assertEqual({key: row["status"] for key, row in claims.items()}, dict.fromkeys(claims, "eligible"))
        self.assertEqual(claims["same"]["finding"]["identity"], "exact")
        self.assertEqual(claims["method"]["finding"]["common_base"]["comparison"], "equal_base")
        self.assertEqual(claims["gap"]["finding"]["gap_dollars"], "500")
        self.assertEqual(claims["different"]["finding"]["hospital_groups"], [["A", "B"]])
        self.assertEqual(claims["different"]["finding"]["payer_groups"], [["A"], ["B"]])
        relations = read_rows(final / "relations.jsonl")
        direct = next(row for row in relations if row["kind"] == "direct")
        direct["receipt"]["source_eligible"] += 1
        write_json(final / "relations.jsonl", relations, lines=True)
        self.run_cli("check", final, failure="Recorded output differs")

    def test_unknown_co_listed_file_stays_in_scope(self):
        write_json(self.manifest, fixture(self.root, missing_file=True))
        output = self.root / "output"
        self.run_cli("build", output)
        assignment = next(row for row in read_rows(output / "assignments.jsonl") if row["id"] == "A")
        self.assertEqual(assignment["status"], "unverified")
        self.assertEqual({row["membership"] for row in assignment["candidates"]}, {"true", "unknown"})
        claims = {row["id"]: row for row in read_rows(output / "claims.jsonl")}
        self.assertEqual(claims["same"]["status"], "set_aside")
        accounting = json.loads((output / "accounting.json").read_bytes())
        claims_ledger = next(row for row in accounting if row["stage"] == "claim")
        self.assertEqual(claims_ledger["input_count"], len(claims_ledger["set_aside"]) + len(claims_ledger["emitted"]))

    def test_documented_group_scope_qualifies_without_a_confirmed_assignment(self):
        run = fixture(self.root)
        terms = Path(run["terminology"]["path"])
        run["terminology"] = write_json(terms, [row for row in read_rows(terms) if row["plan_name"] == "B"],
                                       lines=True)
        scopes_path = Path(run["scope_documents"]["path"])
        scopes = json.loads(scopes_path.read_bytes())
        scopes[0].update(documented_comparison=True, provider_pointers=["/provider_references/0/provider_groups/0"])
        run["scope_documents"] = write_json(scopes_path, scopes)
        write_json(self.manifest, run)
        output = self.root / "documented"
        self.run_cli("build", output)
        assignment = next(row for row in read_rows(output / "assignments.jsonl") if row["id"] == "A")
        self.assertEqual(assignment["status"], "unmapped")
        self.assertEqual(assignment["candidates"], [])
        claims = {row["id"]: row for row in read_rows(output / "claims.jsonl")}
        self.assertEqual(claims["method"]["status"], "eligible")
        self.assertEqual(claims["same"]["reason"], "assignment_unresolved")
        self.assertEqual(claims["different"]["reason"], "assignment_unresolved")

    def test_documented_comparison_adds_to_a_confirmed_assignment(self):
        run = fixture(self.root)
        scopes_path = Path(run["scope_documents"]["path"])
        scopes = json.loads(scopes_path.read_bytes())
        scopes.append(scopes[1] | {"label": "A", "documented_comparison": True,
                                   "provider_pointers": ["/provider_references/0/provider_groups/0"]})
        run["scope_documents"] = write_json(scopes_path, scopes)
        run["requests"] = [{"id": "gap", "form": "fixed_difference", "labels": ["A"], "gap": "500"},
                           {"id": "same", "form": "same_schedule", "labels": ["A"]}]
        write_json(self.manifest, run)
        preliminary = self.root / "preliminary"
        self.run_cli("build", preliminary)
        scope = {row["id"]: row["fixed_difference_scope_sha256"]
                 for row in read_rows(preliminary / "scopes.jsonl")}["A"]
        run["approvals"] = write_json(self.root / "approval.json", [{
            "rule": "schedule-world-draft-3", "form": "fixed_difference",
            "scope_sha256": scope, "gap": "500", "approval_ref": "synthetic approval",
        }])
        write_json(self.manifest, run)
        output = self.root / "output"
        self.run_cli("build", output)
        self.run_cli("check", output)
        assignment = next(row for row in read_rows(output / "assignments.jsonl") if row["id"] == "A")
        self.assertEqual(assignment["status"], "confirmed_file")
        relations = [row for row in read_rows(output / "relations.jsonl")
                     if row["labels"] == ["A"] and row["kind"] == "direct"]
        self.assertEqual(len(relations), 2)
        claims = {row["id"]: row for row in read_rows(output / "claims.jsonl")}
        # Plan A matches the hospital and plan B is $500 higher, so neither claim holds for both.
        self.assertEqual({row["status"] for row in claims.values()}, {"set_aside"})
        self.assertEqual({row["reason"] for row in claims.values()}, {"finding_not_established"})
        basis = claims["gap"]["sources"][0]["basis"]
        self.assertEqual(basis["assignment"], "confirmed_file")
        self.assertEqual(basis["assigned_files"], [BASE_URL + "plan-A.json.gz"])
        self.assertEqual(basis["documented_comparison_files"], [BASE_URL + "plan-B.json.gz"])

    def test_snapshot_and_hospital_dates_must_match_their_pinned_sources(self):
        run = fixture(self.root)
        output = self.root / "output"
        write_json(self.manifest, run | {"snapshot": run["snapshot"] | {"posted_on": "2026-11-30"}})
        self.run_cli("build", output, failure="Snapshot date needs")
        receipt = write_json(self.root / "posting.json", {
            "url": run["snapshot"]["url"], "sha256": run["snapshot"]["document"]["sha256"], "posted_on": SNAPSHOT})
        write_json(self.manifest, run | {"snapshot": run["snapshot"] | {"posted_on": "2026-11-30",
                                                                           "posting_receipt": receipt}})
        self.run_cli("build", output, failure="posting receipt differs")
        inventory_path = Path(run["hospital_inventory"]["path"])
        inventory = json.loads(inventory_path.read_bytes())
        inventory[0]["date"] = "2026-09-16"
        write_json(self.manifest, run | {"hospital_inventory": write_json(inventory_path, inventory)})
        self.run_cli("build", output, failure="posting date")

    def test_parsed_inputs_are_the_bytes_that_matched_the_pin(self):
        path = self.root / "approvals.json"
        reference = write_json(path, [{"gap": "500"}])

        class RacedInputs(schedule_world.Inputs):
            def pinned(self, reference):
                found = super().pinned(reference)
                path.write_text(json.dumps([{"gap": "900"}]), encoding="utf-8")
                return found

        with self.assertRaisesRegex(ValueError, "SHA-256"):
            RacedInputs(self.manifest).document(reference)
        self.assertEqual(schedule_world.Inputs(self.manifest).document(pinned(path)), [{"gap": "900"}])

    def test_changing_cms_weights_after_load_stops_the_build(self):
        write_json(self.manifest, fixture(self.root))
        weights, sources = (self.root / path.name for path in (WEIGHTS, SOURCES))
        weights.write_bytes(WEIGHTS.read_bytes())
        sources.write_bytes(SOURCES.read_bytes())

        def load_and_mutate(*, weights, sources):
            result = load_weight_tables(weights=weights, sources=sources)
            with weights.open("ab") as stream:
                stream.write(b"\n")
            return result

        output = self.root / "raced"
        with patch.multiple(schedule_world, WEIGHTS=weights, SOURCES=sources, load_weight_tables=load_and_mutate):
            self.run_cli("build", output, failure="An input artifact changed")
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
