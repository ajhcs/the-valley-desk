-- {source} is one id in datasets. Names stay in geographies, so a corrected name needs no refresh.
DELETE FROM organization_lines WHERE track='' AND source_id={source};
INSERT INTO organization_lines
 SELECT '',m.dataset_id,o.geo_id,o.county_fips,substr(o.geo_id,1,instr(o.geo_id,':')-1),NULL,
 sum(o.suppressed=0 AND o.value IS NOT NULL),sum(o.suppressed<>0),count(*),
 min(substr(nullif(o.period,''),1,10)),max(substr(nullif(o.period,''),-10))
 FROM measures m CROSS JOIN observations o ON o.measure_id=m.id
 WHERE m.dataset_id={source} AND (m.geo_types LIKE '%"facility"%' OR m.geo_types LIKE '%"filing-organization"%')
 AND (o.geo_id GLOB 'facility:*' OR o.geo_id GLOB 'filing-organization:*')
 GROUP BY o.geo_id,o.county_fips;
INSERT OR REPLACE INTO stored_sources
 SELECT 'organizations','',id,revision,loaded,row_count FROM datasets WHERE id={source};
