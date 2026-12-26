-- Keep only entries missing at least one coordinate. The key order supplies a
-- county page without sorting. The trailing columns also cover its exact count.
-- Match the predicate used by serviceFrame. Older readers can ignore this index.
CREATE INDEX IF NOT EXISTS places_coordinate_gaps
  ON places(dataset_id,county_fips,name,id,lat,lon)
  WHERE NOT (lat IS NOT NULL AND lon IS NOT NULL);
