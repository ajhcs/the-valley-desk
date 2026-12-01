-- The Valley Data Commons: harmonized values from the reviewed regional datasets, in their own
-- database so the query layer's load and size stay apart from the directory.
-- `ops/regional_commons.py` replaces one dataset's rows per import; the Worker only reads.
CREATE TABLE datasets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  source_url TEXT NOT NULL,
  license TEXT,
  citation TEXT NOT NULL,
  -- The publisher's required credit and disclaimer, shown with every value served.
  notice TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('observations','places')),
  loaded TEXT NOT NULL,
  source_updated TEXT,
  row_count INTEGER NOT NULL,
  revision TEXT NOT NULL
);
CREATE TABLE measures (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL,
  label TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  source_field TEXT NOT NULL,
  geo_types TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  n INTEGER NOT NULL
);
CREATE INDEX measures_dataset ON measures(dataset_id);
-- Every geography rolls up to one of the nine counties.
CREATE TABLE geographies (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  county_fips TEXT NOT NULL
);
CREATE INDEX geographies_county ON geographies(county_fips,type);
CREATE TABLE observations (
  measure_id TEXT NOT NULL,
  geo_id TEXT NOT NULL,
  period TEXT NOT NULL,
  sex TEXT NOT NULL DEFAULT '',
  race TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  other TEXT NOT NULL DEFAULT '',
  value REAL,
  low REAL,
  high REAL,
  suppressed INTEGER NOT NULL DEFAULT 0,
  county_fips TEXT NOT NULL,
  PRIMARY KEY (measure_id,geo_id,period,sex,race,age,other)
) WITHOUT ROWID;
CREATE INDEX observations_county ON observations(measure_id,county_fips,period);
CREATE TABLE places (
  dataset_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL DEFAULT '',
  county_fips TEXT NOT NULL,
  lat REAL,
  lon REAL,
  date TEXT NOT NULL DEFAULT '',
  attributes TEXT NOT NULL,
  PRIMARY KEY (dataset_id,id)
) WITHOUT ROWID;
CREATE INDEX places_county ON places(dataset_id,county_fips,category);
-- The data version keys the Worker's edge cache, so a load shows on the next request.
CREATE TABLE commons_meta (id INTEGER PRIMARY KEY CHECK (id=1), version TEXT NOT NULL, updated TEXT NOT NULL);
INSERT INTO commons_meta VALUES (1,'empty','');
