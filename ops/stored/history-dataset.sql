-- One dataset's part of ops/refresh-geo-history.sql, which rebuilds every dataset in one long statement.
DELETE FROM geo_history WHERE dataset={source};
INSERT INTO geo_history
 SELECT o.geo_id,o.county_fips,m.dataset_id,
 min(substr(nullif(o.period,''),1,10)),max(substr(nullif(o.period,''),-10)),
 count(DISTINCT nullif(o.period,'')),sum(o.suppressed=0 AND o.value IS NOT NULL),
 sum(o.suppressed<>0),count(*)
 FROM measures m CROSS JOIN observations o ON o.measure_id=m.id
 WHERE m.dataset_id={source} AND (o.geo_id GLOB 'tract:*' OR o.geo_id GLOB 'county:*' OR o.geo_id GLOB 'municipality:*')
 AND instr(m.geo_types,'"'||substr(o.geo_id,1,instr(o.geo_id,':')-1)||'"')>0
 GROUP BY o.geo_id,o.county_fips;
DELETE FROM tract_coverage WHERE measure_id IN (SELECT id FROM measures WHERE dataset_id={source});
INSERT INTO tract_coverage
 SELECT measure_id,period,json_group_array(geo_id) FILTER (
   WHERE n=1 AND suppressed=0 AND unstratified AND county_fips=substr(geo_id,7,5)
     AND typeof(value) IN ('real','integer') AND abs(CAST(value AS REAL))<=1.7976931348623157e308)
 FROM (
   SELECT o.measure_id,o.geo_id,o.period,o.county_fips,o.value,o.suppressed,
     (o.age='' AND o.sex='' AND o.race='' AND o.other='') AS unstratified,count(*) AS n
   FROM measures m CROSS JOIN observations o ON o.measure_id=m.id AND o.geo_id>='tract:' AND o.geo_id<'tract;'
   WHERE m.dataset_id={source}
   GROUP BY o.measure_id,o.geo_id,o.period
 )
 GROUP BY measure_id,period;
INSERT OR REPLACE INTO stored_sources
 SELECT 'history','',id,revision,loaded,row_count FROM datasets WHERE id={source};
