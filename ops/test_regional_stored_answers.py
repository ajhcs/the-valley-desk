import contextlib
import io
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest import mock

import commons_wave_data
import regional_commons
import stored_answers

ROOT = Path(__file__).resolve().parents[1]


class Database:
    """A stand-in for the Data Commons database. `before` runs ahead of each write."""

    def __init__(self, migrate=True):
        self.db = sqlite3.connect(":memory:")
        for path in sorted((ROOT / "migrations-data").glob("*.sql")):
            if migrate or path.name < "0020":
                self.db.executescript(path.read_text())
        self.read_events, self.writes, self.before = [], [], None
        for name in ("one", "two"):
            self.db.execute("INSERT INTO datasets VALUES(?,?,'P','https://example.org',NULL,'C','N','observations','2026',NULL,1,'r1')", (f"regional:{name}", name))
            self.db.execute("INSERT INTO measures VALUES(?,?,'M','','T','v',?,NULL,NULL,1)", (f"{name}/m", f"regional:{name}", '["facility","tract"]'))
            self.db.execute("INSERT INTO commons_sources VALUES('track',?,'P','T','u','u',NULL,'2026','r1',1,1)", (name,))
            self.record(name + ":1", name)
            for geo in ("facility:1", "tract:42101000100"):
                self.db.execute("INSERT INTO observations(measure_id,geo_id,period,value,county_fips) VALUES(?,?,'2024',1,'42101')", (f"{name}/m", geo))
        self.db.commit()

    def record(self, identifier, source):
        self.db.execute("INSERT INTO commons_records VALUES(?,'track',?,?,'institution','r','2024','2025','42101','reported','r','u','l','{\"name\":\"N\"}')",
                        (identifier, source, "school:" + identifier))

    def execute(self, flag, sql, label):
        assert flag == "--command" and not sql.lstrip().startswith("--") and "{" not in sql
        if ";" in sql or sql.startswith("INSERT"):
            if self.before:
                self.before(sql)
            self.writes.append(sql)
            self.db.executescript("BEGIN;" + sql + ";COMMIT;")
            return [{"results": [], "success": True}]
        cursor = self.db.execute(sql)
        return [{"results": [dict(zip([c[0] for c in cursor.description], row)) for row in cursor], "success": True}]

    def rows(self, sql, label):
        return self.execute("--command", sql, label)[0]["results"]

    def one(self, sql):
        return self.db.execute(sql).fetchone()[0]


class StoredAnswersTest(unittest.TestCase):
    def test_only_changed_sources_are_rebuilt(self):
        d1 = Database()
        self.assertEqual(stored_answers.refresh(d1)["rebuild"], {"organization-source": 2, "organization-dataset": 2, "history-dataset": 2})
        self.assertEqual(d1.writes, [])
        self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines"), 4)
        self.assertEqual(d1.one("SELECT count(*) FROM geo_history"), 2)
        d1.writes.clear()
        self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
        self.assertEqual(d1.writes, [])
        d1.record("one:2", "one")
        d1.db.execute("UPDATE commons_sources SET revision='r2',row_count=2 WHERE source_id='one'")
        self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"], {"organization-source": 1, "organization-dataset": 0, "history-dataset": 0})
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines WHERE track='track'"), 3)

    def test_a_load_brings_the_history_mark_back(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        d1.db.executescript("UPDATE observations SET value=2 WHERE measure_id='one/m'; UPDATE datasets SET revision='r2' WHERE id='regional:one'")
        self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 0)
        result = stored_answers.refresh(d1, write=True)
        self.assertEqual((result["status"], result["rebuilt"]["history-dataset"]), ("current", 1))
        self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 1)
        # Values changed with no new version: nothing stored about them can be trusted.
        d1.db.executescript("UPDATE observations SET suppressed=1")
        self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"]["history-dataset"], 2)
        self.assertEqual(d1.one("SELECT min(suppressed) FROM geo_history"), 1)

    def test_a_load_during_the_rebuild_leaves_pages_reading_live(self):
        d1 = Database()

        def load(sql):
            if "history-dataset" in sql or "INSERT OR IGNORE INTO geo_history_ready" in sql:
                d1.before = None
                d1.db.executescript("UPDATE datasets SET revision='r2' WHERE id='regional:two'; UPDATE observations SET value=3 WHERE measure_id='two/m'")

        d1.before = load
        result = stored_answers.refresh(d1, write=True)
        self.assertEqual((result["status"], result["left"]), ("partial", 2))
        self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 0)
        self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")

    def test_removed_sources_leave_nothing_behind(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        d1.db.executescript("PRAGMA foreign_keys=OFF; DELETE FROM commons_records WHERE source_id='two'; DELETE FROM commons_sources WHERE source_id='two';"
                            "DELETE FROM observations WHERE measure_id='two/m'; DELETE FROM measures WHERE id='two/m'; DELETE FROM datasets WHERE id='regional:two';"
                            "UPDATE datasets SET revision='r2'")
        self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
        for table, column in (("organization_lines", "source_id"), ("stored_sources", "source_id"), ("geo_history", "dataset")):
            self.assertEqual(d1.one(f"SELECT count(*) FROM {table} WHERE {column} LIKE '%two'"), 0, table)

    def test_loaders_survive_a_missing_table_and_a_failure(self):
        self.assertEqual(stored_answers.after_load(Database(migrate=False)), {"status": "unavailable"})
        self.assertEqual(stored_answers.after_load(None), {"status": "failed", "error": "AttributeError"})

    def test_a_load_by_hand_reports_the_stored_answers(self):
        for loader, step in ((regional_commons, "refresh"), (commons_wave_data, "stage")):
            out, err = io.StringIO(), io.StringIO()
            with self.subTest(loader.__name__), tempfile.TemporaryDirectory() as folder, mock.patch("daily_d1.D1"), \
                    mock.patch.object(loader, step, return_value={"one": "loaded"}), \
                    mock.patch.object(stored_answers, "after_load", return_value={"status": "current"}), \
                    mock.patch("sys.argv", ["loader", folder, "--load"]), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                loader.main()
            self.assertIn("loaded", out.getvalue())
            self.assertEqual(err.getvalue(), 'stored answers {"status": "current"}\n')


if __name__ == "__main__":
    unittest.main()
