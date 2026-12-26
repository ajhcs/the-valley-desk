-- Only these published, superseded mappings are unsafe. The CMS writer
-- loses signed amounts, the water mappings lack the corrected scope and
-- lead fields, and the emergency department mapping drops the HSA marks.
-- Keep earlier releases readable and allow supersession or withdrawal.
CREATE TABLE commons_retired_mappings (
 dataset_id TEXT NOT NULL, mapping_sha256 TEXT NOT NULL, PRIMARY KEY(dataset_id,mapping_sha256)
) WITHOUT ROWID;
INSERT INTO commons_retired_mappings VALUES
 ('regional:cms-hospital-cost-report-history','d606829c058ce99b25dacbebd7c006cb9b64a69a9ea461cece6a41cedf2cd6b4'),
 ('regional:nj-respiratory-ed-county-nssp','71b683dccda65b7c20efb6417549cb093b543a111a44413299e348cd0bc6efca'),
 ('regional:sdwa-drinking-water-county','bc57ab8575596a38175c6ec029b388026815ac708bcea7ecb079af8607356537'),
 ('regional:sdwa-drinking-water-systems','5d5619a9b0d05beb9cae7693293d7d141bf4c9b5bc8e16f1d4c25e87337e92df');
CREATE TRIGGER reject_retired_mapping_insert BEFORE INSERT ON commons_releases
WHEN NEW.status='current' AND EXISTS (SELECT 1 FROM commons_retired_mappings
 WHERE dataset_id=NEW.dataset_id AND mapping_sha256=NEW.mapping_sha256)
BEGIN
 SELECT RAISE(ABORT,'Retired Commons mapping');
END;
CREATE TRIGGER reject_retired_mapping_update BEFORE UPDATE OF status,mapping_sha256,dataset_id ON commons_releases
WHEN NEW.status='current' AND EXISTS (SELECT 1 FROM commons_retired_mappings
 WHERE dataset_id=NEW.dataset_id AND mapping_sha256=NEW.mapping_sha256)
BEGIN
 SELECT RAISE(ABORT,'Retired Commons mapping');
END;

-- Keep the 0012 readiness triggers. Each time the ready mark disappears,
-- retire the old cache namespace once, even on a million-row replacement.
CREATE TABLE commons_answer_epoch (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL);
INSERT INTO commons_answer_epoch VALUES(1,0);
CREATE TRIGGER retire_answer_cache AFTER DELETE ON geo_history_ready BEGIN
 UPDATE commons_answer_epoch SET generation=generation+1 WHERE id=1;
END;

-- An edit invalidates both dataset answers, even when the row count and
-- version are unchanged. Seek by dataset instead of scanning every stamp.
CREATE INDEX stored_dataset_answers ON stored_sources(source_id) WHERE track='';
CREATE TRIGGER unstamp_observation_insert AFTER INSERT ON observations BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=(SELECT dataset_id FROM measures WHERE id=NEW.measure_id);
END;
CREATE TRIGGER unstamp_observation_delete AFTER DELETE ON observations BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=(SELECT dataset_id FROM measures WHERE id=OLD.measure_id);
END;
CREATE TRIGGER unstamp_observation_update AFTER UPDATE ON observations BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=(SELECT dataset_id FROM measures WHERE id=OLD.measure_id);
END;
CREATE TRIGGER unstamp_observation_move AFTER UPDATE OF measure_id ON observations
WHEN OLD.measure_id<>NEW.measure_id BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=(SELECT dataset_id FROM measures WHERE id=NEW.measure_id);
END;
CREATE TRIGGER unstamp_measure_insert AFTER INSERT ON measures BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=NEW.dataset_id;
END;
CREATE TRIGGER unstamp_measure_delete AFTER DELETE ON measures BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id=OLD.dataset_id;
 DELETE FROM tract_coverage WHERE measure_id=OLD.id;
END;
CREATE TRIGGER unstamp_measure_update AFTER UPDATE ON measures BEGIN
 DELETE FROM stored_sources WHERE track='' AND source_id IN (OLD.dataset_id,NEW.dataset_id);
 DELETE FROM tract_coverage WHERE measure_id=OLD.id AND OLD.id<>NEW.id;
END;
CREATE TRIGGER invalidate_dataset_version AFTER UPDATE OF revision,row_count,loaded ON datasets
BEGIN
 DELETE FROM geo_history_ready;
END;
CREATE TRIGGER invalidate_dataset_removal AFTER DELETE ON datasets BEGIN
 DELETE FROM geo_history_ready;
 DELETE FROM stored_sources WHERE track='' AND source_id=OLD.id;
END;

-- A deleted summary is different from a source with no eligible rows.
-- Normal rebuilds remove the stamp and ready mark before deleting lines.
CREATE TRIGGER invalidate_history_loss AFTER DELETE ON geo_history BEGIN
 DELETE FROM geo_history_ready;
 DELETE FROM stored_sources WHERE answer='history' AND track='' AND source_id=OLD.dataset;
END;
CREATE TRIGGER invalidate_tract_loss AFTER DELETE ON tract_coverage BEGIN
 DELETE FROM geo_history_ready;
 DELETE FROM stored_sources WHERE answer='history' AND track=''
   AND source_id=(SELECT dataset_id FROM measures WHERE id=OLD.measure_id);
END;

-- Rebuild once from records and observations. Older same-version edits cannot be detected
-- from the old stamps. Preserve all source rows and all prior releases.
DELETE FROM geo_history_ready;
DELETE FROM stored_sources WHERE answer IN ('organizations','history');
DELETE FROM tract_coverage WHERE measure_id NOT IN (SELECT id FROM measures);
INSERT INTO geo_history_ready SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM datasets);

-- A missing line can be the only line for its source. A regular rebuild
-- removes the stamp before removing lines and never enters this trigger.
CREATE TRIGGER invalidate_organization_loss AFTER DELETE ON organization_lines
WHEN EXISTS (SELECT 1 FROM stored_sources WHERE answer='organizations'
 AND track=OLD.track AND source_id=OLD.source_id) BEGIN
 DELETE FROM stored_sources WHERE answer='organizations' AND track=OLD.track AND source_id=OLD.source_id;
 UPDATE commons_answer_epoch SET generation=generation+1 WHERE id=1;
END;

-- Suppress cache reuse from the first changed record through the next
-- completed summary. A bulk import performs one indexed presence test per
-- record. A source enters this set only once, with or without a parent edit.
CREATE TABLE commons_dirty_sources (
 track TEXT NOT NULL, source_id TEXT NOT NULL, PRIMARY KEY(track,source_id)
) WITHOUT ROWID;
CREATE TRIGGER retire_record_projection AFTER INSERT ON commons_dirty_sources BEGIN
 DELETE FROM stored_sources WHERE answer='organizations' AND track=NEW.track AND source_id=NEW.source_id;
 UPDATE commons_answer_epoch SET generation=generation+1 WHERE id=1;
END;
CREATE TRIGGER unstamp_record_source AFTER UPDATE OF revision,loaded,row_count,active ON commons_sources
WHEN NOT EXISTS (SELECT 1 FROM commons_dirty_sources WHERE track=NEW.track AND source_id=NEW.source_id) BEGIN
 INSERT INTO commons_dirty_sources VALUES(NEW.track,NEW.source_id);
END;
CREATE TRIGGER unstamp_record_insert AFTER INSERT ON commons_records
WHEN NOT EXISTS (SELECT 1 FROM commons_dirty_sources WHERE track=NEW.track AND source_id=NEW.source_id) BEGIN
 INSERT INTO commons_dirty_sources VALUES(NEW.track,NEW.source_id);
END;
CREATE TRIGGER unstamp_record_delete AFTER DELETE ON commons_records
WHEN NOT EXISTS (SELECT 1 FROM commons_dirty_sources WHERE track=OLD.track AND source_id=OLD.source_id) BEGIN
 INSERT INTO commons_dirty_sources VALUES(OLD.track,OLD.source_id);
END;
CREATE TRIGGER unstamp_record_correction AFTER UPDATE ON commons_records
WHEN NOT EXISTS (SELECT 1 FROM commons_dirty_sources WHERE track=OLD.track AND source_id=OLD.source_id) BEGIN
 INSERT INTO commons_dirty_sources VALUES(OLD.track,OLD.source_id);
END;
CREATE TRIGGER unstamp_record_move AFTER UPDATE OF track,source_id ON commons_records
WHEN (NEW.track<>OLD.track OR NEW.source_id<>OLD.source_id)
 AND NOT EXISTS (SELECT 1 FROM commons_dirty_sources WHERE track=NEW.track AND source_id=NEW.source_id) BEGIN
 INSERT INTO commons_dirty_sources VALUES(NEW.track,NEW.source_id);
END;
CREATE TRIGGER unstamp_removed_source AFTER DELETE ON commons_sources BEGIN
 DELETE FROM stored_sources WHERE track=OLD.track AND source_id=OLD.source_id AND answer='organizations';
 DELETE FROM organization_lines WHERE track=OLD.track AND source_id=OLD.source_id;
 DELETE FROM commons_dirty_sources WHERE track=OLD.track AND source_id=OLD.source_id;
 UPDATE commons_answer_epoch SET generation=generation+1 WHERE id=1;
END;
-- Also retire projections after a forced rebuild of pre-migration corrections.
CREATE TRIGGER refresh_record_projection AFTER INSERT ON stored_sources WHEN NEW.track<>'' AND NEW.answer='organizations' BEGIN
 DELETE FROM commons_dirty_sources WHERE track=NEW.track AND source_id=NEW.source_id;
 UPDATE commons_answer_epoch SET generation=generation+1 WHERE id=1;
END;
