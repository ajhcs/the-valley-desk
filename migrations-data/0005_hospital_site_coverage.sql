-- The reviewed state-licensed site roster and the evidence used for each domain.
CREATE TABLE hospital_coverage_domains (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  position INTEGER NOT NULL UNIQUE
) WITHOUT ROWID;
CREATE TABLE hospital_coverage_sources (
  id TEXT PRIMARY KEY,
  track TEXT,
  title TEXT NOT NULL,
  url TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE hospital_coverage_sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  county_fips TEXT NOT NULL,
  roster_url TEXT NOT NULL,
  address TEXT,
  city TEXT,
  facility_type TEXT,
  zip TEXT,
  site_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  in_hospital_denominator INTEGER NOT NULL CHECK(in_hospital_denominator IN (0,1)),
  roster_locator TEXT NOT NULL,
  domains TEXT NOT NULL CHECK(json_valid(domains))
) WITHOUT ROWID;
CREATE INDEX hospital_coverage_sites_county ON hospital_coverage_sites(county_fips, in_hospital_denominator, name, id);
CREATE TABLE hospital_coverage_unmatched (
  domain TEXT NOT NULL,
  source_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  county_fips TEXT,
  details TEXT NOT NULL CHECK(json_valid(details)),
  PRIMARY KEY (domain, source_id, subject_id)
) WITHOUT ROWID;
CREATE INDEX hospital_coverage_unmatched_county ON hospital_coverage_unmatched(county_fips,domain);
