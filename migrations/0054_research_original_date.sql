-- Each listing's original date at its source, beside `activity` (its latest source date):
-- a repository's GitHub creation, a paper's publication, a study's first registry posting
-- or a dataset's release. It is computed from the stored record, so loads need no change
-- and no backfill. The index lets listings be read in this order like `activity`.
ALTER TABLE research_listings ADD COLUMN original TEXT GENERATED ALWAYS AS (coalesce(CASE kind
  WHEN 'project' THEN json_extract(record,'$.created')
  WHEN 'publication' THEN json_extract(record,'$.published')
  WHEN 'study' THEN json_extract(record,'$.first_posted')
  WHEN 'dataset' THEN json_extract(record,'$.released')
END,'')) VIRTUAL;
CREATE INDEX research_original ON research_listings(original DESC,id);
