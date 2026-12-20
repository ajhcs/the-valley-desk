-- Submit all statements as a single transactional batch.
DELETE FROM geo_history_ready;
DELETE FROM geo_history;
INSERT INTO geo_history
 SELECT o.geo_id,o.county_fips,m.dataset_id,
 min(substr(nullif(o.period,''),1,10)),max(substr(nullif(o.period,''),-10)),
 count(DISTINCT nullif(o.period,'')),sum(o.suppressed=0 AND o.value IS NOT NULL),
 sum(o.suppressed<>0),count(*)
 FROM observations o JOIN measures m ON m.id=o.measure_id
 WHERE (o.geo_id GLOB 'tract:*' OR o.geo_id GLOB 'county:*' OR o.geo_id GLOB 'municipality:*')
 AND instr(m.geo_types,'"'||substr(o.geo_id,1,instr(o.geo_id,':')-1)||'"')>0
 GROUP BY o.geo_id,o.county_fips,m.dataset_id;
DELETE FROM tract_coverage;
INSERT INTO tract_coverage
 SELECT measure_id,period,json_group_array(geo_id) FILTER (
   WHERE n=1 AND suppressed=0 AND unstratified AND county_fips=substr(geo_id,7,5)
     AND typeof(value) IN ('real','integer') AND abs(CAST(value AS REAL))<=1.7976931348623157e308)
 FROM (
   SELECT measure_id,geo_id,period,county_fips,value,suppressed,
     (age='' AND sex='' AND race='' AND other='') AS unstratified,count(*) AS n
   FROM observations WHERE geo_id>='tract:' AND geo_id<'tract;'
   GROUP BY measure_id,geo_id,period
 )
 GROUP BY measure_id,period;
INSERT INTO geo_history_ready VALUES(1);
