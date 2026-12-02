CREATE TABLE commons_sources (
  track TEXT NOT NULL,
  source_id TEXT NOT NULL,
  publisher TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  reuse_evidence_url TEXT NOT NULL,
  attribution TEXT,
  loaded TEXT NOT NULL,
  revision TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (track, source_id)
) WITHOUT ROWID;

CREATE TABLE commons_records (
  id TEXT PRIMARY KEY,
  track TEXT NOT NULL,
  source_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  record_type TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  county_fips TEXT,
  status TEXT NOT NULL CHECK (status IN ('reported','suppressed','unavailable')),
  source_record_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_locator TEXT NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields)),
  FOREIGN KEY (track, source_id) REFERENCES commons_sources(track, source_id)
);

CREATE INDEX commons_records_track ON commons_records(track, id);
CREATE INDEX commons_records_source ON commons_records(source_id, id);
CREATE INDEX commons_records_subject ON commons_records(subject_id, id);
CREATE INDEX commons_records_county ON commons_records(county_fips, id);
CREATE INDEX commons_records_type ON commons_records(record_type, id);
