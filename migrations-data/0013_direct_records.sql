-- Direct subject pages filter on all four keys and advance by record id.
-- Lead with subject_id so county-only and source-only plans stay independent.
CREATE INDEX commons_records_direct ON commons_records(subject_id,source_id,county_fips,track,id);
