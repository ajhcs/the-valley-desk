import json
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import commons_unified_d1 as loader  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def builders():
    hospitals = {
        "entities": [("hospital", "facility:390174", {"id": "facility:390174", "ccn": "390174", "identifiers": {"ein": []}}),
                     ("county", "42101", {"fips": "42101"})],
        "items": [("list", "hospitals", "rows", "42101:jefferson:390174", {"id": "facility:390174", "ccn": "390174"})],
        "aliases": [("390174", "hospital", "facility:390174"), ("philadelphia", "county", "42101")],
        "search": [{"name": "Thomas Jefferson University Hospital", "terms": "390174", "kind": "hospital", "id": "facility:390174", "county_fips": "42101", "weight": 1.0}],
    }
    p340b = {
        "entities": [("340b", "", {"as_of": "2026-12-10", "counties": [{"county_fips": "42101", "participating": 300}]}),
                     ("340b-entity", "facility:390174", {"id": "facility:390174"}),
                     ("340b-entity", "facility:390044", {"id": "facility:390044"})],
        "items": [("340b", "", "events", "audit:2025:x", {"kind": "audit"})],
        "aliases": [("dsh390174", "hospital", "facility:390174"), ("dsh390044", "hospital", "facility:390044"),
                    ("dsh390044", "340b-entity", "facility:390044")],
        "search": [],
        "by_ccn": {"390174": {"status": "participating", "registrations": [{"id_340b": "DSH390174"}]}},
    }
    search = [{"name": "Keytruda", "terms": "J9271", "kind": "drug", "id": "J9271", "county_fips": None, "weight": 0.9},
              {"name": "Heart failure and shock with MCC", "terms": "291", "kind": "code", "id": "MS-DRG:291", "county_fips": None, "weight": 0.4}]
    return (lambda _root: hospitals, lambda _root: p340b, lambda _root: search)


class Loader(unittest.TestCase):
    def test_statement_limit_counts_delimiters_and_utf8_after_every_flush(self):
        data = {"items": [], "aliases": [], "names": []}
        # Identical serialized lengths, including a quoted apostrophe and a multibyte scalar.
        data["entities"] = [("hospital", str(i), {"name": "Café d'été" * 16}) for i in range(5)]
        with tempfile.TemporaryDirectory() as tmp:
            def statements(name):
                path = Path(tmp) / name
                r = loader.stage(path, 3, "2026-12-16", data)
                return [line for file in r["order"] if file.endswith("-insert.sql")
                        for line in (path / file).read_bytes().splitlines(keepends=True)
                        if b"INTO commons_entities(" in line]

            rows = data["entities"]
            data["entities"] = rows[:2]
            pair, = statements("pair")
            data["entities"] = rows
            with patch.object(loader, "STATEMENT_LIMIT", len(pair)):
                result = statements("exact")
                self.assertEqual([len(s) for s in result[:2]], [len(pair)] * 2)
                self.assertEqual(len(result), 3)
                self.assertEqual(result[0], pair)
            with patch.object(loader, "STATEMENT_LIMIT", len(pair) - 1):
                self.assertEqual(len(statements("one-byte-short")), 5)

    def test_merge_puts_340b_on_hospitals_and_drops_aliases_without_a_card(self):
        data = loader.gather(builders())
        card = next(b for k, i, b in data["entities"] if k == "hospital")
        self.assertEqual(card["program_340b"]["status"], "participating")
        self.assertEqual(card["identifiers"]["id_340b"], ["DSH390174"])
        county = next(b for k, i, b in data["entities"] if k == "county")
        self.assertEqual(county["program_340b"]["participating"], 300)
        row = next(b for k, i, c, key, b in data["items"] if k == "list")
        self.assertEqual(row["has_340b"], "participating")
        self.assertNotIn(("dsh390044", "hospital", "facility:390044"), data["aliases"])
        self.assertIn(("dsh390044", "340b-entity", "facility:390044"), data["aliases"])
        self.assertIn(("390174", "340b-entity", "facility:390174"), data["aliases"])
        entity = next(b for k, i, b in data["entities"] if k == "340b-entity" and i == "facility:390174")
        self.assertEqual(entity["links"]["hospital"], "/api/data/v1/hospitals/facility:390174")
        outside = loader.links_340b("facility:390044", {("hospital", "facility:390174")})
        self.assertNotIn("hospital", outside)
        loader.check(data)

    def test_licensed_descriptor_text_is_refused(self):
        data = loader.gather(builders())
        data["names"].append({"name": "Office visit, established patient", "terms": "", "kind": "code", "id": "CPT:99213", "county_fips": None, "weight": 0.4})
        with self.assertRaises(loader.LoadError):
            loader.check(data)

    def test_staged_generation_loads_and_flips_only_when_complete(self):
        data = loader.gather(builders())
        with tempfile.TemporaryDirectory() as tmp:
            receipt = loader.stage(Path(tmp) / "out", 3, "2026-12-16", data)
            db = sqlite3.connect(":memory:")
            for f in sorted((ROOT / "migrations-data").glob("*.sql")):
                db.executescript(f.read_text())
            out = Path(tmp) / "out"
            inserts = [n for n in receipt["order"] if n.endswith("-insert.sql")]
            # Without the inserts the guarded flip writes nothing.
            db.executescript((out / "flip.sql").read_text())
            self.assertIsNone(db.execute("SELECT generation FROM commons_unified_release").fetchone())
            for name in inserts:
                db.executescript((out / name).read_text())
            db.executescript((out / "flip.sql").read_text())
            self.assertEqual(db.execute("SELECT generation FROM commons_unified_release").fetchone()[0], 3)
            self.assertEqual(json.loads(db.execute("SELECT about FROM commons_unified_release").fetchone()[0])["counts"], receipt["counts"])
            db.executescript((out / "prune.sql").read_text())
            hits = db.execute("SELECT id FROM commons_search WHERE commons_search MATCH '\"jeff\"*' AND generation=3").fetchall()
            self.assertEqual(hits, [("facility:390174",)])
            codes = db.execute("SELECT id FROM commons_code_search WHERE commons_code_search MATCH '\"heart\"*'").fetchall()
            self.assertEqual(codes, [("MS-DRG:291",)])


if __name__ == "__main__":
    unittest.main()
