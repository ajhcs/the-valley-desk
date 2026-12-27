"""Exercise the generated glossary SQL against a one-key sealed filing index."""
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import code_meanings_d1 as loader  # noqa: E402


class SourceInputs(unittest.TestCase):
    def test_a_blank_or_padded_name_cannot_create_an_extra_publisher(self):
        for name in (None, "", "   ", "Hospital ", " Hospital", 7):
            with self.subTest(name=name), self.assertRaisesRegex(loader.LoadError, "publisher"):
                loader.ratio_files([{"id": "test", "publisher": name}])

    def test_reused_filing_dates_require_the_same_bytes_and_quarter(self):
        file = next(f for f in loader.read_json("drugs/price-files.json")["files"] if f["id"] == "c01b1e8d0979f48d")
        self.assertEqual(loader.ratio_files([file])[file["id"]]["updated"], "2026-03-31")
        for changed in (dict(updated=None), dict(updated="2026-12-15"), dict(sha256="b" * 64)):
            with self.assertRaises(loader.LoadError):
                loader.ratio_files([{**file, **changed}])

    def test_stale_ratio_only_overlay_is_rejected(self):
        loader.check_drug_inputs()
        with tempfile.TemporaryDirectory() as tmp:
            overlay = Path(tmp)
            (overlay / "drugs").mkdir()
            (overlay / "drugs/hospital-drug-ratios.jsonl").write_text("{}\n")
            with self.assertRaisesRegex(loader.LoadError, "hospital-drug-ratios"):
                loader.check_drug_inputs(overlay)

    def test_reviewed_supplement_rejects_disagreement_or_tampering(self):
        from filing_vocabulary import merge, vocabulary
        original = {"NDC:00006033510": {"files": 1}}
        merge(original, original.copy())
        with self.assertRaises(ValueError):
            merge(original, {"NDC:00006033510": {"files": 2}})
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "filing-ndc.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "review"):
                vocabulary(path, [], [], {})


class GlossaryGuards(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        for path in sorted((loader.ROOT / "migrations-data").glob("*.sql")):
            self.db.executescript(path.read_text())
        self.db.execute("INSERT INTO code_meaning_release VALUES(1,5,'old','2026-12-24','{}')")
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        manifest = root / "scripts/filing-index/release.json"
        manifest.parent.mkdir(parents=True)
        self.price = "a" * 64
        self.pin = dict(glossary=dict(generation=6, revision="unknown", systems=["NDC"]),
                        version=dict(generation=10, revision=self.price, files=1, codes=1, links=1))
        self.out = root / "test"
        summary = dict(references=[], rule="", band="")
        with patch.multiple(loader, ROOT=root, code_rows=lambda _: [(("NDC", "123"), {})],
                            drug_rows=lambda *_: ([], [], [], summary, []), context_rows=lambda _: []):
            manifest.write_text(json.dumps(self.pin))
            probe = loader.stage(root / "probe", 6, "2026-12-26", expected_release=(5, "old"))
            self.rev = self.pin["glossary"]["revision"] = probe["revision"]
            manifest.write_text(json.dumps(self.pin))
            receipt = loader.stage(self.out, 6, "2026-12-26", expected_release=(5, "old"))
        self.assertTrue(receipt["filing_manifest_matched"])
        self.upload = (self.out / "001-insert.sql").read_text()
        self.flip = (self.out / "flip.sql").read_text()
        self.db.executescript(self.upload)

    def seal(self):
        self.db.execute("INSERT INTO code_price_link_builds VALUES(10,?,'date',1,1,1,0)", (self.price,))
        self.db.execute("INSERT INTO code_price_postings VALUES(10,'NDC:123','[1]')")
        self.db.execute("UPDATE code_price_link_builds SET sealed=1")
        self.db.execute("INSERT INTO code_price_link_release VALUES(1,10,?,'date')", (self.price,))

    def test_same_count_gap_and_stale_anchor(self):
        self.seal()
        self.db.execute("UPDATE code_meanings SET code='124'")
        self.assertEqual(self.db.execute(self.flip).rowcount, 0)
        self.db.execute("UPDATE code_meanings SET code='123'")
        self.db.execute("UPDATE code_meaning_release SET revision='stale'")
        self.assertEqual(self.db.execute(self.flip).rowcount, 0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(loader.insert_guard(6, (5, "old")))

    def test_strict_pair_and_exclusions(self):
        self.assertEqual(self.db.execute(self.flip).rowcount, 0)
        for rev in ("wrong", self.rev):
            guard, _ = loader.filing_guard(self.pin, 6, rev, ["NDC"], require_pair=True)
            self.assertEqual(self.db.execute("SELECT " + guard).fetchone(), (0,))
        self.seal()
        self.db.execute("INSERT INTO filing_index_dirty_glossary VALUES(6,?)", (self.rev,))
        self.assertEqual(self.db.execute(self.flip).rowcount, 0)
        self.db.execute("DELETE FROM filing_index_dirty_glossary")
        self.db.execute("INSERT INTO filing_index_ineligible_pair VALUES(6,?,10,?)", (self.rev, self.price))
        self.assertEqual(self.db.execute(self.flip).rowcount, 0)

    def test_replay_and_future_staging(self):
        self.seal()
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.executescript(self.upload)
        self.assertEqual(self.db.execute(self.flip).rowcount, 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.executescript(self.upload)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM filing_index_dirty_glossary").fetchone(), (0,))
        self.db.execute("INSERT INTO code_meanings VALUES(7,'NDC','future','{}')")
        self.db.executescript((self.out / "prune.sql").read_text())
        self.assertEqual(self.db.execute("SELECT generation FROM code_meanings ORDER BY 1").fetchall(), [(6,), (7,)])


if __name__ == "__main__":
    unittest.main()
