-- One entry per study with at least one recruiting local site. Visibility and
-- removals are still evaluated through research_visible at read time.
CREATE TABLE research_study_recruiting(
 id TEXT PRIMARY KEY,
 recruiting_activity TEXT NOT NULL,
 FOREIGN KEY (id) REFERENCES research_listings(id) ON UPDATE CASCADE ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX research_study_recruiting_activity
 ON research_study_recruiting(recruiting_activity DESC,id);

INSERT INTO research_study_recruiting
 SELECT id,activity FROM research_listings
 WHERE kind='study' AND EXISTS (
   SELECT 1 FROM json_each(record,'$.sites') s WHERE json_extract(s.value,'$.status')='RECRUITING'
 );

CREATE TRIGGER research_study_recruiting_insert AFTER INSERT ON research_listings
WHEN new.kind='study' OR EXISTS (SELECT 1 FROM research_study_recruiting WHERE id=new.id)
BEGIN
 DELETE FROM research_study_recruiting WHERE id=new.id;
 INSERT INTO research_study_recruiting
 SELECT new.id,new.activity WHERE new.kind='study' AND EXISTS (
   SELECT 1 FROM json_each(new.record,'$.sites') s WHERE json_extract(s.value,'$.status')='RECRUITING'
 );
END;

CREATE TRIGGER research_study_recruiting_update AFTER UPDATE OF id,kind,record,activity ON research_listings
WHEN (old.kind='study' OR new.kind='study') AND (
 old.id IS NOT new.id OR old.kind IS NOT new.kind OR
 old.record IS NOT new.record OR old.activity IS NOT new.activity
)
BEGIN
 DELETE FROM research_study_recruiting WHERE id IN(old.id,new.id);
 INSERT INTO research_study_recruiting
 SELECT new.id,new.activity WHERE new.kind='study' AND EXISTS (
   SELECT 1 FROM json_each(new.record,'$.sites') s WHERE json_extract(s.value,'$.status')='RECRUITING'
 );
END;

CREATE TRIGGER research_study_recruiting_delete AFTER DELETE ON research_listings
WHEN old.kind='study'
BEGIN
 DELETE FROM research_study_recruiting WHERE id=old.id;
END;
