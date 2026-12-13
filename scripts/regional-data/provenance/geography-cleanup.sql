-- Geography cleanup after the provenance refresh that loads Philadelphia's 2010 IDs as
-- tract-2010 and block-group-2010 (ops/regional-commons.md, "Provenance and valid comparisons").
-- Run once both philadelphia-heat-vulnerability and philadelphia-neighborhood-food-retail have
-- reloaded. Safe to rerun: each statement changes nothing the second time.
--
-- 1. The releases before the refresh published those 2010 IDs as tract:… and block-group:…. Their
--    archived values keep their release and value; their key moves to the 2010 type so a trace
--    names the right boundary and follows the same area across releases. The reload recorded the
--    2010 keys as absent from the earlier release; drop those markers where the archive holds the
--    value under the old key.
DELETE FROM commons_value_versions
WHERE absent = 1 AND measure_id LIKE 'philadelphia-heat-vulnerability/%' AND geo_id LIKE 'tract-2010:%'
  AND EXISTS (SELECT 1 FROM commons_value_versions o WHERE o.measure_id = commons_value_versions.measure_id
    AND o.geo_id = 'tract:' || substr(commons_value_versions.geo_id, 12) AND o.period = commons_value_versions.period
    AND o.sex = commons_value_versions.sex AND o.race = commons_value_versions.race AND o.age = commons_value_versions.age
    AND o.other = commons_value_versions.other AND o.release_seq = commons_value_versions.release_seq);
UPDATE commons_value_versions SET geo_id = 'tract-2010:' || substr(geo_id, 7)
WHERE measure_id LIKE 'philadelphia-heat-vulnerability/%' AND geo_id LIKE 'tract:%';
DELETE FROM commons_value_versions
WHERE absent = 1 AND measure_id LIKE 'philadelphia-neighborhood-food-retail/%' AND geo_id LIKE 'block-group-2010:%'
  AND EXISTS (SELECT 1 FROM commons_value_versions o WHERE o.measure_id = commons_value_versions.measure_id
    AND o.geo_id = 'block-group:' || substr(commons_value_versions.geo_id, 18) AND o.period = commons_value_versions.period
    AND o.sex = commons_value_versions.sex AND o.race = commons_value_versions.race AND o.age = commons_value_versions.age
    AND o.other = commons_value_versions.other AND o.release_seq = commons_value_versions.release_seq);
UPDATE commons_value_versions SET geo_id = 'block-group-2010:' || substr(geo_id, 13)
WHERE measure_id LIKE 'philadelphia-neighborhood-food-retail/%' AND geo_id LIKE 'block-group:%';
-- 2. Remove 2020-type geographies that no current or archived value uses: the 2010 IDs the two
--    datasets used to share them with. Every remaining tract is in the 2024 frame (1,449).
DELETE FROM geographies WHERE type IN ('tract', 'block-group')
  AND id NOT IN (SELECT DISTINCT geo_id FROM observations)
  AND id NOT IN (SELECT DISTINCT geo_id FROM commons_value_versions);
