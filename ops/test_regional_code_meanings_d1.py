"""Stages the committed code-meaning outputs and loads them into the D1 schema with sqlite3."""
import glob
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

ROOT = HERE.parent


def apply(db, path):
    db.executescript(Path(path).read_text(encoding="utf-8"))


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

    def test_statements_fit_d1(self):
        for name in self.receipt["order"]:
            for statement in (self.out / name).read_text(encoding="utf-8").split(";\n"):
                self.assertLessEqual(len(statement.encode()), 100_000, name)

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
        lines = sum(1 for _ in open(ROOT / "scripts/regional-data/code-meanings/drugs/hospital-drug-ratios.jsonl"))
        self.assertEqual(self.receipt["counts"]["drug_price_lines"], lines)
        drugs = json.loads((ROOT / "scripts/regional-data/code-meanings/drugs/drug-set.json").read_text())["drugs"]
        self.assertEqual(self.receipt["counts"]["drug_price_drugs"], len(drugs))

    def test_served_drug_names_drop_the_cms_asterisk(self):
        text = "".join(p.read_text() for p in sorted(self.out.glob("*-insert.sql")))
        self.assertNotIn('Fasenra*', text)
        self.assertIn('"cms_asterisk":true', text)


if __name__ == "__main__":
    unittest.main()
