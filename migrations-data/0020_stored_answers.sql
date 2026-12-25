-- Short answers worked out from long tables, kept so that a page does not read a million rows.
-- stored_sources holds the version of each source its rows came from. A page uses rows only while
-- that version is the current one and reads the other sources live, so a load never shows old rows.
-- ops/stored_answers.py fills both tables. The Worker also answers without them.
CREATE TABLE stored_sources (
  answer TEXT NOT NULL, track TEXT NOT NULL, source_id TEXT NOT NULL,
  revision TEXT, loaded TEXT, row_count INTEGER,
  PRIMARY KEY (answer, track, source_id)
) WITHOUT ROWID;
-- One row for each subject, county and kind that a source reports. A dataset has the track ''.
CREATE TABLE organization_lines (
  track TEXT NOT NULL, source_id TEXT NOT NULL,
  id TEXT NOT NULL, county TEXT NOT NULL, kind TEXT NOT NULL, name TEXT,
  reported INTEGER NOT NULL, suppressed INTEGER NOT NULL, total INTEGER NOT NULL,
  first TEXT, last TEXT,
  PRIMARY KEY (track, source_id, id, county, kind)
) WITHOUT ROWID;
