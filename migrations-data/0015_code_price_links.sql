-- Code-to-file evidence is loaded as a separate generation. The current price
-- catalogue and its active sources still control every link that readers see.
CREATE TABLE code_price_link_builds (
  generation INTEGER PRIMARY KEY CHECK (generation > 0),
  revision TEXT NOT NULL CHECK (length(revision) = 64),
  loaded TEXT NOT NULL,
  file_count INTEGER NOT NULL CHECK (file_count > 0),
  code_count INTEGER NOT NULL CHECK (code_count > 0),
  posting_count INTEGER NOT NULL CHECK (posting_count >= code_count),
  sealed INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1))
);

CREATE TABLE code_price_link_release (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL REFERENCES code_price_link_builds(generation),
  revision TEXT NOT NULL CHECK (length(revision) = 64),
  loaded TEXT NOT NULL
);

CREATE TABLE code_price_postings (
  generation INTEGER NOT NULL REFERENCES code_price_link_builds(generation),
  key TEXT NOT NULL,
  postings TEXT NOT NULL CHECK (json_valid(postings) AND json_type(postings) = 'array'),
  PRIMARY KEY (generation,key)
) WITHOUT ROWID;

CREATE TABLE code_price_files (
  generation INTEGER NOT NULL REFERENCES code_price_link_builds(generation),
  id TEXT NOT NULL CHECK (length(id) = 16),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  source_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY (generation,id),
  UNIQUE (generation,record_id)
) WITHOUT ROWID;
