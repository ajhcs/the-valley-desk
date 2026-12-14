-- Provenance for every published value: the release it came from, how the loader read and
-- transformed it, and the earlier releases it replaced. `ops/regional_commons.py` writes these
-- rows in the same import that replaces a dataset's values; the Worker only reads them.
--
-- A release is one load of one dataset. Loading a dataset again marks its previous release
-- superseded and keeps it, so a value can be read as the Commons published it on an earlier date.
CREATE TABLE commons_releases (
  id TEXT PRIMARY KEY,                 -- dataset_id || '@' || revision
  seq INTEGER NOT NULL UNIQUE,         -- load order across the Commons; as-of reads follow it
  dataset_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  -- The publisher's edition, such as "2024 file" or "2025 release", from the reviewed release register.
  series TEXT NOT NULL DEFAULT '',
  edition TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  -- What the loader read: URLs, pinned digests and snapshot files.
  source_files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_files)),
  source_updated TEXT,
  loaded TEXT NOT NULL,
  coverage_start TEXT,
  coverage_end TEXT,
  row_count INTEGER NOT NULL,
  mapping_sha256 TEXT,                 -- the reviewed mapping the loader used; NULL when backfilled
  status TEXT NOT NULL CHECK (status IN ('current','superseded','withdrawn')),
  superseded_by TEXT,
  superseded_on TEXT,
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL DEFAULT 'loader' CHECK (recorded_by IN ('loader','backfill'))
) WITHOUT ROWID;
CREATE INDEX commons_releases_dataset ON commons_releases(dataset_id, seq);

-- How the loader read a measure's values. Written for a release only when it differs from the
-- measure's previous description, so the description in force for a release is the latest
-- row at or before it. Scope, unit class and comparison rules are reviewed data in
-- scripts/regional-data/provenance/, applied by the Worker.
CREATE TABLE commons_measure_provenance (
  measure_id TEXT NOT NULL,
  release_id TEXT NOT NULL,
  release_seq INTEGER NOT NULL,
  digest TEXT NOT NULL,
  source_field TEXT NOT NULL,
  unit TEXT NOT NULL,
  -- {"platform","source","match":{...}}: the publisher fields that identify a value's native row.
  locator TEXT NOT NULL CHECK (json_valid(locator)),
  transformation TEXT NOT NULL,
  limitations TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(limitations)),
  PRIMARY KEY (measure_id, release_seq)
) WITHOUT ROWID;

-- Values a later release changed or removed, kept under the release that published them. A row
-- with absent=1 records that the key did not exist in that release (a later one added it).
-- Unchanged values are not copied: the value in force for a release is the first version at or
-- after it, else the current value.
CREATE TABLE commons_value_versions (
  measure_id TEXT NOT NULL,
  geo_id TEXT NOT NULL,
  period TEXT NOT NULL,
  sex TEXT NOT NULL DEFAULT '',
  race TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  other TEXT NOT NULL DEFAULT '',
  release_seq INTEGER NOT NULL,
  release_id TEXT NOT NULL,
  value REAL,
  low REAL,
  high REAL,
  suppressed INTEGER NOT NULL DEFAULT 0,
  absent INTEGER NOT NULL DEFAULT 0 CHECK (absent IN (0,1)),
  PRIMARY KEY (measure_id, geo_id, period, sex, race, age, other, release_seq)
) WITHOUT ROWID;

-- The loader stages a release's values here, compares them with the current ones, then moves
-- them into observations within the same import. It is empty between imports.
CREATE TABLE observations_incoming (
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

-- Datasets loaded before this migration get one current release each, marked as backfilled:
-- their source and dates are known, how each measure was read is recorded at the next load.
INSERT INTO commons_releases(id,seq,dataset_id,revision,source_url,source_updated,loaded,row_count,status,note,recorded_by)
SELECT id || '@' || revision, row_number() OVER (ORDER BY loaded, id), id, revision, source_url, source_updated, loaded, row_count,
  'current', 'Loaded before provenance was recorded; measure provenance follows from the next load.', 'backfill'
FROM datasets;
