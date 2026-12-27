"""Stages the committed code-meaning outputs and loads them into the D1 schema with sqlite3."""
from base64 import b64decode
import glob
import gzip
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import code_meanings_d1 as loader  # noqa: E402
from regional_commons import COUNTIES  # noqa: E402

ROOT = HERE.parent
PRINCETON = "6003faeadb2be3b5"


def apply(db, path):
    db.executescript(Path(path).read_text(encoding="utf-8"))


class PackedPage(unittest.TestCase):
    def test_oversize_page_round_trips_in_one_bounded_row(self):
        small = {"drugs": [[1, "J9271", "Keytruda"]]}
        self.assertIs(loader.pack_page(small, "test"), small)
        large = {"drugs": [[i, f"J{i:04d}", "Hôpital d’exemple"] for i in range(5_000)]}
        self.assertGreater(len(loader.dumps(large).encode()), loader.PAGE_LIMIT)
        packed = loader.pack_page(large, "test")
        self.assertLessEqual(len(loader.dumps(packed).encode()), loader.PAGE_LIMIT)
        self.assertEqual(json.loads(gzip.decompress(b64decode(packed["gzip_page"]))), large)
        self.assertEqual(loader.pack_page(large, "test"), packed)


class StagedLoad(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.out = Path(cls.temp.name) / "g2"
        cls.receipt = loader.stage(cls.out, 2, "2026-12-16")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def database(self):
        db = sqlite3.connect(":memory:")
        for migration in sorted(glob.glob(str(ROOT / "migrations-data/*.sql"))):
            apply(db, migration)
        return db

    def test_restaging_is_byte_identical(self):
        again = Path(self.temp.name) / "again"
        self.assertEqual(loader.stage(again, 2, "2026-12-16"), self.receipt)
        for name in self.receipt["order"]:
            self.assertEqual((again / name).read_bytes(), (self.out / name).read_bytes(), name)

    def test_current_release_replays_from_the_published_inputs(self):
        manifest = json.loads((ROOT / "scripts/filing-index/release.json").read_text())
        self.assertEqual(self.receipt["revision"], manifest["glossary"]["revision"])
        self.assertEqual(self.receipt["counts"]["code_meanings"], manifest["version"]["codes"])

    def test_statements_fit_d1(self):
        for name in self.receipt["order"]:
            for statement in (self.out / name).read_text(encoding="utf-8").split(";\n"):
                if statement:
                    self.assertLessEqual(len(statement.encode()) + 2, loader.STATEMENT_LIMIT, name)

    def test_no_cpt_descriptor_is_staged(self):
        db = self.database()
        for name in self.receipt["order"][:-2]:
            apply(db, self.out / name)
        for (body,) in db.execute("SELECT body FROM code_meanings WHERE system='CPT'"):
            self.assertNotIn("descriptor", json.loads(body))

    def test_flip_waits_for_every_row_then_prune_keeps_only_the_new_generation(self):
        db = self.database()
        db.execute("INSERT INTO code_meaning_release VALUES(1,1,'old','2026-12-01','{}')")
        db.execute("INSERT INTO code_meanings VALUES(1,'CPT','00000','{}')")
        inserts = self.receipt["order"][:-2]
        for name in inserts[:-1]:
            apply(db, self.out / name)
        apply(db, self.out / "flip.sql")
        self.assertEqual(db.execute("SELECT generation FROM code_meaning_release").fetchone(), (1,))
        apply(db, self.out / "prune.sql")   # guarded: nothing is deleted while generation 1 is served
        self.assertEqual(db.execute("SELECT COUNT(*) FROM code_meanings WHERE generation=1").fetchone(), (1,))
        apply(db, self.out / inserts[-1])
        apply(db, self.out / "flip.sql")
        self.assertEqual(db.execute("SELECT generation,revision FROM code_meaning_release").fetchone(), (2, self.receipt["revision"]))
        apply(db, self.out / "prune.sql")
        for table, count in self.receipt["counts"].items():
            self.assertEqual(db.execute(f"SELECT COUNT(*),MIN(generation) FROM {table}").fetchone(), (count, 2), table)

    def test_every_drug_ratio_line_is_loaded(self):
        with (ROOT / "scripts/regional-data/code-meanings/drugs/hospital-drug-ratios.jsonl").open(encoding="utf-8") as source:
            lines = sum(1 for _ in source)
        self.assertEqual(self.receipt["counts"]["drug_price_lines"], lines)
        drugs = json.loads((ROOT / "scripts/regional-data/code-meanings/drugs/drug-set.json").read_text())["drugs"]
        self.assertEqual(self.receipt["counts"]["drug_price_drugs"], len(drugs))

    def test_served_drug_names_drop_the_cms_asterisk(self):
        text = "".join(p.read_text() for p in sorted(self.out.glob("*-insert.sql")))
        self.assertNotIn('Fasenra*', text)
        self.assertIn('"cms_asterisk":true', text)





class PageRows(unittest.TestCase):
    """Each drug page is one keyed row: the drug row (D2, B4), the price-file row (D3) and the overview row (D1, D5)."""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        out = Path(cls.temp.name) / "g3"
        cls.receipt = loader.stage(out, 3, "2026-12-16")
        cls.db = sqlite3.connect(":memory:")
        for migration in sorted(glob.glob(str(ROOT / "migrations-data/*.sql"))):
            apply(cls.db, migration)
        for name in cls.receipt["order"][:-1]:
            apply(cls.db, out / name)
        code = ROOT / "scripts/regional-data/code-meanings"
        cls.lines = [json.loads(l) for l in (code / "drugs/hospital-drug-ratios.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        cls.status = {f["file"]: f for f in json.loads((code / "context/program_340b/out/file-status.json").read_text())["files"]}

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        cls.temp.cleanup()

    def bodies(self, sql, *args):
        """Row bodies; a compressed page that fits one row is unpacked."""
        out = []
        for (b,) in self.db.execute(sql, args):
            body = json.loads(b)
            if "gzip_page" in body and "gzip_page_parts" not in body:
                body = json.loads(gzip.decompress(b64decode(body["gzip_page"])))
            out.append(body)
        return out

    def overview(self):
        """The overview page, joined from its head and its ~page parts."""
        head = json.loads(self.db.execute("SELECT body FROM code_meaning_context WHERE generation=3 AND section='drug-overview' AND collection='' AND key=''").fetchone()[0])
        parts = [head["gzip_page"]] + [json.loads(b)["gzip_page"] for (b,) in self.db.execute(
            "SELECT body FROM code_meaning_context WHERE generation=3 AND section='drug-overview' AND collection='~page::' ORDER BY key")]
        self.assertEqual(len(parts) - 1, head.get("gzip_page_parts", 0))
        return json.loads(gzip.decompress(b64decode("".join(parts))))

    def test_release_marks_page_rows(self):
        about = json.loads(self.db.execute("SELECT about FROM code_meaning_release").fetchone()[0])
        self.assertEqual(about["page_rows"], 1)
        self.assertIn("price-file", about["context_sections"])
        self.assertIn("drug-overview", about["context_sections"])
        self.assertEqual(about["plan_groups"]["excluded_from_negotiated"], ["self_pay_supplemental"])

    def test_row_counts(self):
        files = {l["file"] for l in self.lines}
        pairs = {(l["drug"], l["file"]) for l in self.lines}
        self.assertEqual(self.receipt["counts"]["drug_price_files"], len(pairs))
        page = self.db.execute("SELECT COUNT(*) FROM code_meaning_context WHERE generation=3 AND section='price-file' AND collection='files'").fetchone()[0]
        self.assertEqual(page, len(files))
        # One overview page: its head row plus the parts of the compressed page (the 647-drug overview needs one part).
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM code_meaning_context WHERE generation=3 AND section='drug-overview' AND collection='' AND key=''").fetchone()[0], 1)
        for drug in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3"):
            self.assertEqual(len(drug["files"]), len({f for d, f in pairs if d == drug["code"]}), drug["code"])
            self.assertEqual(drug["price_files"], sum(1 for f in drug["files"] if f["in_region"] is not False))
        overview = self.overview()
        self.assertEqual(len(overview["drugs"]["rows"]), self.receipt["counts"]["drug_price_drugs"])
        # Penn Medicine Princeton is in Middlesex County: its page loads, and no nine-county figure counts it.
        near = files - {PRINCETON}
        self.assertEqual(overview["figures"]["files_with_ratios"], len(near))
        self.assertEqual(overview["figures"]["payer_lines"], sum(1 for l in self.lines if l["file"] in near))
        self.assertEqual({f["file"] for f in overview["files"]}, near)
        self.assertEqual(sorted(overview["by_county"]), sorted(COUNTIES))

    def test_no_median_below_three_publishers(self):
        """D135: a drug with fewer than three publishers keeps its count and no median, minimum or maximum, everywhere."""
        overview = self.overview()
        columns = overview["drugs"]["columns"]
        at = {c: i for i, c in enumerate(columns)}
        hidden = 0
        for row in overview["drugs"]["rows"]:
            for prefix in ("neg", "commercial", "medicare", "medicaid", "cash", "gross"):
                n = row[at[prefix + "_publishers"]] if prefix + "_publishers" in at else None
                if n is not None and n < 3:
                    hidden += 1
                    for part in ("median", "min", "max"):
                        if prefix + "_" + part in at:
                            self.assertIsNone(row[at[prefix + "_" + part]], (row[at["code"]], prefix))
        self.assertGreater(hidden, 100)
        for county in overview["by_county"].values():
            for median, publishers in county["negotiated"].values():
                self.assertEqual(median is None, publishers < 3)
        figure = overview["figures"]
        shown = [r for r in overview["drugs"]["rows"] if r[at["neg_median"]] is not None]
        self.assertEqual(figure["drugs_with_negotiated"], len(shown))
        for drug in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3"):
            for kind, stat in (drug["regional"] or {}).items():
                if isinstance(stat, dict) and stat["publishers"] < 3:
                    self.assertEqual(set(stat), {"publishers"}, (drug["code"], kind))

    def test_princeton_is_labelled_middlesex(self):
        """D202: the outside file names its county, and no regional median counts it."""
        files = {f["file"]: f for d in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3") for f in d["files"]}
        self.assertEqual(files[PRINCETON]["outside_county"], "Middlesex County, NJ")
        self.assertEqual(files[PRINCETON]["county_fips"], "34023")
        self.assertFalse(files[PRINCETON]["in_region"])

    def test_identical_price_lists_share_an_id(self):
        """Hospitals that post the same list are one source; the id follows the ratio rows, not the hospital's name."""
        rows = {}
        for line in self.lines:
            rows.setdefault(line["file"], []).append(json.dumps({k: v for k, v in line.items() if k != "file"}, sort_keys=True))
        same = {}
        for file, content in rows.items():
            same.setdefault(tuple(sorted(content)), set()).add(file)
        ids = {f["file"]: f["price_list"] for d in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3") for f in d["files"]}
        got = {}
        for file, name in ids.items():
            got.setdefault(name, set()).add(file)
        self.assertEqual(sorted(map(sorted, got.values())), sorted(map(sorted, same.values())))
        self.assertGreater(len(ids), len(got))
        self.assertEqual(self.overview()["figures"]["price_lists"], len({ids[f] for f in ids if f != PRINCETON}))

    def test_limit_quarter_follows_the_file_date(self):
        quarters = ["2025-01", "2026-04", "2026-10", "2027-01"]
        self.assertEqual(loader.quarter_for("2026-11-25", quarters), "2026-10")
        self.assertEqual(loader.quarter_for("2026-10-01", quarters), "2026-10")
        self.assertEqual(loader.quarter_for("2026-09-30", quarters), "2026-04")
        self.assertIsNone(loader.quarter_for("2024-12-31", quarters))

    def test_names_drop_their_own_billing_code(self):
        self.assertEqual(loader.unmark("Cefepime (J0692)"), "Cefepime")
        self.assertEqual(loader.unmark("Fasenra*"), "Fasenra")
        self.assertEqual(loader.unmark("Botox (cosmetic)"), "Botox (cosmetic)")
        for drug in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3"):
            self.assertNotRegex(drug["brand"] or "", r"\([A-Z]?\d{4,5}\)$")

    def test_page_rows_fit_one_read(self):
        """A plain row stays within PAGE_PLAIN_LIMIT (literal escaping) and a compressed row within the loader's
        PAGE_LIMIT, under the 100 KB D1 statement limit. The drug rows and price-file pages are one row each; only the
        overview, whose 647 rows compress to about 105 KB, continues in '~page' part rows (the Worker joins them)."""
        largest = 0
        for sql in ("SELECT body FROM drug_price_drugs WHERE generation=3",
                    "SELECT body FROM code_meaning_context WHERE generation=3 AND section IN ('price-file','drug-overview')"):
            for (body,) in self.db.execute(sql):
                size = len(body.encode())
                parsed = json.loads(body)
                limit = loader.PAGE_LIMIT if "gzip_page" in parsed else loader.PAGE_PLAIN_LIMIT
                self.assertLessEqual(size, limit)
                self.assertLess(size, 100_000)
                largest = max(largest, size)
        self.assertGreater(largest, 20_000)   # the rows really carry their pages
        for sql in ("SELECT body FROM drug_price_drugs WHERE generation=3",
                    "SELECT body FROM code_meaning_context WHERE generation=3 AND section='price-file'"):
            for (body,) in self.db.execute(sql):
                self.assertNotIn("gzip_page_parts", json.loads(body))

    def test_negotiated_pools_plan_contracts_only(self):
        columns = None
        for drug in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3"):
            columns = drug["kind_columns"]
            for f in drug["files"]:
                kinds = {k: dict(zip(columns, v)) for k, v in f["kinds"].items()}
                plans = sum(kinds.get(k, {"lines": 0})["lines"] for k in ("negotiated_other", "negotiated_medicare", "negotiated_medicaid", "negotiated_unknown"))
                self.assertEqual(kinds.get("negotiated", {"lines": 0})["lines"], plans, (drug["code"], f["file"]))
        # The pooled median at Doylestown leaves out its self-pay, Medigap and TRICARE lines at the gross charge.
        lines = [l for l in self.lines if l["drug"] == "J9271" and l["file"] == "326315ccc4170fef" and l["kind"] == "negotiated"]
        kept = [l for l in lines if l["plan_group"] != "self_pay_supplemental"]
        self.assertLess(len(kept), len(lines))
        row = self.bodies("SELECT body FROM drug_price_files WHERE generation=3 AND drug='J9271' AND file='326315ccc4170fef'")[0]
        self.assertEqual(row["kinds"]["negotiated"]["lines"], len(kept))
        self.assertEqual(row["kinds"]["negotiated"]["median_of_line_medians"], loader.median([loader.Decimal(l["median_ratio"]) for l in kept]))

    def test_340b_status_comes_from_the_opais_mapping(self):
        for page in self.bodies("SELECT body FROM code_meaning_context WHERE generation=3 AND section='price-file' AND collection='files'"):
            status = self.status[page["file"]]
            self.assertEqual(page["program_340b"]["status"], status["program_340b"])
            self.assertEqual(page["ccn"], status["ccn"])
            self.assertEqual([d["rank"] for d in page["drugs"]], sorted(d["rank"] for d in page["drugs"]))
            if page["ccn"] is None:
                self.assertEqual(page["program_340b"]["status"], "unmapped")

    def test_drug_page_head(self):
        drug = self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3 AND drug='J9271'")[0]
        self.assertEqual(drug["latest_limit"]["quarter"], drug["limits_by_quarter"][-1]["quarter"])
        self.assertEqual(len(drug["limits_by_quarter"]), 9)
        self.assertEqual(drug["coinsurance"]["pct"], "20.000")
        self.assertEqual([q["quarter"] for q in drug["coinsurance_by_quarter"]], [q["quarter"] for q in drug["limits_by_quarter"]])
        self.assertEqual(drug["coinsurance_by_quarter"][-1], drug["coinsurance"])
        self.assertTrue(drug["ndcs"] and all("files" in n for n in drug["ndcs"]))
        self.assertEqual(drug["descriptor"], "Injection, pembrolizumab, 1 mg")
        for vaccine in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3 AND drug LIKE '9%'"):
            self.assertEqual(vaccine["system"], "CPT")
            self.assertIsNone(vaccine["descriptor"])   # never CPT text
            # The AWP flag follows the payment limit's basis: the 113-drug panel's vaccines are AWP-limited, but
            # immune globulins and hepatitis vaccines added later (90371, 90375, 90377, 90632...) are ASP-limited.
            basis = {q["limit_basis"] for q in vaccine["limits_by_quarter"]} | set((vaccine["regional"] or {}).get("limit_basis", ()))
            self.assertEqual(vaccine["awp"], "awp" in basis, vaccine["code"])
        self.assertTrue(any(v["awp"] for v in self.bodies("SELECT body FROM drug_price_drugs WHERE generation=3 AND drug LIKE '9%'")))

    def test_no_contact_or_address_fields(self):
        banned = {"phone", "telephone", "contact", "contact_name", "address", "street", "street_address", "fax", "email"}

        def walk(value, where):
            if isinstance(value, dict):
                for k, v in value.items():
                    self.assertNotIn(k.lower(), banned, where)
                    walk(v, where)
            elif isinstance(value, list):
                for v in value:
                    walk(v, where)
        for sql in ("SELECT body FROM drug_price_drugs WHERE generation=3",
                    "SELECT body FROM code_meaning_context WHERE generation=3 AND section='price-file'"):
            for body in self.bodies(sql):
                walk(body, sql)
        walk(self.overview(), "overview")


if __name__ == "__main__":
    unittest.main()
