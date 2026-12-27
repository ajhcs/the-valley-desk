from collections import defaultdict
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

import similar_lists

ROOT = Path(__file__).resolve().parents[1]
WORDS = ["glioma", "perfusion", "mapping", "kidney", "transplant", "vessels", "asthma", "inhaler", "nursing",
         "workforce", "sepsis", "lactate", "biopsy", "imaging"]


class Database:
    """A stand-in for production D1 with the directory migrations. `after` runs after each write."""

    def __init__(self, migrate=True, records=160):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.executescript((ROOT / "ops/directory-removals.sql").read_text())
        for path in sorted((ROOT / "migrations").glob("*.sql")):
            if path.name >= "0046" and (migrate or path.name < "0061"):
                self.db.executescript(path.read_text())
        for i in range(records):
            self.add(i)
        self.reads, self.read_events, self.writes, self.after = defaultdict(int), [], 0, None

    def add(self, i, extra=""):
        kind = ("publication", "study", "dataset", "project")[i % 4]
        identifier = str(1000 + i) if kind == "project" else f"{kind}:{i}"
        title = " ".join(WORDS[(i * (n + 3) + n) % len(WORDS)] for n in range(3)) + f" study {i % 7}{extra}"
        terms = [WORDS[i % len(WORDS)], "Humans"]
        record = ({"id": identifier, "name": title, "purpose": "Software for " + WORDS[(i + 5) % len(WORDS)], "topics": terms}
                  if kind == "project" else {"id": identifier, "title": title, "conditions": terms} if kind == "study"
                  else {"id": identifier, "title": title, "summary": "Data on " + WORDS[(i + 2) % len(WORDS)]}
                  if kind == "dataset" else {"id": identifier, "title": title, "terms": terms})
        self.db.execute("INSERT INTO research_listings(id,kind,title,keywords,added,activity,topic,work_id,record,facets) "
                        "VALUES(?,?,?,?,'','','',?,?,'{}')", (identifier, kind, title, " ".join(terms), identifier, json.dumps(record)))
        self.db.commit()

    def execute(self, flag, sql, label):
        assert flag == "--command" and len(sql.encode()) < 100_000
        before = self.db.total_changes
        results = [dict(zip([c[0] for c in cursor.description or ()], row))
                   for cursor in [self.db.execute(sql)] for row in cursor.fetchall()]
        self.db.commit()
        changes = self.db.total_changes - before
        self.reads[label] += 1
        if changes:
            self.writes += 1
            if self.after and label == "similar research lists":
                self.after(self)
        return [{"results": results, "success": True, "meta": {"changes": changes}}]

    def rows(self, sql, label):
        return self.execute("--command", sql, label)[0]["results"]

    def state(self):
        return self.db.execute("SELECT ready FROM research_similar_state").fetchall()

    def stored(self):
        return dict(self.db.execute("SELECT listing,best FROM research_similar").fetchall())


class SimilarListTests(unittest.TestCase):
    def test_local_top_24_including_a_tie_across_the_cutoff(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "search.sqlite"
            db = sqlite3.connect(path)
            try:
                db.execute("CREATE VIRTUAL TABLE research_search USING fts5(title, keywords)")
                db.executemany("INSERT INTO research_search(rowid,title,keywords) VALUES(?,?,?)",
                               [(i * 3, "kidney transplant", "heart") for i in range(55, 0, -1)])
                db.execute("INSERT INTO research_search(rowid,title,keywords) VALUES(200,'kidney kidney','heart')")
                db.commit()
                words = {1: ("kidney", "a"), 2: ("heart", "b"), 3: ("absent", "c")}
                found = similar_lists.rank(path, words, 2)
                for index, (term, key) in words.items():
                    live = db.execute(similar_lists.RANK.format(match="?"), (term,)).fetchall()
                    ordered = [row[0] for row in sorted(live, key=lambda row: (row[1], row[0]))]
                    self.assertEqual(found[index], [key, ordered])
                self.assertEqual(found[2][1], list(range(3, 73, 3)))
                self.assertEqual(found[3][1], [])
            finally:
                db.close()

    def setUp(self):
        # Many small writes, so a load can be stopped or overtaken between them.
        self.addCleanup(setattr, similar_lists, "STATEMENT_BYTES", similar_lists.STATEMENT_BYTES)
        similar_lists.STATEMENT_BYTES = 4000

    def load(self, database, **options):
        try:
            return similar_lists.load(database, workers=2, **options)
        except similar_lists.Changed:
            return {"status": "changed"}

    def lists_match_live_search(self, database):
        """The stored lists are the live ranking of each record's current words."""
        fields = [f"[{row[0]},{json.dumps(row[1])},{row[2]}]" for row in database.db.execute(
            "SELECT l.rowid,l.kind," + similar_lists.FIELDS + " FROM research_listings l")]
        words = similar_lists.search_words(fields)
        stored = {listing: (key, json.loads(best)) for listing, key, best in
                  database.db.execute("SELECT listing,words,best FROM research_similar")}
        rank = similar_lists.RANK.format(match="?")
        self.assertEqual(set(stored), set(words))
        for listing, (match, key) in words.items():
            ranked = sorted(database.db.execute(rank, (match,)).fetchall(), key=lambda row: (row[1], row[0]))
            self.assertEqual(stored[listing], (key, [row[0] for row in ranked]), listing)
        return len(stored)

    def test_dry_run_reports_and_writes_nothing(self):
        database = Database()
        result = self.load(database)
        self.assertEqual(result["status"], "dry-run")
        self.assertEqual((result["listings"], result["lists"], result["rows_to_write"]), (160, 160, 160))
        self.assertEqual(database.writes, 0)
        self.assertEqual(database.stored(), {})
        # It also previews a database without the tables, read-only.
        self.assertEqual(self.load(Database(migrate=False))["rows_to_write"], 160)

    def test_load_writes_lists_equal_to_live_search_then_only_what_changed(self):
        database = Database()
        result = self.load(database, write=True)
        self.assertEqual((result["status"], result["rows_written"]), ("ready", 160))
        self.assertEqual(database.state(), [(1,)])
        self.assertEqual(self.lists_match_live_search(database), 160)
        self.assertEqual(self.load(database, write=True), {"status": "current"})
        self.assertEqual(self.load(database, write=True, force=True)["rows_written"], 0)
        # New text switches the lists off; the next load writes only the lists that moved.
        database.add(500, " glioma sepsis")
        self.assertEqual(database.state(), [])
        result = self.load(database, write=True)
        self.assertEqual(result["status"], "ready")
        self.assertLess(result["rows_written"], 161)
        self.assertGreater(result["rows_written"], 0)
        self.lists_match_live_search(database)

    def test_an_interrupted_load_is_not_used_and_a_rerun_finishes_it(self):
        database = Database(records=300)
        writes = []

        def stop(db):
            writes.append(1)
            if len(writes) == 3:
                raise KeyboardInterrupt

        database.after = stop
        with self.assertRaises(KeyboardInterrupt):
            self.load(database, write=True)
        self.assertEqual(database.state(), [(0,)])
        partly = len(database.stored())
        self.assertTrue(0 < partly < 300)
        database.after = None
        result = self.load(database, write=True)
        self.assertEqual((result["status"], result["rows_written"]), ("ready", 300 - partly))
        self.lists_match_live_search(database)

    def test_text_changed_during_a_load_leaves_the_lists_off(self):
        database = Database(records=300)
        database.after = lambda db: (setattr(db, "after", None), db.add(301, " lactate"))
        self.assertEqual(self.load(database, write=True), {"status": "changed"})
        self.assertEqual(database.state(), [])
        self.assertEqual(self.load(database, write=True)["status"], "ready")
        self.lists_match_live_search(database)

    def test_two_loads_at_once_only_the_later_one_finishes(self):
        database = Database(records=300)
        outcome = {}

        def second(db):
            db.after = None
            # The second load starts after a text change the first one did not see.
            db.add(302, " imaging")
            outcome["second"] = self.load(db, write=True)

        database.after = second
        self.assertEqual(self.load(database, write=True), {"status": "changed"})
        self.assertEqual(outcome["second"]["status"], "ready")
        self.assertEqual(database.state(), [(1,)])
        self.lists_match_live_search(database)

    def test_a_missing_table_or_a_different_index_stops_before_any_list_is_used(self):
        self.assertEqual(self.load(Database(migrate=False), write=True), {"status": "unavailable"})
        database = Database()
        real = database.rows

        def rows(sql, label):
            found = real(sql, label)
            return [{"totals": "00"}] if label == "similar research totals" else found

        database.rows = rows
        with self.assertRaisesRegex(RuntimeError, "does not match D1"):
            similar_lists.load(database, write=True, workers=2)
        self.assertEqual(database.state(), [(0,)])
        self.assertEqual(database.stored(), {})


if __name__ == "__main__":
    unittest.main()
