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

    def test_mixed_edits_rebuild_history_tracts_and_organizations_in_both_directions(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        for suppressed in (1, 0):
            epoch = d1.one("SELECT generation FROM commons_answer_epoch")
            d1.db.execute("UPDATE observations SET suppressed=? WHERE measure_id='one/m'", (suppressed,))
            d1.db.execute("UPDATE datasets SET revision=revision||'x' WHERE id='regional:two'")
            self.assertEqual(d1.one("SELECT generation FROM commons_answer_epoch"), epoch + 1)
            self.assertEqual(d1.one("SELECT count(*) FROM stored_sources WHERE track='' AND source_id='regional:one'"), 0)
            self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 0)
            self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
            for table, column in (("geo_history", "dataset"), ("organization_lines", "source_id")):
                self.assertEqual(d1.db.execute(f"SELECT reported,suppressed FROM {table} WHERE {column}='regional:one'").fetchone(),
                                 (1-suppressed, suppressed))
            self.assertEqual(d1.one("SELECT json_array_length(available) FROM tract_coverage WHERE measure_id='one/m'"), 1-suppressed)

    def test_late_unversioned_edit_cannot_promote_even_after_forced_rebuild(self):
        for force in (False, True):
            d1 = Database()
            stored_answers.refresh(d1, write=True)
            d1.db.execute("UPDATE datasets SET revision='r2' WHERE id='regional:two'")

            def change(sql):
                if sql == stored_answers.MARK:
                    d1.before = None
                    d1.db.executescript("UPDATE observations SET suppressed=1 WHERE measure_id='one/m'")

            d1.before = change
            self.assertEqual(stored_answers.refresh(d1, write=True, force=force)["status"], "partial")
            self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 0)
            self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
            self.assertEqual(d1.one("SELECT suppressed FROM geo_history WHERE dataset='regional:one'"), 1)

    def test_deleted_history_and_removed_measures(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        for table in ("geo_history", "tract_coverage"):
            d1.db.execute(f"DELETE FROM {table}")
            self.assertEqual(d1.one("SELECT count(*) FROM geo_history_ready"), 0)
            self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
            self.assertEqual(d1.one(f"SELECT count(*) FROM {table}"), 2)
        d1.db.executescript("DELETE FROM observations WHERE measure_id='one/m'; DELETE FROM measures WHERE id='one/m'")
        self.assertEqual(stored_answers.refresh(d1, write=True)["status"], "current")
        self.assertEqual(d1.one("SELECT count(*) FROM tract_coverage WHERE measure_id='one/m'"), 0)

    def test_direct_record_edits_invalidate_once_until_rebuilt(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        generation = "SELECT generation FROM commons_answer_epoch"
        epoch = d1.one(generation)
        d1.db.execute("DELETE FROM commons_records WHERE source_id='one'")
        self.assertEqual(d1.one(generation), epoch + 1)
        self.assertEqual(d1.one("SELECT count(*) FROM stored_sources WHERE source_id='one'"), 0)
        self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"]["organization-source"], 1)
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines WHERE source_id='one'"), 0)
        epoch = d1.one(generation)
        for i in range(50):
            d1.record(str(i), "one")
        self.assertEqual(d1.one(generation), epoch + 1)
        self.assertEqual(d1.one("SELECT count(*) FROM commons_dirty_sources"), 1)
        self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"]["organization-source"], 1)
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines WHERE source_id='one'"), 50)
        d1.db.execute("UPDATE commons_records SET source_id='two' WHERE source_id='one'")
        self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"]["organization-source"], 2)
        self.assertEqual(d1.one("SELECT count(*) FROM commons_dirty_sources"), 0)
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines WHERE source_id='two'"), 51)

    def test_line_loss_and_parent_deletion_alone(self):
        d1 = Database()
        stored_answers.refresh(d1, write=True)
        for source, part in (("one", "organization-source"), ("regional:one", "organization-dataset")):
            epoch = d1.one("SELECT generation FROM commons_answer_epoch")
            d1.db.execute("DELETE FROM organization_lines WHERE source_id=?", (source,))
            self.assertEqual(d1.one("SELECT generation FROM commons_answer_epoch"), epoch + 1)
            self.assertEqual(stored_answers.refresh(d1, write=True)["rebuilt"][part], 1)
            self.assertEqual(d1.db.execute("SELECT count(*) FROM organization_lines WHERE source_id=?", (source,)).fetchone(), (1,))
        d1.db.executescript("DELETE FROM commons_records WHERE source_id='one'; DELETE FROM commons_sources WHERE source_id='one'")
        self.assertEqual(d1.one("SELECT count(*) FROM organization_lines WHERE source_id='one'"), 0)
        self.assertEqual(d1.one("SELECT count(*) FROM commons_dirty_sources"), 0)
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
