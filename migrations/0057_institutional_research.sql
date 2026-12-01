CREATE TABLE institutional_research_candidates (
  url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  publisher TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('innovation-update', 'university-update', 'hospital-update', 'journal-item')),
  title TEXT NOT NULL,
  source_date TEXT,
  date_evidence TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  CHECK ((source_date IS NULL) = (date_evidence IS NULL))
) WITHOUT ROWID;

CREATE INDEX institutional_research_first_seen
  ON institutional_research_candidates (first_seen, source_id);
