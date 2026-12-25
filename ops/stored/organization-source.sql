-- {track} and {source} name one row of commons_sources. Matches the live half of src/data/coverage-organizations.ts.
DELETE FROM organization_lines WHERE track={track} AND source_id={source};
INSERT INTO organization_lines
 SELECT r.track,r.source_id,r.subject_id,coalesce(r.county_fips,''),r.subject_type,
 min(coalesce(json_extract(fields,'$.facility_name_as_reported'),json_extract(fields,'$.hospital_name_as_reported'),
  json_extract(fields,'$.subject_name'),json_extract(fields,'$.name_as_reported'),json_extract(fields,'$.name'),
  json_extract(fields,'$.establishment_name'),json_extract(fields,'$.applicant_as_filed'),
  json_extract(fields,'$.institution_as_reported'),json_extract(fields,'$.recipient_name_as_reported'),
  json_extract(fields,'$.recipient_name'),json_extract(fields,'$.borrower'),json_extract(fields,'$.property_name'))),
 sum(r.status='reported'),sum(r.status='suppressed'),count(*),
 min(nullif(r.period_start,'')),max(nullif(coalesce(r.period_end,r.period_start),''))
 FROM commons_records r INDEXED BY commons_records_source_kind
 WHERE r.track={track} AND r.source_id={source}
 AND r.subject_type NOT IN ('county','publisher','bond-issue','organization-return','research-project','hospital_price_file')
 GROUP BY r.subject_id,coalesce(r.county_fips,''),r.subject_type;
INSERT OR REPLACE INTO stored_sources
 SELECT 'organizations',track,source_id,revision,loaded,row_count FROM commons_sources WHERE track={track} AND source_id={source};
