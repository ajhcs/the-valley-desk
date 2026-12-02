-- Cover the county-scoped hospital source counts in the reporting explorer.
CREATE INDEX IF NOT EXISTS commons_records_county_source ON commons_records(county_fips, track, source_id);
