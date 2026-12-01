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
CREATE INDEX institutional_research_last_seen
  ON institutional_research_candidates (last_seen);

CREATE TABLE institutional_research_links (
  article_url TEXT NOT NULL REFERENCES institutional_research_candidates(url),
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('repository', 'software-site', 'dataset', 'trial', 'doi', 'publication')),
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  PRIMARY KEY (article_url, url)
) WITHOUT ROWID;

CREATE INDEX institutional_research_links_first_seen
  ON institutional_research_links (first_seen, article_url);
CREATE INDEX institutional_research_links_last_seen
  ON institutional_research_links (last_seen);
