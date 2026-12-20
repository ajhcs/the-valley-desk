-- Local candidate only. The Worker can always fall back to the live query.
CREATE TABLE geo_history (
 geo TEXT NOT NULL, county TEXT NOT NULL, dataset TEXT NOT NULL,
 first TEXT, last TEXT, periods INTEGER NOT NULL, reported INTEGER NOT NULL,
 suppressed INTEGER NOT NULL, total INTEGER NOT NULL,
 PRIMARY KEY(geo,county,dataset)
) WITHOUT ROWID;
CREATE TABLE geo_history_ready (id INTEGER PRIMARY KEY CHECK(id=1));
CREATE TRIGGER invalidate_observations_INSERT AFTER INSERT ON observations BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
CREATE TRIGGER invalidate_observations_UPDATE AFTER UPDATE ON observations BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
CREATE TRIGGER invalidate_observations_DELETE AFTER DELETE ON observations BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
CREATE TRIGGER invalidate_measures_INSERT AFTER INSERT ON measures BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
CREATE TRIGGER invalidate_measures_UPDATE AFTER UPDATE ON measures BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
CREATE TRIGGER invalidate_measures_DELETE AFTER DELETE ON measures BEGIN DELETE FROM geo_history_ready WHERE id=1; END;
-- A period is present even if none of its tracts has a usable point.
CREATE TABLE tract_coverage (
 measure_id TEXT NOT NULL, period TEXT NOT NULL, available TEXT NOT NULL,
 PRIMARY KEY(measure_id,period)
) WITHOUT ROWID;
