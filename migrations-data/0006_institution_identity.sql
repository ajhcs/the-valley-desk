-- Institution identity. A hospital site (roster ID), a Medicare provider (CCN), a financial reporter
-- (cost-report provider or IRS filer EIN) and a price-file host each have their own entity and
-- identifiers, joined by dated links. A shared price-file host is a hosting relationship only; no
-- owner or health-system entity exists until evidence of ownership or control supports one. Each financial report is one row, so it counts once however
-- many sites link to it. Each county is kept by its geographic use with a decision, evidence and a
-- status; a county no reviewed evidence confirms stays 'unresolved' and is flagged wherever shown.
-- `ops/commons_identity.py` replaces every row in one import; the Worker only reads.
CREATE TABLE institution_entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('site','medicare_provider','financial_reporter','price_file_host')),
  name TEXT NOT NULL,
  state TEXT,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_locator TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX institution_entities_kind ON institution_entities(kind, name, id);

CREATE TABLE institution_identifiers (
  entity_id TEXT NOT NULL,
  namespace TEXT NOT NULL,
  identifier TEXT NOT NULL,
  -- The publisher's relationship for an identifier held through another body, such as a billing NPI.
  role TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  source_locator TEXT NOT NULL,
  PRIMARY KEY (namespace, identifier, entity_id)
) WITHOUT ROWID;
CREATE INDEX institution_identifiers_entity ON institution_identifiers(entity_id, namespace);

-- valid_from and valid_to are the dates the evidence covers (report or return periods), NULL when
-- the source states none. observed is the month a dated snapshot was published.
CREATE TABLE institution_links (
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  relationship TEXT NOT NULL,
  valid_from TEXT,
  valid_to TEXT,
  observed TEXT,
  source TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  evidence_locator TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, relationship),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
) WITHOUT ROWID;
CREATE INDEX institution_links_to ON institution_links(to_id, relationship);

-- source_record_id is the value in observations.other: the CMS report record number or IRS return.
CREATE TABLE institution_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  source TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT NOT NULL,
  in_commons INTEGER NOT NULL CHECK (in_commons IN (0,1)),
  source_url TEXT NOT NULL,
  source_locator TEXT NOT NULL,
  UNIQUE (source, source_record_id)
) WITHOUT ROWID;
CREATE INDEX institution_reports_reporter ON institution_reports(reporter_id, period_end);
CREATE INDEX institution_reports_record ON institution_reports(source_record_id);

-- report_id is '' for an entity-wide decision.
CREATE TABLE institution_counties (
  entity_id TEXT NOT NULL,
  report_id TEXT NOT NULL DEFAULT '',
  use TEXT NOT NULL CHECK (use IN ('as_filed','provider_file','located','mailing')),
  county_fips TEXT,
  county_name TEXT NOT NULL DEFAULT '',
  published_value TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL CHECK (decision IN ('placed','outside_region','confirmed','conflicts','missing','placeholder','retained','unverified')),
  status TEXT NOT NULL CHECK (status IN ('resolved','unresolved')),
  method TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  evidence_locator TEXT NOT NULL,
  decided TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entity_id, report_id, use)
) WITHOUT ROWID;
CREATE INDEX institution_counties_report ON institution_counties(report_id, use);
CREATE INDEX institution_counties_status ON institution_counties(status, use, entity_id);
