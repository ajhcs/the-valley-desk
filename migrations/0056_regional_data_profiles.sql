-- Each regional dataset's profile from its publisher's own metadata: first-published and
-- last-updated dates, the field dictionary (JSON), total and in-region row counts, the period
-- the data covers, and tested in-region queries (JSON). The nightly freshness step writes it;
-- pages, the API and MCP read it beside the listing.
CREATE TABLE regional_data_profiles (
  id TEXT PRIMARY KEY,
  attempted TEXT NOT NULL,
  checked TEXT,
  platform TEXT,
  publisher_created TEXT,
  publisher_updated TEXT,
  fields TEXT,
  row_count INTEGER,
  regional_row_count INTEGER,
  period_start TEXT,
  period_end TEXT,
  queries TEXT,
  review_reason TEXT
);
-- The first-published date joins the listing's record, as the publisher update did in 0055,
-- so the directory can order regional data by it.
CREATE TRIGGER regional_data_profiles_insert_created AFTER INSERT ON regional_data_profiles BEGIN
  UPDATE research_listings SET record=json_set(record,'$.publisher_created',new.publisher_created)
  WHERE id=new.id AND kind='regional-data' AND json_extract(record,'$.publisher_created') IS NOT new.publisher_created;
END;
CREATE TRIGGER regional_data_profiles_update_created AFTER UPDATE OF publisher_created ON regional_data_profiles BEGIN
  UPDATE research_listings SET record=json_set(record,'$.publisher_created',new.publisher_created)
  WHERE id=new.id AND kind='regional-data' AND json_extract(record,'$.publisher_created') IS NOT new.publisher_created;
END;
-- A load writes the reviewed record without the profile date; restore it from the profile.
CREATE TRIGGER regional_data_listing_insert_created AFTER INSERT ON research_listings
WHEN new.kind='regional-data' AND EXISTS(SELECT 1 FROM regional_data_profiles WHERE id=new.id) BEGIN
  UPDATE research_listings SET
    record=json_set(record,'$.publisher_created',(SELECT publisher_created FROM regional_data_profiles WHERE id=new.id))
  WHERE id=new.id;
END;
CREATE TRIGGER regional_data_listing_update_created AFTER UPDATE OF record ON research_listings
WHEN new.kind='regional-data' AND EXISTS(SELECT 1 FROM regional_data_profiles WHERE id=new.id)
  AND json_extract(new.record,'$.publisher_created') IS NOT (SELECT publisher_created FROM regional_data_profiles WHERE id=new.id) BEGIN
  UPDATE research_listings SET
    record=json_set(record,'$.publisher_created',(SELECT publisher_created FROM regional_data_profiles WHERE id=new.id))
  WHERE id=new.id;
END;
-- `original` (0054) gains regional data's first-published date. It is a virtual column, so
-- dropping and re-adding it changes only the schema; the index is rebuilt.
-- Dropping a column re-checks every view. `research_visible` reads the software removal table,
-- which production keeps from ops/directory-removals.sql; the same idempotent statement here
-- changes nothing there and lets a database built from migrations alone pass the check.
CREATE TABLE IF NOT EXISTS public_directory_removals (
    github_id TEXT PRIMARY KEY NOT NULL
        CHECK (github_id NOT GLOB '*[^0-9]*' AND length(github_id) BETWEEN 1 AND 20 AND substr(github_id, 1, 1) != '0'),
    removed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) WITHOUT ROWID;
DROP INDEX research_original;
ALTER TABLE research_listings DROP COLUMN original;
ALTER TABLE research_listings ADD COLUMN original TEXT GENERATED ALWAYS AS (coalesce(CASE kind
  WHEN 'project' THEN json_extract(record,'$.created')
  WHEN 'publication' THEN json_extract(record,'$.published')
  WHEN 'study' THEN json_extract(record,'$.first_posted')
  WHEN 'dataset' THEN json_extract(record,'$.released')
  WHEN 'regional-data' THEN json_extract(record,'$.publisher_created')
END,'')) VIRTUAL;
CREATE INDEX research_original ON research_listings(original DESC,id);
