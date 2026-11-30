-- A regional dataset's latest source date is the publisher's own last update, which the
-- freshness job reads from publisher metadata into regional_data_checks. These triggers copy
-- it into the listing's `activity` column, so the directory can order by it, and into its
-- record as `publisher_updated`, so cards, pages and the API can show it. Neither the loader
-- nor the freshness job needs to know about the copy.
-- The search and facet index changes only with a listing's title, keywords or facets. Limiting
-- its trigger to those columns lets the date copies below update a row before or after the
-- insert trigger has indexed it (SQLite runs the newest trigger first).
DROP TRIGGER research_change;
CREATE TRIGGER research_change AFTER UPDATE OF title,keywords,facets ON research_listings BEGIN
 INSERT INTO research_search(research_search,rowid,title,keywords) VALUES('delete',old.rowid,old.title,old.keywords);
 INSERT INTO research_search(rowid,title,keywords) VALUES(new.rowid,new.title,new.keywords);
 DELETE FROM research_facets WHERE id=old.id;
 INSERT OR IGNORE INTO research_facets SELECT f.key,v.value,new.id
 FROM json_each(new.facets) f,json_each(f.value) v;
END;
CREATE TRIGGER regional_data_checks_insert_date AFTER INSERT ON regional_data_checks BEGIN
  UPDATE research_listings SET activity=coalesce(new.publisher_updated,''),
    record=json_set(record,'$.publisher_updated',new.publisher_updated)
  WHERE id=new.id AND kind='regional-data'
    AND (activity IS NOT coalesce(new.publisher_updated,'') OR json_extract(record,'$.publisher_updated') IS NOT new.publisher_updated);
END;
CREATE TRIGGER regional_data_checks_update_date AFTER UPDATE OF publisher_updated ON regional_data_checks BEGIN
  UPDATE research_listings SET activity=coalesce(new.publisher_updated,''),
    record=json_set(record,'$.publisher_updated',new.publisher_updated)
  WHERE id=new.id AND kind='regional-data'
    AND (activity IS NOT coalesce(new.publisher_updated,'') OR json_extract(record,'$.publisher_updated') IS NOT new.publisher_updated);
END;
-- A load writes the reviewed record without the publisher date; restore it from the checks.
CREATE TRIGGER regional_data_listing_insert_date AFTER INSERT ON research_listings
WHEN new.kind='regional-data' BEGIN
  UPDATE research_listings SET
    activity=coalesce((SELECT publisher_updated FROM regional_data_checks WHERE id=new.id),''),
    record=json_set(record,'$.publisher_updated',(SELECT publisher_updated FROM regional_data_checks WHERE id=new.id))
  WHERE id=new.id;
END;
CREATE TRIGGER regional_data_listing_update_date AFTER UPDATE OF activity,record ON research_listings
WHEN new.kind='regional-data'
  AND (new.activity IS NOT coalesce((SELECT publisher_updated FROM regional_data_checks WHERE id=new.id),'')
    OR json_type(new.record,'$.publisher_updated') IS NULL
    OR json_extract(new.record,'$.publisher_updated') IS NOT (SELECT publisher_updated FROM regional_data_checks WHERE id=new.id)) BEGIN
  UPDATE research_listings SET
    activity=coalesce((SELECT publisher_updated FROM regional_data_checks WHERE id=new.id),''),
    record=json_set(record,'$.publisher_updated',(SELECT publisher_updated FROM regional_data_checks WHERE id=new.id))
  WHERE id=new.id;
END;
UPDATE research_listings SET
  activity=coalesce((SELECT publisher_updated FROM regional_data_checks c WHERE c.id=research_listings.id),''),
  record=json_set(record,'$.publisher_updated',(SELECT publisher_updated FROM regional_data_checks c WHERE c.id=research_listings.id))
WHERE kind='regional-data';
